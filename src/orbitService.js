/**
 * OrbitService – Exakte SGP4-Bahnberechnung mit live NORAD-TLE & satellite.js (0 EUR)
 *
 * Aufgaben:
 * 1. Berechnung der vergangenen ISS-Flugbahn VOR Seitenaufruf (ca. 92 Min. = 1 Umlauf)
 *    für die gestrichelte Verlaufs-Linie.
 * 2. Berechnung optisch sichtbarer ISS-Überflüge ("von wann bis wann sichtbar")
 *    für jeden per Klick gewählten Standort auf der Erde:
 *      - Elevation >= 10° über dem Horizont
 *      - ISS im Sonnenlicht (nicht im zylindrischen Erdschatten)
 *      - Beobachtungsort in Dämmerung/Nacht (Sonnenhöhe <= -6°)
 */

const EARTH_RADIUS_KM = 6371;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const ISS_INCLINATION_DEG = 51.64;
const ISS_ORBITAL_PERIOD_SEC = 92.9 * 60; // ~5574 s
const EARTH_SIDEREAL_DAY_SEC = 86164.1;

function wrapLon180(lonDeg) {
  return ((((lonDeg + 180) % 360) + 360) % 360) - 180;
}

/**
 * Berechnet eine physikalisch exakte ISS-Flugbahn (vergangen oder zukünftig)
 * ausschließlich aus einer gemessenen Position (z. B. aus ArcGIS Velocity) und
 * deren Flugrichtung (aufsteigend = nach Norden, absteigend = nach Süden).
 *
 * Vorteil: Da exakt am Velocity-Punkt (dt = 0) verankert, gibt es KEINEN Versatz
 * zwischen dem ISS-Marker aus Velocity und den Enden der Flugbahn-Linien –
 * selbst wenn Velocity mehrere Sekunden hinterherhängt!
 */
export function propagateOrbitFromAnchor(
  anchorPoint,
  isAscending,
  { startOffsetMin = 0, endOffsetMin = 93, stepSec = 40 } = {}
) {
  if (!anchorPoint || !Number.isFinite(anchorPoint.lat) || !Number.isFinite(anchorPoint.lon)) {
    return [];
  }

  const lat0 = anchorPoint.lat;
  const lon0 = anchorPoint.lon;
  const alt0 = Number(anchorPoint.altitudeKm) || 420;
  const t0Ms = anchorPoint.timestampMs || Date.now();

  // Effektive Inklination leicht über |lat0| halten, damit arcsin am Scheitelpunkt nie NaN wird
  const incDeg = Math.max(ISS_INCLINATION_DEG, Math.abs(lat0) + 0.02);
  const incRad = incDeg * DEG_TO_RAD;
  const sinInc = Math.sin(incRad);
  const cosInc = Math.cos(incRad);

  const ratio = Math.max(-1, Math.min(1, Math.sin(lat0 * DEG_TO_RAD) / sinInc));
  const uAsc = Math.asin(ratio); // [-pi/2, +pi/2]
  const u0 = isAscending ? uAsc : Math.PI - uAsc;

  // Längengrad-Beitrag der Bahn am Ankerpunkt
  const dLon0Deg = Math.atan2(cosInc * Math.sin(u0), Math.cos(u0)) * RAD_TO_DEG;
  const omega0Deg = lon0 - dLon0Deg;

  const omegaOrbRadPerSec = (2 * Math.PI) / ISS_ORBITAL_PERIOD_SEC;
  const earthRotDegPerSec = 360 / EARTH_SIDEREAL_DAY_SEC;

  const startSec = startOffsetMin * 60;
  const endSec = endOffsetMin * 60;
  const points = [];

  const evalAt = (dtSec) => {
    if (dtSec === 0) {
      return { lat: lat0, lon: lon0, altitudeKm: alt0, timestampMs: t0Ms };
    }
    const u = u0 + omegaOrbRadPerSec * dtSec;
    const lat = Math.asin(Math.max(-1, Math.min(1, sinInc * Math.sin(u)))) * RAD_TO_DEG;
    const dLonDeg = Math.atan2(cosInc * Math.sin(u), Math.cos(u)) * RAD_TO_DEG;
    const lon = wrapLon180(omega0Deg + dLonDeg - earthRotDegPerSec * dtSec);
    return {
      lat,
      lon,
      altitudeKm: alt0,
      timestampMs: t0Ms + dtSec * 1000
    };
  };

  for (let dt = startSec; dt < endSec; dt += stepSec) {
    points.push(evalAt(dt));
  }
  points.push(evalAt(endSec));

  return points;
}

/**
 * Berechnet exakte 3D-Schrägdistanz (Slant Range in km) und Höhenwinkel (°)
 * von einem Bodenstandort (obsLat, obsLon) zur ISS auf Flughöhe issAltKm.
 */
export function computeSlantRangeAndElevation(obsLat, obsLon, issLat, issLon, issAltKm = 420) {
  const phiO = obsLat * DEG_TO_RAD;
  const lamO = obsLon * DEG_TO_RAD;
  const phiS = issLat * DEG_TO_RAD;
  const lamS = issLon * DEG_TO_RAD;

  const rO = EARTH_RADIUS_KM;
  const rS = EARTH_RADIUS_KM + (Number(issAltKm) || 420);

  // Kartesische ECF-Vektoren (km)
  const ox = rO * Math.cos(phiO) * Math.cos(lamO);
  const oy = rO * Math.cos(phiO) * Math.sin(lamO);
  const oz = rO * Math.sin(phiO);

  const sx = rS * Math.cos(phiS) * Math.cos(lamS);
  const sy = rS * Math.cos(phiS) * Math.sin(lamS);
  const sz = rS * Math.sin(phiS);

  const dx = sx - ox;
  const dy = sy - oy;
  const dz = sz - oz;
  const slantRangeKm = Math.sqrt(dx * dx + dy * dy + dz * dz);

  // Lokaler Zenit-Einheitsvektor am Beobachter
  const ux = Math.cos(phiO) * Math.cos(lamO);
  const uy = Math.cos(phiO) * Math.sin(lamO);
  const uz = Math.sin(phiO);

  const dotUp = (dx * ux + dy * uy + dz * uz) / Math.max(1e-6, slantRangeKm);
  const elevationDeg = Math.asin(Math.max(-1, Math.min(1, dotUp))) * RAD_TO_DEG;

  return { slantRangeKm, elevationDeg };
}

/**
 * Zentrale Sonnen-Ephemeriden-Berechnung (ekliptikale Länge & Schiefe der Ekliptik)
 * als einheitliche Basis für Subsolar-Punkt, Terminator, Boden-Beleuchtung und ECI-Vektor.
 */
function computeSolarEcliptic(date = new Date()) {
  const jd = date.getTime() / 86400000 + 2440587.5;
  const n = jd - 2451545.0;
  const meanLonDeg = (280.46 + 0.9856474 * n) % 360;
  const meanAnomRad = ((357.528 + 0.9856003 * n) % 360) * DEG_TO_RAD;
  const eclipticLonRad =
    (meanLonDeg + 1.915 * Math.sin(meanAnomRad) + 0.02 * Math.sin(2 * meanAnomRad)) * DEG_TO_RAD;
  const obliquityRad = (23.439 - 0.0000004 * n) * DEG_TO_RAD;
  return { eclipticLonRad, obliquityRad };
}

/**
 * Berechnet den exakten subsolaren Punkt (Sonnen-Deklination & Längengrad) für ein Datum.
 * Wird einheitlich für den 2D-Tag-/Nacht-Terminator UND den Tag-/Nacht-Abgleich der ISS genutzt.
 */
function computeSubsolarPoint(date = new Date()) {
  const { eclipticLonRad, obliquityRad } = computeSolarEcliptic(date);

  const sinDecl = Math.sin(obliquityRad) * Math.sin(eclipticLonRad);
  const declRad = Math.asin(Math.max(-1, Math.min(1, sinDecl)));
  const utcHours =
    date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
  const subsolarLonDeg = wrapLon180((12 - utcHours) * 15);

  return {
    declRad,
    subsolarLon: subsolarLonDeg
  };
}

/**
 * Prüft auf Basis derselben Sonnen-Ephemeriden, ob die ISS auf ihrer Flughöhe
 * direkt von der Sonne angestrahlt wird oder im Erdschatten liegt.
 */
export function estimateSatelliteVisibility(lat, lon, date = new Date(), altitudeKm = 420) {
  const { declRad, subsolarLon } = computeSubsolarPoint(date);
  const latRad = lat * DEG_TO_RAD;
  const dLonRad = (lon - subsolarLon) * DEG_TO_RAD;
  const cosAngle =
    Math.sin(latRad) * Math.sin(declRad) +
    Math.cos(latRad) * Math.cos(declRad) * Math.cos(dLonRad);
  const horizonDipRad = -Math.acos(EARTH_RADIUS_KM / (EARTH_RADIUS_KM + Math.max(100, altitudeKm)));
  return cosAngle > Math.sin(horizonDipRad) ? "daylight" : "eclipsed";
}

const TWILIGHT_GRADIENT_HALF_WIDTH_DEG = 9;

/**
 * Gleicht beliebige Erdoberflächen-Koordinaten (lat, lon) exakt mit dem
 * Tag-/Nacht-Gradienten (±9° Sonnenhöhe um 0°) ab:
 * - > +9°       -> "day" (Tagseite)
 * - -9° .. +9°  -> "twilight" (Dämmerungszone – exakt der visuelle Gradientenbereich)
 * - < -9°       -> "night" (Nachtseite)
 */
export function computeGroundSolarState(lat, lon, date = new Date()) {
  const { declRad, subsolarLon } = computeSubsolarPoint(date);
  const latRad = lat * DEG_TO_RAD;
  const dLonRad = (lon - subsolarLon) * DEG_TO_RAD;
  const sinElev =
    Math.sin(latRad) * Math.sin(declRad) +
    Math.cos(latRad) * Math.cos(declRad) * Math.cos(dLonRad);
  const sunElevDeg = Math.asin(Math.max(-1, Math.min(1, sinElev))) * RAD_TO_DEG;

  let phase = "day";
  if (sunElevDeg < -TWILIGHT_GRADIENT_HALF_WIDTH_DEG) phase = "night";
  else if (sunElevDeg <= TWILIGHT_GRADIENT_HALF_WIDTH_DEG) phase = "twilight";

  return { sunElevDeg, phase };
}

/**
 * Berechnet für eine feste Sonnenhöhe (elevDeg) das geschlossene Nacht-Polygon
 * (alle Punkte mit Sonnenhöhe <= elevDeg) in WGS 84 via exakter sphärischer Trigonometrie.
 */
function buildSolarElevationNightRing(safeDeclRad, subsolarLon, elevDeg, darkPoleLat) {
  const s = safeDeclRad >= 0 ? 1 : -1;
  const aPos = s * Math.sin(safeDeclRad); // stets > 0
  const cosDecl = Math.cos(safeDeclRad);
  const cSigned = s * Math.sin(elevDeg * DEG_TO_RAD);

  const contour = [];
  for (let lon = -180; lon <= 180; lon += 2) {
    const dLonRad = (lon - subsolarLon) * DEG_TO_RAD;
    const bSigned = s * cosDecl * Math.cos(dLonRad);
    const r = Math.hypot(aPos, bSigned);
    const ratio = r > 1e-9 ? Math.max(-1, Math.min(1, cSigned / r)) : 0;
    const gamma = Math.atan2(bSigned, aPos);
    const latRad = Math.asin(ratio) - gamma;
    const latDeg = Math.max(-85, Math.min(85, latRad * RAD_TO_DEG));
    contour.push([lon, latDeg]);
  }

  return [
    ...contour,
    [180, darkPoleLat],
    [-180, darkPoleLat],
    contour[0]
  ];
}

/**
 * Berechnet einen weichen, symmetrischen Tag-/Nacht-Gradienten für die 2D-Karte
 * ohne harte Terminator-Linie. Die Mitte des Gradienten (50 % Deckkraft) liegt
 * exakt auf der 0°-Sonnenhöhen-Kontur (ehemalige Terminator-Linie).
 */
export function computeNightTerminator(
  date = new Date(),
  { halfWidthDeg = TWILIGHT_GRADIENT_HALF_WIDTH_DEG, steps = 24, maxAlpha = 0.56 } = {}
) {
  const { declRad, subsolarLon } = computeSubsolarPoint(date);

  // Nahe Tagundnachtgleiche minimal stabilisieren, damit sin(decl) nicht 0 wird
  const safeDeclRad =
    Math.abs(declRad) < 0.002 ? (declRad >= 0 ? 0.002 : -0.002) : declRad;

  // Wenn Sonne auf Südhalbkugel (decl < 0), liegt der Nordpol im Dunkeln (+85°)
  const darkPoleLat = safeDeclRad < 0 ? 85 : -85;

  const gradientBands = [];
  let prevCumulativeAlpha = 0;

  // Von +halfWidthDeg (Tagseite, 0 % Schatten) symmetrisch über 0° (50 % Schatten)
  // bis -halfWidthDeg (volle Nachtseite, maxAlpha) mit Smoothstep-Kurve aufbauen
  for (let i = 1; i <= steps; i++) {
    const t = i / steps; // (0..1], exakt t = 0.5 bei elevDeg = 0°
    const elevDeg = halfWidthDeg * (1 - 2 * t);
    const smoothT = t * t * (3 - 2 * t); // Smoothstep: exakt 0.5 bei t = 0.5 (0°!)
    const targetCumulativeAlpha = maxAlpha * smoothT;

    // Exakte Schicht-Deckkraft für korrektes Alpha-Compositing übereinanderliegender Polygone
    const layerAlpha =
      (targetCumulativeAlpha - prevCumulativeAlpha) / Math.max(1e-6, 1 - prevCumulativeAlpha);
    prevCumulativeAlpha = targetCumulativeAlpha;

    if (layerAlpha > 0.001) {
      gradientBands.push({
        alpha: layerAlpha,
        rings: [buildSolarElevationNightRing(safeDeclRad, subsolarLon, elevDeg, darkPoleLat)]
      });
    }
  }

  return { gradientBands };
}

/**
 * Konvertiert Azimut (0°=N, 90°=O, 180°=S, 270°=W) in deutsche 8er-/16er-Kompassrichtung.
 */
function azimuthToCompassDe(azDeg) {
  const dirs = ["N", "NNO", "NO", "ONO", "O", "OSO", "SO", "SSO", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
  const idx = Math.round((((azDeg % 360) + 360) % 360) / 22.5) % 16;
  return dirs[idx];
}

/**
 * Berechnet den Einheitsvektor zur Sonne im ECI-Koordinatensystem für ein JS-Date.
 */
function getSunUnitVectorEci(date) {
  const { eclipticLonRad, obliquityRad } = computeSolarEcliptic(date);
  return {
    x: Math.cos(eclipticLonRad),
    y: Math.cos(obliquityRad) * Math.sin(eclipticLonRad),
    z: Math.sin(obliquityRad) * Math.sin(eclipticLonRad)
  };
}

/**
 * Prüft im ECI-System, ob die ISS von der Sonne angestrahlt wird (außerhalb des Erdschattens).
 */
function isSatelliteSunlit(posEciKm, sunUnitEci) {
  const dot =
    posEciKm.x * sunUnitEci.x +
    posEciKm.y * sunUnitEci.y +
    posEciKm.z * sunUnitEci.z;
  if (dot > 0) return true; // Auf der Tagseite der Erde -> immer beleuchtet
  const rSq = posEciKm.x ** 2 + posEciKm.y ** 2 + posEciKm.z ** 2;
  const perpDistSq = rSq - dot * dot;
  return perpDistSq > EARTH_RADIUS_KM * EARTH_RADIUS_KM;
}

/**
 * Berechnet die Sonnenhöhe (Grad über Horizont) am Beobachtungsstandort.
 */
function getObserverSunElevationDeg(sunUnitEci, gmst, obsLatRad, obsLonRad) {
  const cosG = Math.cos(gmst);
  const sinG = Math.sin(gmst);
  // ECI -> ECF Rotation um Z-Achse
  const sx = sunUnitEci.x * cosG + sunUnitEci.y * sinG;
  const sy = -sunUnitEci.x * sinG + sunUnitEci.y * cosG;
  const sz = sunUnitEci.z;

  // Lokaler Zenit-Einheitsvektor am Beobachter
  const ux = Math.cos(obsLatRad) * Math.cos(obsLonRad);
  const uy = Math.cos(obsLatRad) * Math.sin(obsLonRad);
  const uz = Math.sin(obsLatRad);

  const sinElev = Math.max(-1, Math.min(1, sx * ux + sy * uy + sz * uz));
  return Math.asin(sinElev) * RAD_TO_DEG;
}

export class OrbitService {
  constructor(config) {
    this.config = config;
    this.satrec = null;
    this.ready = false;
    this._initPromise = null;
  }

  async init() {
    if (this.ready && this.satrec) return true;
    if (this._initPromise) return this._initPromise;
    this._initPromise = this._loadTleWithFallbacks().finally(() => {
      this._initPromise = null;
    });
    return this._initPromise;
  }

  async _loadTleWithFallbacks() {
    if (typeof window.satellite === "undefined") {
      console.warn("satellite.js CDN nicht verfügbar – SGP4-Funktionen eingeschränkt.");
      return false;
    }

    const primaryUrl =
      this.config.fallback?.tleApiUrl || "https://api.wheretheiss.at/v1/satellites/25544/tles";
    const celestrakUrl = "https://celestrak.org/NORAD/elements/gp.php?CATNR=25544&FORMAT=TLE";

    // Versuch 1: wheretheiss.at JSON TLE (mit einmaligem kurzem Retry bei HTTP 429)
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetch(primaryUrl, { cache: "no-store" });
        if (res.status === 429 && attempt === 0) {
          await new Promise((r) => setTimeout(r, 1100));
          continue;
        }
        if (!res.ok) throw new Error(`TLE HTTP ${res.status}`);
        const data = await res.json();
        if (data.line1 && data.line2) {
          this.satrec = window.satellite.twoline2satrec(data.line1.trim(), data.line2.trim());
          this.ready = Boolean(this.satrec && !this.satrec.error);
          if (this.ready) return true;
        }
      } catch (err) {
        if (attempt === 1) {
          console.warn("Primäre TLE-Quelle (wheretheiss.at) fehlgeschlagen:", err);
        }
      }
    }

    // Versuch 2 (Backup): Offizieller CelesTrak NORAD TLE-Endpunkt
    try {
      const res = await fetch(celestrakUrl, { cache: "no-store" });
      if (!res.ok) throw new Error(`CelesTrak HTTP ${res.status}`);
      const text = await res.text();
      const lines = text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      const l1 = lines.find((l) => l.startsWith("1 25544"));
      const l2 = lines.find((l) => l.startsWith("2 25544"));
      if (l1 && l2) {
        this.satrec = window.satellite.twoline2satrec(l1, l2);
        this.ready = Boolean(this.satrec && !this.satrec.error);
        if (this.ready) return true;
      }
    } catch (err) {
      console.warn("Backup TLE-Quelle (CelesTrak) fehlgeschlagen:", err);
    }

    this.ready = false;
    return false;
  }

  /**
   * Berechnet die geodätische ISS-Position für einen beliebigen Zeitpunkt.
   */
  propagateGeodetic(timestampMs) {
    if (!this.ready || !this.satrec) return null;
    const sat = window.satellite;
    const date = new Date(timestampMs);
    const pv = sat.propagate(this.satrec, date);
    if (!pv || !pv.position) return null;

    const gmst = sat.gstime(date);
    const gd = sat.eciToGeodetic(pv.position, gmst);
    const lat = sat.degreesLat(gd.latitude);
    const lon = sat.degreesLong(gd.longitude);
    const altitudeKm = gd.height;

    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    return { lat, lon, altitudeKm, timestampMs };
  }

  /**
   * Evaluiert Beobachtungsgeometrie & Sichtbarkeit zu einem exakten Zeitpunkt.
   */
  _evaluateAt(timestampMs, observerGd) {
    const sat = window.satellite;
    const date = new Date(timestampMs);
    const pv = sat.propagate(this.satrec, date);
    if (!pv || !pv.position) return null;

    const gmst = sat.gstime(date);
    const posEcf = sat.eciToEcf(pv.position, gmst);
    const look = sat.ecfToLookAngles(observerGd, posEcf);

    const elevDeg = look.elevation * RAD_TO_DEG;
    const azDeg = ((look.azimuth * RAD_TO_DEG) + 360) % 360;
    const rangeKm = look.rangeSat;

    const sunVec = getSunUnitVectorEci(date);
    const issSunlit = isSatelliteSunlit(pv.position, sunVec);
    const sunElevDeg = getObserverSunElevationDeg(
      sunVec,
      gmst,
      observerGd.latitude,
      observerGd.longitude
    );

    const skyDarkEnough = sunElevDeg <= -6;
    const opticallyVisible = elevDeg >= 10 && issSunlit && skyDarkEnough;

    return {
      timestampMs,
      elevDeg,
      azDeg,
      rangeKm,
      issSunlit,
      sunElevDeg,
      skyDarkEnough,
      opticallyVisible
    };
  }

  /**
   * Berechnet für einen gewählten Standort (lat, lon) alle optisch sichtbaren
   * ISS-Überflüge der nächsten `days` Tage ("von wann bis wann sichtbar").
   */
  predictPasses(obsLat, obsLon, { days = 5, minElevationDeg = 10, maxResults = 6 } = {}) {
    if (!this.ready || !this.satrec) {
      return {
        ok: false,
        error: "TLE-Bahndaten konnten noch nicht geladen werden.",
        visiblePasses: [],
        geometricPasses: []
      };
    }

    const observerGd = {
      latitude: obsLat * DEG_TO_RAD,
      longitude: obsLon * DEG_TO_RAD,
      height: 0.25 // 250 m Standardhöhe (km)
    };

    const startMs = Date.now();
    const endMs = startMs + days * 24 * 3600 * 1000;
    const coarseStepMs = 20 * 1000; // 20 s Grobraster
    const fineStepMs = 2 * 1000;    // 2 s Feinauflösung innerhalb eines Überflugs

    const visiblePasses = [];
    const geometricPasses = [];

    let inAboveHorizon = false;
    let windowStartMs = null;

    for (let t = startMs; t <= endMs; t += coarseStepMs) {
      const sample = this._evaluateAt(t, observerGd);
      if (!sample) continue;

      if (sample.elevDeg >= minElevationDeg && !inAboveHorizon) {
        inAboveHorizon = true;
        windowStartMs = Math.max(startMs, t - coarseStepMs);
      } else if (sample.elevDeg < minElevationDeg && inAboveHorizon) {
        inAboveHorizon = false;
        const windowEndMs = t;
        this._refineAndClassifyPass(
          windowStartMs,
          windowEndMs,
          fineStepMs,
          minElevationDeg,
          observerGd,
          visiblePasses,
          geometricPasses
        );
        if (visiblePasses.length >= maxResults && geometricPasses.length >= 3) {
          break;
        }
      }
    }

    // Falls am Scan-Ende noch ein aktiver Überflug läuft
    if (inAboveHorizon && windowStartMs !== null) {
      this._refineAndClassifyPass(
        windowStartMs,
        endMs,
        fineStepMs,
        minElevationDeg,
        observerGd,
        visiblePasses,
        geometricPasses
      );
    }

    return {
      ok: true,
      daysScanned: days,
      visiblePasses: visiblePasses.slice(0, maxResults),
      geometricPasses: geometricPasses.slice(0, 3)
    };
  }

  _refineAndClassifyPass(
    windowStartMs,
    windowEndMs,
    fineStepMs,
    minElevationDeg,
    observerGd,
    visiblePasses,
    geometricPasses
  ) {
    let geoStart = null;
    let geoEnd = null;
    let geoPeak = null;

    let visStart = null;
    let visEnd = null;
    let visPeak = null;

    let hadDaylight = false;
    let hadEclipse = false;

    for (let t = windowStartMs; t <= windowEndMs; t += fineStepMs) {
      const ev = this._evaluateAt(t, observerGd);
      if (!ev || ev.elevDeg < minElevationDeg) continue;

      if (!geoStart) geoStart = ev;
      geoEnd = ev;
      if (!geoPeak || ev.elevDeg > geoPeak.elevDeg) geoPeak = ev;

      if (!ev.skyDarkEnough) hadDaylight = true;
      if (!ev.issSunlit) hadEclipse = true;

      if (ev.opticallyVisible) {
        if (!visStart) visStart = ev;
        visEnd = ev;
        if (!visPeak || ev.elevDeg > visPeak.elevDeg) visPeak = ev;
      }
    }

    if (visStart && visEnd && visPeak) {
      const durationSec = Math.max(1, Math.round((visEnd.timestampMs - visStart.timestampMs) / 1000));
      // Nur Überflüge mit mindestens 20 s echter Sichtbarkeit aufnehmen
      if (durationSec >= 20) {
        const maxEl = Math.round(visPeak.elevDeg);
        visiblePasses.push({
          startMs: visStart.timestampMs,
          endMs: visEnd.timestampMs,
          durationSec,
          maxElevDeg: maxEl,
          startDir: azimuthToCompassDe(visStart.azDeg),
          maxDir: azimuthToCompassDe(visPeak.azDeg),
          endDir: azimuthToCompassDe(visEnd.azDeg),
          quality: maxEl >= 40 ? "Sehr gut" : maxEl >= 20 ? "Gut" : "Niedrig"
        });
      }
    } else if (geoStart && geoEnd && geoPeak && geometricPasses.length < 3) {
      const durationSec = Math.max(1, Math.round((geoEnd.timestampMs - geoStart.timestampMs) / 1000));
      let reason = "Nicht sichtbar";
      if (hadDaylight && !hadEclipse) reason = "Tageslicht am Standort";
      else if (hadEclipse && !hadDaylight) reason = "ISS im Erdschatten";
      else if (hadDaylight && hadEclipse) reason = "Tageslicht / Erdschatten";

      geometricPasses.push({
        startMs: geoStart.timestampMs,
        endMs: geoEnd.timestampMs,
        durationSec,
        maxElevDeg: Math.round(geoPeak.elevDeg),
        startDir: azimuthToCompassDe(geoStart.azDeg),
        endDir: azimuthToCompassDe(geoEnd.azDeg),
        reason
      });
    }
  }
}
