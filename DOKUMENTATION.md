# ISS Realtime-GIS Tracker – Bildliche Dokumentation & Server-Installationsanleitung

**THWS | Studienbereich Geo | 4D-GIS – Portfolioaufgabe 2 (Aufgabe d: Position der Internationalen Raumstation ISS)**

---

## Inhaltsverzeichnis

1. [Projektübersicht & Visueller Eindruck](#1-projektübersicht--visueller-eindruck)
2. [Systemarchitektur & Datenfluss (Diagramm)](#2-systemarchitektur--datenfluss-diagramm)
3. [Modularer Aufbau der Anwendung (Diagramm & Dateien)](#3-modularer-aufbau-der-anwendung-diagramm--dateien)
4. [Funktionsweise im Detail & Echtzeit-Ablauf](#4-funktionsweise-im-detail--echtzeit-ablauf)
5. [Vorbereitung für den Produktivbetrieb (`config.js`)](#5-vorbereitung-für-den-produktivbetrieb-configjs)
6. [Installation auf einem permanenten Server](#6-installation-auf-einem-permanenten-server)
   - [Option A: Linux-Server mit Apache2 + PHP + HTTPS (Empfohlen)](#option-a-linux-server-mit-apache2--php--https-empfohlen)
   - [Option B: Linux-Server mit Nginx + PHP-FPM + HTTPS](#option-b-linux-server-mit-nginx--php-fpm--https)
   - [Option C: Windows-Server mit XAMPP / Apache als Windows-Dienst](#option-c-windows-server-mit-xampp--apache-als-windows-dienst)
   - [Option D: Kostenloses statisches Hosting (Netlify / GitHub Pages)](#option-d-kostenloses-statisches-hosting-netlify--github-pages)
7. [Abnahme-Checkliste & Fehlerbehebung](#7-abnahme-checkliste--fehlerbehebung)

---

## 1. Projektübersicht & Visueller Eindruck

Der **ISS Realtime-GIS Tracker** visualisiert die aktuelle Position der Internationalen Raumstation (ISS) sowie das aktuell überflogene Land (Name und Polygon-Geometrie als eigener Datensatz) in einer nahtlos umschaltbaren **3D-Globus- (`SceneView`)** und **2D-Kartenansicht (`MapView`)** auf Basis des **ArcGIS Maps SDK for JavaScript 4.32**.

- **Zero-Build-Architektur:** Reines HTML5, CSS3 und native ES-Module – kein Node.js, kein Bundler, sofort auf jedem Standard-Webserver lauffähig.
- **0 € laufende Betriebskosten:** Ausschließlich API-Key-freie Grundkarten, client-seitiges 2D→3D-Lifting (Workaround 1) und freie Open-Source-Bibliotheken (`satellite.js`, lokales 3D-glTF-Modell `assets/iss.glb`).
- **Designsystem:** Klares, kontrastreiches Editorial-GIS-Design in den Hauptfarben **Mitternachts-Indigo (`#19194a`)** und **Warm-Creme (`#e5e5c4`)** mit der Akzentfarbe **Olivgold (`#bebd19`)**.

### 3D-Globus-Ansicht (`SceneView`)

![3D-Globus-Ansicht des ISS Realtime-GIS Trackers mit 3D-Modell, Nadir-Linie, Flugbahnen und Telemetrie-HUD](./docs/ui-3d-globe.png)

### 2D-Kartenansicht (`MapView`)

![2D-Kartenansicht mit ISS-SVG-Symbol, Tag-/Nacht-Terminator, Flugbahn und Maßstabsleiste](./docs/ui-2d-map.png)

---

## 2. Systemarchitektur & Datenfluss (Diagramm)

Die Anwendung trennt die serverseitige Realtime-Analyse in **ArcGIS Velocity** sauber von der interaktiven **3D/2D-Client-Visualisierung** im Browser. Sollte kein Velocity-Service konfiguriert oder erreichbar sein, greift automatisch ein öffentlicher Echtzeit-Fallback.

```mermaid
flowchart TB
    subgraph SRC["1. Echtzeit-Datenquellen"]
        ON["Open Notify API (iss-now.json)"]
        WTI["Where The ISS At API (Fallback + Live-Hoehe)"]
        TLE["NORAD TLE / CelesTrak (SGP4-Bahnelemente)"]
        ASTROS["Open Notify Crew API (astros.json)"]
        ESRI["Esri Living Atlas (World Countries Generalized)"]
    end

    subgraph VEL["2. ArcGIS Velocity (THWS Enterprise :7143)"]
        FEED["HTTP-Poller Feed (WGS 84)"]
        J1["Zweig 1: Join Features (Change geometry = No, Keep all)"]
        J2["Zweig 2: Join Features (Change geometry = Yes)"]
        OUT1["ISS_out_pos (StreamServer / FeatureServer)"]
        OUT2["ISS_out_countries (StreamServer / FeatureServer)"]
        FEED --> J1 --> OUT1
        FEED --> J2 --> OUT2
    end

    subgraph PHP["3. Optionale Server-Helfer (PHP)"]
        P1["iss-crew.php (30 Min. Cache, kein Mixed-Content)"]
        P2["thws-token.php (CORS-freier Token-Abruf)"]
    end

    subgraph CLIENT["4. Browser Web-App (Zero-Build ES Modules)"]
        BRIDGE["streamBridge.js & issService.js (WebSocket / REST / Fallback)"]
        ORBIT["orbitService.js (Orbit-Propagation, SGP4, Terminator)"]
        MAP["mapManager.js (3D SceneView + 2D MapView + 2D->3D Lifting)"]
        UI["ui.js (Telemetrie-HUD, Sichtbarkeit, Live-Cam, Modals)"]
        BRIDGE --> MAP
        BRIDGE --> ORBIT
        ORBIT --> MAP
        BRIDGE --> UI
        ORBIT --> UI
    end

    ON --> FEED
    OUT1 -->|"wss://subscribe oder REST /query"| BRIDGE
    OUT2 -->|"wss://subscribe oder REST /query"| BRIDGE
    WTI -->|"Live-Fallback / Hoehenanreicherung"| BRIDGE
    ESRI -->|"Spatial Join + Polyline-Intersect + 251 Zentroide"| BRIDGE
    ESRI -->|"Weltgrenzen & Laenderlabels"| MAP
    TLE --> ORBIT
    ASTROS --> P1 --> UI
    P2 -.->|"optional bei Code 499"| BRIDGE
```

---

## 3. Modularer Aufbau der Anwendung (Diagramm & Dateien)

### Zusammenspiel der Frontend-Module

```mermaid
flowchart LR
    HTML["index.html + styles.css"] --> APP["src/app.js (Hauptcontroller)"]
    CFG["config.js (Zentrale Konfiguration)"] --> APP
    SDK["src/arcgisLoader.js (ArcGIS SDK 4.32)"] --> APP

    subgraph DATA["Datenschicht"]
        ISS["src/issService.js (Pipeline & Watchdog)"]
        SJ["src/spatialJoinService.js (Spatial Join & Sweep)"]
        WS["src/streamBridge.js (WebSocket Bridge)"]
        GEO["src/geoUtils.js (Antimeridian & URL-Guard)"]
        CREW["src/crewService.js (Besatzung)"]
        DE["src/countryNamesDe.js (DE-Uebersetzung)"]
    end

    subgraph GEOENG["Orbit- & Karten-Engine"]
        ORB["src/orbitService.js (SGP4, Orbit, 2D-Gradient)"]
        MAP["src/mapManager.js (3D/2D Views & Layer)"]
        LM["src/labelManager.js (251 Labels & Decluttering)"]
        BM["src/basemaps.js (4 Grundkarten)"]
        LBL["src/worldLabelsDe.js (Label-Tiers)"]
        GLB["assets/iss.glb (3D-Modell)"]
        SAT["assets/vendor/satellite.min.js (Lokal)"]
    end

    subgraph VIEW["Benutzeroberflaeche"]
        UI["src/ui.js (HUD, Pass-Panel, Live-Cam, Modals)"]
    end

    APP --> ISS
    ISS --> SJ
    ISS --> WS
    ISS --> GEO
    ISS --> DE
    SJ --> GEO
    SJ --> DE
    APP --> CREW
    APP --> ORB
    ORB --> SAT
    APP --> MAP
    APP --> UI
    MAP --> LM
    MAP --> BM
    MAP --> GEO
    MAP --> GLB
    MAP --> ORB
    LM --> LBL
    LM --> DE
```

### Datei-Inventar

| Datei / Ordner | Aufgabe |
|---|---|
| `index.html` | Einstiegspunkt: lädt lokal gehostetes `satellite.min.js` (vor dem ArcGIS-AMD-Loader), ArcGIS Maps SDK 4.32, Google Fonts (`Plus Jakarta Sans` & `JetBrains Mono`), HUD-, Sichtbarkeits-, Live-Cam-Panels (sandboxed `<iframe>`) und Modals |
| `styles.css` | Editorial-GIS-Theme mit den Hauptfarben `#19194a` & `#e5e5c4` und Akzent `#bebd19`, responsive Layouts und abgestimmte ArcGIS-Widgets |
| `config.js` | **Zentrale Konfiguration** für Velocity-/StreamServer-URLs, Feldnamen-Mappings, 3D-Lifting-Parameter, Referenzstandort (`Würzburg THWS`), Whitelist-validiertes `localStorage` & flüchtiges `sessionStorage` für Tokens |
| `assets/iss.glb` | Lokales binäres 3D-glTF-2.0-Modell der ISS (4 PBR-Materialien, ~25 KB, CORS- und offline-sicher) |
| `assets/vendor/satellite.min.js` | Lokal gehosteter SGP4-Propagator (`satellite.js 5.0.0`, ~23 KB, keine externe CDN-Abhängigkeit) |
| `src/app.js` | Hauptcontroller: steuert Startsequenz, Daten-Pipeline, dauerhaften Stream-Ausfall-Watchdog (30 s) inkl. automatischer Selbstheilung, Velocity-verankerte Flugbahnen und UI-Events |
| `src/issService.js` | Daten-Pipeline: StreamServer, FeatureServer (POST mit GET-Fallback), Live-Fallback, Simulation und zentrales 2D→3D-Lifting |
| `src/spatialJoinService.js` | Räumliche Esri-World-Countries-Abfragen (Punkt-in-Polygon, Standortauflösung, 50-Min.-Polyline-Intersect + Ray-Casting für „Als Nächstes“) & Velocity-Felderkennung |
| `src/streamBridge.js` | Direkter WebSocket-Client für ArcGIS `StreamServer` (`/subscribe?outSR=4326`, Koordinaten-Normalisierung, Host-Konsistenzprüfung, 512-KB-Frame-Limit & Auto-Reconnect) |
| `src/geoUtils.js` | Gemeinsame Antimeridian-Split-Logik sowie strikte HTTPS-/WSS-URL-Validatoren |
| `src/mapManager.js` | Synchronisierte 3D-`SceneView` & 2D-`MapView`, 3D-glTF-ISS + 2D-SVG-ISS, weicher 24-stufiger 2D-Tag-/Nacht-Gradient (60-s-Throttle) & XSS-sichere DOM-Popups |
| `src/labelManager.js` | Lädt alle ~251 weltweiten Länderzentroide auf Deutsch und steuert das 4-stufige Maßstabs- & Screen-Kollisions-Decluttering |
| `src/orbitService.js` | Analytische Orbit-Propagation (`propagateOrbitFromAnchor`), SGP4-Sichtbarkeitsvorhersage (`predictPasses`), symmetrischer ±9°-Tag-/Nacht-Gradient (`computeNightTerminator`, `computeGroundSolarState`) & 3D-Schrägdistanz |
| `src/basemaps.js` | API-Key-freie Grundkarten: Satellit (DE), Dark Canvas (DE), OpenStreetMap (DE via `tile.openstreetmap.de`), Topographisch |
| `src/countryNamesDe.js` | Übersetzung aller Ländernamen ins Deutsche via `Intl.DisplayNames("de")` + Wörterbuch-Fallback |
| `src/worldLabelsDe.js` | Kuratierte Prioritäts-Koordinaten (Tier 1–3) für Hauptländer und Ozeane |
| `src/ui.js` | Steuert Telemetrie-HUD, Gebietskarte, Überflug-Verlauf, Sichtbarkeits-Panel, NASA Live-Cam (PiP inkl. bedingtem Velocity-Hinweis), Crew-Liste und Modals (0× `innerHTML`) |
| `src/crewService.js` | Ruft die aktuelle ISS-Besatzung von `./iss-crew.php` ab |
| `src/arcgisLoader.js` | Robuster Modullader (`$arcgis.import` mit AMD-`require`-Fallback inkl. Error-Handler) |
| `iss-crew.php` | Gehärteter PHP-Helfer (`GET/HEAD`, JSON-Whitelist-Sanitizing, privater `cache/`-Ordner mit `LOCK_EX` & `cache/.htaccess`) |
| `thws-token.php` | Lokaler XAMPP-Helfer (strikt auf `127.0.0.1`/`::1`, fester Endpunkt, TLS-Verifizierung, Localhost-CSRF-Schutz; auf öffentlichen Servern nicht mit ausrollen) |
| `.htaccess` | Apache-Härtung: `Options -Indexes`, `.glb`-MIME-Typ, Schutz für `.ps1`/`.md`/`.env`, Security-Header inkl. `Content-Security-Policy` und Cache-Regeln |
| `start-server.ps1` | Lokales Startskript (`--bind 127.0.0.1`) für lokale Tests ohne XAMPP |
| `docs/ui-3d-globe.png`, `docs/ui-2d-map.png` | Aktuelle Screenshots der 3D- und 2D-Ansicht für die Dokumentation |

---

## 4. Funktionsweise im Detail & Echtzeit-Ablauf

### Echtzeit-Datenzyklus & Client-seitiges 2D→3D-Lifting (Sequenzdiagramm)

```mermaid
sequenceDiagram
    participant V as ArcGIS Velocity (2D Stream/Feature)
    participant S as issService / streamBridge
    participant O as orbitService (Analytik & Sonne)
    participant M as mapManager (3D Scene / 2D Map)
    participant U as ui.js (Telemetrie & Live-Cam)

    V->>S: 2D-Punkt (Lon/Lat + Land) & Landespolygon
    Note over S: Workaround 1 (0 EUR): 2D-Punkt um reale Flughoehe (~420 km) anreichern
    S->>O: Aktueller Velocity-Anker + Flugrichtung
    O-->>M: Vergangene (~92 Min.) & zukuenftige (~93 Min.) Flugbahn (Antimeridian-Split)
    S->>M: 3D-ISS (absolute-height) + Nadir-Linie + Footprint + Landespolygon (on-the-ground)
    O->>U: Boden-Sonnenstand (Tag / Daemmerung / Nacht) + 3D-Schraegdistanz
    S->>U: Aktualisierte Telemetrie, Verlauf & "Als Naechstes"-Landesvorschau
```

### 4.1 ArcGIS Velocity Anbindung (StreamServer & FeatureServer)
- **Automatische Modus-Erkennung:** URLs mit `/StreamServer` starten automatisch den nativen WebSocket-Client (`src/streamBridge.js`). URLs mit `/FeatureServer/0` werden zyklisch per REST (`/query`) abgefragt.
- **3D-fähige Stream-Bridge:** Da Esris nativer `StreamLayer` in 3D-Web-Szenen (`SceneView`) technisch nicht unterstützt wird, liest `ArcGisStreamBridge` die WebSocket-URL aus `.../StreamServer?f=json`, abonniert `/subscribe?outSR=4326` und speist jedes 2D-Feature direkt in die 3D- und 2D-Layer ein.
- **Robuste Felderkennung:** `pickCountryNameField()` erkennt Standard-Attributnamen (`COUNTRY`, `NAME`, `ADMIN`, `LAND`) ebenso wie Velocity-Join-Namen (`join_COUNTRY`, `COUNTRY_1`).
- **Automatischer Live-Fallback & Selbstheilung:** Ist keine Velocity-URL gesetzt oder sendet der StreamServer > 30 s (bzw. 3× Intervall) keine neuen Positionsdaten (z. B. bei Velocity-Ausfall trotz offenem WebSocket), schaltet der dauerhafte Watchdog automatisch in den Live-Fallback (`api.wheretheiss.at` + Esri `World_Countries_(Generalized)`) und kehrt nahtlos zurück, sobald wieder frische Velocity-Daten eintreffen.

### 4.2 Workaround 1: 3D-Globus aus 2D-Velocity-Daten (0 €)
- Open Notify liefert ausschließlich 2D-Koordinaten (`latitude`/`longitude`), und ArcGIS Velocity stellt keine nativen 3D-Scene-Services bereit.
- Die Web-App hebt die 2D-Daten **client-seitig im Browser** in drei Stufen an:
  1. Eigenes Z-/Höhenfeld aus Velocity (automatische km/m-Erkennung),
  2. kostenlose Live-Höhenanreicherung (`wheretheiss.at`, 15 s Cache),
  3. konfigurierbare Nominalhöhe (`420 km`).
- In der 3D-Szene schwebt das lokale 3D-Modell (`assets/iss.glb`) auf `elevationInfo: { mode: "absolute-height" }`, verbunden über eine gestrichelte **Nadir-Linie (`#bebd19`)** mit dem Bodenpunkt und dem hervorgehobenen **Landespolygon (`on-the-ground`)**. Optional lässt sich die 3D-Höhe im Velocity-Dialog auf `2×` oder `3×` überhöhen.

### 4.3 Velocity-verankerte Flugbahnen & „Als Nächstes“-Ländervorschau
- **Exakte Verankerung an Velocity:** Vergangene (~92 Min., gestrichelt in Schiefer-Creme) und zukünftige (~93 Min., gestrichelt in `#bebd19`) Flugbahn werden analytisch aus den eingehenden Velocity-Punkten und der gemessenen Flugrichtung berechnet – dadurch schließt die Bahn mit **0,0000° Versatz** exakt an den ISS-Marker an, auch wenn Velocity einige Minuten hinter der Echtzeit liegt.
- **Antimeridian-Teilung:** Alle Bahnen werden bei $\pm 180^\circ$ Länge sauber gesplittet, sodass in der 2D-Karte keine Fehllinien quer über die Weltkarte entstehen.
- **„Als Nächstes“-Vorschau:** Ein GIS-Polyline-Intersect schneidet die nächsten 25 Minuten der Zukunftsbahn gegen `World_Countries_(Generalized)`, gefolgt von einem 10-Sekunden-Sweep (~75 km Auflösung) zur exakten chronologischen Bestimmung des nächsten Landes und der Ankunftszeit.

### 4.4 Sichtbarkeitsrechner (SGP4), Tag-/Nacht-Abgleich & 251 Deutsche Labels
- **Standort-Sichtbarkeit per Klick:** Über den Button **„Sichtbarkeit“** (oder den Schnellbutton **„Würzburg (THWS)“**) berechnet `OrbitService.predictPasses()` via **SGP4 (`satellite.js`)** und Live-NORAD-TLE alle optisch sichtbaren Überflüge der nächsten 5 Tage:
  - Höhe über dem Horizont $\ge 10^\circ$,
  - ISS im Sonnenlicht (zylindrischer Erdschattentest im ECI-System),
  - Beobachter in Dämmerung/Nacht (Sonnenhöhe $\le -6^\circ$).
- **Einheitlicher Tag-/Nacht-Gradient & Dämmerungszone (±9°):** Der weiche, 24-stufige 2D-Tag-/Nacht-Gradient (ohne harte Linie, exakte Mitte auf 0° Sonnenhöhe, 60-s-Throttle), die Telemetrie-Beleuchtung und das Status-Badge der **NASA ISS Live-Kamera** (`☀ Tagseite`, `◐ Dämmerungszone`, `☾ Nachtseite`) basieren auf exakt derselben ±9°-Berechnung (`computeGroundSolarState`). Der Hinweis zur Velocity-Verzögerung unter dem Live-Video wird ausschließlich eingeblendet, wenn ArcGIS Velocity tatsächlich aktiv ist.
- **~251 Deutsche Länderlabels & 4-stufiges Decluttering:** Beim Start werden alle weltweiten Länderzentroide (`returnCentroid=true`) geladen, über `Intl.DisplayNames("de")` übersetzt und maßstabsabhängig mit Screen-Kollisionsprüfung (`view.toScreen()`) überlappungsfrei dargestellt.

---

## 5. Vorbereitung für den Produktivbetrieb (`config.js`)

Tragt vor dem Hochladen eure produktiven ArcGIS-Velocity-URLs fest in [`config.js`](./config.js) ein, damit alle Besucher die Live-Daten direkt ohne manuelle Konfiguration sehen:

```js
export const APP_CONFIG = {
  dataSourceMode: "auto", // nutzt automatisch Velocity/StreamServer sobald URL gesetzt ist
  refreshIntervalMs: 5000,
  defaultViewMode: "3d",
  defaultBasemap: "satellite",

  velocity: {
    issFeatureLayerUrl:
      "https://gislabor101.fkv.thws.de:7143/arcgis/rest/services/ISS_out_pos/StreamServer",
    countryPolygonLayerUrl:
      "https://gislabor101.fkv.thws.de:7143/arcgis/rest/services/ISS_out_countries/StreamServer",
    issStreamLayerUrl: "",
    portalUrl: "https://gislabor101.fkv.thws.de/portal",
    apiKey: "" // leer lassen, wenn beide Services im Portal oeffentlich geteilt sind
  }
};
```

> **Wichtige Voraussetzungen für den Dauerbetrieb:**
> 1. **Öffentliche Freigabe im Portal:** Beide Velocity-Services (`ISS_out_pos`, `ISS_out_countries`) im THWS-Portal unter **Freigabe → Jeder (öffentlich)** teilen – dadurch entfällt `Code 499 (Token Required)` vollständig.
> 2. **HTTPS verwenden:** Moderne Browser verlangen auf Produktivseiten HTTPS für verschlüsselte `wss://`-WebSockets und YouTube-Embeds.
> 3. **Netzzugriff beachten:** Ist `gislabor101.fkv.thws.de:7143` nur intern im THWS-Netz/VPN erreichbar, benötigen externe Besucher außerhalb des Campus das THWS-VPN (oder die App schaltet automatisch auf den Live-Fallback um).

---

## 6. Installation auf einem permanenten Server

### Entscheidungsbaum: Welche Hosting-Option passt?

```mermaid
flowchart TD
    START["Permanenter Server fuer ISS Realtime-GIS"] --> Q1{"Eigener Server mit PHP vorhanden?"}
    Q1 -->|"Ja, Linux (Ubuntu/Debian)"| Q2{"Welcher Webserver?"}
    Q1 -->|"Ja, Windows Server"| OPTC["Option C: Windows + XAMPP Apache als Dienst"]
    Q1 -->|"Nein / schnell & kostenlos"| OPTD["Option D: Netlify Drop oder GitHub Pages"]
    Q2 -->|"Apache2 (empfohlen)"| OPTA["Option A: Linux + Apache2 + PHP + Let's Encrypt"]
    Q2 -->|"Nginx"| OPTB["Option B: Linux + Nginx + PHP-FPM + Let's Encrypt"]
```

---

### Option A: Linux-Server mit Apache2 + PHP + HTTPS (Empfohlen)

Unterstützt **alle** Funktionen ohne Einschränkung (`.htaccess`, `iss-crew.php`, `thws-token.php`, `.glb`-MIME-Typ, automatisches HTTPS). Getestet für Ubuntu 22.04 / 24.04 und Debian 12.

#### 1. Pakete installieren & Apache-Module aktivieren
```bash
sudo apt update
sudo apt install -y apache2 php libapache2-mod-php php-curl unzip certbot python3-certbot-apache
sudo a2enmod headers rewrite ssl
```

#### 2. Projektdateien auf den Server übertragen
```bash
# Lokal auf dem eigenen Rechner (oder per WinSCP / FileZilla):
scp -r iss-tracker user@dein-server.de:/tmp/

# Auf dem Server ins Webroot verschieben & Rechte setzen:
sudo rm -rf /var/www/iss-tracker
sudo mv /tmp/iss-tracker /var/www/iss-tracker
sudo chown -R www-data:www-data /var/www/iss-tracker
sudo chmod -R 755 /var/www/iss-tracker
```

#### 3. Apache VirtualHost anlegen
Datei `/etc/apache2/sites-available/iss-tracker.conf` erstellen:
```apache
<VirtualHost *:80>
    ServerName iss.deine-domain.de
    DocumentRoot /var/www/iss-tracker

    <Directory /var/www/iss-tracker>
        Options -Indexes +FollowSymLinks
        AllowOverride All
        Require all granted
    </Directory>

    # Korrekter MIME-Typ fuer das 3D-glTF-Modell (.glb)
    AddType model/gltf-binary .glb

    ErrorLog ${APACHE_LOG_DIR}/iss-tracker-error.log
    CustomLog ${APACHE_LOG_DIR}/iss-tracker-access.log combined
</VirtualHost>
```

Aktivieren, Syntax prüfen und Apache neu laden:
```bash
sudo a2ensite iss-tracker.conf
sudo apache2ctl configtest
sudo systemctl enable --now apache2
sudo systemctl reload apache2
```

#### 4. Firewall öffnen & kostenloses HTTPS (Let's Encrypt) aktivieren
```bash
# Falls UFW aktiv ist:
sudo ufw allow "Apache Full"

# SSL-Zertifikat ausstellen & automatische HTTP->HTTPS-Weiterleitung einrichten:
sudo certbot --apache -d iss.deine-domain.de
```
*(Die automatische Zertifikatserneuerung läuft über den integrierten `certbot.timer`.)*

---

### Option B: Linux-Server mit Nginx + PHP-FPM + HTTPS

#### 1. Pakete installieren & Dateien kopieren
```bash
sudo apt update
sudo apt install -y nginx php-fpm php-curl certbot python3-certbot-nginx
sudo mv /tmp/iss-tracker /var/www/iss-tracker
sudo chown -R www-data:www-data /var/www/iss-tracker
```

#### 2. Nginx Server-Block anlegen (`/etc/nginx/sites-available/iss-tracker`)
```nginx
server {
    listen 80;
    server_name iss.deine-domain.de;
    root /var/www/iss-tracker;
    index index.html;

    include /etc/nginx/mime.types;
    types {
        model/gltf-binary glb;
    }

    location / {
        try_files $uri $uri/ =404;
    }

    location ~* \.(ps1|md|bak|log|env|pem|key)$ {
        deny all;
    }

    location ^~ /cache/ {
        deny all;
    }

    location ~ \.php$ {
        include snippets/fastcgi-php.conf;
        fastcgi_pass unix:/run/php/php-fpm.sock;
    }

    add_header X-Content-Type-Options "nosniff" always;
    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;

    location ~* \.(html|js|css)$ {
        add_header Cache-Control "no-cache, must-revalidate";
    }
}
```

#### 3. Aktivieren & HTTPS einrichten
```bash
sudo ln -s /etc/nginx/sites-available/iss-tracker /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl enable --now nginx && sudo systemctl reload nginx
sudo certbot --nginx -d iss.deine-domain.de
```

---

### Option C: Windows-Server mit XAMPP / Apache als Windows-Dienst

1. Den kompletten Ordner `iss-tracker` nach `C:\xampp\htdocs\iss-tracker` kopieren (alternativ per Verzeichnis-Junction verknüpfen: `mklink /J C:\xampp\htdocs\iss-tracker C:\Pfad\zu\iss-tracker`).
2. In `C:\xampp\apache\conf\httpd.conf` prüfen:
   - `LoadModule headers_module modules/mod_headers.so` ist **aktiv** (kein `#` davor).
   - Im Block `<Directory "C:/xampp/htdocs">` stehen `Options Indexes FollowSymLinks`, `AllowOverride All` und `Require all granted`.
   - Ergänze `AddType model/gltf-binary .glb` im `<IfModule mime_module>`-Block.
3. Das **XAMPP Control Panel als Administrator** starten und links neben **Apache** das Häkchen bei **Svc (Windows-Dienst)** setzen → Apache startet nach jedem Server-Neustart automatisch.
4. In der Windows-Firewall eingehende Verbindungen auf **Port 80** und **Port 443** erlauben; für den öffentlichen Betrieb ein gültiges SSL-Zertifikat in `C:\xampp\apache\conf\extra\httpd-ssl.conf` hinterlegen.

---

### Option D: Kostenloses statisches Hosting (Netlify / GitHub Pages)

Ohne eigenen Server ist die Anwendung in unter 2 Minuten dauerhaft per HTTPS erreichbar:

- **Netlify Drop:** Den Ordner `iss-tracker` per Drag & Drop auf [app.netlify.com/drop](https://app.netlify.com/drop) ziehen → sofortige HTTPS-URL.
- **GitHub Pages:** Inhalt von `iss-tracker` in ein GitHub-Repository pushen → *Settings → Pages → Branch `main` / Root* aktivieren.

> **Hinweis zu statischem Hosting (ohne PHP):**
> - **Alle GIS-Kernfunktionen** (3D-Globus, 2D-Karte, ArcGIS Velocity StreamServer & FeatureServer, 3D-glTF-Modell, Flugbahnen, Sichtbarkeitsberechnung, ~251 deutsche Länderlabels, Live-Cam) laufen **zu 100 % rein im Browser ohne PHP**.
> - `thws-token.php` wird nicht benötigt, sobald die Velocity-Services im Portal auf **„Jeder (öffentlich)“** stehen.
> - `iss-crew.php` wird automatisch sauber abgefangen (die Crew-Sektion zeigt dann lediglich einen neutralen Hinweis, ohne Fehlermeldung).

---

## 7. Abnahme-Checkliste & Fehlerbehebung

### Funktions-Checkliste nach dem Deployment
- [ ] `https://<deine-domain>/` öffnet fehlerfrei (`0` Fehler in der Browser-Konsole `F12`).
- [ ] `https://<deine-domain>/assets/iss.glb` liefert HTTP `200` mit `model/gltf-binary` (3D-ISS-Modell sichtbar).
- [ ] `https://<deine-domain>/iss-crew.php` liefert gültiges JSON mit aktueller Besatzung (auf PHP-Servern).
- [ ] Beide Velocity-URLs (`ISS_out_pos`, `ISS_out_countries`) sind in `config.js` eingetragen und im Portal öffentlich geteilt.
- [ ] Alle Ansichten getestet: **3D-Globus ↔ 2D-Karte**, alle 4 Grundkarten, **Sichtbarkeit** (Kartenklick & Würzburg THWS) und **Live-Cam**.

### Häufige Probleme & Lösungen

| Symptom | Ursache | Lösung |
|---|---|---|
| `Code 499: Token Required` | Velocity-Services sind im THWS-Portal nicht öffentlich geteilt | Beide Services im Portal unter **Freigabe → Jeder (öffentlich)** freigeben oder lokal im Velocity-Dialog ein Token abrufen |
| WebSocket `wss://` bricht ab | Selbstsigniertes Zertifikat auf Port `7143`/`6143` oder fehlendes THWS-VPN | Einmalig `https://gislabor101.fkv.thws.de:7143/arcgis/rest/services/ISS_out_pos/StreamServer?f=json` im Browser öffnen & Zertifikat akzeptieren; Campusnetz/VPN prüfen |
| Alte Oberfläche nach Update | Browser-Cache | `mod_headers` aktivieren (`.htaccess`) oder Hard-Reload (`Strg + F5`) |
| 3D-Modell `iss.glb` fehlt | Server kennt `.glb`-MIME-Typ nicht | `model/gltf-binary` für `.glb` in Apache/Nginx eintragen (Option A/B) |
| Live-Cam weicht von Position ab | Verarbeitungsverzögerung in ArcGIS Velocity (einige Minuten) | Technisch bedingt; entsprechender Hinweis wird direkt unter dem Live-Video angezeigt |
