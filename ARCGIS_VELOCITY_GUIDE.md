# Anleitung: ArcGIS Velocity einrichten & mit der Web-App verbinden

**THWS | Studienbereich Geo | 4D-GIS – Portfolioaufgabe 2, Aufgabe d) Position der ISS**

Diese Schritt-für-Schritt-Anleitung zeigt, wie ihr **Teil 1** in ArcGIS Velocity aufbaut und die erzeugten Web-Services anschließend in diese Web-App (`config.js`) einbindet.

---

## Schritt 1: HTTP-Poller-Feed in ArcGIS Velocity anlegen

1. In **ArcGIS Velocity** → **Feeds** → **Create feed** → **HTTP** → **HTTP Poller**.
2. **URL:**
   ```text
   http://api.open-notify.org/iss-now.json
   ```
   *(Open Notify liefert JSON im Format `{"message":"success","timestamp":...,"iss_position":{"longitude":"...","latitude":"..."}}`.)*
3. **Method:** `GET`, **Data Format:** `JSON`.
4. **Schema prüfen:**
   - `iss_position.longitude` → Typ `Float64` (ggf. von String auf Float64 umstellen)
   - `iss_position.latitude` → Typ `Float64`
   - `timestamp` → Typ `Int64` (oder `Date`)
   - `message` → Typ `String` (kann pragmatisch als konstante Track-ID genutzt werden, da immer `"success"`, oder ihr legt in der Analyse per *Calculate Field* ein Feld `track_id = "ISS"` an)
5. **Key Properties:**
   - **Location:** `X/Y Fields` → X = `iss_position.longitude`, Y = `iss_position.latitude`, Spatial Reference = **WGS 84 (EPSG:4326)**
   - **Date/Time:** `timestamp` → Format **Epoch Seconds**
   - **Track ID:** `message` (oder später `track_id` in der Analyse)
6. **Polling-Intervall:** z. B. alle **10 Sekunden** (guter Kompromiss aus Echtzeit und ArcGIS-Velocity-Last).
7. Feed speichern (z. B. `ISS_OpenNotify_Feed`) und starten.

---

## Schritt 2: Real-Time Analytic (2 Zweige) erstellen

In **ArcGIS Velocity** → **Real-time analytics** → **Create real-time analytic** → Input: euer `ISS_OpenNotify_Feed`.

### Statischer Referenz-Layer (Weltländer)
Fügt als zusätzliche Datenquelle (**Add data source** → **Feature Layer**) einen Länder-Polygon-Layer hinzu, z. B. aus dem ArcGIS Living Atlas:
- **World Countries Generalized** (`COUNTRY`, `ISO`, `COUNTRYAFF`)
  *(Generalisierte Geometrien sind deutlich performanter in Echtzeit als hochaufgelöste Küstenlinien.)*

### Zweig 1: ISS-Position + Name des überflogenen Landes
1. Werkzeug **Join Features** an den ISS-Feed hängen:
   - **Target:** `ISS_OpenNotify_Feed`
   - **Join:** `World Countries Generalized`
   - **Spatial Relationship:** `Intersects`
   - **Join Operation:** `Join one to one`
   - **Change geometry of target feature to geometry of join feature:** **`No`** *(WICHTIG: Punkt-Geometrie der ISS bleibt erhalten!)*
   - **Keep all target features:** **`Yes`** *(WICHTIG: Die ISS fliegt ~70 % der Zeit über Ozeane – ohne diese Option würden alle Ozean-Positionen verworfen!)*
2. **Output 1a (Pflicht für 3D & 2D): Feature Layer**
   - Name z. B.: `ISS_Position_Live`
   - **Data storage:** `Keep all features` mit **Data retention** z. B. `2 Hours` *(so liefert der Layer automatisch auch die aktuelle Flugbahn/Ground-Track!)*
3. **Output 1b (Optional, nur für 2D): Stream Layer**
   - Name z. B.: `ISS_Position_Stream`
   - *(Hinweis aus der Aufgabenstellung: Stream-Services funktionieren nicht in 3D-Web-Szenen – unsere Web-App nutzt ihn automatisch nur im 2D-Modus und schaltet in 3D auf den Feature Layer um.)*

### Zweig 2: Geometrie des überflogenen Landes als zusätzlicher Datensatz
1. Ein **zweites Werkzeug `Join Features`** parallel an den ISS-Feed hängen:
   - **Target:** `ISS_OpenNotify_Feed`
   - **Join:** `World Countries Generalized`
   - **Spatial Relationship:** `Intersects`
   - **Join Operation:** `Join one to one`
   - **Change geometry of target feature to geometry of join feature:** **`Yes`** *(ENTSCHEIDEND: Ersetzt die ISS-Punktgeometrie durch die Polygon-Geometrie des getroffenen Landes!)*
   - **Keep all target features:** **`No`** *(nur ausgeben, wenn tatsächlich ein Land überflogen wird)*
2. **Output 2: Feature Layer (Polygon)**
   - Name z. B.: `ISS_Current_Country`
   - **Data storage:** `Keep latest feature` (pro Track-ID) – so enthält der Layer immer genau das aktuell überflogene Land.
   - *(Smart-Verhalten in unserer Web-App: Wenn die ISS über den Ozean fliegt, erkennt die App am fehlenden Landesnamen in Output 1a, dass keine Landfläche überflogen wird, und blendet das letzte Land-Polygon sauber aus!)*

3. Real-Time Analytic speichern und **Start** klicken.

---

## Schritt 3: Services in ArcGIS Online freigeben

1. Öffnet in **ArcGIS Online** unter **Eigene Inhalte** die erzeugten gehosteten Feature Layer (`ISS_Position_Live`, `ISS_Current_Country` und ggf. `ISS_Position_Stream`).
2. Setzt die Freigabe auf **Jeder (öffentlich)**, damit eure Abgabe-URL ohne ArcGIS-Login direkt aufrufbar ist.
3. Kopiert auf der jeweiligen Elementseite ganz unten die **REST-URL** (inkl. `/0` am Ende bei FeatureServern):
   - `https://services1.arcgis.com/<ORG_ID>/arcgis/rest/services/ISS_Position_Live/FeatureServer/0`
   - `https://services1.arcgis.com/<ORG_ID>/arcgis/rest/services/ISS_Current_Country/FeatureServer/0`

---

## Schritt 4: Services in der Web-App einbinden

### Variante A: Schnell im Browser testen
Klickt oben rechts in der Web-App auf **„Velocity“**, fügt die kopierten URLs ein und klickt auf **„Übernehmen & verbinden“**.

### Variante B: Dauerhaft für die Abgabe speichern (`config.js`)
Tragt eure URLs in [`config.js`](./config.js) ein:

```js
velocity: {
  issFeatureLayerUrl: "https://services1.arcgis.com/.../ISS_Position_Live/FeatureServer/0",
  issStreamLayerUrl: "", // optional für 2D
  countryPolygonLayerUrl: "https://services1.arcgis.com/.../ISS_Current_Country/FeatureServer/0",
  apiKey: "" // leer lassen, wenn Services öffentlich sind
}
```

Sobald `issFeatureLayerUrl` gesetzt ist, schaltet die App im Modus `dataSourceMode: "auto"` automatisch auf **ArcGIS Velocity · LIVE** um.

---

## Schritt 5: Lokal starten & veröffentlichen (Abgabe-URL)

### Lokal starten (ohne Node.js)
```powershell
cd iss-tracker
python -m http.server 8080
```
Danach im Browser öffnen: `http://localhost:8080`

### Kostenlos online hosten (für die Abgabe per Mail)
Da das Projekt **Zero-Build** (reines HTML/CSS/JS) ist, könnt ihr den Ordner `iss-tracker` direkt veröffentlichen:
- **Netlify Drop:** Ordner `iss-tracker` einfach auf [app.netlify.com/drop](https://app.netlify.com/drop) ziehen → sofortige HTTPS-URL.
- **GitHub Pages:** Ordner in ein GitHub-Repository pushen und unter *Settings → Pages* aktivieren.
