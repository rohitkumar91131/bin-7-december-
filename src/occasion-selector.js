import { fetchOccasionCatalog } from "./occasion-space.js";
import { getOccasionCacheStats } from "./occasion-cache.js";
import { closeModal, openModal } from "./motion.js";

const $ = (selector) => document.querySelector(selector);

function formatSize(bytes) {
  let n = Number(bytes || 0);
  if (n <= 0) return "";
  const units = ["B", "KB", "MB", "GB"];
  let u = 0;
  while (n >= 1024 && u < units.length - 1) { n /= 1024; u += 1; }
  return u ? `${n.toFixed(1)} ${units[u]}` : `${n} B`;
}

function prettyName(pack) {
  if (!pack) return "Normal";
  if (pack.name) return String(pack.name);
  return String(pack.occasion || "Normal")
    .replaceAll("-", " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatOccasionDate(pack) {
  const start = pack?.startDate || pack?.date || "";
  const end = pack?.endDate || start;
  if (!start || !/^\d{4}-\d{2}-\d{2}$/.test(start)) return "Manual theme";
  const fmt = (iso, includeYear) => {
    const [y, m, d] = iso.split("-").map(Number);
    const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
    return new Intl.DateTimeFormat("en-IN", {
      day: "numeric",
      month: "short",
      ...(includeYear ? { year: "numeric" } : {}),
      timeZone: "UTC",
    }).format(dt);
  };
  if (pack.repeatYearly) {
    return start === end ? `Every ${fmt(start, false)}` : `Every ${fmt(start, false)} – ${fmt(end, false)}`;
  }
  return start === end ? fmt(start, true) : `${fmt(start, false)} – ${fmt(end, true)}`;
}

export function initOccasionSelector({ closeSettingsMenu, toast } = {}) {
  const openBtn = $("#openOccasionSelector");
  const detailEl = $("#occasionCurrentDetail");
  const modal = $("#occasionSelectorModal");
  const listEl = $("#occasionSelectorList");
  const closeBtn = $("#closeOccasionSelector");
  const refreshBtn = $("#refreshOccasionsBtn");
  if (!openBtn || !modal || !listEl) return { refreshSummary: () => {} };

  function updateSettingsSummary() {
    if (!detailEl) return;
    const sel = window.beanOccasionSelection || { mode: "auto", activeOccasion: null, todayOccasion: null };
    const pack = window.beanSeasonalPack || null;
    if (sel.mode === "manual" && pack) {
      detailEl.textContent = `${prettyName(pack)} · Manual (Auto on occasion)`;
    } else if (pack) {
      detailEl.textContent = `Auto · ${prettyName(pack)} 🎉`;
    } else {
      detailEl.textContent = "Auto · Normal";
    }
  }

  async function renderList() {
    const catalog = Array.isArray(window.beanOccasionCatalog) ? window.beanOccasionCatalog : [];
    const sel = window.beanOccasionSelection || { mode: "auto", activeOccasion: null, todayOccasion: null };
    const activePack = window.beanSeasonalPack || null;
    const activeStats = activePack?.occasion
      ? await getOccasionCacheStats(activePack.occasion).catch(() => ({ iconCount: 0, totalBytes: 0 }))
      : { iconCount: 0, totalBytes: 0 };

    listEl.replaceChildren();

    // 1. Auto (Default / Normal) option
    const autoBtn = document.createElement("button");
    autoBtn.type = "button";
    autoBtn.className = `occasion-option${sel.mode === "auto" ? " is-active" : ""}`;
    autoBtn.dataset.occasionPick = "";
    const autoSwatch = document.createElement("span");
    autoSwatch.className = "occasion-swatch";
    autoSwatch.style.background = "linear-gradient(135deg, #1b1e26, #111318)";
    autoSwatch.style.borderColor = "#8a74ff";
    autoSwatch.style.color = "#c9bdff";
    autoSwatch.textContent = "✨";

    const autoBody = document.createElement("div");
    autoBody.className = "occasion-option-body";
    const autoName = document.createElement("span");
    autoName.className = "occasion-option-name";
    autoName.textContent = "Auto (Normal / Default)";
    const autoMeta = document.createElement("span");
    autoMeta.className = "occasion-option-meta";
    const todayPack = catalog.find((p) => p.occasion === sel.todayOccasion);
    autoMeta.textContent = todayPack
      ? `Today's occasion active: ${prettyName(todayPack)} · Auto-switch ON`
      : "Normal theme · Automatically switches whenever an occasion arrives";
    autoBody.append(autoName, autoMeta);

    const autoPills = document.createElement("div");
    autoPills.className = "occasion-option-pills";
    if (sel.mode === "auto") {
      const pill = document.createElement("span");
      pill.className = "occasion-pill is-active";
      pill.textContent = "Active";
      autoPills.append(pill);
    }
    autoBtn.append(autoSwatch, autoBody, autoPills);
    listEl.append(autoBtn);

    // 2. All occasions from GitHub catalog
    const sorted = [...catalog].sort((a, b) => {
      if (a.occasion === sel.todayOccasion && b.occasion !== sel.todayOccasion) return -1;
      if (b.occasion === sel.todayOccasion && a.occasion !== sel.todayOccasion) return 1;
      return prettyName(a).localeCompare(prettyName(b));
    });

    for (const pack of sorted) {
      const isSelectedManual = sel.mode === "manual" && sel.activeOccasion === pack.occasion;
      const isActiveAuto = sel.mode === "auto" && sel.activeOccasion === pack.occasion;
      const isActive = isSelectedManual || isActiveAuto;
      const isToday = sel.todayOccasion === pack.occasion;

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `occasion-option${isActive ? " is-active" : ""}`;
      btn.dataset.occasionPick = pack.occasion;

      const swatch = document.createElement("span");
      swatch.className = "occasion-swatch";
      const bg = pack.theme?.bg || pack.color || "#1b1e26";
      const accent = pack.theme?.accent || "#8a74ff";
      swatch.style.background = bg;
      swatch.style.borderColor = accent;
      swatch.style.color = accent;
      swatch.textContent = pack.theme?.brandMark || "✦";

      const body = document.createElement("div");
      body.className = "occasion-option-body";
      const nameEl = document.createElement("span");
      nameEl.className = "occasion-option-name";
      nameEl.textContent = prettyName(pack);
      const metaEl = document.createElement("span");
      metaEl.className = "occasion-option-meta";
      metaEl.textContent = formatOccasionDate(pack);
      body.append(nameEl, metaEl);

      if (isActive) {
        const cacheEl = document.createElement("span");
        cacheEl.className = "occasion-option-cache";
        if (activeStats.iconCount > 0) {
          const sizeStr = formatSize(activeStats.totalBytes);
          cacheEl.textContent = `IndexedDB ✓ · ${activeStats.iconCount} icons${sizeStr ? ` (${sizeStr})` : ""}`;
        } else {
          cacheEl.textContent = "Caching icons to IndexedDB…";
        }
        body.append(cacheEl);
      }

      const pills = document.createElement("div");
      pills.className = "occasion-option-pills";
      if (isActive) {
        const activePill = document.createElement("span");
        activePill.className = "occasion-pill is-active";
        activePill.textContent = isSelectedManual ? "Selected" : "Active";
        pills.append(activePill);
      }
      if (isToday) {
        const todayPill = document.createElement("span");
        todayPill.className = "occasion-pill is-today";
        todayPill.textContent = "Today 🎉";
        pills.append(todayPill);
      }

      btn.append(swatch, body, pills);
      listEl.append(btn);
    }
  }

  async function refreshFromGitHub(force = false) {
    if (refreshBtn) {
      refreshBtn.disabled = true;
      refreshBtn.textContent = "Syncing…";
    }
    try {
      const catalog = await fetchOccasionCatalog(force);
      window.beanApplyRemoteOccasions?.(catalog);
      await renderList();
      updateSettingsSummary();
      if (force) toast?.(`Loaded ${catalog.length} occasions from GitHub.`);
    } catch (error) {
      if (force) toast?.(`Could not refresh occasions: ${error?.message || "Check internet"}`, "error");
    } finally {
      if (refreshBtn) {
        refreshBtn.disabled = false;
        refreshBtn.textContent = "Refresh";
      }
    }
  }

  openBtn.addEventListener("click", () => {
    closeSettingsMenu?.();
    void renderList();
    openModal(modal);
    void refreshFromGitHub(false);
  });

  closeBtn?.addEventListener("click", () => closeModal(modal));
  modal.addEventListener("click", (event) => {
    if (event.target === modal) closeModal(modal);
  });
  refreshBtn?.addEventListener("click", () => { void refreshFromGitHub(true); });

  listEl.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-occasion-pick]");
    if (!btn) return;
    const picked = btn.dataset.occasionPick || "";
    window.beanSelectOccasion?.(picked || null);
    updateSettingsSummary();
    void renderList();
    if (!picked) {
      toast?.("Auto occasion mode active · Switches automatically on occasion dates.");
    } else {
      const chosen = (window.beanOccasionCatalog || []).find((p) => p.occasion === picked);
      toast?.(`Switched to ${prettyName(chosen)} · Caching icons in IndexedDB.`);
    }
  });

  window.beanOnOccasionCatalog = () => {
    updateSettingsSummary();
    if (!modal.classList.contains("hidden")) void renderList();
  };
  window.addEventListener("bean-occasion", () => {
    updateSettingsSummary();
    if (!modal.classList.contains("hidden")) void renderList();
  });
  window.addEventListener("bean-occasion-icons-ready", () => {
    if (!modal.classList.contains("hidden")) void renderList();
  });

  updateSettingsSummary();
  return { refreshSummary: updateSettingsSummary };
}
