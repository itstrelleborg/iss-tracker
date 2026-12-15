/**
 * ISS Realtime Data & Spatial Join Service
 *
 * Unterstützt drei Modi:
 * 1. "velocity"  – Liest direkt aus euren gehosteten ArcGIS-Velocity-Services
 *                  (ISS Feature Layer + optionaler Stream Layer + Country Polygon Layer).
 * 2. "fallback"  – Öffentliche Live-ISS-API (wheretheiss.at, HTTPS/CORS) +
 *                  echter Spatial-Intersect-Query gegen Esri World Countries Generalized.
 * 3. "simulated" – Offline-Kepler-Orbit (51,6° Bahnneigung, ~92,9 Min. Umlaufzeit)
 *                  als ausfallsicherer Demonstrationsmodus.
 */

import { localizeCountryNameDe } from "./countryNamesDe.js";
import { ArcGisStreamBridge, isStreamServerUrl } from "./streamBridge.js";
import { computeGroundSolarState, estimateSatelliteVisibility } from "./orbitService.js";
import { validateHttpUrl } from "./geoUtils.js";
import {
  SpatialJoinService,
  pickField,
  pickCountryNameField,
  pickCountryIsoField
} from "./spatialJoinService.js";

const EARTH_RADIUS_KM = 6371;
const NOMINAL_ALTITUDE_KM = 420;
const NOMINAL_VELOCITY_KMH = 27580;
const OCEAN_LABELS = new Set(["ocean", "water", "none", "null", "n/a", "international waters", ""]);

function isLandCountryName(rawName) {
  return Boolean(rawName && !OCEAN_LABELS.has(String(rawName).trim().toLowerCase()));
}

/**
 * Normalisiert ArcGIS FeatureServer URLs: hängt automatisch "/0" an,
 * falls der Nutzer die Service-URL ohne Layer-Index eingetragen hat.
 */
function normalizeFeatureLayerUrl(rawUrl) {
  const cleaned = validateHttpUrl(rawUrl);
  if (!cleaned) return "";
  if (/\/FeatureServer$/i.test(cleaned)) {
    return `${cleaned}/0`;
  }
  return cleaned;
}

/**
 * Konvertiert ein Höhenfeld in Kilometer (erkennt Meter automatisch ab > 2000).
 */
function parseAltitudeKm(rawVal) {
  const num = Number(rawVal);
  if (!Number.isFinite(num) || num <= 0) return null;
  return num > 2000 ? num / 1000 : num;
}

/**
 * Normalisiert Unix-Timestamps (Sekunden oder Millisekunden) oder ISO-Strings in ms.
 */
function normalizeTimestamp(raw) {
  if (raw === null || raw === undefined || raw === "") return Date.now();
  if (typeof raw === "number") {
    // Unix-Sekunden (< 10^12) -> Millisekunden
    return raw < 1e12 ? raw * 1000 : raw;
  }
  const num = Number(raw);
  if (!Number.isNaN(num)) {
    return num < 1e12 ? num * 1000 : num;
  }
  const parsed = Date.parse(String(raw));
  return Number.isNaN(parsed) ? Date.now() : parsed;
}

/**
 * Berechnet den Horizont- / Sichtbarkeitsradius (km) der ISS auf der Erdoberfläche
 * anhand der aktuellen Flughöhe h: R_e * arccos(R_e / (R_e + h))
 */
function computeVisibilityRadiusKm(altitudeKm = NOMINAL_ALTITUDE_KM) {
  const h = Math.max(100, Number(altitudeKm) || NOMINAL_ALTITUDE_KM);
  const angleRad = Math.acos(EARTH_RADIUS_KM / (EARTH_RADIUS_KM + h));
  return EARTH_RADIUS_KM * angleRad;
}

/**
 * Berechnet Kurswinkel (Bearing in Grad, 0° = Nord, 90° = Ost) zwischen zwei WGS84-Punkten.
 */
function computeBearingDeg(lat1, lon1, lat2, lon2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const toDeg = (r) => (r * 180) / Math.PI;
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const dLambda = toRad(lon2 - lon1);
  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

/**
 * Berechnet Haversine-Distanz in km zwischen zwei Punkten.
 */
function haversineKm(lat1, lon1, lat2, lon2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(a));
}

function resolveActiveMode(config) {
  if (config.dataSourceMode === "fallback") return "fallback";
  if (config.dataSourceMode === "simulated") return "simulated";

  const primaryUrl =
    config?.velocity?.issFeatureLayerUrl?.trim() ||
    config?.velocity?.issStreamLayerUrl?.trim() ||
    "";
  if (!primaryUrl) return "fallback";
  return isStreamServerUrl(primaryUrl) ? "velocity-stream" : "velocity";
}

export class IssDataService {
  constructor(config) {
    this.config = config;
    this.activeMode = resolveActiveMode(config);
    this.spatialJoin = new SpatialJoinService(config);
    this.trail = [];
    this.lastPosition = null;
    this.cachedVelocityCountry = { key: null, rings: null };
    this.velocityMeta = {
      checked: false,
      objectIdField: "OBJECTID",
      sortField: null
    };
    this.countryLayerMeta = {
      checked: false,
      objectIdField: "OBJECTID"
    };
    this.liveAltitudeCache = {
      altitudeKm: null,
      fetchedAtMs: 0
    };
    this.posStreamBridge = null;
    this.countryStreamBridge = null;
    this.latestStreamSnapshot = null;
    this.latestStreamCountry = null;
    this.streamCallbacks = {};
    this.simStartMs = Date.now();
    this.consecutiveErrors = 0;
  }

  updateConfig(newConfig) {
    this.stopStreams();
    this.config = newConfig;
    this.activeMode = resolveActiveMode(newConfig);
    this.spatialJoin.updateConfig(newConfig);
    this.trail = [];
    this.lastPosition = null;
    this.cachedVelocityCountry = { key: null, rings: null };
    this.velocityMeta = { checked: false, objectIdField: "OBJECTID", sortField: null };
    this.countryLayerMeta = { checked: false, objectIdField: "OBJECTID" };
    this.liveAltitudeCache = { altitudeKm: null, fetchedAtMs: 0 };
    this.latestStreamSnapshot = null;
    this.latestStreamCountry = null;
    this.consecutiveErrors = 0;
  }

  isStreamingMode() {
    return this.activeMode === "velocity-stream";
  }

  /**
   * Schaltet bei nicht erreichbarem oder stummem ArcGIS Velocity / StreamServer sauber auf
   * den öffentlichen Live-Fallback (Echtzeit-ISS + Esri World Countries) um.
   * Leert `trail` & `lastPosition`, damit keine Rückwärts-Sprunglinie zwischen zeitverzögertem
   * Velocity und Echtzeit-Fallback entsteht.
   */
  activateLiveFallback({ keepStreamsAlive = false } = {}) {
    if (!keepStreamsAlive) {
      this.stopStreams();
    }
    this.activeMode = "fallback";
    this.trail = [];
    this.lastPosition = null;
    this.consecutiveErrors = 0;
  }

  /**
   * Kehrt aus dem stillen Live-Fallback zurück in den aktiven StreamServer-Modus,
   * sobald wieder echte Velocity-Daten über den WebSocket eintreffen.
   */
  resumeStreamingMode() {
    this.activeMode = "velocity-stream";
    this.consecutiveErrors = 0;
  }

  stopStreams() {
    this.posStreamBridge?.disconnect();
    this.countryStreamBridge?.disconnect();
    this.posStreamBridge = null;
    this.countryStreamBridge = null;
  }

  /**
   * Startet Echtzeit-WebSocket-Verbindungen für ArcGIS StreamServer
   * (z. B. THWS GeoEvent ISS_out_pos/StreamServer & ISS_out_countries/StreamServer).
   */
  async startStreams({ onSnapshot, onStatus, onError } = {}) {
    this.stopStreams();
    this.streamCallbacks = { onSnapshot, onStatus, onError };

    const posUrl =
      this.config.velocity?.issFeatureLayerUrl?.trim() ||
      this.config.velocity?.issStreamLayerUrl?.trim();
    const countryUrl = this.config.velocity?.countryPolygonLayerUrl?.trim() || "";
    const token = this.config.velocity?.apiKey?.trim() || "";

    if (!posUrl || !isStreamServerUrl(posUrl)) {
      onError?.("Keine gültige StreamServer-URL für die ISS-Position konfiguriert.");
      return;
    }

    // Stream 1: ISS-Position (+ ggf. Landesname)
    this.posStreamBridge = new ArcGisStreamBridge(posUrl, {
      token,
      label: "ISS_out_pos",
      onStatus: (state, text) => onStatus?.(state, text),
      onError: (msg) => onError?.(msg),
      onFeature: (feat) => this._handleIncomingPosStreamFeature(feat)
    });

    const posConnected = await this.posStreamBridge.connect();
    if (!posConnected) return;

    // Stream 2 (falls konfiguriert & ebenfalls ein StreamServer): Landes-Polygon
    if (countryUrl && isStreamServerUrl(countryUrl)) {
      // Token wiederverwenden, falls IdentityManager bei Stream 1 bereits eines geholt hat
      const sharedToken = this.posStreamBridge?.token || token;
      this.countryStreamBridge = new ArcGisStreamBridge(countryUrl, {
        token: sharedToken,
        label: "ISS_out_countries",
        onStatus: () => {},
        onError: (msg) => console.warn("Länder-Stream Warnung:", msg),
        onFeature: (feat) => this._handleIncomingCountryStreamFeature(feat)
      });
      this.countryStreamBridge.connect();
    }
  }

  /**
   * Gemeinsamer Workaround-1-Helfer (2D -> 3D Lifting) für StreamServer & FeatureServer.
   */
  async _resolveLiftedAltitude(nativeAlt, modePrefix = "2D→3D") {
    const liftingCfg = this.config.elevationLifting || {};
    const nominalAltKm = Number(liftingCfg.defaultAltitudeKm) || NOMINAL_ALTITUDE_KM;

    if (nativeAlt) {
      return {
        altitudeKm: nativeAlt,
        elevationMeta: { source: "velocity-attribute", label: `${modePrefix} 3D/Höhenfeld` }
      };
    }

    if (liftingCfg.enrichLiveAltitudeInVelocityMode !== false) {
      const enriched = await this._fetchOptionalLiveAltitudeKm();
      if (enriched) {
        return {
          altitudeKm: enriched,
          elevationMeta: {
            source: "live-altitude-enrichment",
            label: `${modePrefix} Lifting (Live-Höhe)`
          }
        };
      }
    }

    return {
      altitudeKm: nominalAltKm,
      elevationMeta: {
        source: "nominal-lifting",
        label: `${modePrefix} Lifting (${nominalAltKm} km Nominal)`
      }
    };
  }

  /**
   * Gemeinsame Berechnung von Geschwindigkeit (mit Haversine-Fallback) und Kurswinkel.
   */
  _computeVelocityAndHeading(prev, lat, lon, timestampMs, rawVelAttr) {
    let velocityKmh = Number(rawVelAttr);
    if (!Number.isFinite(velocityKmh) || velocityKmh <= 0) {
      if (prev && timestampMs > prev.timestampMs) {
        const distKm = haversineKm(prev.lat, prev.lon, lat, lon);
        const dtHours = (timestampMs - prev.timestampMs) / 3600000;
        const est = dtHours > 0 ? distKm / dtHours : NOMINAL_VELOCITY_KMH;
        velocityKmh = est > 10000 && est < 40000 ? est : NOMINAL_VELOCITY_KMH;
      } else {
        velocityKmh = NOMINAL_VELOCITY_KMH;
      }
    }
    const headingDeg =
      prev && (prev.lat !== lat || prev.lon !== lon)
        ? computeBearingDeg(prev.lat, prev.lon, lat, lon)
        : 65;
    return { velocityKmh, headingDeg };
  }

  /**
   * Sendet ArcGIS-REST-Anfragen: `/query` mit Token per POST-Body (mit GET-Fallback
   * bei HTTP 401/405 für ältere Enterprise-/GeoEvent-Server), Metadaten per GET.
   */
  async _fetchArcGisJson(url, paramsObj = {}, token = "") {
    const params = new URLSearchParams({ f: "json", ...paramsObj });
    if (token) {
      params.set("token", token);
    }
    const isQueryEndpoint = /\/query\/?$/i.test(url);
    if (token && isQueryEndpoint) {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: params.toString(),
        cache: "no-store"
      });
      if (res.ok) return res.json();
      if (res.status !== 401 && res.status !== 405) {
        throw new Error(`ArcGIS HTTP ${res.status}`);
      }
    }
    const res = await fetch(`${url}?${params.toString()}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`ArcGIS HTTP ${res.status}`);
    return res.json();
  }

  async _handleIncomingPosStreamFeature(feat) {
    const attrs = feat.attributes || {};
    const fields = this.config.velocity.fields;

    const lon = feat.geometry?.x ?? Number(pickField(attrs, fields.longitude));
    const lat = feat.geometry?.y ?? Number(pickField(attrs, fields.latitude));
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;

    // Bei Rückkehr aus dem stillen Live-Fallback alten Fallback-Trail verwerfen,
    // damit keine Sprunglinie zwischen Echtzeit-Fallback und Velocity entsteht
    if (!this.isStreamingMode()) {
      this.trail = [];
      this.lastPosition = null;
    }

    const timestampMs = normalizeTimestamp(pickField(attrs, fields.timestamp));
    const nativeAlt =
      parseAltitudeKm(feat.geometry?.z) || parseAltitudeKm(pickField(attrs, fields.altitudeKm));
    const { altitudeKm, elevationMeta } = await this._resolveLiftedAltitude(nativeAlt, "2D-Stream → 3D");

    const { velocityKmh, headingDeg } = this._computeVelocityAndHeading(
      this.lastPosition,
      lat,
      lon,
      timestampMs,
      pickField(attrs, fields.velocityKmh)
    );

    this._appendTrailPoint(lat, lon, altitudeKm, timestampMs);
    this.lastPosition = { lat, lon, timestampMs };

    const rawCountryName = pickCountryNameField(attrs, fields.countryName);
    const countryIso = pickCountryIsoField(attrs, fields.countryIso);
    const continent = pickField(attrs, fields.continent);
    const hasPosCountry = isLandCountryName(rawCountryName);

    const freshStreamCountry =
      this.latestStreamCountry && Date.now() - this.latestStreamCountry.receivedAtMs < 35000
        ? this.latestStreamCountry
        : null;

    let country;
    if (hasPosCountry) {
      const localizedName = localizeCountryNameDe(rawCountryName, countryIso);
      let rings = freshStreamCountry?.rings || null;
      if (!rings && !this.countryStreamBridge) {
        const resolved = await this.spatialJoin.queryWorldCountryAtPoint(lat, lon);
        rings = resolved?.rings || null;
      }
      country = {
        name: localizedName,
        iso: countryIso ? String(countryIso) : freshStreamCountry?.iso || null,
        continent: continent ? localizeCountryNameDe(continent, null) : null,
        rings,
        overOcean: false
      };
    } else if (freshStreamCountry && !this._hasCountryFieldInSchema(attrs, fields.countryName)) {
      // Falls ISS_out_pos kein Landesfeld besitzt, aber ISS_out_countries gerade ein Land gesendet hat
      let resolvedName = freshStreamCountry.name;
      if (!resolvedName) {
        resolvedName = await this.resolveLocationName(lat, lon);
      }
      const isResolvedOcean =
        !resolvedName ||
        resolvedName.toLowerCase().includes("ozean") ||
        !isLandCountryName(resolvedName);
      if (isResolvedOcean) {
        country = { name: null, iso: null, continent: null, rings: null, overOcean: true };
      } else {
        country = {
          name: resolvedName,
          iso: freshStreamCountry.iso,
          continent: freshStreamCountry.continent,
          rings: freshStreamCountry.rings,
          overOcean: false
        };
      }
    } else {
      country = { name: null, iso: null, continent: null, rings: null, overOcean: true };
    }

    const snapshot = {
      mode: "velocity",
      sourceLabel: "ArcGIS StreamServer (2D WebSocket → 3D)",
      elevationMeta,
      lat,
      lon,
      altitudeKm,
      velocityKmh,
      footprintRadiusKm: computeVisibilityRadiusKm(altitudeKm),
      headingDeg,
      visibility: estimateSatelliteVisibility(lat, lon, new Date(timestampMs), altitudeKm),
      groundSolar: computeGroundSolarState(lat, lon, new Date(timestampMs)),
      timestampMs,
      country,
      trail: [...this.trail]
    };

    this.latestStreamSnapshot = snapshot;
    this.streamCallbacks.onSnapshot?.(snapshot);
  }

  _hasCountryFieldInSchema(attrs, candidateNames) {
    const keys = Object.keys(attrs || {}).map((k) => k.toLowerCase());
    if (candidateNames.some((c) => keys.includes(c.toLowerCase()))) return true;
    return keys.some((k) => /(country|cntry|land|staat|admin|sovereign|name_de|name_en)/i.test(k));
  }

  async _handleIncomingCountryStreamFeature(feat) {
    const attrs = feat.attributes || {};
    const fields = this.config.velocity.fields;
    const rings = feat.geometry?.rings || null;
    if (!rings || rings.length === 0) return;

    const rawName = pickCountryNameField(attrs, fields.countryName);
    const iso = pickCountryIsoField(attrs, fields.countryIso);
    const rawCont = pickField(attrs, fields.continent);

    let name = rawName ? localizeCountryNameDe(rawName, iso) : null;

    // Falls ISS_out_countries nur die Geometrie (ohne Namens-Attribut) sendet:
    // Echten deutschen Landesnamen über aktuelle ISS-Position nachschlagen (Polygon bleibt 100 % aus Velocity!)
    if (!name && this.lastPosition) {
      const lookedUp = await this.resolveLocationName(this.lastPosition.lat, this.lastPosition.lon);
      if (lookedUp && !lookedUp.toLowerCase().includes("ozean")) {
        name = lookedUp;
      }
    }

    this.latestStreamCountry = {
      name,
      iso: iso ? String(iso) : null,
      continent: rawCont ? localizeCountryNameDe(rawCont, null) : null,
      rings,
      receivedAtMs: Date.now()
    };

    // Falls bereits ein ISS-Snapshot existiert, Polygon & echten Landesnamen sofort live nachzeichnen!
    if (this.latestStreamSnapshot) {
      const bestName =
        this.latestStreamCountry.name ||
        (!this.latestStreamSnapshot.country?.overOcean ? this.latestStreamSnapshot.country?.name : null) ||
        "Unbekanntes Gebiet";
      const updated = {
        ...this.latestStreamSnapshot,
        country: {
          name: bestName,
          iso: this.latestStreamCountry.iso || this.latestStreamSnapshot.country?.iso || null,
          continent: this.latestStreamCountry.continent || this.latestStreamSnapshot.country?.continent || null,
          rings: this.latestStreamCountry.rings,
          overOcean: false
        }
      };
      this.latestStreamSnapshot = updated;
      this.streamCallbacks.onSnapshot?.(updated);
    }
  }

  /**
   * Hauptmethode: Ruft die aktuelle ISS-Position + Land (Name & Geometrie) ab.
   */
  async fetchLatest() {
    try {
      let snapshot;
      if (this.activeMode === "velocity") {
        snapshot = await this._fetchFromVelocity();
      } else if (this.activeMode === "fallback") {
        snapshot = await this._fetchFromLiveFallback();
      } else {
        snapshot = await this._fetchSimulated();
      }
      this.consecutiveErrors = 0;
      return snapshot;
    } catch (err) {
      this.consecutiveErrors += 1;
      console.warn(`Datenabruf (${this.activeMode}) fehlgeschlagen:`, err);

      // Stufe 1 -> Stufe 2: Wenn ArcGIS Velocity (FeatureServer) nicht erreichbar ist,
      // sofort auf den echten Live-Fallback (Echtzeit-ISS + Esri World Countries) umschalten!
      if (this.activeMode === "velocity") {
        try {
          const liveFallback = await this._fetchFromLiveFallback();
          const reason = err?.message ? ` (${err.message})` : "";
          liveFallback.warning = `ArcGIS Velocity nicht erreichbar${reason} – automatischer Live-Fallback aktiv.`;
          this.consecutiveErrors = 0;
          return liveFallback;
        } catch (fallbackErr) {
          console.warn("Live-Fallback nach Velocity-Fehler ebenfalls fehlgeschlagen:", fallbackErr);
          const sim = await this._fetchSimulated();
          sim.warning = "ArcGIS Velocity & Live-Fallback nicht erreichbar – Orbit-Simulation aktiv.";
          return sim;
        }
      }

      // Stufe 2 -> Stufe 3: Sanfter Notfall-Fallback auf Simulation bei wiederholten Offline-Fehlern
      if (this.activeMode !== "simulated" && this.consecutiveErrors >= 2) {
        const sim = await this._fetchSimulated();
        sim.warning = `Verbindungsproblem (${this.activeMode}) – temporäre Orbit-Simulation aktiv.`;
        return sim;
      }
      throw err;
    }
  }

  /**
   * -------------------------------------------------------------------------
   * MODUS 1: ARCGIS VELOCITY SERVICES
   * -------------------------------------------------------------------------
   */
  async _ensureVelocityMetadata(serviceUrl) {
    if (this.velocityMeta.checked) return;
    try {
      const meta = await this._fetchArcGisJson(serviceUrl, {}, this.config.velocity.apiKey);
      if (meta.objectIdField) {
        this.velocityMeta.objectIdField = meta.objectIdField;
      }
      const fieldNames = (meta.fields || []).map((f) => f.name);
      const tsCandidate = this.config.velocity.fields.timestamp.find((c) =>
        fieldNames.some((f) => f.toLowerCase() === c.toLowerCase())
      );
      if (tsCandidate) {
        this.velocityMeta.sortField = fieldNames.find(
          (f) => f.toLowerCase() === tsCandidate.toLowerCase()
        );
      }
    } catch (err) {
      console.warn("Velocity-Layer-Metadaten konnten nicht vorab gelesen werden:", err);
    } finally {
      this.velocityMeta.checked = true;
    }
  }

  /**
   * Workaround 1 (0 EUR): Optionale Live-Höhenanreicherung für reine 2D-Velocity-Layer.
   * Gecached für 15 Sekunden; schlägt lautlos auf defaultAltitudeKm zurück, falls offline.
   */
  async _fetchOptionalLiveAltitudeKm() {
    const now = Date.now();
    if (this.liveAltitudeCache.altitudeKm && now - this.liveAltitudeCache.fetchedAtMs < 15000) {
      return this.liveAltitudeCache.altitudeKm;
    }
    try {
      const res = await fetch(this.config.fallback.issApiUrl, { cache: "no-store" });
      if (!res.ok) return null;
      const iss = await res.json();
      const alt = parseAltitudeKm(iss.altitude);
      if (alt) {
        this.liveAltitudeCache = { altitudeKm: alt, fetchedAtMs: now };
        return alt;
      }
    } catch {
      // Optional enrichment: fallback silently to nominal altitude
    }
    return this.liveAltitudeCache.altitudeKm || null;
  }

  async _ensureCountryLayerMetadata(serviceUrl) {
    if (this.countryLayerMeta.checked) return;
    try {
      const meta = await this._fetchArcGisJson(serviceUrl, {}, this.config.velocity.apiKey);
      if (meta.objectIdField) {
        this.countryLayerMeta.objectIdField = meta.objectIdField;
      }
    } catch {
      // Fallback OBJECTID
    } finally {
      this.countryLayerMeta.checked = true;
    }
  }

  async _fetchFromVelocity() {
    const baseUrl = normalizeFeatureLayerUrl(this.config.velocity.issFeatureLayerUrl);
    await this._ensureVelocityMetadata(baseUrl);

    const orderField = this.velocityMeta.sortField || this.velocityMeta.objectIdField;
    const data = await this._fetchArcGisJson(
      `${baseUrl}/query`,
      {
        where: "1=1",
        outFields: "*",
        returnGeometry: "true",
        outSR: "4326",
        orderByFields: `${orderField} DESC`,
        resultRecordCount: String(Math.min(this.config.maxTrailPoints, 120))
      },
      this.config.velocity.apiKey
    );
    if (data.error) {
      if (data.error.code === 499 || data.error.code === 498) {
        throw new Error(
          "ArcGIS-Service verlangt ein Token (Code 499). Bitte Service auf „Öffentlich“ stellen oder Token im Velocity-Dialog eintragen."
        );
      }
      throw new Error(data.error.message || "ArcGIS Velocity Query Error");
    }
    if (!data.features || data.features.length === 0) {
      throw new Error("ArcGIS Velocity Feature Layer enthält aktuell noch keine Features.");
    }

    const fields = this.config.velocity.fields;
    const sampleFeat = data.features[0];
    const hasNativeAlt =
      parseAltitudeKm(sampleFeat?.geometry?.z) ||
      parseAltitudeKm(pickField(sampleFeat?.attributes, fields.altitudeKm));
    const { altitudeKm: liftedAltKm, elevationMeta } = await this._resolveLiftedAltitude(
      hasNativeAlt,
      "2D→3D"
    );

    // Features sind DESC sortiert -> chronologisch umkehren für Flugbahn
    const chronological = [...data.features].reverse();
    const parsedPoints = chronological
      .map((f) => {
        const attrs = f.attributes || {};
        const lon = f.geometry?.x ?? Number(pickField(attrs, fields.longitude));
        const lat = f.geometry?.y ?? Number(pickField(attrs, fields.latitude));
        const nativeAlt =
          parseAltitudeKm(f.geometry?.z) || parseAltitudeKm(pickField(attrs, fields.altitudeKm));
        const alt = nativeAlt || liftedAltKm;
        const ts = normalizeTimestamp(pickField(attrs, fields.timestamp));
        return { lat, lon, altitudeKm: alt, timestampMs: ts, attrs };
      })
      .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon));

    if (parsedPoints.length === 0) {
      throw new Error("Keine gültigen Koordinaten im Velocity-Service gefunden.");
    }

    const latest = parsedPoints[parsedPoints.length - 1];
    const prev = parsedPoints.length > 1 ? parsedPoints[parsedPoints.length - 2] : this.lastPosition;
    const { velocityKmh, headingDeg } = this._computeVelocityAndHeading(
      prev,
      latest.lat,
      latest.lon,
      latest.timestampMs,
      pickField(latest.attrs, fields.velocityKmh)
    );

    // Flugbahn zusammenführen (aus Layer + lokalem Verlauf, falls Layer "Keep latest" nutzt)
    if (parsedPoints.length > 1) {
      this.trail = parsedPoints.map((p) => ({
        lat: p.lat,
        lon: p.lon,
        altitudeKm: p.altitudeKm,
        timestampMs: p.timestampMs
      }));
    } else {
      this._appendTrailPoint(latest.lat, latest.lon, latest.altitudeKm, latest.timestampMs);
    }

    const rawCountryName = pickCountryNameField(latest.attrs, fields.countryName);
    const countryIso = pickCountryIsoField(latest.attrs, fields.countryIso);
    const continent = pickField(latest.attrs, fields.continent);
    const isOverLand = isLandCountryName(rawCountryName);

    // Landesgeometrie aus Velocity-Ausgabe 2 laden (falls konfiguriert & über Land)
    let countryRings = null;
    if (isOverLand) {
      if (this.config.velocity.countryPolygonLayerUrl?.trim()) {
        countryRings = await this._fetchVelocityCountryPolygon(rawCountryName);
      } else {
        // Falls Ausgabe 2 noch nicht eingetragen ist, Geometrie per Spatial Query ergänzen
        const resolved = await this.spatialJoin.queryWorldCountryAtPoint(latest.lat, latest.lon);
        countryRings = resolved?.rings || null;
      }
    }

    this.lastPosition = { lat: latest.lat, lon: latest.lon, timestampMs: latest.timestampMs };

    return {
      mode: "velocity",
      sourceLabel: "ArcGIS Velocity 2D → Client 3D",
      elevationMeta,
      lat: latest.lat,
      lon: latest.lon,
      altitudeKm: latest.altitudeKm,
      velocityKmh,
      footprintRadiusKm: computeVisibilityRadiusKm(latest.altitudeKm),
      headingDeg,
      visibility: estimateSatelliteVisibility(
        latest.lat,
        latest.lon,
        new Date(latest.timestampMs),
        latest.altitudeKm
      ),
      groundSolar: computeGroundSolarState(latest.lat, latest.lon, new Date(latest.timestampMs)),
      timestampMs: latest.timestampMs,
      country: isOverLand
        ? {
            name: localizeCountryNameDe(rawCountryName, countryIso),
            rawName: String(rawCountryName),
            iso: countryIso ? String(countryIso) : null,
            continent: continent ? localizeCountryNameDe(continent, null) : null,
            rings: countryRings,
            overOcean: false
          }
        : {
            name: null,
            iso: null,
            continent: null,
            rings: null,
            overOcean: true
          },
      trail: [...this.trail]
    };
  }

  async _fetchVelocityCountryPolygon(expectedCountryName) {
    const cacheKey = `vel:${expectedCountryName}`;
    if (this.cachedVelocityCountry.key === cacheKey && this.cachedVelocityCountry.rings) {
      return this.cachedVelocityCountry.rings;
    }

    const url = normalizeFeatureLayerUrl(this.config.velocity.countryPolygonLayerUrl);
    await this._ensureCountryLayerMetadata(url);

    try {
      const data = await this._fetchArcGisJson(
        `${url}/query`,
        {
          where: "1=1",
          outFields: "*",
          returnGeometry: "true",
          outSR: "4326",
          orderByFields: `${this.countryLayerMeta.objectIdField} DESC`,
          resultRecordCount: "1"
        },
        this.config.velocity.apiKey
      );
      const feat = data.features?.[0];
      const rings = feat?.geometry?.rings || null;
      if (rings) {
        this.cachedVelocityCountry = { key: cacheKey, rings };
      }
      return rings;
    } catch (err) {
      console.warn("Konnte Velocity-Länderpolygon nicht abrufen:", err);
      return null;
    }
  }

  /**
   * -------------------------------------------------------------------------
   * MODUS 2: LIVE-FALLBACK (HTTPS ISS API + ESRI WORLD COUNTRIES SPATIAL JOIN)
   * -------------------------------------------------------------------------
   */
  async _fetchFromLiveFallback() {
    const res = await fetch(this.config.fallback.issApiUrl, { cache: "no-store" });
    if (!res.ok) throw new Error(`ISS API HTTP ${res.status}`);
    const iss = await res.json();

    const lat = Number(iss.latitude);
    const lon = Number(iss.longitude);
    const altitudeKm = Number(iss.altitude) || NOMINAL_ALTITUDE_KM;
    const velocityKmh = Number(iss.velocity) || NOMINAL_VELOCITY_KMH;
    const timestampMs = normalizeTimestamp(iss.timestamp);
    // wheretheiss.at liefert footprint als Durchmesser in km -> Radius = /2
    const footprintRadiusKm =
      Number(iss.footprint) > 0 ? Number(iss.footprint) / 2 : computeVisibilityRadiusKm(altitudeKm);
    const visibility =
      iss.visibility || estimateSatelliteVisibility(lat, lon, new Date(timestampMs), altitudeKm);

    const headingDeg =
      this.lastPosition && (this.lastPosition.lat !== lat || this.lastPosition.lon !== lon)
        ? computeBearingDeg(this.lastPosition.lat, this.lastPosition.lon, lat, lon)
        : 65;

    this._appendTrailPoint(lat, lon, altitudeKm, timestampMs);
    this.lastPosition = { lat, lon, timestampMs };

    // Spatial Join (Punkt-in-Polygon Intersects) gegen Esri World Countries Generalized
    const country = await this.spatialJoin.queryWorldCountryAtPoint(lat, lon);

    return {
      mode: "fallback",
      sourceLabel: "Live-Fallback (HTTPS ISS + Esri World Countries)",
      elevationMeta: {
        source: "live-altitude-enrichment",
        label: "2D→3D Lifting (Live-Höhe)"
      },
      lat,
      lon,
      altitudeKm,
      velocityKmh,
      footprintRadiusKm,
      headingDeg,
      visibility,
      groundSolar: computeGroundSolarState(lat, lon, new Date(timestampMs)),
      timestampMs,
      country,
      trail: [...this.trail]
    };
  }

  /**
   * -------------------------------------------------------------------------
   * MODUS 3: OFFLINE-KEPLER-SIMULATION (51,6° Bahnneigung, 92,9 Min. Periode)
   * -------------------------------------------------------------------------
   */
  async _fetchSimulated() {
    const now = Date.now();
    const elapsedSec = (now - this.simStartMs) / 1000;
    const orbitalPeriodSec = 92.9 * 60;
    const inclinationRad = (51.64 * Math.PI) / 180;
    // Start über Mitteleuropa (nahe Würzburg/Deutschland) für ansprechende Demo
    const phase0 = 1.05;
    const lon0 = -15;
    const theta = phase0 + (2 * Math.PI * elapsedSec) / orbitalPeriodSec;
    const earthRotDeg = (360 * elapsedSec) / 86164;

    const lat = (Math.asin(Math.sin(inclinationRad) * Math.sin(theta)) * 180) / Math.PI;
    const orbitLonDeg =
      (Math.atan2(Math.cos(inclinationRad) * Math.sin(theta), Math.cos(theta)) * 180) / Math.PI;
    let lon = ((lon0 + orbitLonDeg - earthRotDeg + 540) % 360) - 180;

    const altitudeKm = 419.5 + 3.5 * Math.sin(theta * 2);
    const velocityKmh = 27580;

    const headingDeg =
      this.lastPosition && (this.lastPosition.lat !== lat || this.lastPosition.lon !== lon)
        ? computeBearingDeg(this.lastPosition.lat, this.lastPosition.lon, lat, lon)
        : 60;

    this._appendTrailPoint(lat, lon, altitudeKm, now);
    this.lastPosition = { lat, lon, timestampMs: now };

    // Falls Internet doch erreichbar, Land auflösen; sonst sauber über Ozean/Simulation
    const country = await this.spatialJoin.queryWorldCountryAtPoint(lat, lon);

    return {
      mode: "simulated",
      sourceLabel: "Orbit-Simulation (51,6° Inclination)",
      elevationMeta: {
        source: "nominal-lifting",
        label: "2D→3D Lifting (Simulierte Höhe)"
      },
      lat,
      lon,
      altitudeKm,
      velocityKmh,
      footprintRadiusKm: computeVisibilityRadiusKm(altitudeKm),
      headingDeg,
      visibility: estimateSatelliteVisibility(lat, lon, new Date(now), altitudeKm),
      groundSolar: computeGroundSolarState(lat, lon, new Date(now)),
      timestampMs: now,
      country,
      trail: [...this.trail]
    };
  }

  resolveLocationName(lat, lon) {
    return this.spatialJoin.resolveLocationName(lat, lon);
  }

  findNextCountryAlongTrack(futurePoints, currentCountryName = null) {
    return this.spatialJoin.findNextCountryAlongTrack(futurePoints, currentCountryName);
  }

  _appendTrailPoint(lat, lon, altitudeKm, timestampMs) {
    const prev = this.trail[this.trail.length - 1];
    if (prev && prev.lat === lat && prev.lon === lon && prev.timestampMs === timestampMs) {
      return;
    }
    this.trail.push({ lat, lon, altitudeKm, timestampMs });
    if (this.trail.length > this.config.maxTrailPoints) {
      this.trail.shift();
    }
  }
}
