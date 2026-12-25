import { iconMap } from "./occasion-space.js";

// Keep numbered variants explicit so alternates never replace a missing role.
const SEASONAL_ASSETS = {
  "favicon.png": "favicon.webp", "gallery-icon.png": "gallery-icon.webp", "likes-icon.png": "likes-icon.webp",
  "sync-icon.png": "sync-icon(1).webp", "settings-open.png": "settings-open(1).webp", "settings-closed.png": "settings-closed(1).webp",
  "hidden-icon.png": "hidden-icon.webp", "recycle-bin-icon.png": "recycle-bin-icon(2).webp", "show-preview-icon.png": "show-preview-icon(1).webp",
  "hide-preview-icon.png": "hide-preview-icon.webp", "storage-icon.png": "storage-icon(1).webp", "changes-icon.png": "changes-icon.webp",
  "clear-index-icon.png": "clear-index-icon.webp", "choose-folders-icon.png": "choose-folders-icon.webp", "download-uploader-icon.png": "download-uploader-icon.webp",
  "copy-run-command-icon.png": "copy-run-command-icon.webp", "upload-status-icon.png": "upload-status-icon(1).webp", "sort-new-files-icon.png": "sort-new-files-icon(1).webp",
  "resume-gallery-icon.png": "resume-gallery-icon(2).webp", "background-sync-icon.png": "background-sync-icon.webp", "folder-icon.png": "folder-icon.webp",
  "folder-icons-icon.png": "folder-icons-icon.webp", "delete-all-files-icon.png": "delete-all-files-icon.webp", "folder-add-icon.png": "folder-add-icon.webp",
  "folder-delete-icon.png": "folder-delete-icon.webp", "folder-back-icon.png": "folder-back-icon.webp", "folder-move-icon.png": "folder-move-icon.webp",
  "folder-rename-icon.png": "folder-rename-icon.webp", "logout-icon.png": "logout-icon(1).webp", "mr-bean-sync-v2.gif": "mr-bean-sync-v2.gif", "waiting.gif": "waiting.gif",
};

let assets = new Map();
let generation = 0;
const originals = new WeakMap();
const fallback = "/general/favicon.png";
const favicon = document.querySelector('link[rel="icon"]');

function apply(icon) {
  const original = originals.get(icon);
  const src = icon.getAttribute("src");
  const role = original?.url === src ? original.role : src;
  const url = assets.get(role);
  if (url) {
    icon.dataset.seasonalAsset = "true";
    originals.set(icon, { role, url });
    if (src !== url) icon.src = url;
  } else {
    if (original) delete icon.dataset.seasonalAsset;
    originals.delete(icon);
    if (role && role !== src) icon.src = role;
  }
}

document.addEventListener("error", event => {
  const icon = event.target;
  const original = originals.get(icon);
  if (!original || original.url !== icon.src) return;
  assets.delete(original.role);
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
  favicon.href = fallback;
  document.querySelectorAll("img").forEach(apply);
  if (!pack) return;
  try {
    const next = await iconMap(pack, SEASONAL_ASSETS, refresh);
    if (request !== generation) return;
    assets = next;
    document.querySelectorAll("img").forEach(apply);
    if (assets.has(fallback)) {
      const probe = new Image();
      probe.onload = () => {
        if (request === generation) favicon.href = probe.src;
      };
      probe.src = assets.get(fallback);
    }
  } catch (error) {
    console.warn("Using default icons", error);
  }
}

window.addEventListener("bean-occasion", () => syncIcons());
syncIcons(performance.getEntriesByType("navigation")[0]?.type === "reload");
