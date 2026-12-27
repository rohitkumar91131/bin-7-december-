import { fetchOccasionCatalog, iconMap } from "./occasion-space.js";
import { cacheAsset, pruneExpired, readOccasionBlobs } from "./occasion-cache.js";

// Keep numbered variants explicit so alternates never replace a missing role.
// Includes all 31 original /general/ icons + 12 /work/ icons + 4 Settings role icons (47 total).
export const SEASONAL_ASSETS = {
  // Header & Navigation
  "favicon.png": "favicon.webp",
  "gallery-icon.png": "gallery-icon.webp",
  "likes-icon.png": "likes-icon.webp",
  "sync-icon.png": "sync-icon(1).webp",
  "settings-open.png": "settings-open(1).webp",
  "settings-closed.png": "settings-closed(1).webp",

  // Settings & Actions
  "hidden-icon.png": "hidden-icon.webp",
  "recycle-bin-icon.png": "recycle-bin-icon(2).webp",
  "show-preview-icon.png": "show-preview-icon(1).webp",
  "hide-preview-icon.png": "hide-preview-icon.webp",
  "storage-icon.png": "storage-icon(1).webp",
  "changes-icon.png": "changes-icon.webp",
  "clear-index-icon.png": "clear-index-icon.webp",
  "choose-folders-icon.png": "choose-folders-icon.webp",
  "download-uploader-icon.png": "download-uploader-icon.webp",
  "copy-run-command-icon.png": "copy-run-command-icon.webp",
  "upload-status-icon.png": "upload-status-icon(1).webp",
  "sort-new-files-icon.png": "sort-new-files-icon(1).webp",
  "resume-gallery-icon.png": "resume-gallery-icon(2).webp",
  "background-sync-icon.png": "background-sync-icon.webp",
  "logout-icon.png": "logout-icon(1).webp",

  // New Settings & Features (matched via data-occasion-role with graceful fallback)
  "occasion-selector-icon.png": { preferred: "occasion-selector-icon.webp", src: "role:occasion-selector-icon.png" },
  "voice-ai-package-icon.png": { preferred: "voice-ai-package-icon.webp", src: "role:voice-ai-package-icon.png" },
  "download-video-icon.png": { preferred: "download-video-icon.webp", src: "role:download-video-icon.png" },
  "frontend-update-icon.png": { preferred: "frontend-update-icon.webp", src: "role:frontend-update-icon.png" },

  // Folder Controls
  "folder-icon.png": "folder-icon.webp",
  "folder-icons-icon.png": "folder-icons-icon.webp",
  "delete-all-files-icon.png": "delete-all-files-icon.webp",
  "folder-add-icon.png": "folder-add-icon.webp",
  "folder-delete-icon.png": "folder-delete-icon.webp",
  "folder-back-icon.png": "folder-back-icon.webp",
  "folder-move-icon.png": "folder-move-icon.webp",
  "folder-rename-icon.png": "folder-rename-icon.webp",

  // Work Tab, Tasks & Voice Notes
  "work-icon.png": { preferred: "work-icon.webp", src: "/work/work-icon.png" },
  "work-add-icon.png": { preferred: "work-add-icon.webp", src: "/work/work-add-icon.png" },
  "work-today-icon.png": { preferred: "work-today-icon.webp", src: "/work/work-today-icon.png" },
  "work-upcoming-icon.png": { preferred: "work-upcoming-icon.webp", src: "/work/work-upcoming-icon.png" },
  "work-all-icon.png": { preferred: "work-all-icon.webp", src: "/work/work-all-icon.png" },
  "work-done-icon.png": { preferred: "work-done-icon.webp", src: "/work/work-done-icon.png" },
  "work-daily-icon.png": { preferred: "work-daily-icon.webp", src: "/work/work-daily-icon.png" },
  "work-tag-icon.png": { preferred: "work-tag-icon.webp", src: "/work/work-tag-icon.png" },
  "work-notes-icon.png": { preferred: "work-notes-icon.webp", src: "/work/work-notes-icon.png" },
  "work-attach-icon.png": { preferred: "work-attach-icon.webp", src: "/work/work-attach-icon.png" },
  "work-voice-icon.png": { preferred: "work-voice-icon.webp", src: "/work/work-voice-icon.png" },
  "work-delete-icon.png": { preferred: "work-delete-icon.webp", src: "/work/work-delete-icon.png" },

  // Animated GIFs
  "mr-bean-sync-v2.gif": "mr-bean-sync-v2.gif",
  "waiting.gif": "waiting.gif",
};

let assets = new Map();
let blobUrls = [];
let generation = 0;
const originals = new WeakMap();
const fallback = "/general/favicon.png";
const favicon = document.querySelector('link[rel="icon"]');

function releaseBlobUrls() {
  for (const url of blobUrls) URL.revokeObjectURL(url);
  blobUrls = [];
}

function apply(icon) {
  const original = originals.get(icon);
  const src = icon.getAttribute("src");
  const baseSrc = original?.url === src ? original.baseSrc : src;
  const explicitRole = icon.dataset?.occasionRole ? `role:${icon.dataset.occasionRole}` : "";
  const url = (explicitRole && assets.get(explicitRole)) || assets.get(baseSrc);
  if (url) {
    icon.dataset.seasonalAsset = "true";
    originals.set(icon, { baseSrc, url, key: (explicitRole && assets.get(explicitRole)) ? explicitRole : baseSrc });
    if (src !== url) icon.src = url;
  } else {
    if (original) delete icon.dataset.seasonalAsset;
    originals.delete(icon);
    if (baseSrc && baseSrc !== src) icon.src = baseSrc;
  }
}

function applyResolvedMap(resolved, request) {
  const next = new Map(resolved);
  const bgUrl = next.get("__background__");
  next.delete("__background__");
  if (bgUrl) document.documentElement.style.setProperty("--occasion-bg-image", `url("${bgUrl}")`);
  else document.documentElement.style.removeProperty("--occasion-bg-image");
  assets = next;
  document.querySelectorAll("img").forEach(apply);
  if (favicon && assets.has(fallback)) {
    const probe = new Image();
    probe.onload = () => {
      if (request === generation) favicon.href = probe.src;
    };
    probe.src = assets.get(fallback);
  }
}

document.addEventListener("error", event => {
  const icon = event.target;
  const original = originals.get(icon);
  if (!original || original.url !== icon.src) return;
  assets.delete(original.key);
  apply(icon);
}, true);

new MutationObserver(records => {
  for (const record of records) {
    if (record.type === "attributes" && record.target.matches("img")) apply(record.target);
    for (const node of record.addedNodes) {
      if (node.matches?.("img")) apply(node);
      node.querySelectorAll?.("img").forEach(apply);
    }
  }
}).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["src"] });

async function syncIcons(refresh = false) {
  const request = ++generation;
  const pack = window.beanSeasonalPack;
  assets = new Map();
  releaseBlobUrls();
  document.documentElement.style.removeProperty("--occasion-bg-image");
  if (favicon) favicon.href = fallback;
  document.querySelectorAll("img").forEach(apply);
  await pruneExpired(Date.now(), pack?.occasion || null);
  if (!pack || request !== generation) {
    window.dispatchEvent(new CustomEvent("bean-occasion-icons-ready", { detail: { occasion: null, count: 0 } }));
    return;
  }

  // Step 1: Hydrate immediately from IndexedDB so cached icons paint in milliseconds (even offline!).
  const cachedEntries = await readOccasionBlobs("icons", pack.occasion);
  if (request !== generation) return;
  const cachedByKey = new Map();
  const resolved = new Map();
  for (const entry of cachedEntries) {
    const assetKey = entry.name || String(entry.key || "").slice(pack.occasion.length + 1);
    if (!assetKey || !entry.blob) continue;
    const objectUrl = URL.createObjectURL(entry.blob);
    blobUrls.push(objectUrl);
    resolved.set(assetKey, objectUrl);
    cachedByKey.set(assetKey, entry.url);
  }
  if (resolved.size > 0) {
    applyResolvedMap(resolved, request);
  }

  // Step 2: Fetch manifest/missing icons from GitHub and store every icon in IndexedDB for this occasion.
  try {
    const remoteMap = await iconMap(pack, SEASONAL_ASSETS, refresh);
    if (request !== generation) return;
    const validUntil = Number(pack.validUntil) || Date.now() + 30 * 24 * 60 * 60 * 1000;
    const entries = [...remoteMap.entries()];
    let updatedAny = false;
    await Promise.all(entries.map(async ([assetKey, remoteUrl]) => {
      // Skip re-reading from IDB if we already hydrated this exact URL in Step 1.
      if (!refresh && cachedByKey.get(assetKey) === remoteUrl && resolved.has(assetKey)) return;
      try {
        const blob = await cacheAsset("icons", `${pack.occasion}:${assetKey}`, remoteUrl, {
          occasion: pack.occasion,
          validUntil,
          name: assetKey,
        });
        if (request !== generation) return;
        const objectUrl = URL.createObjectURL(blob);
        blobUrls.push(objectUrl);
        resolved.set(assetKey, objectUrl);
        updatedAny = true;
      } catch {
        // Fallback to direct raw GitHub URL only if IndexedDB/blob fetch fails
        if (!resolved.has(assetKey)) {
          resolved.set(assetKey, remoteUrl);
          updatedAny = true;
        }
      }
    }));
    if (request !== generation) return;
    if (updatedAny || cachedEntries.length === 0) {
      applyResolvedMap(resolved, request);
    }
    window.dispatchEvent(new CustomEvent("bean-occasion-icons-ready", {
      detail: { occasion: pack.occasion, count: resolved.size },
    }));
  } catch (error) {
    console.warn("Using cached or default icons", error);
    window.dispatchEvent(new CustomEvent("bean-occasion-icons-ready", {
      detail: { occasion: pack.occasion, count: resolved.size },
    }));
  }
}

window.addEventListener("bean-occasion", () => { void syncIcons(false); });
const isReload = performance.getEntriesByType("navigation")[0]?.type === "reload";
void syncIcons(isReload);
// Refresh remote occasions.json from Icon & Music GitHub spaces so newly scheduled events activate automatically
fetchOccasionCatalog(isReload)
  .then(catalog => window.beanApplyRemoteOccasions?.(catalog))
  .catch(error => console.warn("Could not refresh remote occasion schedule", error));
