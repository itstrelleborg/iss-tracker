/**
 * Öffentliche, API-Key-freie Grundkarten mit deutschen Kartenbeschriftungen:
 * - Satellit & Dark Canvas: reine Basemap ohne englische Esri-Referenztexte
 *   (werden durch den eigenen deutschen Beschriftungs-Layer ergänzt).
 * - OpenStreetMap (Deutsch): offizieller deutscher OSM-Tileserver (tile.openstreetmap.de).
 * - Topographisch: Esri World Topo.
 */

import { importArcGisModules } from "./arcgisLoader.js";

export async function createBasemapCatalog() {
  const [Basemap, TileLayer, WebTileLayer] = await importArcGisModules([
    "@arcgis/core/Basemap.js",
    "@arcgis/core/layers/TileLayer.js",
    "@arcgis/core/layers/WebTileLayer.js"
  ]);

  const satellite = new Basemap({
    id: "satellite",
    title: "Satellit (Deutsch)",
    baseLayers: [
      new TileLayer({
        url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer"
      })
    ]
  });

  const dark = new Basemap({
    id: "dark",
    title: "Dark Gray Canvas (Deutsch)",
    baseLayers: [
      new TileLayer({
        url: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer"
      })
    ]
  });

  const osm = new Basemap({
    id: "osm",
    title: "OpenStreetMap (Deutsch)",
    baseLayers: [
      new WebTileLayer({
        urlTemplate: "https://tile.openstreetmap.de/{z}/{x}/{y}.png",
        copyright: "© OpenStreetMap-Mitwirkende (openstreetmap.de)"
      })
    ]
  });

  const topo = new Basemap({
    id: "topo",
    title: "Topographisch",
    baseLayers: [
      new TileLayer({
        url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer"
      })
    ]
  });

  return { satellite, dark, topo, osm };
}
