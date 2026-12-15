/**
 * WorldLabelManager – Verwaltet alle ~251 deutschen Länder- & Ozeanbeschriftungen
 * inkl. asynchronem Nachladen weltweiter Esri-Zentroide und 4-stufigem
 * Maßstabs- & Bildschirm-Kollisions-Decluttering für 3D-Globus und 2D-Karte.
 */

import { GERMAN_MAP_LABELS } from "./worldLabelsDe.js";
import { localizeCountryNameDe } from "./countryNamesDe.js";

export class WorldLabelManager {
  constructor(layer, { Graphic, Point }) {
    this.layer = layer;
    this.Graphic = Graphic;
    this.Point = Point;
    this.labelGraphics = [];
  }

  /**
   * Befüllt den Beschriftungs-Layer mit dem übergebenen Label-Satz (Standard: Basis-Set).
   */
  populate(labelItems = GERMAN_MAP_LABELS) {
    if (!this.layer) return;
    this.layer.removeAll();
    this.labelGraphics = [];

    // Nach Prioritätsstufe (tier 1 zuerst) und innerhalb eines Tiers nach Fläche (größere Länder zuerst) sortieren
    const sorted = [...labelItems].sort((a, b) => {
      const td = (a.tier || 3) - (b.tier || 3);
      if (td !== 0) return td;
      return (b.area || 0) - (a.area || 0);
    });

    for (const item of sorted) {
      const isOcean = item.kind === "ocean";
      const labelText = isOcean ? item.name : item.name.toUpperCase();
      const tier = item.tier || 3;
      const graphic = new this.Graphic({
        geometry: new this.Point({
          longitude: item.lon,
          latitude: item.lat,
          spatialReference: { wkid: 4326 }
        }),
        symbol: {
          type: "text",
          text: labelText,
          color: isOcean ? [186, 192, 232, 0.78] : [229, 229, 196, 0.95],
          haloColor: [25, 25, 74, 0.92],
          haloSize: 1.8,
          font: {
            size: isOcean ? 9.5 : tier <= 2 ? 9 : 8.2,
            weight: isOcean ? "normal" : "bold",
            style: isOcean ? "italic" : "normal",
            family: "sans-serif"
          }
        },
        visible: tier === 1
      });
      this.layer.add(graphic);
      this.labelGraphics.push({
        graphic,
        tier,
        textLen: labelText.length
      });
    }
  }

  /**
   * Lädt alle ~250 Länder weltweit asynchron mit Esri-Zentroiden & deutschen Namen nach.
   */
  async loadAllWorldCountries(worldCountriesFeatureUrl, onLoaded = null) {
    const baseUrl = String(worldCountriesFeatureUrl || "").replace(/\/$/, "");
    if (!baseUrl) return;

    try {
      const params = new URLSearchParams({
        where: "1=1",
        outFields: "COUNTRY,ISO,Shape__Area",
        returnCentroid: "true",
        returnGeometry: "false",
        outSR: "4326",
        resultRecordCount: "500",
        f: "json"
      });
      const res = await fetch(`${baseUrl}/query?${params.toString()}`);
      if (!res.ok) return;
      const data = await res.json();
      if (!Array.isArray(data.features) || data.features.length === 0) return;

      // Handplatzierte Kern-Labels & Ozeane aus GERMAN_MAP_LABELS beibehalten
      const existingByName = new Map();
      const merged = GERMAN_MAP_LABELS.map((item) => {
        const entry = { ...item, area: item.tier === 1 ? 9e12 : item.tier === 2 ? 1.5e12 : 2e11 };
        existingByName.set(item.name.toLowerCase(), entry);
        return entry;
      });

      for (const feat of data.features) {
        const attrs = feat.attributes || {};
        const centroid = feat.centroid;
        if (!centroid || !Number.isFinite(centroid.x) || !Number.isFinite(centroid.y)) continue;

        const nameDe = localizeCountryNameDe(attrs.COUNTRY, attrs.ISO);
        if (!nameDe) continue;
        const key = nameDe.toLowerCase();
        if (existingByName.has(key)) continue;

        const area = Number(attrs.Shape__Area) || 0;
        // Automatische Prioritätsstufe anhand der Landesfläche:
        // tier 2: mittelgroße Länder | tier 3: europäische/regionale Länder | tier 4: Kleinstaaten/Inseln
        const tier = area > 4.5e11 ? 2 : area > 2.2e10 ? 3 : 4;

        const entry = {
          name: nameDe,
          lat: centroid.y,
          lon: centroid.x,
          kind: "country",
          tier,
          area
        };
        existingByName.set(key, entry);
        merged.push(entry);
      }

      this.populate(merged);
      onLoaded?.();
    } catch (err) {
      console.warn("Konnte erweiterte Weltländer-Labels nicht laden (nutze Basis-Set):", err);
    }
  }

  /**
   * 4-stufiges Maßstabs- & Bildschirm-Kollisions-Decluttering für alle ~250 Länder weltweit:
   * - Global (> 52 Mio.): Tier 1 | Kontinental (22–52 Mio.): Tier 1–2
   * - Regional (9–22 Mio.): Tier 1–3 | Detail (< 9 Mio.): Tier 1–4
   */
  declutter(view, viewMode) {
    if (!view || !this.layer?.visible || this.labelGraphics.length === 0) {
      return;
    }

    const scale = view.scale || 60000000;
    const maxTier =
      scale > 52000000 ? 1 : scale > 22000000 ? 2 : scale > 9000000 ? 3 : 4;
    const vw = view.width || 1280;
    const vh = view.height || 800;

    // 3D-Globus: Punkte auf der abgewandten Erdhalbkugel ausblenden
    const camPos = viewMode === "3d" ? view.camera?.position : null;
    const camLatRad = camPos ? (camPos.latitude * Math.PI) / 180 : 0;
    const camLonRad = camPos ? (camPos.longitude * Math.PI) / 180 : 0;

    const placedBoxes = [];
    const deepZoom = scale < 14000000;
    const padX = deepZoom ? 4 : 9;
    const padY = deepZoom ? 3 : 6;
    const boxHalfH = (deepZoom ? 6.5 : 8) + padY;

    for (const entry of this.labelGraphics) {
      if (entry.tier > maxTier) {
        entry.graphic.visible = false;
        continue;
      }

      const geom = entry.graphic.geometry;

      if (camPos) {
        const latR = (geom.latitude * Math.PI) / 180;
        const lonR = (geom.longitude * Math.PI) / 180;
        const cosAngle =
          Math.sin(camLatRad) * Math.sin(latR) +
          Math.cos(camLatRad) * Math.cos(latR) * Math.cos(lonR - camLonRad);
        if (cosAngle < 0.12) {
          entry.graphic.visible = false;
          continue;
        }
      }

      let screenPt = null;
      try {
        screenPt = view.toScreen(geom);
      } catch {
        screenPt = null;
      }

      if (
        !screenPt ||
        !Number.isFinite(screenPt.x) ||
        !Number.isFinite(screenPt.y) ||
        screenPt.x < -20 ||
        screenPt.x > vw + 20 ||
        screenPt.y < 55 ||
        screenPt.y > vh - 30
      ) {
        entry.graphic.visible = false;
        continue;
      }

      const charW = deepZoom ? 2.9 : 3.4;
      const halfW = Math.max(20, entry.textLen * charW) + padX;
      const box = {
        minX: screenPt.x - halfW,
        maxX: screenPt.x + halfW,
        minY: screenPt.y - boxHalfH,
        maxY: screenPt.y + boxHalfH
      };

      const collides = placedBoxes.some(
        (other) =>
          box.minX < other.maxX &&
          box.maxX > other.minX &&
          box.minY < other.maxY &&
          box.maxY > other.minY
      );

      if (collides) {
        entry.graphic.visible = false;
      } else {
        entry.graphic.visible = true;
        placedBoxes.push(box);
      }
    }
  }
}
