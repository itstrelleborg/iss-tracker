# Workaround 1: 3D-Visualisierung aus 2D-ArcGIS-Velocity-Services (0 € Kosten)

**THWS | Studienbereich Geo | 4D-GIS – Portfolioaufgabe 2, Aufgabe d) Position der ISS**

---

## 1. Das Problem

1. **Keine Z-Koordinate in den Ausgangsdaten:** Die Open-Notify-API (`http://api.open-notify.org/iss-now.json`) liefert nur 2D-Koordinaten (`latitude`, `longitude`, `timestamp`) ohne Flughöhe (`z`).
2. **Kein 3D / keine Stream-Services in Web-Szenen:** ArcGIS Velocity erzeugt standardmäßig 2D-Outputs – und ArcGIS **Stream-Services** werden in 3D-Web-Szenen (`SceneView` / ArcGIS Scene Viewer) technisch nicht unterstützt.

---

## 2. Die Lösung (Workaround 1): Client-seitiges 2D → 3D Lifting

Statt einen kostenpflichtigen 3D-Service oder eigenen Server zu betreiben, bleibt **ArcGIS Velocity komplett bei schlanken, kostenlosen 2D-Feature-Layern** (über euren THWS-Account). Die dritte Dimension (Z-Höhe ~420 km) wird **erst im Browser des Nutzers** beim Rendern in der `SceneView` erzeugt:

```text
[Open Notify API (2D: Lat/Lon)]
          │  HTTP Poller (alle 10 s)
          ▼
[ArcGIS Velocity Real-Time Analytic]  ── Join Features (Intersects) ──► [World Countries Generalized]
          │
          ├──► Output 1 (2D Point Feature Layer): ISS_Position_Live (Lat, Lon, COUNTRY, timestamp)
          └──► Output 2 (2D Polygon Feature Layer): ISS_Current_Country (Polygon-Geometrie)
          │
          │  Kostenloser REST-Query (/query?f=json&outSR=4326) alle 5 s
          ▼
[Web-App im Browser (ArcGIS Maps SDK for JS 4.32, 0 €)]
          │
          ├──► 2D-Position (lon, lat) + 3-stufiges Z-Lifting (~420 km)
          │      1. Höhenfeld aus Velocity (falls vorhanden, km oder m)
          │      2. Kostenlose Live-Höhenanreicherung (wheretheiss.at, 15s-Cache, optional)
          │      3. Konfigurierbare Nominalhöhe (420 km)
          │
          └──► Rendering in 3D SceneView:
                 • ISS-Marker & 3D-Orbit auf z = altitudeKm * 1000 (mode: "absolute-height")
                 • Vertikale Nadir-Linie von [lon, lat, 0] bis [lon, lat, z]
                 • Subsatellitenpunkt, Ground-Track, Footprint (~2.250 km) & Landespolygon (mode: "on-the-ground")
```

---

## 3. Einrichtung in ArcGIS Velocity (rein 2D – minimaler Aufwand)

In ArcGIS Velocity musst du **nichts Besonderes für 3D** konfigurieren:

1. **Feed (`ISS_OpenNotify_Feed`):**
   - HTTP Poller auf `http://api.open-notify.org/iss-now.json`, Intervall z. B. `10 s`.
   - Location: `X = iss_position.longitude`, `Y = iss_position.latitude`, **WGS 84 (EPSG:4326)**.
   - Time: `timestamp` (*Epoch Seconds*).
2. **Real-Time Analytic (2 Zweige mit `World Countries Generalized`):**
   - **Zweig 1 (`ISS_Position_Live`):** `Join Features` (*Intersects*, **Change geometry = No**, **Keep all target features = Yes**) → **Feature Layer (2D Punkte)**, Storage: `Keep all features` (z. B. `2 Hours` Retention für die Flugbahn) oder `Keep latest feature`.
   - **Zweig 2 (`ISS_Current_Country`):** `Join Features` (*Intersects*, **Change geometry = Yes**, **Keep all target features = No**) → **Feature Layer (2D Polygon)**, Storage: `Keep latest feature`.
3. **Freigabe:** Beide Feature Layer in ArcGIS Online auf **„Jeder (öffentlich)“** teilen.
4. **In der Web-App verbinden:**
   - Entweder direkt oben rechts über den Button **„Velocity“** (zum Testen), oder dauerhaft in [`config.js`](./config.js) unter `velocity.issFeatureLayerUrl` und `velocity.countryPolygonLayerUrl` eintragen.
   - *(Hinweis: Selbst wenn du `/0` am Ende der FeatureServer-URL vergisst, ergänzt die App `/0` automatisch!)*

---

## 4. Wie die App Workaround 1 technisch umsetzt

- **Konfiguration ([`config.js`](./config.js)):**
  - `elevationLifting.defaultAltitudeKm = 420` (Standardhöhe ohne Z-Feld)
  - `elevationLifting.enrichLiveAltitudeInVelocityMode = true` (ergänzt kostenlos die reale schwankende ISS-Höhe ~415–435 km, während Position & Land zu 100 % aus Velocity stammen)
  - `elevationLifting.exaggerationFactor = 1` (1× physikalischer Realmaßstab; im Velocity-Dialog für die Präsentation optional auf 2× oder 3× umstellbar)
- **Datenverarbeitung ([`src/issService.js`](./src/issService.js)):**
  - Liest 2D-Features aus `issFeatureLayerUrl` und das aktuelle Land-Polygon aus `countryPolygonLayerUrl`.
  - Ermittelt den Z-Wert automatisch über die 3-stufige Höhenlogik und markiert die Quelle transparent im HUD (`2D→3D Live`, `2D→3D Nom.` oder `Velocity Z`).
  - Blendet das Land-Polygon sauber aus, sobald die ISS laut Velocity über Ozean/internationalen Gewässern fliegt.
- **3D-Rendering ([`src/mapManager.js`](./src/mapManager.js)):**
  - `issLayer` & `orbit3dLayer` nutzen `elevationInfo: { mode: "absolute-height" }` mit realer Z-Koordinate in Metern (`altitudeKm * 1000`) plus **3D-Höhenlabel** (`ISS · 421 km`) und **vertikaler Nadir-Linie**.
  - `countryLayer`, `footprintLayer` und `groundTrackLayer` bleiben präzise `on-the-ground`.
  - Standard-Kamerawinkel (`tilt: 32°`, `z: 7.600 km`) macht den 3D-Abstand zwischen ISS-Orbit und Erdoberfläche sofort sichtbar.

---

## 5. Kosten-Nachweis (0 € / 0 Zusatz-Credits)

| Komponente | Dienst / Technologie | Kosten |
|---|---|---|
| Realtime-Analyse & Hosting der 2D-Layer | ArcGIS Velocity + ArcGIS Online (THWS-Account) | **0 €** (im Hochschul-Account enthalten) |
| 3D-Globus & GIS-Engine | ArcGIS Maps SDK for JavaScript 4.32 (CDN) | **0 €** (akademisch/nicht-kommerziell frei) |
| Grundkarten & 3D-Terrain | Öffentliche Esri MapServer (`World_Imagery`, `Dark Gray`, `Topo`) + `OpenStreetMap` + `world-elevation` | **0 € / 0 Credits** (kein API-Key nötig) |
| Optionale Live-Flughöhe | `api.wheretheiss.at` (öffentliche REST-API, 15s-Cache) | **0 €** |
| Hosting der Web-App (Abgabe-URL) | GitHub Pages oder Netlify Free Tier (Zero-Build HTML/JS) | **0 €** |

---

## 6. Kurz-Argumentation für die Präsentation (19. Januar 2027)

> *„ArcGIS Velocity liefert für die Open-Notify-ISS-Daten reine 2D-Geometrien, und Stream-Services werden in 3D-Web-Szenen von Esri nicht unterstützt. Unser kostenfreier Workaround trennt daher Analyse und 3D-Visualisierung sauber: ArcGIS Velocity übernimmt serverseitig das Polling und den räumlichen Join (Landesname + Landespolygon) als gehostete 2D-Feature-Layer. Unsere selbst entwickelte Web-App fragt diese 2D-Layer zyklisch ab und hebt die ISS-Position sowie die Flugbahn client-seitig per `absolute-height` auf die reale Flughöhe (~420 km) an – verbunden über eine Nadir-Linie mit dem Bodenpunkt und dem hervorgehobenen Land auf der Erdoberfläche.“*
