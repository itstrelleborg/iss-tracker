/**
 * Zentrale Konfiguration für die ISS Realtime-GIS Web-Anwendung
 * THWS | Studienbereich Geo | 4D-GIS Portfolioaufgabe 2 (Aufgabe d)
 *
 * ANLEITUNG ZUR EINBINDUNG VON ARCGIS VELOCITY:
 * 1. Trage unten unter `velocity` die URLs deiner gehosteten ArcGIS-Velocity-Services ein.
 * 2. Passe bei Bedarf die Feldnamen unter `velocity.fields` an dein Velocity-Schema an.
 * 3. Setze `dataSourceMode` auf "velocity" (oder "auto" – dann wird automatisch
 *    ArcGIS Velocity genutzt, sobald `issFeatureLayerUrl` gesetzt ist).
 */
import { validateHttpUrl } from "./src/geoUtils.js";

const APP_CONFIG = {
  /**
   * "auto"      -> Nutzt ArcGIS Velocity, sobald `velocity.issFeatureLayerUrl` gesetzt ist,
   *                andernfalls automatischer Live-Fallback (HTTPS ISS API + Esri World Countries).
   * "velocity"  -> Erzwingt ArcGIS Velocity Services.
   * "fallback"  -> Nutzt den öffentlichen Live-Fallback (ideal zum Testen & Entwickeln).
   * "simulated" -> Offline-Kepler-Simulation (Notfall-Modus ohne Internet).
   */
  dataSourceMode: "auto",

  /**
   * Abrufintervall in Millisekunden (Standard: 5000 ms = 5 Sekunden)
   */
  refreshIntervalMs: 5000,

  /**
   * Maximale Anzahl gespeicherter Punkte für die Flugbahn (Ground-Track)
   */
  maxTrailPoints: 180,

  /**
   * Standard-Startansicht: "3d" (SceneView Globus) oder "2d" (MapView Karte)
   */
  defaultViewMode: "3d",

  /**
   * Standard-Grundkarte: "satellite" | "dark" | "topo" | "osm"
   */
  defaultBasemap: "satellite",

  /**
   * =========================================================================
   * WORKAROUND 1: CLIENT-SEITIGES 2D -> 3D LIFTING (0 EUR, OHNE 3D-SERVICE)
   * =========================================================================
   * Da Open Notify und ArcGIS Velocity reine 2D-Feature-Layer (X/Y ohne Z)
   * liefern, hebt die Web-App die ISS-Position im Browser in den 3D-Raum an.
   */
  elevationLifting: {
    /**
     * Nominale ISS-Flughöhe in km, falls kein Höhenfeld im Velocity-Layer vorhanden ist
     * und keine Live-Höhenanreicherung genutzt wird.
     */
    defaultAltitudeKm: 420,

    /**
     * true  -> Ergänzt im Velocity-Modus kostenlos die reale, aktuell schwankende
     *          ISS-Flughöhe (~415-435 km) von wheretheiss.at (gecached alle 15 s),
     *          während Position (Lon/Lat), Land & Polygon zu 100 % aus ArcGIS Velocity kommen.
     * false -> Nutzt ausschließlich ein Höhenfeld aus Velocity oder `defaultAltitudeKm`.
     */
    enrichLiveAltitudeInVelocityMode: true,

    /**
     * Visuelle 3D-Höhenüberhöhung (1 = physikalisch exakt ~420 km; z. B. 2 = 2x überhöht
     * für noch deutlichere 3D-Darstellung auf dem Globus).
     */
    exaggerationFactor: 1
  },

  /**
   * =========================================================================
   * TEIL 1: ARCGIS VELOCITY SERVICES (hier eure eigenen Service-URLs eintragen)
   * =========================================================================
   */
  velocity: {
    /**
     * Pflicht für 3D & 2D: Gehosteter Feature Layer aus ArcGIS Velocity
     * (Ausgabe 1: ISS-Position als Punkt + ermittelter Landesname)
     * Beispiel:
     * "https://services1.arcgis.com/<ORG_ID>/arcgis/rest/services/ISS_Position_Live/FeatureServer/0"
     */
    issFeatureLayerUrl: "",

    /**
     * Optional (nur 2D!): Gehosteter Stream Layer aus ArcGIS Velocity.
     * Hinweis laut Aufgabenstellung: Stream-Services können aktuell nicht in
     * 3D-Web-Szenen (SceneView) angezeigt werden. Die App nutzt den Stream Layer
     * automatisch in der 2D-Ansicht und schaltet in 3D auf den Feature Layer um.
     * Beispiel:
     * "https://us-iot.arcgis.com/<ORG_ID>/.../StreamServer"
     */
    issStreamLayerUrl: "",

    /**
     * Ausgabe 2 aus ArcGIS Velocity: Gehosteter Polygon Feature Layer
     * mit der Geometrie des aktuell überflogenen Landes
     * (Join Features -> "Change geometry of target feature to geometry of join feature = Yes")
     * Beispiel:
     * "https://services1.arcgis.com/<ORG_ID>/arcgis/rest/services/ISS_Current_Country/FeatureServer/0"
     */
    countryPolygonLayerUrl: "",

    /**
     * THWS ArcGIS Enterprise Portal URL (für Token-Abruf bei geschützten Services)
     */
    portalUrl: "https://gislabor101.fkv.thws.de/portal",

    /**
     * Optionaler ArcGIS API-Key / Token, falls eure Services nicht öffentlich freigegeben sind.
     * Empfehlung für die Abgabe: Services in ArcGIS Online / Portal auf "Öffentlich (Jeder)" teilen,
     * dann bleibt dieses Feld leer.
     */
    apiKey: "",

    /**
     * Feldnamen-Mapping für eure ArcGIS-Velocity-Outputs.
     * Es werden auch gängige Alternativnamen automatisch erkannt, falls Felder abweichen.
     */
    fields: {
      countryName: [
        "COUNTRY",
        "NAME_DE",
        "NAME_EN",
        "NAME",
        "ADMIN",
        "CNTRY_NAME",
        "SOVEREIGNT",
        "country_name",
        "LAND",
        "STAAT",
        "NAME_LONG",
        "FORMAL_EN",
        "BRK_NAME",
        "GEN",
        "BEZ"
      ],
      countryIso: ["ISO", "ISO_A2", "ISO_CC", "AFF_ISO", "ISO2", "WB_A2", "ISO_A3"],
      continent: ["CONTINENT", "REGION", "SUBREGION", "COUNTRYAFF"],
      timestamp: ["timestamp", "TIMESTAMP", "time", "TIME", "EditDate", "CreationDate"],
      altitudeKm: ["altitude", "ALTITUDE", "altitude_km", "altitude_m"],
      velocityKmh: ["velocity", "VELOCITY", "speed_kmh"],
      latitude: ["latitude", "LATITUDE", "lat"],
      longitude: ["longitude", "LONGITUDE", "lon", "lng"]
    }
  },

  /**
   * =========================================================================
   * LIVE-FALLBACK (für Entwicklung & Vorschau vor Velocity-Freischaltung)
   * =========================================================================
   */
  fallback: {
    /**
     * HTTPS- & CORS-fähige Live-ISS-Telemetrie-API (liefert Position, Höhe, Geschwindigkeit,
     * Sichtbarkeits-Footprint & Tag/Nacht-Status in Echtzeit).
     * Hinweis: Open Notify (http://api.open-notify.org/iss-now.json) unterstützt nur HTTP
     * und wird im Browser auf HTTPS-Seiten wegen Mixed-Content blockiert – in ArcGIS Velocity
     * läuft der Open-Notify-HTTP-Poller serverseitig problemlos.
     */
    issApiUrl: "https://api.wheretheiss.at/v1/satellites/25544",

    /**
     * Öffentlicher NORAD-TLE-Endpunkt für exakte SGP4-Bahnberechnung:
     * - gestrichelte vergangene Flugbahn (ca. 90 Min. vor Seitenaufruf)
     * - Berechnung sichtbarer ISS-Überflüge für einen angeklickten Standort
     */
    tleApiUrl: "https://api.wheretheiss.at/v1/satellites/25544/tles",

    /**
     * Öffentlicher Esri Living Atlas Layer für die Länder-Polygone (Spatial Join Intersects).
     * Derselbe Datensatz eignet sich auch direkt als statische Join-Quelle in ArcGIS Velocity!
     */
    worldCountriesFeatureUrl:
      "https://services.arcgis.com/P3ePLMYs2RVChkJx/ArcGIS/rest/services/World_Countries_(Generalized)/FeatureServer/0"
  }
};

export const THWS_DEFAULT_STREAMS = Object.freeze({
  posUrl: "https://gislabor101.fkv.thws.de:7143/arcgis/rest/services/ISS_out_pos/StreamServer",
  countriesUrl: "https://gislabor101.fkv.thws.de:7143/arcgis/rest/services/ISS_out_countries/StreamServer"
});

export const DEFAULT_REFERENCE_LOCATION = Object.freeze({
  lat: 49.7913,
  lon: 9.9534,
  label: "Würzburg (THWS)"
});

const STORAGE_KEY = "thws_iss_velocity_overrides_v1";
const SESSION_TOKEN_KEY = "thws_iss_velocity_session_token_v1";
const ALLOWED_MODES = new Set(["auto", "velocity", "fallback", "simulated"]);

function sanitizeStoredUrl(val) {
  try {
    return validateHttpUrl(val);
  } catch {
    return "";
  }
}

/**
 * Lädt eventuelle Laufzeit-Überschreibungen aus dem Browser (localStorage) mit Whitelist-Validierung.
 * Sicherheit: ArcGIS-Tokens werden NICHT dauerhaft in localStorage gespeichert, sondern nur flüchtig
 * in sessionStorage für die laufende Browser-Sitzung gehalten.
 */
export function getEffectiveConfig() {
  const merged = structuredClone(APP_CONFIG);
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const saved = JSON.parse(raw);
      if (saved && typeof saved === "object") {
        if (ALLOWED_MODES.has(saved.dataSourceMode)) {
          merged.dataSourceMode = saved.dataSourceMode;
        }
        if (Number.isFinite(Number(saved.refreshIntervalMs))) {
          merged.refreshIntervalMs = Math.max(2000, Math.min(120000, Number(saved.refreshIntervalMs)));
        }
        if (saved.velocity && typeof saved.velocity === "object") {
          if ("issFeatureLayerUrl" in saved.velocity) {
            merged.velocity.issFeatureLayerUrl = sanitizeStoredUrl(saved.velocity.issFeatureLayerUrl);
          }
          if ("countryPolygonLayerUrl" in saved.velocity) {
            merged.velocity.countryPolygonLayerUrl = sanitizeStoredUrl(saved.velocity.countryPolygonLayerUrl);
          }
          if ("issStreamLayerUrl" in saved.velocity) {
            merged.velocity.issStreamLayerUrl = sanitizeStoredUrl(saved.velocity.issStreamLayerUrl);
          }
        }
        if (saved.elevationLifting && typeof saved.elevationLifting === "object") {
          if (Number.isFinite(Number(saved.elevationLifting.defaultAltitudeKm))) {
            merged.elevationLifting.defaultAltitudeKm = Math.max(
              200,
              Math.min(1000, Number(saved.elevationLifting.defaultAltitudeKm))
            );
          }
          if (typeof saved.elevationLifting.enrichLiveAltitudeInVelocityMode === "boolean") {
            merged.elevationLifting.enrichLiveAltitudeInVelocityMode =
              saved.elevationLifting.enrichLiveAltitudeInVelocityMode;
          }
          if (Number.isFinite(Number(saved.elevationLifting.exaggerationFactor))) {
            merged.elevationLifting.exaggerationFactor = Math.max(
              1,
              Math.min(5, Number(saved.elevationLifting.exaggerationFactor))
            );
          }
        }
      }
    }
    const sessionToken = sessionStorage.getItem(SESSION_TOKEN_KEY);
    if (sessionToken) {
      merged.velocity.apiKey = sessionToken;
    }
  } catch (err) {
    console.warn("Konnte gespeicherte Laufzeit-Konfiguration nicht laden:", err);
  }
  return merged;
}

export function saveRuntimeOverrides(overrides) {
  try {
    const safe = structuredClone(overrides || {});
    const token = String(safe?.velocity?.apiKey || "").trim();
    if (safe.velocity) {
      delete safe.velocity.apiKey;
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(safe));
    if (token) {
      sessionStorage.setItem(SESSION_TOKEN_KEY, token);
    } else {
      sessionStorage.removeItem(SESSION_TOKEN_KEY);
    }
  } catch (err) {
    console.warn("Konnte Laufzeit-Konfiguration nicht speichern:", err);
  }
}

export function clearRuntimeOverrides() {
  try {
    localStorage.removeItem(STORAGE_KEY);
    sessionStorage.removeItem(SESSION_TOKEN_KEY);
  } catch {
    // ignore
  }
}
