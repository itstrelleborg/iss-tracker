/**
 * Hauptcontroller der ISS Realtime-GIS Web-Anwendung
 * Verbindet Konfiguration, IssDataService (ArcGIS Velocity / Live-Fallback),
 * OrbitService (SGP4-Verlauf vor Seitenaufruf + Sichtbarkeitsvorhersage),
 * MapManager (3D SceneView + 2D MapView) und UiController.
 */

import {
  DEFAULT_REFERENCE_LOCATION,
  getEffectiveConfig,
  saveRuntimeOverrides,
  clearRuntimeOverrides
} from "../config.js";
import { IssDataService } from "./issService.js";
import {
  OrbitService,
  propagateOrbitFromAnchor,
  computeSlantRangeAndElevation
} from "./orbitService.js";
import { fetchIssCrew } from "./crewService.js";
import { MapManager } from "./mapManager.js";
import { UiController } from "./ui.js";
import { waitForArcGisSdk } from "./arcgisLoader.js";

let config = getEffectiveConfig();
let pollTimer = null;
let streamFallbackTimer = null;
let autoFallbackNotice = null;
let isFetching = false;
let pastTrackAnchoredFromVelocity = false;
let lastOrbitAnchorKey = null;
let lastNextCountryCheckMs = 0;
let lastNextCountryBase = null;
let lastNextCountryMeasured = false;
let nextCountryCheckBusy = false;

// Referenzstandort für Live-Distanz (Standard: THWS Würzburg; wechselt bei Standortklick!)
let referenceLocation = { ...DEFAULT_REFERENCE_LOCATION };

const dataService = new IssDataService(config);
const orbitService = new OrbitService(config);

/**
 * Bestimmt anhand der eingehenden Velocity-/Live-Punkte die aktuelle Bahnrichtung
 * (aufsteigend = nach Norden, absteigend = nach Süden) und berechnet daraus
 * sowohl den vergangenen Verlauf (vor dem ersten Punkt) als auch die zukünftige
 * Umrundung (ab dem aktuellen ISS-Punkt) – 100 % lückenlos am ISS-Marker verankert!
 */
function updateTracksFromSnapshot(snapshot) {
  const trail = snapshot?.trail || [];
  if (trail.length === 0) return;

  const first = trail[0];
  const latest = trail[trail.length - 1];

  // Richtung (aufsteigend vs. absteigend) primär direkt aus Velocity-Punkten bestimmen
  let isAscendingLatest = true;
  let isAscendingFirst = true;
  let hasMeasuredDirection = false;

  if (trail.length >= 2) {
    // Letzte eindeutige Breitenänderung für Zukunfts-Flugbahn suchen
    for (let i = trail.length - 1; i >= 1; i--) {
      const dLat = trail[i].lat - trail[i - 1].lat;
      if (Math.abs(dLat) > 1e-5) {
        isAscendingLatest = dLat >= 0;
        hasMeasuredDirection = true;
        break;
      }
    }
    // Erste eindeutige Breitenänderung für Vergangenheits-Flugbahn (vor trail[0]) suchen
    for (let i = 1; i < trail.length; i++) {
      const dLat = trail[i].lat - trail[i - 1].lat;
      if (Math.abs(dLat) > 1e-5) {
        isAscendingFirst = dLat >= 0;
        break;
      }
    }
  } else {
    // Beim allerersten Punkt (bis Punkt #2 nach wenigen Sekunden eintrifft):
    // Kurswinkel aus Snapshot oder (falls geladen) SGP4-Vorzeichen als 1-Bit-Startrichtung
    if (orbitService.ready) {
      const pNow = orbitService.propagateGeodetic(latest.timestampMs || Date.now());
      const pNext = orbitService.propagateGeodetic((latest.timestampMs || Date.now()) + 15000);
      if (pNow && pNext) {
        isAscendingLatest = pNext.lat >= pNow.lat;
        isAscendingFirst = isAscendingLatest;
      }
    } else if (Number.isFinite(snapshot.headingDeg)) {
      const h = ((snapshot.headingDeg % 360) + 360) % 360;
      isAscendingLatest = h < 90 || h > 270;
      isAscendingFirst = isAscendingLatest;
    }
  }

  // 1. Vergangener Verlauf (~92 Min. VOR dem ersten empfangenen Punkt -> endet exakt an trail[0])
  if (!pastTrackAnchoredFromVelocity || (hasMeasuredDirection && trail.length === 2)) {
    const pastPoints = propagateOrbitFromAnchor(first, isAscendingFirst, {
      startOffsetMin: -92,
      endOffsetMin: 0,
      stepSec: 40
    });
    if (pastPoints.length > 1) {
      mapManager.setPastTrack(pastPoints);
      if (hasMeasuredDirection) {
        pastTrackAnchoredFromVelocity = true;
      }
    }
  }

  // 2. Zukünftige Flugbahn (~93 Min. AB dem aktuellen ISS-Punkt -> startet exakt am ISS-Marker)
  const anchorKey = `${latest.lat.toFixed(4)}:${latest.lon.toFixed(4)}:${isAscendingLatest}`;
  if (anchorKey !== lastOrbitAnchorKey) {
    lastOrbitAnchorKey = anchorKey;
    const futurePoints = propagateOrbitFromAnchor(latest, isAscendingLatest, {
      startOffsetMin: 0,
      endOffsetMin: 93,
      stepSec: 40
    });
    if (futurePoints.length > 1) {
      mapManager.setFutureTrack(futurePoints);
      maybeUpdateNextCountry(futurePoints, snapshot.country?.name || null, hasMeasuredDirection);
    }
  }

  // Live-3D-Schrägdistanz & Höhenwinkel zum Referenzstandort (Würzburg oder gewählter Standort)
  const { slantRangeKm, elevationDeg } = computeSlantRangeAndElevation(
    referenceLocation.lat,
    referenceLocation.lon,
    latest.lat,
    latest.lon,
    latest.altitudeKm
  );
  ui.renderReferenceDistance(referenceLocation.label, slantRangeKm, elevationDeg);
}

async function maybeUpdateNextCountry(futurePoints, currentCountryName, hasMeasuredDirection) {
  const now = Date.now();
  const baseKey = currentCountryName || "__OCEAN__";
  if (nextCountryCheckBusy) return;
  // Sofort neu berechnen, sobald echte Velocity-Richtung (ab 2. Punkt) vorliegt oder Land wechselt!
  const directionJustConfirmed = hasMeasuredDirection && !lastNextCountryMeasured;
  if (!directionJustConfirmed && baseKey === lastNextCountryBase && now - lastNextCountryCheckMs < 15000) {
    return;
  }

  nextCountryCheckBusy = true;
  lastNextCountryCheckMs = now;
  lastNextCountryBase = baseKey;
  lastNextCountryMeasured = hasMeasuredDirection;
  try {
    const info = await dataService.findNextCountryAlongTrack(futurePoints, currentCountryName);
    if (info) ui.renderNextCountry(info);
  } catch {
    // ignore
  } finally {
    nextCountryCheckBusy = false;
  }
}

async function handleLocationSelected(lat, lon, presetLabel = null) {
  const initialLabel = presetLabel || "Standort wird ermittelt …";
  ui.showPassLoading(lat, lon, initialLabel);
  mapManager.setObserverLocation(lat, lon, presetLabel || "Standort");

  // Falls OrbitService noch nicht bereit war, einmalig nachladen
  if (!orbitService.ready) {
    await orbitService.init();
  }

  // Parallel: deutschen Ländernamen auflösen & SGP4-Überflüge berechnen
  const [resolvedName, prediction] = await Promise.all([
    presetLabel ? Promise.resolve(presetLabel) : dataService.resolveLocationName(lat, lon),
    Promise.resolve(orbitService.predictPasses(lat, lon, { days: 5, minElevationDeg: 10, maxResults: 6 }))
  ]);

  const finalLabel = resolvedName || "Gewählter Standort";
  referenceLocation = { lat, lon, label: finalLabel };
  mapManager.setObserverLocation(lat, lon, finalLabel);
  ui.renderPassPrediction(lat, lon, finalLabel, prediction);
  if (mapManager.lastSnapshot) {
    const { slantRangeKm, elevationDeg } = computeSlantRangeAndElevation(
      lat,
      lon,
      mapManager.lastSnapshot.lat,
      mapManager.lastSnapshot.lon,
      mapManager.lastSnapshot.altitudeKm
    );
    ui.renderReferenceDistance(finalLabel, slantRangeKm, elevationDeg);
  }
}

const ui = new UiController({
  onViewModeChange: async (mode) => {
    ui.setViewModeState(mode);
    await mapManager.setViewMode(mode);
  },
  onBasemapChange: (basemapId) => {
    mapManager.setBasemap(basemapId);
  },
  onToggleFollow: () => {
    const next = !mapManager.followIss;
    mapManager.setFollowIss(next);
    ui.setFollowState(next);
  },
  onCenterIss: () => {
    mapManager.centerOnIss({ animate: true });
  },
  onToggleSunLighting: () => {
    const next = !mapManager.realSunLighting;
    mapManager.setRealSunLighting(next);
    ui.setSunLightingState(next);
  },
  onZoomCountry: () => {
    mapManager.zoomToCurrentCountry();
  },
  onLayerToggle: (key, visible) => {
    mapManager.setLayerVisibility(key, visible);
  },
  onTogglePickLocation: () => {
    mapManager.setPickLocationMode(!mapManager.pickLocationMode);
  },
  onStartPickLocation: () => {
    mapManager.setPickLocationMode(true);
  },
  onCancelPickLocation: () => {
    if (mapManager.pickLocationMode) {
      mapManager.setPickLocationMode(false);
    }
  },
  onSelectPresetLocation: (lat, lon, label) => {
    mapManager.setPickLocationMode(false);
    handleLocationSelected(lat, lon, label);
  },
  onClosePassPanel: () => {
    mapManager.setPickLocationMode(false);
    mapManager.clearObserverLocation();
    referenceLocation = { ...DEFAULT_REFERENCE_LOCATION };
  },
  onOpenVelocityModal: () => {
    ui.populateVelocityForm(config);
  },
  onSaveVelocityConfig: (overrides) => {
    saveRuntimeOverrides(overrides);
    reloadWithConfig(getEffectiveConfig());
  },
  onResetVelocityConfig: () => {
    clearRuntimeOverrides();
    reloadWithConfig(getEffectiveConfig());
  }
});

const mapManager = new MapManager("viewDiv", config, {
  onFollowChanged: (following) => ui.setFollowState(following),
  onPointerCoords: (lat, lon) => ui.setCursorCoords(lat, lon),
  onStreamNotice: (notice) => ui.setNotice(notice),
  onPickModeChanged: (picking) => ui.setPickModeState(picking),
  onLocationPicked: (lat, lon) => handleLocationSelected(lat, lon)
});

async function pollOnce() {
  if (isFetching) return;
  isFetching = true;
  try {
    const snapshot = await dataService.fetchLatest();
    // Falls während des Fallback-Abrufs gerade wieder ein Live-Stream-Event eingetroffen ist,
    // den veralteten Fallback-Snapshot verwerfen
    if (dataService.isStreamingMode()) {
      return;
    }
    if (!snapshot.warning && autoFallbackNotice) {
      snapshot.warning = autoFallbackNotice;
    }
    if (!snapshot.warning && !mapManager.pickLocationMode) {
      ui.setNotice(null);
    }
    updateTracksFromSnapshot(snapshot);
    mapManager.updateIss(snapshot);
    ui.renderSnapshot(snapshot);
  } catch (err) {
    console.error("ISS Update fehlgeschlagen:", err);
    ui.setErrorState(err.message || "Abruf der ISS-Position fehlgeschlagen.");
  } finally {
    isFetching = false;
  }
}

function startPollingLoop(runImmediately = true) {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  const intervalMs = Math.max(2000, config.refreshIntervalMs || 5000);
  ui.setIntervalLabel(intervalMs);
  if (runImmediately) {
    pollOnce();
  }
  pollTimer = setInterval(pollOnce, intervalMs);
}

function activateStreamFallback(reasonText, { keepStreamsAlive = false } = {}) {
  clearTimeout(streamFallbackTimer);
  streamFallbackTimer = null;
  autoFallbackNotice = reasonText;
  dataService.activateLiveFallback({ keepStreamsAlive });
  ui.setNotice({ type: "warning", text: reasonText });
  startPollingLoop(true);
}

function startDataPipeline(runImmediately = true) {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  clearTimeout(streamFallbackTimer);
  streamFallbackTimer = null;
  autoFallbackNotice = null;

  if (dataService.isStreamingMode()) {
    const staleTimeoutMs = Math.max(30000, (config.refreshIntervalMs || 5000) * 3);
    const staleSec = Math.round(staleTimeoutMs / 1000);
    let lastStreamPosKey = null;

    // Dauerhafter Watchdog: greift sowohl beim Start (wenn gar nichts ankommt)
    // als auch im laufenden Betrieb, sobald Velocity > 30 s (bzw. 3× Intervall)
    // keine neuen Positionsdaten mehr über den offenen StreamServer sendet.
    const armStreamWatchdog = () => {
      clearTimeout(streamFallbackTimer);
      streamFallbackTimer = setTimeout(() => {
        if (dataService.isStreamingMode()) {
          activateStreamFallback(
            `ArcGIS Velocity sendet seit > ${staleSec} s keine Updates – automatischer Live-Fallback aktiv.`,
            { keepStreamsAlive: true }
          );
        }
      }, staleTimeoutMs);
    };

    ui.setStreamModeLabel();
    armStreamWatchdog();

    dataService.startStreams({
      onSnapshot: (snapshot) => {
        const posKey = `${snapshot.lat.toFixed(5)}:${snapshot.lon.toFixed(5)}:${snapshot.timestampMs}`;
        const isFreshPosition = posKey !== lastStreamPosKey;
        if (isFreshPosition) {
          lastStreamPosKey = posKey;
        }

        // Automatische Rückkehr vom Live-Fallback zu Velocity, sobald wieder frische Stream-Daten eintreffen
        if (!dataService.isStreamingMode()) {
          if (!isFreshPosition) return;
          if (pollTimer) {
            clearInterval(pollTimer);
            pollTimer = null;
          }
          dataService.resumeStreamingMode();
          ui.setStreamModeLabel();
          pastTrackAnchoredFromVelocity = false;
          lastOrbitAnchorKey = null;
        }

        // Watchdog nur bei echten neuen Positionsupdates zurücksetzen (erkennt auch eingefrorene Werte)
        if (isFreshPosition) {
          armStreamWatchdog();
        }

        autoFallbackNotice = null;
        if (!mapManager.pickLocationMode) {
          ui.setNotice(null);
        }
        updateTracksFromSnapshot(snapshot);
        mapManager.updateIss(snapshot);
        ui.renderSnapshot(snapshot);
      },
      onStatus: (state, text) => {
        if (!dataService.isStreamingMode()) return;
        if (state === "connected") {
          ui.setNotice({ type: "info", text: `${text} – warte auf Live-Daten …` });
        } else {
          ui.setNotice({ type: "warning", text });
        }
      },
      onError: (message) => {
        // Harter Verbindungsfehler (z. B. 499/401/VPN) -> Stream sauber beenden & Live-Fallback aktivieren
        activateStreamFallback(`${message} – automatischer Live-Fallback aktiv.`, {
          keepStreamsAlive: false
        });
      }
    });
    return;
  }

  startPollingLoop(runImmediately);
}

function reloadWithConfig(newConfig) {
  config = newConfig;
  pastTrackAnchoredFromVelocity = false;
  lastOrbitAnchorKey = null;
  lastNextCountryBase = null;
  lastNextCountryCheckMs = 0;
  lastNextCountryMeasured = false;
  mapManager.setPastTrack([]);
  mapManager.setFutureTrack([]);
  ui.renderNextCountry(null);
  ui.setNotice(null);
  ui.resetHistory();
  dataService.updateConfig(config);
  mapManager.updateConfig(config);
  startDataPipeline(true);
}

async function bootstrap() {
  try {
    ui.setLoadingStatus("Lade ArcGIS Maps SDK for JavaScript (4.32) …");
    ui.setViewModeState(config.defaultViewMode || "3d");
    ui.setBasemapState(config.defaultBasemap || "satellite");
    ui.setFollowState(true);
    ui.setSunLightingState(true);

    // Sicherstellen, dass ArcGIS Maps SDK ($arcgis.import oder AMD require) geladen ist
    await waitForArcGisSdk(15000);

    ui.setLoadingStatus("Initialisiere 3D-Globus, GIS-Layer & Bahndaten …");
    // OrbitService (SGP4/TLE) läuft im Hintergrund nur noch für 5-Tage-Sichtbarkeitsvorhersage;
    // vergangene & zukünftige Flugbahn werden 100 % aus den Velocity-Positionsdaten berechnet!
    await Promise.all([mapManager.init(), orbitService.init()]);

    // Aktuelle ISS-Besatzung asynchron laden (Open Notify astros.json via iss-crew.php)
    fetchIssCrew().then((crew) => ui.renderIssCrew(crew));

    if (dataService.isStreamingMode()) {
      ui.setLoadingStatus("Verbinde mit ArcGIS StreamServer (WebSocket) …");
      startDataPipeline(true);
    } else {
      ui.setLoadingStatus("Rufe aktuelle ISS-Position & Landesgeometrie ab …");
      await pollOnce();
      startDataPipeline(false);
    }

    ui.hideLoading();
  } catch (err) {
    console.error("Initialisierung fehlgeschlagen:", err);
    ui.setLoadingError(err.message);
    ui.setErrorState(err.message);
  }
}

bootstrap();
