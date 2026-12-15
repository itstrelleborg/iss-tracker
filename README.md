# ISS Realtime-GIS Tracker (THWS 4D-GIS)

Echtzeit-Visualisierung der Position der Internationalen Raumstation (ISS) inklusive aktuell überflogenem Land (Name & Polygon-Geometrie) in umschaltbarer **3D-Globus- (`SceneView`)** und **2D-Kartenansicht (`MapView`)** auf Basis des **ArcGIS Maps SDK for JavaScript 4.32**.

- **Zero-Build & 0 € Betriebskosten:** Reines HTML5, CSS3, native ES-Module, lokales 3D-glTF-Modell (`assets/iss.glb`), lokales `satellite.min.js` (SGP4) und API-Key-freie Grundkarten.
- **ArcGIS Velocity + Selbstheilung:** Native WebSocket-Bridge für `StreamServer` (3D & 2D), REST-Support für `FeatureServer` sowie 30-Sekunden-Watchdog mit automatischem Live-Fallback & Auto-Recovery.
- **GIS-Features:** Client-seitiges 2D→3D-Lifting (Workaround 1), Velocity-verankerte Flugbahnen, 24-stufiger 2D-Tag-/Nacht-Gradient (±9° Dämmerungszone), Antimeridian-sicherer Länder-Zoom, 50-Min.-„Als Nächstes“-Vorschau, ~251 deutsche Länderlabels (4-stufiges Decluttering) und NASA Live-Cam (PiP).

## Schnellstart (lokal)

- **Mit XAMPP / Apache:** Ordner in `htdocs/iss-tracker` bereitstellen und `http://localhost/iss-tracker/` öffnen.
- **Ohne XAMPP (Python):** `./start-server.ps1` ausführen (`http://127.0.0.1:8080`).

## Dokumentation & Server-Installation

- Technische & bildliche Dokumentation (Markdown): [`DOKUMENTATION.md`](./DOKUMENTATION.md)
- Druckfertige Dokumentation (PDF, 6 Seiten): [`docs/ISS-Realtime-GIS-Dokumentation.pdf`](./docs/ISS-Realtime-GIS-Dokumentation.pdf)
- ArcGIS Velocity Einrichtung: [`ARCGIS_VELOCITY_GUIDE.md`](./ARCGIS_VELOCITY_GUIDE.md)
- Workaround 1 (2D→3D, 0 €): [`WORKAROUND_1_3D_ZERO_COST.md`](./WORKAROUND_1_3D_ZERO_COST.md)
