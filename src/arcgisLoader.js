/**
 * Robuster Modullader für das ArcGIS Maps SDK for JavaScript via CDN.
 * Nutzt `$arcgis.import(...)` (ab 4.32) und fällt automatisch auf klassisches
 * AMD `require(...)` zurück, falls nur der AMD-Loader aktiv ist.
 */

export async function waitForArcGisSdk(timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (typeof window.$arcgis?.import === "function" || typeof window.require === "function") {
      return;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(
    "ArcGIS Maps SDK CDN (https://js.arcgis.com/4.32/) konnte nicht geladen werden. Bitte Internetverbindung bzw. Netzwerk-Freigabe prüfen."
  );
}

/**
 * Lädt eine Liste von `@arcgis/core/...js`-Modulen einheitlich per Promise.
 * @param {string[]} modulePaths z. B. ["@arcgis/core/Map.js", "@arcgis/core/views/SceneView.js"]
 */
export async function importArcGisModules(modulePaths) {
  if (typeof window.$arcgis?.import === "function") {
    return window.$arcgis.import(modulePaths);
  }

  if (typeof window.require === "function") {
    const amdPaths = modulePaths.map((p) =>
      p.replace(/^@arcgis\/core\//, "esri/").replace(/\.js$/, "")
    );
    return new Promise((resolve, reject) => {
      let errHandle = null;
      try {
        errHandle = window.require.on?.("error", (err) => {
          errHandle?.remove?.();
          reject(err);
        });
        window.require(amdPaths, (...loaded) => {
          errHandle?.remove?.();
          resolve(loaded);
        });
      } catch (err) {
        errHandle?.remove?.();
        reject(err);
      }
    });
  }

  throw new Error("Weder $arcgis.import noch AMD require ist verfügbar.");
}
