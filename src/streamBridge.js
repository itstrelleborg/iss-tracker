/**
 * ArcGisStreamBridge – Direkter WebSocket-Client für ArcGIS GeoEvent / Velocity StreamServer
 *
 * Warum?
 * 1. Ein ArcGIS StreamServer hat keinen REST "/query"-Endpunkt (daher HTTP 404 bei FeatureServer-Abfragen).
 * 2. Esris Standard-StreamLayer wird in 3D-Web-Szenen (SceneView) nicht unterstützt.
 *
 * Diese Bridge liest aus `.../StreamServer?f=json` die WebSocket-URL (`streamUrls`),
 * behandelt automatisch `499 Token Required` (via Token oder ArcGIS IdentityManager-Login),
 * abonniert `/subscribe` und liefert eingehende 2D-Punkte & Polygone live an 3D-Globus und 2D-Karte.
 */

import { validateHttpUrl, validateWebSocketUrl } from "./geoUtils.js";

export function isStreamServerUrl(url) {
  return /\/StreamServer\/?$/i.test(String(url || "").trim());
}

/**
 * Konvertiert Web-Mercator-Koordinaten (EPSG:3857 / 102100) nach WGS 84 (Lon/Lat),
 * falls der GeoEvent-Stream trotz outSR=4326 noch in Metern sendet.
 */
function mercatorToLonLat(x, y) {
  const lon = (x / 20037508.34) * 180;
  let lat = (y / 20037508.34) * 180;
  lat = (180 / Math.PI) * (2 * Math.atan(Math.exp((lat * Math.PI) / 180)) - Math.PI / 2);
  return [lon, lat];
}

function normalizeGeometryToWgs84(geom) {
  if (!geom) return null;
  const wkid = geom.spatialReference?.wkid || geom.spatialReference?.latestWkid;
  const isMercator = wkid === 3857 || wkid === 102100 || wkid === 102113;

  // Punkt
  if (typeof geom.x === "number" && typeof geom.y === "number") {
    if (isMercator || Math.abs(geom.x) > 180 || Math.abs(geom.y) > 90) {
      const [lon, lat] = mercatorToLonLat(geom.x, geom.y);
      return { ...geom, x: lon, y: lat, spatialReference: { wkid: 4326 } };
    }
    return { ...geom, spatialReference: { wkid: 4326 } };
  }

  // Polygon
  if (Array.isArray(geom.rings)) {
    const sample = geom.rings[0]?.[0];
    const ringsNeedConv =
      isMercator || (sample && (Math.abs(sample[0]) > 180 || Math.abs(sample[1]) > 90));
    if (ringsNeedConv) {
      const wgsRings = geom.rings.map((ring) =>
        ring.map(([x, y]) => mercatorToLonLat(x, y))
      );
      return { ...geom, rings: wgsRings, spatialReference: { wkid: 4326 } };
    }
    return { ...geom, spatialReference: { wkid: 4326 } };
  }

  return geom;
}

function extractFeaturesFromMessage(payload) {
  if (!payload) return [];
  if (Array.isArray(payload)) {
    return payload.flatMap(extractFeaturesFromMessage);
  }
  if (payload.feature && (payload.feature.geometry || payload.feature.attributes)) {
    return [payload.feature];
  }
  if (Array.isArray(payload.features)) {
    return payload.features;
  }
  if (payload.geometry || payload.attributes) {
    return [payload];
  }
  return [];
}

export class ArcGisStreamBridge {
  constructor(restUrl, { token = "", label = "StreamServer", onFeature, onStatus, onError } = {}) {
    this.restUrl = String(restUrl || "").trim().replace(/\/+$/, "");
    this.token = String(token || "").trim();
    this.label = label;
    this.onFeature = onFeature;
    this.onStatus = onStatus;
    this.onError = onError;

    this.ws = null;
    this.closedManually = false;
    this.reconnectTimer = null;
    this.reconnectDelayMs = 3000;
    this.metadata = null;
  }

  async connect() {
    this.closedManually = false;
    clearTimeout(this.reconnectTimer);
    this.onStatus?.("connecting", `Verbinde mit ${this.label} …`);

    try {
      const meta = await this._fetchMetadataWithAuth();
      this.metadata = meta;
      const wsUrl = this._resolveWebSocketSubscribeUrl(meta);
      this._openSocket(wsUrl);
      return true;
    } catch (err) {
      console.error(`[StreamBridge:${this.label}] Verbindung fehlgeschlagen:`, err);
      this.onError?.(err.message || `Verbindung zu ${this.label} fehlgeschlagen.`);
      return false;
    }
  }

  async _fetchMetadataWithAuth() {
    const safeRestUrl = validateHttpUrl(this.restUrl);
    const fetchMeta = async (tok) => {
      // Hinweis: ArcGIS GeoEvent / Velocity StreamServer-Metadaten (:7143) akzeptieren
      // ausschließlich GET mit ?f=json&token=... (POST liefert dort HTTP 401).
      const params = new URLSearchParams({ f: "json" });
      if (tok) params.set("token", tok);
      const res = await fetch(`${safeRestUrl}?${params.toString()}`, { cache: "no-store" });
      if (!res.ok) {
        throw new Error(`${this.label}: HTTP ${res.status}`);
      }
      return res.json();
    };

    const data = await fetchMeta(this.token);

    if (data?.error && (data.error.code === 499 || data.error.code === 498)) {
      throw new Error(
        `${this.label}: Token erforderlich (Code ${data.error.code}). Bitte oben auf „Velocity“ klicken und ein Token abrufen oder den Service im Portal auf „Jeder (öffentlich)“ teilen.`
      );
    }

    if (data?.error) {
      throw new Error(`${this.label}: ${data.error.message || "Service-Fehler"} (Code ${data.error.code})`);
    }

    return data;
  }

  _resolveWebSocketSubscribeUrl(meta) {
    let baseWs = null;
    if (Array.isArray(meta?.streamUrls)) {
      const wsEntry = meta.streamUrls.find((s) => s.transport === "ws" && Array.isArray(s.urls) && s.urls.length);
      if (wsEntry) {
        // Bevorzugt wss:// bei HTTPS-Service
        baseWs =
          wsEntry.urls.find((u) => u.startsWith("wss://")) ||
          wsEntry.urls[0];
      }
    }

    if (!baseWs) {
      baseWs = this.restUrl
        .replace(/^https:/i, "wss:")
        .replace(/^http:/i, "ws:")
        .replace(/\/rest\/services\//i, "/ws/services/");
    }

    baseWs = baseWs.replace(/\/+$/, "");
    if (!/\/subscribe$/i.test(baseWs)) {
      baseWs = `${baseWs}/subscribe`;
    }

    const params = new URLSearchParams({ outSR: "4326" });
    if (this.token) {
      params.set("token", this.token);
    }

    const safeWsUrl = validateWebSocketUrl(`${baseWs}?${params.toString()}`);
    const restHost = new URL(this.restUrl).hostname.toLowerCase();
    const wsHost = new URL(safeWsUrl).hostname.toLowerCase();
    if (wsHost !== restHost) {
      throw new Error(
        `${this.label}: WebSocket-Host (${wsHost}) weicht vom StreamServer-Host (${restHost}) ab.`
      );
    }

    return safeWsUrl;
  }

  _openSocket(wsUrl) {
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
    }

    const ws = new WebSocket(wsUrl);
    this.ws = ws;

    ws.onopen = () => {
      this.reconnectDelayMs = 3000;
      this.onStatus?.("connected", `${this.label} live verbunden`);
      // Optionales Filter-Handshake für WGS 84 Ausgabe
      try {
        ws.send(JSON.stringify({ outSR: { wkid: 4326 } }));
      } catch {
        // Einige GeoEvent-Versionen benötigen keinen Client-Filter
      }
    };

    ws.onmessage = (event) => {
      if (typeof event.data !== "string" || event.data.length > 512 * 1024) {
        return;
      }
      try {
        const parsed = JSON.parse(event.data);
        const features = extractFeaturesFromMessage(parsed);
        for (const feat of features) {
          const normalized = {
            ...feat,
            geometry: normalizeGeometryToWgs84(feat.geometry),
            attributes: feat.attributes || {}
          };
          this.onFeature?.(normalized);
        }
      } catch (err) {
        console.warn(`[StreamBridge:${this.label}] Konnte WebSocket-Nachricht nicht parsen:`, err);
      }
    };

    ws.onerror = () => {
      if (!this.closedManually) {
        this.onError?.(
          `${this.label}: WebSocket-Verbindung fehlgeschlagen (ggf. Zertifikat/Port 6143 oder THWS-Netz/VPN prüfen).`
        );
      }
    };

    ws.onclose = () => {
      if (this.closedManually) return;
      this.onStatus?.("reconnecting", `${this.label} getrennt – verbinde neu …`);
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = setTimeout(() => {
        if (!this.closedManually) this.connect();
      }, this.reconnectDelayMs);
      this.reconnectDelayMs = Math.min(15000, this.reconnectDelayMs * 1.5);
    };
  }

  disconnect() {
    this.closedManually = true;
    clearTimeout(this.reconnectTimer);
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }
}
