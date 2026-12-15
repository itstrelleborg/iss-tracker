/**
 * MapManager – Verwaltet die umschaltbare 3D-Web-Szene (SceneView) und 2D-Karte (MapView)
 * mit dem ArcGIS Maps SDK for JavaScript (4.32 ESM via $arcgis.import).
 *
 * Features:
 * - Nahtloses Umschalten zwischen 3D-Globus (ISS auf echter Flughöhe ~420 km + Nadir-Linie)
 *   und 2D-Karte (inkl. Maßstabsleiste & optionalem ArcGIS Velocity StreamLayer).
 * - Automatische Antimeridian-Teilung (±180° Länge) für fehlerfreie Flugbahnen in 2D/3D.
 * - Geodätischer Sichtbarkeits-Footprint (~2.200 km Radius).
 * - Hervorgehobene Polygon-Geometrie des aktuell überflogenen Landes.
 * - Umschaltbare Echtzeit-Sonnenbeleuchtung (Tag/Nacht-Grenze) im 3D-Globus.
 */

import { createBasemapCatalog } from "./basemaps.js";
import { importArcGisModules } from "./arcgisLoader.js";
import { computeNightTerminator } from "./orbitService.js";
import { splitTrackAtAntimeridian } from "./geoUtils.js";
import { WorldLabelManager } from "./labelManager.js";

/**
 * Lokales Hochkontrast-SVG-Symbol der Internationalen Raumstation für die 2D-Ansicht
 * (als eigene Datei unter ./assets/iss-2d.svg, damit WebGL-Worker & CSP in allen Browsern funktionieren)
 */
const ISS_ICON_URL = new URL("../assets/iss-2d.svg", import.meta.url).href;

/**
 * Feste Kamera-Parameter für den ISS-Verfolgungsmodus (Auto-Follow).
 * Ein konstanter Maßstab (`scale`) in 3D verhindert den Zoom-Drift, der entsteht,
 * wenn `this.view.zoom` bei jedem Update erneut an `SceneView.goTo()` übergeben wird.
 */
const FOLLOW_SCALE_3D = 42000000;
const FOLLOW_TILT_3D = 32;
const FOLLOW_HEADING_3D = 0;
const FOLLOW_ZOOM_2D = 3.5;

/**
 * Erzeugt XSS-sicheren Popup-Inhalt ausschließlich über DOM-Knoten & textContent
 * (verhindert HTML-Injection durch externe Velocity-/Feature-Attribute).
 */
function buildSafePopupContent(rows) {
  const wrap = document.createElement("div");
  wrap.style.cssText = "font-family: system-ui, sans-serif; font-size: 13px; line-height: 1.5;";
  for (const [label, value] of rows) {
    if (value === null || value === undefined || value === "") continue;
    const line = document.createElement("div");
    const bold = document.createElement("b");
    bold.textContent = `${label}: `;
    line.appendChild(bold);
    line.appendChild(document.createTextNode(String(value)));
    wrap.appendChild(line);
  }
  return wrap;
}

export class MapManager {
  constructor(containerId, config, callbacks = {}) {
    this.containerId = containerId;
    this.config = config;
    this.callbacks = callbacks;

    this.modules = null;
    this.basemaps = null;
    this.map = null;
    this.view = null;

    this.viewMode = config.defaultViewMode || "3d";
    this.basemapId = config.defaultBasemap || "satellite";
    this.followIss = true;
    this.realSunLighting = true;

    this.layerVisibility = {
      country: true,
      footprint: true,
      track: true,
      pastTrack: true,
      futureTrack: true,
      worldBorders: true
    };

    this.layers = {};
    this.streamLayer = null;
    this.lastSnapshot = null;
    this.pastTrackPoints = [];
    this.futureTrackPoints = [];
    this.observerLocation = null;
    this.pickLocationMode = false;
    this.hasInitialCameraFocus = false;
    this.dragHandle = null;
    this.pointerHandle = null;
    this.clickHandle = null;
    this.stationaryHandle = null;
    this.labelManager = null;
    this._lastNightShadowMs = 0;
  }

  async init() {
    const [
      esriConfig,
      Map,
      SceneView,
      MapView,
      GraphicsLayer,
      FeatureLayer,
      Graphic,
      Point,
      Polyline,
      Polygon,
      geometryEngine,
      ScaleBar,
      Compass
    ] = await importArcGisModules([
      "@arcgis/core/config.js",
      "@arcgis/core/Map.js",
      "@arcgis/core/views/SceneView.js",
      "@arcgis/core/views/MapView.js",
      "@arcgis/core/layers/GraphicsLayer.js",
      "@arcgis/core/layers/FeatureLayer.js",
      "@arcgis/core/Graphic.js",
      "@arcgis/core/geometry/Point.js",
      "@arcgis/core/geometry/Polyline.js",
      "@arcgis/core/geometry/Polygon.js",
      "@arcgis/core/geometry/geometryEngine.js",
      "@arcgis/core/widgets/ScaleBar.js",
      "@arcgis/core/widgets/Compass.js"
    ]);

    this.modules = {
      esriConfig,
      Map,
      SceneView,
      MapView,
      GraphicsLayer,
      FeatureLayer,
      StreamLayer: null,
      Graphic,
      Point,
      Polyline,
      Polygon,
      geometryEngine,
      ScaleBar,
      Compass
    };

    // Hinweis: esriConfig.apiKey NICHT pauschal mit einem THWS-Enterprise-Token belegen,
    // da sonst öffentliche ArcGIS-Online-Layer (wie Weltweite Landesgrenzen) 498 Invalid Token liefern!
    if (this.config.velocity?.portalUrl) {
      esriConfig.portalUrl = this.config.velocity.portalUrl;
    }

    this.basemaps = await createBasemapCatalog();

    // Weltweiter Landesgrenzen-Kontextlayer (deutlich sichtbare Linien auf Satellit & Dark)
    this.layers.worldBorders = new FeatureLayer({
      title: "Weltweite Landesgrenzen (Kontext)",
      url: this.config.fallback.worldCountriesFeatureUrl,
      visible: this.layerVisibility.worldBorders,
      elevationInfo: { mode: "on-the-ground" },
      popupEnabled: false,
      renderer: {
        type: "simple",
        symbol: {
          type: "simple-fill",
          color: [0, 0, 0, 0],
          outline: {
            color: [229, 229, 196, 0.36],
            width: 1.0
          }
        }
      }
    });

    // Layer 0b: Deutsche Länder- & Ozeanbeschriftungen (für Satellit & Dark Canvas)
    this.layers.germanLabels = new GraphicsLayer({
      title: "Deutsche Kartenbeschriftung",
      elevationInfo: { mode: "on-the-ground" },
      visible: this.basemapId === "satellite" || this.basemapId === "dark"
    });
    this.labelManager = new WorldLabelManager(this.layers.germanLabels, { Graphic, Point });
    this.labelManager.populate();
    // Alle ~250 Länder weltweit asynchron mit Esri-Zentroiden & deutschen Namen nachladen
    this.labelManager.loadAllWorldCountries(
      this.config.fallback?.worldCountriesFeatureUrl,
      () => this.labelManager?.declutter(this.view, this.viewMode)
    );

    // Layer 0c: 2D Tag-/Nacht-Gradient (weicher Übergang ohne fixe Linie, nur in 2D sichtbar)
    this.layers.nightShadow = new GraphicsLayer({
      title: "Tag-/Nacht-Gradient (2D)",
      elevationInfo: { mode: "on-the-ground" },
      effect: "blur(4px)",
      visible: this.viewMode === "2d" && this.realSunLighting
    });

    // Layer 1: Hervorgehobenes Land (Ausgabe 2 aus ArcGIS Velocity / Spatial Join)
    this.layers.country = new GraphicsLayer({
      title: "Aktuell überflogenes Land (Polygon)",
      elevationInfo: { mode: "on-the-ground" },
      visible: this.layerVisibility.country
    });

    // Layer 2: Sichtbarkeits-Footprint (~2.200 km Horizontkreis)
    this.layers.footprint = new GraphicsLayer({
      title: "Sichtbarkeitsbereich (Footprint)",
      elevationInfo: { mode: "on-the-ground" },
      visible: this.layerVisibility.footprint
    });

    // Layer 2b: Vergangene Boden-Flugbahn VOR Seitenaufruf (gestrichelt)
    this.layers.pastGroundTrack = new GraphicsLayer({
      title: "Bisheriger Verlauf vor Seitenaufruf (Ground-Track)",
      elevationInfo: { mode: "on-the-ground" },
      visible: this.layerVisibility.pastTrack
    });

    // Layer 2c: Vergangener 3D-Orbit VOR Seitenaufruf (gestrichelt, nur in 3D)
    this.layers.pastOrbit3d = new GraphicsLayer({
      title: "Bisheriger 3D-Orbit vor Seitenaufruf",
      elevationInfo: { mode: "absolute-height" },
      visible: this.viewMode === "3d" && this.layerVisibility.pastTrack
    });

    // Layer 2d: Zukünftige Boden-Flugbahn (~93 Min. Vorhersage, grün gestrichelt)
    this.layers.futureGroundTrack = new GraphicsLayer({
      title: "Zukünftige Flugbahn – nächste Umrundung (Ground-Track)",
      elevationInfo: { mode: "on-the-ground" },
      visible: this.layerVisibility.futureTrack
    });

    // Layer 2e: Zukünftiger 3D-Orbit (~93 Min. Vorhersage, nur in 3D)
    this.layers.futureOrbit3d = new GraphicsLayer({
      title: "Zukünftiger 3D-Orbit – nächste Umrundung",
      elevationInfo: { mode: "absolute-height" },
      visible: this.viewMode === "3d" && this.layerVisibility.futureTrack
    });

    // Layer 3: Boden-Flugbahn (Ground-Track seit Seitenaufruf) + Nadir-Bodenpunkt
    this.layers.groundTrack = new GraphicsLayer({
      title: "Flugbahn (Ground-Track)",
      elevationInfo: { mode: "on-the-ground" },
      visible: this.layerVisibility.track
    });

    // Layer 4: 3D-Orbit & vertikale Nadir-Verbindungslinie (nur in 3D sichtbar)
    this.layers.orbit3d = new GraphicsLayer({
      title: "3D-Orbit & Nadir-Linie (~420 km)",
      elevationInfo: { mode: "absolute-height" },
      visible: this.viewMode === "3d" && this.layerVisibility.track
    });

    // Layer 4b: Gewählter Beobachtungsstandort (Sichtbarkeitsprüfung)
    this.layers.observer = new GraphicsLayer({
      title: "Gewählter Beobachtungsstandort",
      elevationInfo: { mode: "on-the-ground" }
    });

    // Layer 5: ISS-Marker (in 3D auf echter Flughöhe, in 2D direkt auf der Karte)
    this.layers.iss = new GraphicsLayer({
      title: "Internationale Raumstation (ISS)",
      elevationInfo: { mode: this.viewMode === "3d" ? "absolute-height" : "on-the-ground" }
    });

    this.map = new Map({
      basemap: this.basemaps[this.basemapId] || this.basemaps.satellite,
      ground: "world-elevation",
      layers: [
        this.layers.worldBorders,
        this.layers.nightShadow,
        this.layers.germanLabels,
        this.layers.country,
        this.layers.footprint,
        this.layers.pastGroundTrack,
        this.layers.pastOrbit3d,
        this.layers.futureGroundTrack,
        this.layers.futureOrbit3d,
        this.layers.groundTrack,
        this.layers.orbit3d,
        this.layers.observer,
        this.layers.iss
      ]
    });

    await this._mountView(this.viewMode);
    this._syncVelocityStreamLayer();
  }

  /**
   * Erzeugt und mounted entweder die 3D SceneView oder 2D MapView im Container.
   */
  async _mountView(mode) {
    const { SceneView, MapView, ScaleBar, Compass } = this.modules;

    let savedCenter = [10.0, 49.8]; // Startblick auf Mitteleuropa / Würzburg
    let savedZoom = 3;

    if (this.view) {
      if (this.view.center) {
        savedCenter = [this.view.center.longitude, this.view.center.latitude];
      }
      if (typeof this.view.zoom === "number" && Number.isFinite(this.view.zoom)) {
        savedZoom = Math.max(2, Math.min(8, Math.round(this.view.zoom)));
      }
      this.dragHandle?.remove();
      this.pointerHandle?.remove();
      this.clickHandle?.remove();
      this.stationaryHandle?.remove();
      // WICHTIG in ArcGIS SDK 4.x: Map und Container vor destroy() lösen,
      // sonst zerstört view.destroy() die gemeinsame Map inkl. aller Layer!
      const oldView = this.view;
      this.view = null;
      oldView.map = null;
      oldView.container = null;
      oldView.destroy();
    } else if (this.lastSnapshot) {
      savedCenter = [this.lastSnapshot.lon, this.lastSnapshot.lat];
    }

    const containerEl = document.getElementById(this.containerId);
    if (containerEl) {
      containerEl.replaceChildren();
    }

    this.viewMode = mode;

    // Layer-Höhenmodus an 2D/3D anpassen
    this.layers.orbit3d.visible = mode === "3d" && this.layerVisibility.track;
    this.layers.pastOrbit3d.visible = mode === "3d" && this.layerVisibility.pastTrack;
    this.layers.futureOrbit3d.visible = mode === "3d" && this.layerVisibility.futureTrack;
    if (this.layers.nightShadow) {
      this.layers.nightShadow.visible = mode === "2d" && this.realSunLighting;
    }
    this.layers.iss.elevationInfo = {
      mode: mode === "3d" ? "absolute-height" : "on-the-ground"
    };

    if (mode === "3d") {
      this.view = new SceneView({
        container: this.containerId,
        map: this.map,
        camera: {
          position: {
            longitude: savedCenter[0],
            latitude: Math.max(-68, Math.min(68, savedCenter[1] - 15)),
            z: 7600000
          },
          tilt: 32,
          heading: 0
        },
        environment: {
          background: {
            type: "color",
            color: [17, 17, 54, 1]
          },
          starsEnabled: true,
          atmosphereEnabled: true,
          lighting: {
            type: "sun",
            date: new Date(),
            directShadowsEnabled: false,
            cameraTrackingEnabled: !this.realSunLighting
          }
        },
        popup: {
          dockEnabled: false,
          collapseEnabled: true
        },
        ui: {
          components: ["zoom", "navigation-toggle"]
        }
      });

      const compass = new Compass({ view: this.view });
      this.view.ui.add(compass, "top-right");
      this.view.ui.move("zoom", "top-right");
      this.view.ui.move("navigation-toggle", "top-right");
    } else {
      this.view = new MapView({
        container: this.containerId,
        map: this.map,
        center: savedCenter,
        zoom: savedZoom,
        constraints: {
          minZoom: 2,
          maxZoom: 14
        },
        popup: {
          dockEnabled: false,
          collapseEnabled: true
        },
        ui: {
          components: ["zoom"]
        }
      });

      const compass = new Compass({ view: this.view });
      const scaleBar = new ScaleBar({
        view: this.view,
        unit: "metric",
        style: "line"
      });
      this.view.ui.add(compass, "top-right");
      this.view.ui.move("zoom", "top-right");
      this.view.ui.add(scaleBar, "bottom-right");
    }

    await this.view.when();

    // Wenn der Nutzer manuell die Karte verschiebt, Auto-Follow sauber pausieren
    this.dragHandle = this.view.on("drag", (event) => {
      if (event.action === "start" && this.followIss) {
        this.followIss = false;
        this.callbacks.onFollowChanged?.(false);
      }
    });

    // Live-Mauskoordinaten (WGS 84) für GIS-Statusleiste
    this.pointerHandle = this.view.on("pointer-move", (event) => {
      const mapPoint = this.view.toMap({ x: event.x, y: event.y });
      if (mapPoint && Number.isFinite(mapPoint.latitude) && Number.isFinite(mapPoint.longitude)) {
        this.callbacks.onPointerCoords?.(mapPoint.latitude, mapPoint.longitude);
      }
    });

    // Klick-Handler für interaktive Standortwahl ("Wann sehe ich die ISS?")
    this.clickHandle = this.view.on("click", (event) => {
      if (!this.pickLocationMode) return;
      event.stopPropagation();
      const pt = event.mapPoint || this.view.toMap({ x: event.x, y: event.y });
      if (!pt || !Number.isFinite(pt.latitude) || !Number.isFinite(pt.longitude)) {
        return;
      }
      this.setPickLocationMode(false);
      this.setObserverLocation(pt.latitude, pt.longitude);
      this.callbacks.onLocationPicked?.(pt.latitude, pt.longitude);
    });

    // Automatisches Label-Decluttering nach jeder Kamera-/Zoom-Bewegung
    this.stationaryHandle = this.view.watch("stationary", (isStationary) => {
      if (isStationary) {
        this.labelManager?.declutter(this.view, this.viewMode);
      }
    });

    this._syncVelocityStreamLayer();
    this.labelManager?.declutter(this.view, this.viewMode);

    // Vergangenen Verlauf, zukünftige Flugbahn, 2D-Nachtschatten & Standort-Pin neu zeichnen
    if (mode === "2d") {
      this._renderNightShadow2d(new Date(this.lastSnapshot?.timestampMs || Date.now()), { force: true });
    }
    if (this.pastTrackPoints.length > 1) {
      this._renderPastTrack();
    }
    if (this.futureTrackPoints.length > 1) {
      this._renderFutureTrack();
    }
    if (this.observerLocation) {
      this._renderObserverPin();
    }

    // Aktuelle Grafik sofort im neuen View-Modus neu zeichnen
    if (this.lastSnapshot) {
      this.updateIss(this.lastSnapshot, { forceCenter: this.followIss });
    }
  }

  /**
   * Bindet optionalen ArcGIS Velocity StreamLayer NUR in 2D ein (da Stream-Services
   * laut ArcGIS-Spezifikation & Aufgabenstellung nicht in 3D-Web-Szenen unterstützt werden).
   */
  async _syncVelocityStreamLayer() {
    if (this.streamLayer) {
      this.map.remove(this.streamLayer);
      this.streamLayer = null;
    }

    const primaryUrl = this.config.velocity?.issFeatureLayerUrl?.trim() || "";
    const streamUrl = this.config.velocity?.issStreamLayerUrl?.trim() || "";
    // Wenn Feld 1 bereits ein StreamServer ist, übernimmt unsere WebSocket-Bridge 3D & 2D komplett!
    if (/\/StreamServer\/?$/i.test(primaryUrl) || !streamUrl || streamUrl === primaryUrl) {
      this.callbacks.onStreamNotice?.(null);
      return;
    }

    if (this.viewMode === "2d") {
      if (!this.modules.StreamLayer) {
        const [StreamLayer] = await importArcGisModules(["@arcgis/core/layers/StreamLayer.js"]);
        this.modules.StreamLayer = StreamLayer;
      }
      const { StreamLayer } = this.modules;
      this.streamLayer = new StreamLayer({
        url: streamUrl,
        title: "ISS Live-Stream (ArcGIS Velocity)",
        purgeOptions: {
          displayCount: 50,
          age: 15
        },
        renderer: {
          type: "simple",
          symbol: {
            type: "simple-marker",
            style: "circle",
            size: 8,
            color: [190, 189, 25, 0.9],
            outline: { color: [25, 25, 74, 0.95], width: 1.5 }
          }
        }
      });
      this.map.add(this.streamLayer);
      this.callbacks.onStreamNotice?.({
        type: "active",
        text: "2D-Karte nutzt ArcGIS Velocity Stream-Service aktiv in Echtzeit."
      });
    } else {
      this.callbacks.onStreamNotice?.({
        type: "info",
        text: "3D-Szene nutzt den Velocity Feature-Service (Stream-Services werden in Web-Szenen nicht unterstützt)."
      });
    }
  }

  async setViewMode(mode) {
    if (mode === this.viewMode) return;
    await this._mountView(mode);
  }

  setBasemap(basemapId) {
    if (!this.basemaps || !this.basemaps[basemapId]) return;
    this.basemapId = basemapId;
    this.map.basemap = this.basemaps[basemapId];
    if (this.layers.germanLabels) {
      this.layers.germanLabels.visible = basemapId === "satellite" || basemapId === "dark";
      if (this.layers.germanLabels.visible) {
        this.labelManager?.declutter(this.view, this.viewMode);
      }
    }
  }

  setFollowIss(enabled) {
    this.followIss = Boolean(enabled);
    if (this.followIss && this.lastSnapshot) {
      this.centerOnIss();
    }
  }

  setRealSunLighting(enabled) {
    this.realSunLighting = Boolean(enabled);
    if (this.viewMode === "3d" && this.view?.environment?.lighting) {
      this.view.environment.lighting.cameraTrackingEnabled = !this.realSunLighting;
      if (this.realSunLighting) {
        this.view.environment.lighting.date = new Date();
      }
    }
    if (this.layers.nightShadow) {
      this.layers.nightShadow.visible = this.viewMode === "2d" && this.realSunLighting;
      if (this.layers.nightShadow.visible) {
        this._renderNightShadow2d(new Date(this.lastSnapshot?.timestampMs || Date.now()), { force: true });
      }
    }
  }

  _renderNightShadow2d(date = new Date(), { force = false } = {}) {
    if (!this.modules || !this.layers.nightShadow) return;
    const ts = date.getTime();
    // 60-Sekunden-Throttle: Sonne bewegt sich in 60 s nur um ~0,25° -> spart >90 % GPU-Geometrie-Rebuilds
    if (!force && this._lastNightShadowMs && Math.abs(ts - this._lastNightShadowMs) < 60000) {
      return;
    }
    this._lastNightShadowMs = ts;

    const { Graphic, Polygon } = this.modules;
    const { gradientBands } = computeNightTerminator(date);

    this.layers.nightShadow.removeAll();
    const graphics = gradientBands.map(
      (band) =>
        new Graphic({
          geometry: new Polygon({
            rings: band.rings,
            spatialReference: { wkid: 4326 }
          }),
          symbol: {
            type: "simple-fill",
            color: [25, 25, 74, band.alpha],
            outline: { color: [0, 0, 0, 0], width: 0 }
          }
        })
    );
    this.layers.nightShadow.addMany(graphics);
  }

  setLayerVisibility(key, visible) {
    this.layerVisibility[key] = Boolean(visible);
    if (key === "country" && this.layers.country) {
      this.layers.country.visible = visible;
    } else if (key === "footprint" && this.layers.footprint) {
      this.layers.footprint.visible = visible;
    } else if (key === "track") {
      if (this.layers.groundTrack) this.layers.groundTrack.visible = visible;
      if (this.layers.orbit3d) this.layers.orbit3d.visible = visible && this.viewMode === "3d";
    } else if (key === "pastTrack") {
      if (this.layers.pastGroundTrack) this.layers.pastGroundTrack.visible = visible;
      if (this.layers.pastOrbit3d)
        this.layers.pastOrbit3d.visible = visible && this.viewMode === "3d";
    } else if (key === "futureTrack") {
      if (this.layers.futureGroundTrack) this.layers.futureGroundTrack.visible = visible;
      if (this.layers.futureOrbit3d)
        this.layers.futureOrbit3d.visible = visible && this.viewMode === "3d";
    } else if (key === "worldBorders" && this.layers.worldBorders) {
      this.layers.worldBorders.visible = visible;
    }
  }

  /**
   * Gemeinsame Orbit-Render-Logik für vergangene und zukünftige 2D/3D-Flugbahnen.
   */
  _renderOrbitTrack(points, groundLayer, orbitLayer, { groundColor, orbitColor, width2d, width3d, style }) {
    if (!this.modules || !groundLayer) return;
    const { Graphic, Polyline } = this.modules;
    const exaggeration = Math.max(
      1,
      Math.min(5, Number(this.config.elevationLifting?.exaggerationFactor) || 1)
    );

    groundLayer.removeAll();
    orbitLayer.removeAll();

    if (points.length < 2) return;

    const groundPaths = splitTrackAtAntimeridian(points, false);
    if (groundPaths.length > 0) {
      groundLayer.add(
        new Graphic({
          geometry: new Polyline({
            paths: groundPaths,
            spatialReference: { wkid: 4326 }
          }),
          symbol: {
            type: "simple-line",
            color: groundColor,
            width: width2d,
            style
          }
        })
      );
    }

    if (this.viewMode === "3d") {
      const orbit3dPaths = splitTrackAtAntimeridian(points, true, exaggeration);
      if (orbit3dPaths.length > 0) {
        orbitLayer.add(
          new Graphic({
            geometry: new Polyline({
              paths: orbit3dPaths,
              spatialReference: { wkid: 4326 }
            }),
            symbol: {
              type: "simple-line",
              color: orbitColor,
              width: width3d,
              style
            }
          })
        );
      }
    }
  }

  /**
   * Setzt die Punkte des vergangenen Orbits (vor Seitenaufruf) und zeichnet sie gestrichelt.
   */
  setPastTrack(points) {
    this.pastTrackPoints = Array.isArray(points) ? points : [];
    this._renderPastTrack();
  }

  _renderPastTrack() {
    this._renderOrbitTrack(
      this.pastTrackPoints,
      this.layers.pastGroundTrack,
      this.layers.pastOrbit3d,
      {
        groundColor: [168, 173, 214, 0.82],
        orbitColor: [186, 192, 232, 0.88],
        width2d: 2.1,
        width3d: 2.2,
        style: "dash"
      }
    );
  }

  /**
   * Setzt die Punkte der prognostizierten zukünftigen Flugbahn (~93 Min.) und zeichnet sie.
   */
  setFutureTrack(points) {
    this.futureTrackPoints = Array.isArray(points) ? points : [];
    this._renderFutureTrack();
  }

  _renderFutureTrack() {
    this._renderOrbitTrack(
      this.futureTrackPoints,
      this.layers.futureGroundTrack,
      this.layers.futureOrbit3d,
      {
        groundColor: [190, 189, 25, 0.90],
        orbitColor: [190, 189, 25, 0.96],
        width2d: 2.3,
        width3d: 2.5,
        style: "short-dash"
      }
    );
  }

  /**
   * Aktiviert / deaktiviert den interaktiven Klick-Modus zur Standortwahl auf der Karte/dem Globus.
   */
  setPickLocationMode(enabled) {
    this.pickLocationMode = Boolean(enabled);
    // Auto-Follow automatisch pausieren, damit der Globus beim Zielen nicht wegspringt
    if (this.pickLocationMode && this.followIss) {
      this.followIss = false;
      this.callbacks.onFollowChanged?.(false);
    }
    const container = document.getElementById(this.containerId);
    if (container) {
      container.classList.toggle("pick-mode", this.pickLocationMode);
    }
    this.callbacks.onPickModeChanged?.(this.pickLocationMode);
  }

  setObserverLocation(lat, lon, label = "Gewählter Standort") {
    this.observerLocation = { lat, lon, label };
    this._renderObserverPin();
  }

  clearObserverLocation() {
    this.observerLocation = null;
    this.layers.observer?.removeAll();
  }

  _renderObserverPin() {
    if (!this.modules || !this.layers.observer) return;
    this.layers.observer.removeAll();
    if (!this.observerLocation) return;

    const { Graphic, Point } = this.modules;
    const { lat, lon, label } = this.observerLocation;
    const pt = new Point({
      longitude: lon,
      latitude: lat,
      spatialReference: { wkid: 4326 }
    });

    // Äußerer Halo
    this.layers.observer.add(
      new Graphic({
        geometry: pt,
        symbol: {
          type: "simple-marker",
          style: "circle",
          size: 22,
          color: [190, 189, 25, 0.22],
          outline: { color: [190, 189, 25, 0.92], width: 1.8 }
        }
      })
    );

    // Kernpunkt
    this.layers.observer.add(
      new Graphic({
        geometry: pt,
        symbol: {
          type: "simple-marker",
          style: "circle",
          size: 8,
          color: [190, 189, 25, 1],
          outline: { color: [25, 25, 74, 1], width: 1.6 }
        }
      })
    );

    // Beschriftung
    this.layers.observer.add(
      new Graphic({
        geometry: pt,
        symbol: {
          type: "text",
          text: label,
          color: [229, 229, 196, 0.98],
          haloColor: [25, 25, 74, 0.95],
          haloSize: 2,
          yoffset: 16,
          font: { size: 11, weight: "bold", family: "sans-serif" }
        }
      })
    );
  }

  updateConfig(newConfig) {
    this.config = newConfig;
    this._syncVelocityStreamLayer();
    if (this.pastTrackPoints.length > 1) {
      this._renderPastTrack();
    }
    if (this.futureTrackPoints.length > 1) {
      this._renderFutureTrack();
    }
  }

  /**
   * Aktualisiert alle GIS-Layer mit dem neuesten ISS-Snapshot.
   */
  updateIss(snapshot, options = {}) {
    if (!this.modules || !this.view) return;
    this.lastSnapshot = snapshot;

    const { Graphic, Point, Polyline, Polygon, geometryEngine } = this.modules;
    const exaggeration = Math.max(
      1,
      Math.min(5, Number(this.config.elevationLifting?.exaggerationFactor) || 1)
    );
    const altMeters = (snapshot.altitudeKm || 420) * 1000 * exaggeration;

    // 1. Echtzeit-Sonnenstand in 3D bzw. 2D-Nachtschatten aktuell halten
    if (this.viewMode === "3d" && this.realSunLighting && this.view.environment?.lighting) {
      this.view.environment.lighting.date = new Date(snapshot.timestampMs || Date.now());
    } else if (this.viewMode === "2d" && this.realSunLighting) {
      this._renderNightShadow2d(new Date(snapshot.timestampMs || Date.now()));
    }

    // 2. ISS-Punkt (3D auf echter Höhe, 2D auf Erdoberfläche)
    const issPoint = new Point({
      longitude: snapshot.lon,
      latitude: snapshot.lat,
      z: this.viewMode === "3d" ? altMeters : undefined,
      spatialReference: { wkid: 4326 }
    });

    const groundPoint = new Point({
      longitude: snapshot.lon,
      latitude: snapshot.lat,
      spatialReference: { wkid: 4326 }
    });

    const timeStr = new Date(snapshot.timestampMs).toLocaleTimeString("de-DE", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit"
    });

    const countryText = snapshot.country?.overOcean
      ? "Internationale Gewässer (Ozean)"
      : `${snapshot.country.name}${snapshot.country.iso ? ` (${snapshot.country.iso})` : ""}`;

    const liftingLabel = snapshot.elevationMeta?.label || "2D→3D Lifting";
    const exagNote = exaggeration > 1 ? ` (${exaggeration}× visuell überhöht)` : "";

    const issPopup = {
      title: "Internationale Raumstation (ISS)",
      content: () =>
        buildSafePopupContent([
          ["Aktuelles Gebiet", countryText],
          ["Koordinaten (WGS 84)", `${snapshot.lat.toFixed(4)}° N, ${snapshot.lon.toFixed(4)}° E`],
          ["Flughöhe", `${snapshot.altitudeKm.toFixed(1)} km${exagNote}`],
          ["3D-Verfahren", liftingLabel],
          ["Geschwindigkeit", `${Math.round(snapshot.velocityKmh).toLocaleString("de-DE")} km/h`],
          ["Sichtbarkeitsradius", `~${Math.round(snapshot.footprintRadiusKm).toLocaleString("de-DE")} km`],
          ["Zeitstempel", timeStr],
          ["Datenquelle", snapshot.sourceLabel]
        ])
    };

    // ISS-Layer neu zeichnen:
    // In 3D echtes lokales 3D-glTF-Modell (./assets/iss.glb), in 2D hochkontrastiges SVG-Symbol
    this.layers.iss.removeAll();
    if (this.viewMode === "3d") {
      this.layers.iss.add(
        new Graphic({
          geometry: issPoint,
          symbol: {
            type: "point-3d",
            symbolLayers: [
              {
                type: "object",
                resource: { href: "./assets/iss.glb" },
                width: 460000,
                anchor: "center",
                heading: snapshot.headingDeg || 65
              }
            ]
          },
          popupTemplate: issPopup
        })
      );

      // 3D-Höhenlabel direkt über dem 3D-ISS-Modell
      this.layers.iss.add(
        new Graphic({
          geometry: issPoint,
          symbol: {
            type: "text",
            text: `ISS · ${Math.round(snapshot.altitudeKm)} km`,
            color: [229, 229, 196, 0.98],
            haloColor: [25, 25, 74, 0.96],
            haloSize: 2.2,
            yoffset: 30,
            font: {
              size: 11,
              weight: "bold",
              family: "sans-serif"
            }
          }
        })
      );
    } else {
      // 2D-Halo + gedrehtes ISS-Modell-Symbol + Höhenlabel
      this.layers.iss.add(
        new Graphic({
          geometry: issPoint,
          symbol: {
            type: "simple-marker",
            style: "circle",
            size: 46,
            color: [25, 25, 74, 0.38],
            outline: {
              color: [190, 189, 25, 0.92],
              width: 1.8
            }
          }
        })
      );
      this.layers.iss.add(
        new Graphic({
          geometry: issPoint,
          symbol: {
            type: "picture-marker",
            url: ISS_ICON_URL,
            width: "42px",
            height: "42px",
            angle: (snapshot.headingDeg || 65) - 90
          },
          popupTemplate: issPopup
        })
      );
      this.layers.iss.add(
        new Graphic({
          geometry: issPoint,
          symbol: {
            type: "text",
            text: `ISS · ${Math.round(snapshot.altitudeKm)} km`,
            color: [229, 229, 196, 0.98],
            haloColor: [25, 25, 74, 0.96],
            haloSize: 2.0,
            yoffset: 28,
            font: {
              size: 11,
              weight: "bold",
              family: "sans-serif"
            }
          }
        })
      );
    }

    // 3. Sichtbarkeits-Footprint (~2.200 km geodätischer Kreis)
    this.layers.footprint.removeAll();
    try {
      const radiusKm = Math.max(500, Math.min(3500, snapshot.footprintRadiusKm || 2200));
      const footprintPoly = geometryEngine.geodesicBuffer(groundPoint, radiusKm, "kilometers");
      if (footprintPoly) {
        this.layers.footprint.add(
          new Graphic({
            geometry: footprintPoly,
            symbol: {
              type: "simple-fill",
              color: [229, 229, 196, 0.08],
              outline: {
                color: [229, 229, 196, 0.78],
                width: 1.7,
                style: "dash"
              }
            }
          })
        );
      }
    } catch (err) {
      console.warn("Footprint-Berechnung fehlgeschlagen:", err);
    }

    // 4. Flugbahn (Ground-Track) + Nadir-Bodenpunkt
    this.layers.groundTrack.removeAll();
    const groundPaths = splitTrackAtAntimeridian(snapshot.trail, false);
    if (groundPaths.length > 0) {
      this.layers.groundTrack.add(
        new Graphic({
          geometry: new Polyline({
            paths: groundPaths,
            spatialReference: { wkid: 4326 }
          }),
          symbol: {
            type: "simple-line",
            color: [229, 229, 196, 0.94],
            width: 2.5,
            style: "solid"
          }
        })
      );
    }

    // Subsatellitenpunkt (Nadir) auf der Erdoberfläche
    this.layers.groundTrack.add(
      new Graphic({
        geometry: groundPoint,
        symbol: {
          type: "simple-marker",
          style: "circle",
          size: 7.5,
          color: [190, 189, 25, 0.98],
          outline: { color: [25, 25, 74, 0.95], width: 1.6 }
        }
      })
    );

    // 5. 3D-Orbit (auf 420 km Höhe) & vertikale Nadir-Linie (nur in 3D)
    this.layers.orbit3d.removeAll();
    if (this.viewMode === "3d") {
      // Vertikale Verbindungslinie von ISS zum Nadir-Punkt auf der Erde
      this.layers.orbit3d.add(
        new Graphic({
          geometry: new Polyline({
            paths: [
              [
                [snapshot.lon, snapshot.lat, 0],
                [snapshot.lon, snapshot.lat, altMeters]
              ]
            ],
            spatialReference: { wkid: 4326 }
          }),
          symbol: {
            type: "simple-line",
            color: [190, 189, 25, 0.94],
            width: 2.0,
            style: "short-dash"
          }
        })
      );

      const orbit3dPaths = splitTrackAtAntimeridian(snapshot.trail, true, exaggeration);
      if (orbit3dPaths.length > 0) {
        this.layers.orbit3d.add(
          new Graphic({
            geometry: new Polyline({
              paths: orbit3dPaths,
              spatialReference: { wkid: 4326 }
            }),
            symbol: {
              type: "simple-line",
              color: [229, 229, 196, 0.96],
              width: 2.6
            }
          })
        );
      }
    }

    // 6. Hervorgehobenes Land-Polygon (Aufgabe d: Geometrie des aktuellen Landes)
    this.layers.country.removeAll();
    if (snapshot.country && !snapshot.country.overOcean && snapshot.country.rings?.length) {
      const countryPolygon = new Polygon({
        rings: snapshot.country.rings,
        spatialReference: { wkid: 4326 }
      });

      this.layers.country.add(
        new Graphic({
          geometry: countryPolygon,
          symbol: {
            type: "simple-fill",
            color: [190, 189, 25, 0.24],
            outline: {
              color: [190, 189, 25, 0.98],
              width: 2.4
            }
          },
          popupTemplate: {
            title: `Überflogenes Land: ${snapshot.country.name}`,
            content: () =>
              buildSafePopupContent([
                ["Land", snapshot.country.name],
                ["ISO-Code", snapshot.country.iso],
                ["Erfasst um", timeStr],
                ["Methode", "Spatial Join (Intersects) – Landesgeometrie als eigener Datensatz"]
              ])
          }
        })
      );
    }

    // 7. Kamera-Steuerung (Initialfokus oder Auto-Follow)
    if (!this.hasInitialCameraFocus || this.followIss || options.forceCenter) {
      this.hasInitialCameraFocus = true;
      this.centerOnIss({ animate: !options.instant });
    }
  }

  centerOnIss({ animate = true } = {}) {
    if (!this.view || !this.lastSnapshot) return;
    const { lon, lat } = this.lastSnapshot;

    if (this.viewMode === "3d") {
      const target = {
        center: [lon, lat],
        scale: FOLLOW_SCALE_3D,
        tilt: FOLLOW_TILT_3D,
        heading: FOLLOW_HEADING_3D
      };
      this.view
        .goTo(target, { animate, duration: 1000, easing: "ease-in-out" })
        .catch(() => {});
    } else {
      this.view
        .goTo(
          {
            center: [lon, lat],
            zoom: FOLLOW_ZOOM_2D
          },
          { animate, duration: 900, easing: "ease-in-out" }
        )
        .catch(() => {});
    }
  }

  /**
   * Zoomt zuverlässig auf das tatsächlich überflogene Land bzw. den überflogenen Landesteil.
   *
   * Warum nicht direkt `graphic.geometry.extent`?
   * Länder über den Antimeridian (±180°) oder mit Überseegebieten (z. B. USA inkl. Aleuten,
   * Russland, Frankreich, Neuseeland, UK) besitzen einen Gesamt-Extent von -180° bis +180°,
   * dessen Mittelpunkt fälschlich auf dem 0°-Meridian (Frankreich/Greenwich) landet.
   * Stattdessen wird der Ring/Cluster rund um die aktuelle ISS-Position bestimmt.
   */
  zoomToCurrentCountry() {
    if (!this.view) return false;
    const graphic = this.layers.country?.graphics?.getItemAt(0);
    const rings = graphic?.geometry?.rings;
    if (!Array.isArray(rings) || rings.length === 0) return false;

    const issLon = this.lastSnapshot?.lon;
    const issLat = this.lastSnapshot?.lat;

    // 1. Bounding-Box jedes einzelnen Polygon-Rings berechnen
    const ringBoxes = rings
      .filter((r) => Array.isArray(r) && r.length >= 3)
      .map((ring) => {
        let minLon = Infinity;
        let maxLon = -Infinity;
        let minLat = Infinity;
        let maxLat = -Infinity;
        for (const [lon, lat] of ring) {
          if (lon < minLon) minLon = lon;
          if (lon > maxLon) maxLon = lon;
          if (lat < minLat) minLat = lat;
          if (lat > maxLat) maxLat = lat;
        }
        const spanLon = maxLon - minLon;
        const spanLat = maxLat - minLat;
        return {
          minLon,
          maxLon,
          minLat,
          maxLat,
          spanLon,
          spanLat,
          centerLon: (minLon + maxLon) / 2,
          centerLat: (minLat + maxLat) / 2,
          areaProxy: spanLon * spanLat
        };
      })
      .filter((b) => Number.isFinite(b.minLon) && b.spanLon < 175);

    if (ringBoxes.length === 0) {
      if (Number.isFinite(issLon) && Number.isFinite(issLat)) {
        this.followIss = false;
        this.callbacks.onFollowChanged?.(false);
        this.view.goTo({ center: [issLon, issLat], zoom: 4 }, { duration: 900 }).catch(() => {});
        return true;
      }
      return false;
    }

    // 2. Primären Ring bestimmen: bevorzugt den größten Ring, dessen BBox die ISS enthält,
    //    ansonsten den zur ISS nächstgelegenen Ring
    let primary = null;
    if (Number.isFinite(issLon) && Number.isFinite(issLat)) {
      const containing = ringBoxes.filter(
        (b) =>
          issLon >= b.minLon - 0.5 &&
          issLon <= b.maxLon + 0.5 &&
          issLat >= b.minLat - 0.5 &&
          issLat <= b.maxLat + 0.5
      );
      if (containing.length > 0) {
        containing.sort((a, b) => b.areaProxy - a.areaProxy);
        primary = containing[0];
      } else {
        let bestDist = Infinity;
        for (const b of ringBoxes) {
          const dLonRaw = Math.abs(b.centerLon - issLon);
          const dLon = Math.min(dLonRaw, 360 - dLonRaw);
          const dLat = Math.abs(b.centerLat - issLat);
          const dist = Math.hypot(dLon, dLat);
          if (dist < bestDist) {
            bestDist = dist;
            primary = b;
          }
        }
      }
    } else {
      primary = [...ringBoxes].sort((a, b) => b.areaProxy - a.areaProxy)[0];
    }

    // 3. Benachbarte Teilpolygone (z. B. Hauptinseln eines Landes) bündeln,
    //    aber weit entfernte Überseegebiete / Antimeridian-Teile ausklammern
    let minLon = primary.minLon;
    let maxLon = primary.maxLon;
    let minLat = primary.minLat;
    let maxLat = primary.maxLat;

    for (const b of ringBoxes) {
      if (b === primary) continue;
      const nearLon = b.maxLon >= primary.minLon - 18 && b.minLon <= primary.maxLon + 18;
      const nearLat = b.maxLat >= primary.minLat - 14 && b.minLat <= primary.maxLat + 14;
      if (!nearLon || !nearLat) continue;
      const candMinLon = Math.min(minLon, b.minLon);
      const candMaxLon = Math.max(maxLon, b.maxLon);
      if (candMaxLon - candMinLon <= 150) {
        minLon = candMinLon;
        maxLon = candMaxLon;
        minLat = Math.min(minLat, b.minLat);
        maxLat = Math.max(maxLat, b.maxLat);
      }
    }

    const centerLon = (minLon + maxLon) / 2;
    const centerLat = Math.max(-80, Math.min(80, (minLat + maxLat) / 2));
    const cosLat = Math.max(0.25, Math.cos((centerLat * Math.PI) / 180));
    const effectiveSpanDeg = Math.max((maxLon - minLon) * cosLat, maxLat - minLat, 1.8);
    const targetZoom = Math.max(
      2.6,
      Math.min(7.2, Math.log2(360 / (effectiveSpanDeg * 1.45)))
    );

    this.followIss = false;
    this.callbacks.onFollowChanged?.(false);

    if (this.viewMode === "3d") {
      this.view
        .goTo(
          {
            center: [centerLon, centerLat],
            zoom: targetZoom,
            tilt: 22,
            heading: 0
          },
          { duration: 1000, easing: "ease-in-out" }
        )
        .catch(() => {});
    } else {
      this.view
        .goTo(
          {
            center: [centerLon, centerLat],
            zoom: targetZoom
          },
          { duration: 900, easing: "ease-in-out" }
        )
        .catch(() => {});
    }
    return true;
  }
}
