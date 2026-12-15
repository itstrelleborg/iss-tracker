/**
 * SpatialJoinService – Kapselt räumliche Esri-World-Countries-Abfragen (Punkt-in-Polygon,
 * Standortnamen-Auflösung und 50-Min.-Polyline-Intersect mit lokalem Ray-Casting für „Als Nächstes“)
 * sowie die generische Attribut-Felderkennung für ArcGIS Velocity.
 */

import { localizeCountryNameDe } from "./countryNamesDe.js";
import { splitTrackAtAntimeridian } from "./geoUtils.js";

/**
 * Hilfsfunktion: Liest den ersten vorhandenen, nicht-leeren Wert aus einer Liste von Feldnamen.
 */
export function pickField(attributes, candidateNames) {
  if (!attributes) return null;
  for (const name of candidateNames) {
    if (name in attributes && attributes[name] !== null && attributes[name] !== undefined && attributes[name] !== "") {
      return attributes[name];
    }
  }
  const lowerMap = new Map(Object.entries(attributes).map(([k, v]) => [k.toLowerCase(), v]));
  for (const name of candidateNames) {
    const val = lowerMap.get(name.toLowerCase());
    if (val !== null && val !== undefined && val !== "") {
      return val;
    }
  }
  return null;
}

/**
 * Intelligente Suche nach dem Landesnamen-Feld (inkl. Velocity-Join-Präfixe/-Suffixe).
 */
export function pickCountryNameField(attributes, candidateNames) {
  const direct = pickField(attributes, candidateNames);
  if (direct && typeof direct === "string" && direct.trim()) return direct.trim();

  if (!attributes) return null;
  const priorityPattern = /(country|cntry|land|staat|sovereign|admin|name_de|name_en|name_long|formal_en|brk_name|(^|_)name(_\d+)?$)/i;
  const excludePattern = /(objectid|globalid|track|message|shape|area|length|len|iso|code|fid|id$|url|source|layer|service|date|time|lat|lon|alt|vel|speed|iss|aff|region|continent)/i;

  for (const [key, val] of Object.entries(attributes)) {
    if (typeof val !== "string") continue;
    const trimmed = val.trim();
    if (!trimmed || trimmed.length < 2 || trimmed.length > 80) continue;
    if (/^(success|ok|iss|true|false|null|none|n\/a|\d+([.,]\d+)?)$/i.test(trimmed)) continue;
    if (excludePattern.test(key)) continue;
    if (priorityPattern.test(key)) {
      return trimmed;
    }
  }
  return null;
}

/**
 * Intelligente Suche nach einem 2-stelligen ISO-Ländercode (auch mit Velocity-Join-Präfixen).
 */
export function pickCountryIsoField(attributes, candidateNames) {
  const direct = pickField(attributes, candidateNames);
  if (direct && typeof direct === "string" && /^[A-Za-z]{2,3}$/.test(direct.trim())) {
    return direct.trim().toUpperCase();
  }
  if (!attributes) return null;
  for (const [key, val] of Object.entries(attributes)) {
    if (typeof val !== "string") continue;
    if (/(iso|cc|a2)/i.test(key) && /^[A-Za-z]{2}$/.test(val.trim())) {
      return val.trim().toUpperCase();
    }
  }
  return null;
}

/**
 * Schneller lokaler Punkt-in-Polygon-Test (Ray-Casting) gegen Esri-Polygon-Ringe (WGS 84).
 */
function pointInRing(lon, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect =
      yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function pointInPolygonRings(lon, lat, rings) {
  if (!Array.isArray(rings) || rings.length === 0) return false;
  let parity = false;
  for (const ring of rings) {
    if (Array.isArray(ring) && ring.length >= 3 && pointInRing(lon, lat, ring)) {
      parity = !parity;
    }
  }
  return parity;
}

export class SpatialJoinService {
  constructor(config) {
    this.config = config;
    this.cachedCountry = { key: null, name: null, iso: null, continent: null, rings: null };
  }

  updateConfig(newConfig) {
    this.config = newConfig;
    this.resetCache();
  }

  resetCache() {
    this.cachedCountry = { key: null, name: null, iso: null, continent: null, rings: null };
  }

  async _queryPointFeature(lat, lon) {
    const baseUrl = this.config.fallback.worldCountriesFeatureUrl.replace(/\/$/, "");
    const geomParam = JSON.stringify({
      x: lon,
      y: lat,
      spatialReference: { wkid: 4326 }
    });
    const params = new URLSearchParams({
      geometry: geomParam,
      geometryType: "esriGeometryPoint",
      inSR: "4326",
      spatialRel: "esriSpatialRelIntersects",
      outFields: "*",
      returnGeometry: "false",
      f: "json"
    });
    const res = await fetch(`${baseUrl}/query?${params.toString()}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`World Countries HTTP ${res.status}`);
    const checkData = await res.json();
    if (checkData.error) {
      throw new Error(checkData.error.message || "World Countries Query Error");
    }
    return { baseUrl, geomParam, checkData, feat: checkData.features?.[0] || null };
  }

  /**
   * Ermittelt Land (Name, ISO, Zugehörigkeit) + exakte Polygon-Ringe für eine Position (gecached).
   */
  async queryWorldCountryAtPoint(lat, lon) {
    try {
      const { baseUrl, geomParam, checkData, feat } = await this._queryPointFeature(lat, lon);
      if (!feat) {
        return { name: null, iso: null, continent: null, rings: null, overOcean: true };
      }

      const attrs = feat.attributes || {};
      const oidField = checkData.objectIdFieldName || "FID";
      const oid = attrs[oidField] ?? attrs.FID ?? attrs.OBJECTID ?? attrs.ObjectId;
      const rawName =
        pickField(attrs, ["COUNTRY", "NAME", "CNTRY_NAME", "NAME_LONG"]) || "Unbekanntes Gebiet";
      const iso = pickField(attrs, ["ISO", "ISO_CC", "AFF_ISO", "ISO_A2"]);
      const affIso = pickField(attrs, ["AFF_ISO"]);
      const name = localizeCountryNameDe(rawName, iso);
      const rawAff = pickField(attrs, ["COUNTRYAFF", "CONTINENT", "REGION"]);
      const localizedAff = rawAff ? localizeCountryNameDe(rawAff, affIso) : null;
      const affiliation = localizedAff && localizedAff !== name ? localizedAff : null;

      const cacheKey = `esri:${oid ?? name}`;

      if (this.cachedCountry.key === cacheKey && this.cachedCountry.rings) {
        return {
          name: this.cachedCountry.name,
          iso: this.cachedCountry.iso,
          continent: this.cachedCountry.continent,
          rings: this.cachedCountry.rings,
          overOcean: false
        };
      }

      const geomQueryParams = new URLSearchParams({
        outFields: "*",
        returnGeometry: "true",
        outSR: "4326",
        f: "json"
      });
      if (oid !== null && oid !== undefined) {
        geomQueryParams.set("objectIds", String(oid));
      } else {
        geomQueryParams.set("geometry", geomParam);
        geomQueryParams.set("geometryType", "esriGeometryPoint");
        geomQueryParams.set("inSR", "4326");
        geomQueryParams.set("spatialRel", "esriSpatialRelIntersects");
      }

      const geomRes = await fetch(`${baseUrl}/query?${geomQueryParams.toString()}`);
      const geomData = geomRes.ok ? await geomRes.json() : null;
      const rings = geomData?.features?.[0]?.geometry?.rings || null;

      this.cachedCountry = {
        key: cacheKey,
        name: String(name),
        iso: iso ? String(iso) : null,
        continent: affiliation ? String(affiliation) : null,
        rings
      };

      return {
        name: this.cachedCountry.name,
        iso: this.cachedCountry.iso,
        continent: this.cachedCountry.continent,
        rings,
        overOcean: false
      };
    } catch (err) {
      console.warn("Spatial Join gegen World Countries fehlgeschlagen:", err);
      return { name: null, iso: null, continent: null, rings: null, overOcean: true };
    }
  }

  /**
   * Löst für einen beliebigen geklickten Standort (Lat/Lon) den deutschen Ländernamen auf
   * (ohne den ISS-Länder-Cache zu überschreiben).
   */
  async resolveLocationName(lat, lon) {
    try {
      const { feat } = await this._queryPointFeature(lat, lon);
      const attrs = feat?.attributes;
      if (!attrs) return "Ozean / Internationale Gewässer";
      const rawName = pickField(attrs, ["COUNTRY", "NAME", "CNTRY_NAME", "NAME_LONG"]);
      const iso = pickField(attrs, ["ISO", "ISO_CC", "AFF_ISO", "ISO_A2"]);
      return localizeCountryNameDe(rawName, iso);
    } catch {
      return null;
    }
  }

  /**
   * Ermittelt entlang der Zukunfts-Flugbahn (50 Min. Horizont) das exakt nächste überflogene Land
   * via GIS-Polyline-Intersect + lokalem 5-Sekunden-Sweep inkl. Antimeridian-Interpolation.
   */
  async findNextCountryAlongTrack(futurePoints, currentCountryName = null) {
    if (!Array.isArray(futurePoints) || futurePoints.length < 2) return null;

    const startMs = futurePoints[0].timestampMs || Date.now();
    const currentNorm = currentCountryName ? String(currentCountryName).trim().toLowerCase() : null;
    const baseUrl = this.config.fallback.worldCountriesFeatureUrl.replace(/\/$/, "");

    const LOOKAHEAD_MIN = 50;
    const horizonPoints = futurePoints.filter(
      (p) => (p.timestampMs || startMs) - startMs <= LOOKAHEAD_MIN * 60 * 1000
    );
    if (horizonPoints.length < 2) return null;

    const paths = splitTrackAtAntimeridian(horizonPoints, false);
    if (paths.length === 0) return null;

    try {
      const body = new URLSearchParams({
        geometry: JSON.stringify({ paths, spatialReference: { wkid: 4326 } }),
        geometryType: "esriGeometryPolyline",
        inSR: "4326",
        spatialRel: "esriSpatialRelIntersects",
        outFields: "*",
        returnGeometry: "true",
        outSR: "4326",
        f: "json"
      });

      const res = await fetch(`${baseUrl}/query`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: body.toString()
      });
      if (!res.ok) throw new Error(`Polyline Intersect HTTP ${res.status}`);
      const data = await res.json();
      if (data.error) throw new Error(data.error.message || "Polyline Query Error");

      const candidates = (data.features || [])
        .map((f) => {
          const attrs = f.attributes || {};
          const rawName = pickCountryNameField(attrs, this.config.velocity.fields.countryName);
          const iso = pickCountryIsoField(attrs, this.config.velocity.fields.countryIso);
          const name = rawName ? localizeCountryNameDe(rawName, iso) : null;
          const rings = f.geometry?.rings || null;
          return { name, iso, rings };
        })
        .filter((c) => c.name && c.rings);

      if (candidates.length === 0) {
        return { name: null, etaMinutes: LOOKAHEAD_MIN, overOceanAhead: true };
      }

      const subSteps = 8;
      for (let i = 0; i < horizonPoints.length - 1; i++) {
        const p0 = horizonPoints[i];
        const p1 = horizonPoints[i + 1];
        const dLon = ((p1.lon - p0.lon + 540) % 360) - 180;

        for (let s = i === 0 ? 1 : 0; s < subSteps; s++) {
          const frac = s / subSteps;
          const lat = p0.lat + (p1.lat - p0.lat) * frac;
          const lon = ((((p0.lon + dLon * frac) + 180) % 360) + 360) % 360 - 180;
          const tMs =
            (p0.timestampMs || startMs) +
            ((p1.timestampMs || startMs) - (p0.timestampMs || startMs)) * frac;

          for (const cand of candidates) {
            if (currentNorm && cand.name.trim().toLowerCase() === currentNorm) continue;
            if (pointInPolygonRings(lon, lat, cand.rings)) {
              const etaSec = Math.max(10, Math.round((tMs - startMs) / 1000));
              return {
                name: cand.name,
                iso: cand.iso,
                etaSeconds: etaSec,
                etaMinutes: Math.max(1, Math.round(etaSec / 60)),
                lessThanOneMin: etaSec < 60,
                lat,
                lon
              };
            }
          }
        }
      }

      return { name: null, etaMinutes: LOOKAHEAD_MIN, overOceanAhead: true };
    } catch (err) {
      console.warn("Nächstes-Land-Vorschau fehlgeschlagen:", err);
      return null;
    }
  }
}
