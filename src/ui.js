/**
 * UI-Controller für Telemetrie-HUD, Überflug-Verlauf, Layer-Schalter und Modals.
 */

import { DEFAULT_REFERENCE_LOCATION, THWS_DEFAULT_STREAMS } from "../config.js";
import { validateHttpUrl } from "./geoUtils.js";

function formatLat(lat) {
  const dir = lat >= 0 ? "N" : "S";
  return `${Math.abs(lat).toFixed(4)}° ${dir}`;
}

function formatLon(lon) {
  const dir = lon >= 0 ? "E" : "W";
  return `${Math.abs(lon).toFixed(4)}° ${dir}`;
}

function formatTime(ms) {
  return new Date(ms).toLocaleTimeString("de-DE", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  });
}

function formatDayLabelDe(ms) {
  const target = new Date(ms);
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfTarget = new Date(target.getFullYear(), target.getMonth(), target.getDate()).getTime();
  const diffDays = Math.round((startOfTarget - startOfToday) / 86400000);
  const dateStr = target.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit" });

  if (diffDays === 0) return `Heute, ${dateStr}.`;
  if (diffDays === 1) return `Morgen, ${dateStr}.`;
  const weekday = target.toLocaleDateString("de-DE", { weekday: "short" });
  return `${weekday}, ${dateStr}.`;
}

function formatDurationDe(sec) {
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  if (mins <= 0) return `${rem} s`;
  return `${mins} Min. ${String(rem).padStart(2, "0")} s`;
}

export class UiController {
  constructor(handlers) {
    this.handlers = handlers;
    this.passHistory = [];
    this.lastRegionKey = null;
    this.mobileMq = window.matchMedia("(max-width: 768px)");

    this.el = {
      loadingOverlay: document.getElementById("loadingOverlay"),
      loadingSpinner: document.getElementById("loadingSpinner"),
      loadingTitle: document.getElementById("loadingTitle"),
      loadingStatus: document.getElementById("loadingStatus"),
      btnRetryInit: document.getElementById("btnRetryInit"),
      sourceBadge: document.getElementById("sourceBadge"),
      sourceBadgeText: document.getElementById("sourceBadgeText"),
      btnView3d: document.getElementById("btnView3d"),
      btnView2d: document.getElementById("btnView2d"),
      basemapSelect: document.getElementById("basemapSelect"),
      btnPickLocation: document.getElementById("btnPickLocation"),
      btnLiveCam: document.getElementById("btnLiveCam"),
      btnVelocityConfig: document.getElementById("btnVelocityConfig"),
      btnInfo: document.getElementById("btnInfo"),
      hudPanel: document.getElementById("hudPanel"),
      hudHeader: document.getElementById("hudHeader"),
      hudMobileSummary: document.getElementById("hudMobileSummary"),
      btnCollapseHud: document.getElementById("btnCollapseHud"),
      countryCard: document.getElementById("countryCard"),
      countryGeomBadge: document.getElementById("countryGeomBadge"),
      countryName: document.getElementById("countryName"),
      countryIso: document.getElementById("countryIso"),
      countrySubtext: document.getElementById("countrySubtext"),
      btnZoomCountry: document.getElementById("btnZoomCountry"),
      nextCountryText: document.getElementById("nextCountryText"),
      metricLat: document.getElementById("metricLat"),
      metricLon: document.getElementById("metricLon"),
      metricAlt: document.getElementById("metricAlt"),
      metricAltSource: document.getElementById("metricAltSource"),
      metricVel: document.getElementById("metricVel"),
      metricFootprint: document.getElementById("metricFootprint"),
      metricSolar: document.getElementById("metricSolar"),
      metricRefDistLabel: document.getElementById("metricRefDistLabel"),
      metricRefDist: document.getElementById("metricRefDist"),
      btnFollow: document.getElementById("btnFollow"),
      btnCenter: document.getElementById("btnCenter"),
      btnSunLighting: document.getElementById("btnSunLighting"),
      toggleCountry: document.getElementById("toggleCountry"),
      toggleFootprint: document.getElementById("toggleFootprint"),
      toggleTrack: document.getElementById("toggleTrack"),
      togglePastTrack: document.getElementById("togglePastTrack"),
      toggleFutureTrack: document.getElementById("toggleFutureTrack"),
      toggleBorders: document.getElementById("toggleBorders"),
      crewCountBadge: document.getElementById("crewCountBadge"),
      crewList: document.getElementById("crewList"),
      liveCamPanel: document.getElementById("liveCamPanel"),
      liveCamIframe: document.getElementById("liveCamIframe"),
      liveCamSolarBadge: document.getElementById("liveCamSolarBadge"),
      liveCamVelocityNote: document.getElementById("liveCamVelocityNote"),
      btnCloseLiveCam: document.getElementById("btnCloseLiveCam"),
      btnCamHd: document.getElementById("btnCamHd"),
      btnCamNasa: document.getElementById("btnCamNasa"),
      passPanel: document.getElementById("passPanel"),
      passLocationTitle: document.getElementById("passLocationTitle"),
      passLocationCoords: document.getElementById("passLocationCoords"),
      passResultsBody: document.getElementById("passResultsBody"),
      btnClosePassPanel: document.getElementById("btnClosePassPanel"),
      btnRepickLocation: document.getElementById("btnRepickLocation"),
      btnPresetWuerzburg: document.getElementById("btnPresetWuerzburg"),
      trailCount: document.getElementById("trailCount"),
      passHistoryList: document.getElementById("passHistoryList"),
      noticeBanner: document.getElementById("noticeBanner"),
      cursorCoords: document.getElementById("cursorCoords"),
      lastUpdateText: document.getElementById("lastUpdateText"),
      intervalLabel: document.getElementById("intervalLabel"),
      velocityModal: document.getElementById("velocityModal"),
      infoModal: document.getElementById("infoModal"),
      velocityForm: document.getElementById("velocityForm"),
      cfgMode: document.getElementById("cfgMode"),
      cfgIssFeatureUrl: document.getElementById("cfgIssFeatureUrl"),
      cfgCountryPolyUrl: document.getElementById("cfgCountryPolyUrl"),
      cfgStreamUrl: document.getElementById("cfgStreamUrl"),
      cfgIntervalSec: document.getElementById("cfgIntervalSec"),
      cfgApiKey: document.getElementById("cfgApiKey"),
      cfgExaggeration: document.getElementById("cfgExaggeration"),
      cfgDefaultAlt: document.getElementById("cfgDefaultAlt"),
      cfgEnrichAltitude: document.getElementById("cfgEnrichAltitude"),
      btnFillThwsStreams: document.getElementById("btnFillThwsStreams"),
      thwsUser: document.getElementById("thwsUser"),
      thwsPass: document.getElementById("thwsPass"),
      thwsAuthStatus: document.getElementById("thwsAuthStatus"),
      btnFetchThwsToken: document.getElementById("btnFetchThwsToken"),
      btnResetConfig: document.getElementById("btnResetConfig")
    };

    this._bindEvents();
  }

  _bindEvents() {
    // 3D / 2D Umschalter
    this.el.btnView3d.addEventListener("click", () => this.handlers.onViewModeChange("3d"));
    this.el.btnView2d.addEventListener("click", () => this.handlers.onViewModeChange("2d"));

    // Grundkarte
    this.el.basemapSelect.addEventListener("change", (e) => {
      this.handlers.onBasemapChange(e.target.value);
    });

    // HUD ein-/ausklappen (Desktop: Seitenpanel, Mobil: Bottom-Sheet inkl. Tippen & Wischen)
    const toggleHud = () => {
      const currentlyCollapsed = this.el.hudPanel.classList.contains("collapsed");
      this._setHudCollapsed(!currentlyCollapsed);
    };

    this.el.btnCollapseHud.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleHud();
    });

    this.el.hudHeader?.addEventListener("click", () => {
      if (this.isMobileLayout()) {
        toggleHud();
      }
    });

    // Touch-Swipe auf dem Bottom-Sheet-Header (Hoch = öffnen, Runter = einklappen)
    let touchStartY = null;
    this.el.hudHeader?.addEventListener(
      "touchstart",
      (e) => {
        if (!this.isMobileLayout() || !e.touches.length) return;
        touchStartY = e.touches[0].clientY;
      },
      { passive: true }
    );
    this.el.hudHeader?.addEventListener(
      "touchend",
      (e) => {
        if (touchStartY === null || !this.isMobileLayout() || !e.changedTouches.length) return;
        const deltaY = e.changedTouches[0].clientY - touchStartY;
        touchStartY = null;
        if (Math.abs(deltaY) >= 28) {
          this._setHudCollapsed(deltaY > 0);
        }
      },
      { passive: true }
    );

    // Mobil initial kompakt eingeklappt starten, damit Globus/Karte sofort frei sichtbar sind
    if (this.isMobileLayout()) {
      this._setHudCollapsed(true);
    }
    this.mobileMq.addEventListener?.("change", (e) => {
      this._setHudCollapsed(e.matches);
    });

    // Schnellaktionen
    this.el.btnFollow.addEventListener("click", () => this.handlers.onToggleFollow());
    this.el.btnCenter.addEventListener("click", () => {
      this.handlers.onCenterIss();
      if (this.isMobileLayout()) this._setHudCollapsed(true);
    });
    this.el.btnSunLighting.addEventListener("click", () => this.handlers.onToggleSunLighting());
    this.el.btnZoomCountry.addEventListener("click", () => {
      this.handlers.onZoomCountry();
      if (this.isMobileLayout()) this._setHudCollapsed(true);
    });

    // Layer-Schalter
    this.el.toggleCountry.addEventListener("change", (e) =>
      this.handlers.onLayerToggle("country", e.target.checked)
    );
    this.el.toggleFootprint.addEventListener("change", (e) =>
      this.handlers.onLayerToggle("footprint", e.target.checked)
    );
    this.el.toggleTrack.addEventListener("change", (e) =>
      this.handlers.onLayerToggle("track", e.target.checked)
    );
    this.el.togglePastTrack.addEventListener("change", (e) =>
      this.handlers.onLayerToggle("pastTrack", e.target.checked)
    );
    this.el.toggleFutureTrack?.addEventListener("change", (e) =>
      this.handlers.onLayerToggle("futureTrack", e.target.checked)
    );
    this.el.toggleBorders.addEventListener("change", (e) =>
      this.handlers.onLayerToggle("worldBorders", e.target.checked)
    );

    // NASA ISS Live-Kamera (lazy load beim Öffnen, schließt ggf. Pass-Panel um Überlappung zu vermeiden)
    const CAM_STREAMS = {
      hd: "https://www.youtube.com/embed/1NnJYU17ulc?autoplay=1&mute=1",
      nasa: "https://www.youtube.com/embed/live_stream?channel=UCLA_DiR1FfKNvjuUpBHmylQ&autoplay=1&mute=1"
    };
    const openLiveCam = (streamKey = "hd") => {
      this.el.passPanel.classList.add("hidden");
      if (this.isMobileLayout()) this._setHudCollapsed(true);
      this.el.liveCamPanel.classList.remove("hidden");
      this.el.btnLiveCam.classList.add("active");
      this.el.liveCamIframe.src = CAM_STREAMS[streamKey] || CAM_STREAMS.hd;
    };
    this.el.btnLiveCam?.addEventListener("click", () => {
      if (this.el.liveCamPanel.classList.contains("hidden")) {
        openLiveCam("hd");
      } else {
        this._closeLiveCam();
      }
    });
    this.el.btnCloseLiveCam?.addEventListener("click", () => this._closeLiveCam());
    this.el.btnCamHd?.addEventListener("click", () => openLiveCam("hd"));
    this.el.btnCamNasa?.addEventListener("click", () => openLiveCam("nasa"));

    // Standort-Sichtbarkeitsprüfung
    this.el.btnPickLocation.addEventListener("click", () => this.handlers.onTogglePickLocation());
    this.el.btnRepickLocation.addEventListener("click", () => this.handlers.onStartPickLocation());
    this.el.btnPresetWuerzburg.addEventListener("click", () =>
      this.handlers.onSelectPresetLocation(
        DEFAULT_REFERENCE_LOCATION.lat,
        DEFAULT_REFERENCE_LOCATION.lon,
        DEFAULT_REFERENCE_LOCATION.label
      )
    );
    this.el.btnClosePassPanel.addEventListener("click", () => {
      this.el.passPanel.classList.add("hidden");
      this.handlers.onClosePassPanel();
    });

    // Modals öffnen
    this.el.btnVelocityConfig.addEventListener("click", () => {
      this.handlers.onOpenVelocityModal();
      this.openModal("velocityModal");
    });
    this.el.btnInfo.addEventListener("click", () => this.openModal("infoModal"));

    // Modals schließen (Buttons, Backdrop, Escape)
    document.querySelectorAll("[data-close-modal]").forEach((btn) => {
      btn.addEventListener("click", () => this.closeModal(btn.dataset.closeModal));
    });
    [this.el.velocityModal, this.el.infoModal].forEach((backdrop) => {
      backdrop.addEventListener("click", (e) => {
        if (e.target === backdrop) backdrop.classList.add("hidden");
      });
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        this.closeModal("velocityModal");
        this.closeModal("infoModal");
        this.handlers.onCancelPickLocation?.();
      }
    });

    const fillThwsStreamDefaults = () => {
      this.el.cfgMode.value = "velocity";
      this.el.cfgIssFeatureUrl.value = THWS_DEFAULT_STREAMS.posUrl;
      this.el.cfgCountryPolyUrl.value = THWS_DEFAULT_STREAMS.countriesUrl;
      this.el.cfgStreamUrl.value = "";
    };

    // Velocity-Konfigurationsformular
    this.el.velocityForm.addEventListener("submit", (e) => {
      e.preventDefault();
      let issFeatureLayerUrl = "";
      let countryPolygonLayerUrl = "";
      let issStreamLayerUrl = "";
      try {
        issFeatureLayerUrl = validateHttpUrl(this.el.cfgIssFeatureUrl.value);
        countryPolygonLayerUrl = validateHttpUrl(this.el.cfgCountryPolyUrl.value);
        issStreamLayerUrl = validateHttpUrl(this.el.cfgStreamUrl.value);
      } catch (err) {
        if (this.el.thwsAuthStatus) {
          this.el.thwsAuthStatus.textContent = err.message;
        }
        return;
      }

      const intervalSec = Math.max(2, Math.min(120, Number(this.el.cfgIntervalSec.value) || 5));
      const defaultAltKm = Math.max(200, Math.min(1000, Number(this.el.cfgDefaultAlt.value) || 420));
      const exag = Math.max(1, Math.min(5, Number(this.el.cfgExaggeration.value) || 1));
      this.handlers.onSaveVelocityConfig({
        dataSourceMode: this.el.cfgMode.value,
        refreshIntervalMs: intervalSec * 1000,
        velocity: {
          issFeatureLayerUrl,
          countryPolygonLayerUrl,
          issStreamLayerUrl,
          apiKey: this.el.cfgApiKey.value.trim()
        },
        elevationLifting: {
          defaultAltitudeKm: defaultAltKm,
          enrichLiveAltitudeInVelocityMode: Boolean(this.el.cfgEnrichAltitude.checked),
          exaggerationFactor: exag
        }
      });
      this.closeModal("velocityModal");
    });

    this.el.btnFillThwsStreams?.addEventListener("click", fillThwsStreamDefaults);

    this.el.btnFetchThwsToken?.addEventListener("click", async () => {
      const username = this.el.thwsUser?.value.trim() || "";
      const password = this.el.thwsPass?.value || "";
      if (!username || !password) {
        this.el.thwsAuthStatus.textContent = "Bitte Benutzername und Passwort eingeben.";
        return;
      }
      this.el.btnFetchThwsToken.disabled = true;
      this.el.thwsAuthStatus.textContent = "Hole Token vom THWS-Portal …";
      try {
        const res = await fetch("./thws-token.php", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username, password })
        });
        const isJson = (res.headers.get("content-type") || "").includes("application/json");
        if (!isJson) {
          throw new Error(`Token-Endpunkt nicht verfügbar (HTTP ${res.status} – PHP erforderlich).`);
        }
        const data = await res.json();
        if (data?.token) {
          this.el.cfgApiKey.value = data.token;
          this.el.thwsPass.value = "";
          if (!this.el.cfgIssFeatureUrl.value.trim()) {
            fillThwsStreamDefaults();
          }
          this.el.thwsAuthStatus.textContent =
            "✓ Token erfolgreich geladen (2 Std. gültig) – verbinde jetzt …";
          this.el.velocityForm.requestSubmit();
        } else {
          const msg = data?.error?.message || data?.error?.details?.[0] || "Anmeldung fehlgeschlagen.";
          this.el.thwsAuthStatus.textContent = `Fehler: ${msg}`;
        }
      } catch (err) {
        this.el.thwsAuthStatus.textContent = `Fehler beim Token-Abruf: ${err.message}`;
      } finally {
        this.el.btnFetchThwsToken.disabled = false;
      }
    });

    this.el.btnResetConfig.addEventListener("click", () => {
      this.handlers.onResetVelocityConfig();
      this.closeModal("velocityModal");
    });

    this.el.btnRetryInit?.addEventListener("click", () => window.location.reload());
  }

  _closeLiveCam() {
    this.el.liveCamPanel?.classList.add("hidden");
    this.el.btnLiveCam?.classList.remove("active");
    if (this.el.liveCamIframe) this.el.liveCamIframe.src = "";
  }

  openModal(id) {
    document.getElementById(id)?.classList.remove("hidden");
  }

  closeModal(id) {
    document.getElementById(id)?.classList.add("hidden");
  }

  setLoadingStatus(text) {
    if (this.el.loadingStatus) this.el.loadingStatus.textContent = text;
  }

  setLoadingError(message) {
    if (this.el.loadingSpinner) this.el.loadingSpinner.classList.add("hidden");
    if (this.el.loadingTitle) this.el.loadingTitle.textContent = "Initialisierung fehlgeschlagen";
    if (this.el.loadingStatus) this.el.loadingStatus.textContent = message;
    if (this.el.btnRetryInit) this.el.btnRetryInit.classList.remove("hidden");
  }

  hideLoading() {
    if (!this.el.loadingOverlay) return;
    this.el.loadingOverlay.classList.add("fade-out");
    setTimeout(() => {
      this.el.loadingOverlay.classList.add("hidden");
    }, 360);
  }

  populateVelocityForm(config) {
    this.el.cfgMode.value = config.dataSourceMode || "auto";
    this.el.cfgIssFeatureUrl.value = config.velocity?.issFeatureLayerUrl || "";
    this.el.cfgCountryPolyUrl.value = config.velocity?.countryPolygonLayerUrl || "";
    this.el.cfgStreamUrl.value = config.velocity?.issStreamLayerUrl || "";
    this.el.cfgIntervalSec.value = Math.round((config.refreshIntervalMs || 5000) / 1000);
    this.el.cfgApiKey.value = config.velocity?.apiKey || "";
    this.el.cfgExaggeration.value = String(config.elevationLifting?.exaggerationFactor || 1);
    this.el.cfgDefaultAlt.value = String(config.elevationLifting?.defaultAltitudeKm || 420);
    this.el.cfgEnrichAltitude.checked =
      config.elevationLifting?.enrichLiveAltitudeInVelocityMode !== false;
  }

  setViewModeState(mode) {
    this.el.btnView3d.classList.toggle("active", mode === "3d");
    this.el.btnView2d.classList.toggle("active", mode === "2d");
    // Tag/Nacht funktioniert jetzt in 3D (Sonnenlicht) UND 2D (Nachtschatten-Terminator)!
    this.el.btnSunLighting.disabled = false;
    this.el.btnSunLighting.title =
      mode === "3d"
        ? "Echtzeit-Tag/Nacht-Beleuchtung in 3D umschalten"
        : "Tag/Nacht-Terminator (Nachtschatten) in 2D umschalten";
  }

  setBasemapState(basemapId) {
    this.el.basemapSelect.value = basemapId;
  }

  setFollowState(following) {
    this.el.btnFollow.classList.toggle("active", following);
    this.el.btnFollow.textContent = following ? "◎ ISS verfolgen" : "○ Frei erkunden";
  }

  setSunLightingState(enabled) {
    this.el.btnSunLighting.classList.toggle("active", enabled);
    this.el.btnSunLighting.textContent = enabled ? "☀ Tag/Nacht" : "☀ Volles Licht";
  }

  setIntervalLabel(ms) {
    const sec = Math.round(ms / 1000);
    this.el.intervalLabel.textContent = `Intervall: ${sec} s`;
  }

  setStreamModeLabel() {
    this.el.intervalLabel.textContent = "WebSocket Live-Stream";
  }

  setCursorCoords(lat, lon) {
    this.el.cursorCoords.textContent = `Cursor: ${formatLat(lat)}, ${formatLon(lon)} (WGS 84)`;
  }

  isMobileLayout() {
    return this.mobileMq.matches;
  }

  _setHudCollapsed(collapsed) {
    this.el.hudPanel.classList.toggle("collapsed", collapsed);
    if (!collapsed && this.isMobileLayout()) {
      this._closeLiveCam();
      if (!this.el.passPanel.classList.contains("hidden")) {
        this.el.passPanel.classList.add("hidden");
        this.handlers.onClosePassPanel?.();
      }
    }
    const mobile = this.isMobileLayout();
    this.el.btnCollapseHud.textContent = collapsed ? (mobile ? "▴" : "▸") : "▾";
    this.el.btnCollapseHud.setAttribute("aria-expanded", String(!collapsed));
  }

  setPickModeState(picking) {
    this.el.btnPickLocation.classList.toggle("picking", picking);
    this.el.btnPickLocation.querySelector("span").textContent = picking
      ? this.isMobileLayout()
        ? "Ort tippen"
        : "Ort anklicken …"
      : "Sichtbarkeit";
    if (picking) {
      this._closeLiveCam();
      if (this.isMobileLayout()) this._setHudCollapsed(true);
      this.el.passPanel.classList.remove("hidden");
      this.setNotice({
        type: "info",
        text: this.isMobileLayout()
          ? "Tippe auf einen Ort auf der Karte, um ISS-Überflüge zu berechnen."
          : "Klicke auf einen beliebigen Ort auf dem Globus oder der Karte, um sichtbare ISS-Überflüge zu berechnen (Esc zum Abbrechen)."
      });
    } else {
      this.setNotice(null);
    }
  }

  showPassLoading(lat, lon, preliminaryLabel = "Ermittle Standort …") {
    if (this.isMobileLayout()) this._setHudCollapsed(true);
    this.el.passPanel.classList.remove("hidden");
    this.el.passLocationTitle.textContent = preliminaryLabel;
    this.el.passLocationCoords.textContent = `${formatLat(lat)}, ${formatLon(lon)} (WGS 84)`;
    const p = document.createElement("p");
    p.className = "pass-empty";
    p.textContent = "Berechne sichtbare ISS-Überflüge für die nächsten 5 Tage …";
    this.el.passResultsBody.replaceChildren(p);
  }

  renderPassPrediction(lat, lon, locationLabel, prediction) {
    this.el.passPanel.classList.remove("hidden");
    this.el.passLocationTitle.textContent = locationLabel || "Gewählter Standort";
    this.el.passLocationCoords.textContent = `${formatLat(lat)}, ${formatLon(lon)} (WGS 84)`;

    const body = this.el.passResultsBody;
    body.replaceChildren();

    if (!prediction || !prediction.ok) {
      const p = document.createElement("p");
      p.className = "pass-section-note";
      p.textContent =
        prediction?.error || "Sichtbarkeitsberechnung aktuell nicht verfügbar (TLE-Daten fehlen).";
      body.appendChild(p);
      return;
    }

    if (prediction.visiblePasses.length > 0) {
      for (const pass of prediction.visiblePasses) {
        const card = document.createElement("div");
        card.className = "pass-card";

        const top = document.createElement("div");
        top.className = "pass-card-top";

        const dateEl = document.createElement("span");
        dateEl.className = "pass-date";
        dateEl.textContent = formatDayLabelDe(pass.startMs);

        const qualEl = document.createElement("span");
        qualEl.className = `pass-quality ${pass.quality === "Niedrig" ? "low" : ""}`;
        qualEl.textContent = pass.quality;

        top.appendChild(dateEl);
        top.appendChild(qualEl);

        const winEl = document.createElement("div");
        winEl.className = "pass-window";
        winEl.textContent = `${formatTime(pass.startMs)} – ${formatTime(pass.endMs)} Uhr`;

        const metaEl = document.createElement("div");
        metaEl.className = "pass-meta";
        metaEl.textContent = `Dauer: ${formatDurationDe(pass.durationSec)} · Max. ${pass.maxElevDeg}° · ${pass.startDir} → ${pass.maxDir} → ${pass.endDir}`;

        card.appendChild(top);
        card.appendChild(winEl);
        card.appendChild(metaEl);
        body.appendChild(card);
      }
      return;
    }

    // Kein optisch sichtbarer Nachtüberflug in den nächsten Tagen -> transparent erklären & geometrische Überflüge zeigen
    const note = document.createElement("div");
    note.className = "pass-section-note";
    note.textContent = `In den nächsten ${prediction.daysScanned} Tagen gibt es an diesem Standort keinen mit bloßem Auge sichtbaren Nacht-/Dämmerungsüberflug.`;
    body.appendChild(note);

    if (prediction.geometricPasses.length > 0) {
      const heading = document.createElement("div");
      heading.className = "muted-small";
      heading.style.marginTop = "4px";
      heading.textContent = "Nächste Überflüge über dem Horizont (nicht optisch sichtbar):";
      body.appendChild(heading);

      for (const g of prediction.geometricPasses) {
        const card = document.createElement("div");
        card.className = "pass-card geometric";

        const top = document.createElement("div");
        top.className = "pass-card-top";

        const dateEl = document.createElement("span");
        dateEl.className = "pass-date";
        dateEl.textContent = formatDayLabelDe(g.startMs);

        const reasonEl = document.createElement("span");
        reasonEl.className = "pass-quality muted";
        reasonEl.textContent = g.reason;

        top.appendChild(dateEl);
        top.appendChild(reasonEl);

        const winEl = document.createElement("div");
        winEl.className = "pass-window";
        winEl.textContent = `${formatTime(g.startMs)} – ${formatTime(g.endMs)} Uhr`;

        const metaEl = document.createElement("div");
        metaEl.className = "pass-meta";
        metaEl.textContent = `Dauer: ${formatDurationDe(g.durationSec)} · Max. ${g.maxElevDeg}° · ${g.startDir} → ${g.endDir}`;

        card.appendChild(top);
        card.appendChild(winEl);
        card.appendChild(metaEl);
        body.appendChild(card);
      }
    }
  }

  setNotice(notice) {
    if (!notice || !notice.text) {
      this.el.noticeBanner.classList.add("hidden");
      return;
    }
    this.el.noticeBanner.textContent = notice.text;
    this.el.noticeBanner.classList.toggle("warning", notice.type === "warning");
    this.el.noticeBanner.classList.remove("hidden");
  }

  setErrorState(message) {
    this.el.sourceBadge.className = "status-pill error";
    this.el.sourceBadgeText.textContent = "Verbindungsfehler";
    this.setNotice({ type: "warning", text: message });
  }

  resetHistory() {
    this.passHistory = [];
    this.lastRegionKey = null;
    const li = document.createElement("li");
    li.className = "history-empty";
    li.textContent = "Warte auf erste Positionsdaten …";
    this.el.passHistoryList.replaceChildren(li);
  }

  /**
   * Aktualisiert das gesamte Telemetrie-HUD mit dem aktuellen ISS-Snapshot.
   */
  renderSnapshot(snapshot) {
    // 1. Quellen-Badge & Velocity-Hinweis in der Live-Cam
    const isVelocityActive = snapshot.mode === "velocity";
    this.el.liveCamVelocityNote?.classList.toggle("hidden", !isVelocityActive);

    if (isVelocityActive) {
      this.el.sourceBadge.className = "status-pill";
      this.el.sourceBadgeText.textContent = "ArcGIS Velocity · LIVE";
    } else if (snapshot.mode === "fallback") {
      this.el.sourceBadge.className = "status-pill fallback";
      this.el.sourceBadgeText.textContent = "Live-Fallback · LIVE";
    } else {
      this.el.sourceBadge.className = "status-pill simulated";
      this.el.sourceBadgeText.textContent = "Orbit-Simulation";
    }

    if (snapshot.warning) {
      this.setNotice({ type: "warning", text: snapshot.warning });
    }

    // 2. Kern-Ergebnis: Überflogenes Land + Polygon-Status
    const overOcean = Boolean(snapshot.country?.overOcean || !snapshot.country?.name);
    this.el.countryCard.classList.toggle("over-ocean", overOcean);

    if (overOcean) {
      this.el.countryName.textContent = "Internationale Gewässer";
      this.el.countryIso.classList.add("hidden");
      this.el.countryGeomBadge.className = "mini-badge ocean";
      this.el.countryGeomBadge.textContent = "Ozean";
      this.el.countrySubtext.textContent = "Aktuell keine Landfläche unter der ISS";
      this.el.btnZoomCountry.disabled = true;
    } else {
      const { name, iso, continent, rings } = snapshot.country;
      this.el.countryName.textContent = name;
      if (iso) {
        this.el.countryIso.textContent = iso;
        this.el.countryIso.classList.remove("hidden");
      } else {
        this.el.countryIso.classList.add("hidden");
      }
      const hasGeom = Boolean(rings && rings.length > 0);
      this.el.countryGeomBadge.className = "mini-badge";
      this.el.countryGeomBadge.textContent = hasGeom ? "Polygon aktiv" : "Land erkannt";
      this.el.countrySubtext.textContent = continent
        ? `Zugehörigkeit: ${continent}`
        : "Landesgeometrie im Karten-Layer hervorgehoben";
      this.el.btnZoomCountry.disabled = !hasGeom;
    }

    // Mobile Bottom-Sheet Kompakttitel (aktuelles Gebiet + Höhe)
    if (this.el.hudMobileSummary) {
      const regionLabel = overOcean
        ? "Internationale Gewässer"
        : snapshot.country?.iso
          ? `${snapshot.country.name} (${snapshot.country.iso})`
          : snapshot.country?.name || "Unbekannt";
      this.el.hudMobileSummary.textContent = `${regionLabel} · ${snapshot.altitudeKm.toFixed(0)} km`;
    }

    // 3. Telemetrie-Karten
    this.el.metricLat.textContent = formatLat(snapshot.lat);
    this.el.metricLon.textContent = formatLon(snapshot.lon);
    this.el.metricAlt.textContent = `${snapshot.altitudeKm.toFixed(1)} km`;
    if (this.el.metricAltSource) {
      const src = snapshot.elevationMeta?.source;
      this.el.metricAltSource.textContent =
        src === "velocity-attribute"
          ? "Velocity Z"
          : src === "live-altitude-enrichment"
            ? "2D→3D Live"
            : "2D→3D Nom.";
      this.el.metricAltSource.title = snapshot.elevationMeta?.label || "Client-seitiges 2D→3D Lifting";
    }
    this.el.metricVel.textContent = `${Math.round(snapshot.velocityKmh).toLocaleString("de-DE")} km/h`;
    this.el.metricFootprint.textContent = `~${Math.round(snapshot.footprintRadiusKm).toLocaleString("de-DE")} km`;
    // Abgleich der ISS-Koordinaten exakt gegen den Tag-/Nacht-Bereich auf der Erdoberfläche
    const groundPhase =
      snapshot.groundSolar?.phase || (snapshot.visibility === "eclipsed" ? "night" : "day");
    const sunElev = snapshot.groundSolar?.sunElevDeg;
    const elevHint = Number.isFinite(sunElev) ? ` (${sunElev >= 0 ? "+" : ""}${Math.round(sunElev)}°)` : "";

    if (groundPhase === "night") {
      this.el.metricSolar.textContent = "☾ Nachtseite";
    } else if (groundPhase === "twilight") {
      this.el.metricSolar.textContent = "◐ Dämmerungszone";
    } else {
      this.el.metricSolar.textContent = "☀ Tagseite";
    }

    if (this.el.liveCamSolarBadge) {
      if (groundPhase === "day") {
        this.el.liveCamSolarBadge.className = "mini-badge";
        this.el.liveCamSolarBadge.textContent = "☀ Tagseite (Erde sichtbar)";
      } else if (groundPhase === "twilight") {
        this.el.liveCamSolarBadge.className = "mini-badge twilight";
        this.el.liveCamSolarBadge.textContent = "◐ Dämmerungszone (Übergang Tag/Nacht)";
      } else {
        this.el.liveCamSolarBadge.className = "mini-badge ocean";
        this.el.liveCamSolarBadge.textContent = "☾ Nachtseite (Erde dunkel)";
      }
      this.el.liveCamSolarBadge.title = `Sonnenhöhe am Boden unter der ISS${elevHint}`;
    }

    // 4. Statusleiste & Trail-Zähler
    this.el.lastUpdateText.textContent = `Aktualisiert: ${formatTime(snapshot.timestampMs)}`;
    const count = snapshot.trail?.length || 0;
    this.el.trailCount.textContent = `${count} ${count === 1 ? "Punkt" : "Punkte"}`;

    // 5. Überflug-Verlauf aktualisieren (nur bei Gebietswechsel neuer Eintrag)
    const regionKey = overOcean ? "__OCEAN__" : snapshot.country.name;
    if (regionKey !== this.lastRegionKey) {
      this.lastRegionKey = regionKey;
      this.passHistory.unshift({
        label: overOcean ? "Ozean / Int. Gewässer" : snapshot.country.name,
        iso: overOcean ? null : snapshot.country.iso,
        isLand: !overOcean,
        time: formatTime(snapshot.timestampMs)
      });
      if (this.passHistory.length > 15) this.passHistory.pop();
      this._renderPassHistory();
    }
  }

  renderNextCountry(info) {
    if (!this.el.nextCountryText) return;
    if (!info) {
      this.el.nextCountryText.textContent = "Wird berechnet …";
      return;
    }
    if (info.overOceanAhead || !info.name) {
      this.el.nextCountryText.textContent = `Kein Land in den nächsten ${info.etaMinutes} Min.`;
      return;
    }
    const etaText = info.lessThanOneMin ? "in < 1 Min." : `in ca. ${info.etaMinutes} Min.`;
    this.el.nextCountryText.textContent = `${info.name} · ${etaText}`;
  }

  renderReferenceDistance(refLabel, slantRangeKm, elevationDeg) {
    if (!this.el.metricRefDist || !this.el.metricRefDistLabel) return;
    this.el.metricRefDistLabel.textContent = `Distanz zu ${refLabel}`;
    const elevStr =
      elevationDeg >= 0 ? `+${elevationDeg.toFixed(0)}° über Horiz.` : `${elevationDeg.toFixed(0)}°`;
    this.el.metricRefDist.textContent = `${Math.round(slantRangeKm).toLocaleString("de-DE")} km (${elevStr})`;
  }

  renderIssCrew(crewData) {
    if (!this.el.crewCountBadge || !this.el.crewList) return;
    if (!crewData || crewData.count === 0) {
      this.el.crewCountBadge.textContent = "k. A.";
      const li = document.createElement("li");
      li.className = "history-empty";
      li.textContent = "Crew-Daten aktuell nicht verfügbar.";
      this.el.crewList.replaceChildren(li);
      return;
    }
    this.el.crewCountBadge.textContent = `${crewData.count} an Bord`;
    this.el.crewList.replaceChildren();
    for (const member of crewData.members) {
      const li = document.createElement("li");
      li.className = "crew-chip";
      li.textContent = member;
      this.el.crewList.appendChild(li);
    }
  }

  _renderPassHistory() {
    if (this.passHistory.length === 0) return;
    this.el.passHistoryList.replaceChildren();
    for (const item of this.passHistory) {
      const li = document.createElement("li");
      li.className = `history-item ${item.isLand ? "is-land" : "is-ocean"}`;

      const nameSpan = document.createElement("span");
      nameSpan.textContent = item.iso ? `${item.label} (${item.iso})` : item.label;

      const timeSpan = document.createElement("span");
      timeSpan.className = "history-time";
      timeSpan.textContent = item.time;

      li.appendChild(nameSpan);
      li.appendChild(timeSpan);
      this.el.passHistoryList.appendChild(li);
    }
  }
}
