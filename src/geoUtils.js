/**
 * Gemeinsame Geometrie- & URL-Validierungs-Hilfsfunktionen
 * (verhindert DRY-Duplikation zwischen issService.js, mapManager.js, streamBridge.js und ui.js).
 */

/**
 * Teilt eine Folge von { lat, lon, altitudeKm }-Punkten sauber am Antimeridian (±180°),
 * indem der exakte Schnittpunkt auf +180° / -180° linear interpoliert und an beide
 * Teilpfade angefügt wird – so entstehen weder Fehllinien quer über die 2D-Karte
 * noch sichtbare Lücken an der Datumsgrenze (z. B. östlich von Neuseeland).
 */
export function splitTrackAtAntimeridian(points, includeZ = false, exaggeration = 1) {
  if (!Array.isArray(points) || points.length < 2) return [];
  const paths = [];
  let current = [];

  const toCoord = (lon, lat, altKm) =>
    includeZ ? [lon, lat, (altKm || 420) * 1000 * exaggeration] : [lon, lat];

  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const coord = toCoord(p.lon, p.lat, p.altitudeKm);

    if (current.length > 0) {
      const prev = points[i - 1];
      const deltaLon = p.lon - prev.lon;
      if (Math.abs(deltaLon) > 180) {
        // Exakten Schnittpunkt auf dem ±180°-Meridian berechnen
        const crossingEast = prev.lon > 0 && p.lon < 0;
        const exitLon = crossingEast ? 180 : -180;
        const enterLon = crossingEast ? -180 : 180;
        const targetUnwrappedLon = crossingEast ? p.lon + 360 : p.lon - 360;
        const denom = targetUnwrappedLon - prev.lon;
        const t = Math.abs(denom) > 1e-9 ? Math.max(0, Math.min(1, (exitLon - prev.lon) / denom)) : 0.5;

        const crossLat = prev.lat + (p.lat - prev.lat) * t;
        const crossAlt = (prev.altitudeKm || 420) + ((p.altitudeKm || 420) - (prev.altitudeKm || 420)) * t;

        current.push(toCoord(exitLon, crossLat, crossAlt));
        if (current.length >= 2) paths.push(current);

        current = [toCoord(enterLon, crossLat, crossAlt), coord];
        continue;
      }
    }
    current.push(coord);
  }
  if (current.length >= 2) paths.push(current);
  return paths;
}

/**
 * Prüft, ob eine nutzerdefinierte HTTP(S)-Service-URL ein sicheres Protokoll nutzt.
 * Erlaubt HTTPS weltweit sowie HTTP ausschließlich für lokale Entwicklung (localhost / 127.0.0.1).
 */
export function validateHttpUrl(rawUrl) {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) return "";

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Ungültige Service-URL: ${trimmed}`);
  }

  const isLocalHttp =
    parsed.protocol === "http:" &&
    (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1");

  if (parsed.protocol !== "https:" && !isLocalHttp) {
    throw new Error("Unsichere Service-URL abgelehnt (HTTPS erforderlich).");
  }

  return parsed.href.replace(/\/+$/, "");
}

/**
 * Prüft eine WebSocket-URL vor dem Öffnen von `new WebSocket(...)`.
 */
export function validateWebSocketUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || "").trim());
  } catch {
    throw new Error("Ungültige WebSocket-URL.");
  }

  const isLocalWs =
    parsed.protocol === "ws:" &&
    (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1");

  if (parsed.protocol !== "wss:" && !isLocalWs) {
    throw new Error("Unsichere WebSocket-URL abgelehnt (wss:// erforderlich).");
  }

  return parsed.href;
}
