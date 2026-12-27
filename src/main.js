import { editLikes, migrateLikes, syncChannel, manifestCaption } from "./likes-sync.js";
import { mergeUploadDate, resolveUploadDates, saveUploadDates } from "./upload-dates.js";
import { missingHomeManifest, transferManifests, visibilityChange, copyManifest, uploadTime, galleryHistory, mergeVisibility } from "./manifest-transfer.js";
import "./occasion-icons.js";
import { createPreviewSync } from "./card-preview-sync.js";
import { openMediaEditor } from "./media-editor.js";
import { setupPhotoDetails } from "./photo-details.js";
import { shareOriginal } from "./share.js";
import { bindFrontendUpdate } from "./frontend-update.js";
import uploaderIcon from "./download-uploader-icon.svg?raw";
import { showGoogleEditor } from "./google-editors.js";
import { audioTypes, canRebuild, isTransport, showDocument, thumbnail } from "./file-preview.js";
import { bindUploads } from "./uploads.js";
import { csvThumbnail, showCsv } from "./csv.js";
import { autoBackupOn, autoBackupOff, bindSettingsHold, localFolderPickerCommand, platform, runCommand } from "./run-command.js";
import { TelegramClient } from "teleproto";
import { StringSession } from "teleproto/sessions";
import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import {
  isOverlayOpen, openMenu, closeMenu, openModal, closeModal, showToast, hideToast,
  animateCardsEnter, animateFoldersEnter, animateThumbReveal, animateMediaReveal,
  animateLikePop, animateToggleIcon, animateCompactSlot, animateBannerIn, animateBannerOut,
  installPressMotion,
} from "./motion.js";
import { initWork } from "./work.js";
import { getBeanDatePicker } from "./custom-pickers.js";
import { classifyTelegramConnectError } from "./telegram-boot-error.js";
import { askDeleteConfirm } from "./delete-confirm.js";
import { getHighAccuracyMode, setHighAccuracyMode } from "./whisper-config.js";
import { getActiveWhisperSummary, getWhisperRuntimeState, subscribeWhisperState, warmupWhisperModel } from "./whisper-client.js";
import { initOccasionSelector } from "./occasion-selector.js";
import {
  classifySharedPayload,
  deleteSharedPayload,
  detectVideoPlatform,
  extractShareRequestFromLocation,
  readSharedPayload,
} from "./share-target.js";
import "./style.css";
import "./overrides.css";

installPressMotion();
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const BIN_CHAT_ID = "-1005959711219";
const JSON_CHAT_ID = "-1005818508537";
const LIKES_CHANNEL_TITLE = "Likes Private Channel";
const HISTORY_PAGE = 24;
const VIRTUAL_OVERSCAN_ROWS = 3;
const THUMB_CACHE_MS = 30 * 24 * 60 * 60 * 1000;
const ORIGINAL_CACHE_MS = 7 * 24 * 60 * 60 * 1000;
const DB_NAME = "bin-gallery-local";
const BACKGROUND_SYNC_TAG = "bean-gallery-telegram-sync";
const BACKGROUND_SYNC_MIN_INTERVAL = 6 * 60 * 60 * 1000;
const PARSER_VERSION = 7;
const $ = (selector) => document.querySelector(selector);
const SEARCH_STORAGE_KEY = "bean-gallery-last-search";
const STORAGE_SUMMARY_KEY = "bean-gallery-json-storage-summary";
const CURRENT_FOLDER_STORAGE_KEY = "bean-gallery-current-folder";
const ACTIVE_TAB_STORAGE_KEY = "bean-gallery-active-tab";
const PERSISTED_TABS = new Set(["gallery", "likes", "work"]);
const PREVIEWS_VISIBLE_STORAGE_KEY = "bean-gallery-previews-visible";
const STORAGE_REFRESH_INTERVAL = 5 * 60 * 1000;
const APP_UI_ASSET_NAMES = new Set(["favicon.png", "gallery-icon.png", "likes-icon.png", "sync-icon.png", "settings-open.png", "settings-closed.png", "hidden-icon.png", "recycle-bin-icon.png", "show-preview-icon.png", "hide-preview-icon.png", "storage-icon.png", "changes-icon.png", "clear-index-icon.png", "choose-folders-icon.png", "download-uploader-icon.png", "download-uploader-icon.svg", "copy-run-command-icon.png", "upload-status-icon.png", "sort-new-files-icon.png", "resume-gallery-icon.png", "background-sync-icon.png", "folder-icon.png", "folder-icons-icon.png", "delete-all-files-icon.png", "folder-add-icon.png", "folder-delete-icon.png", "folder-back-icon.png", "folder-move-icon.png", "folder-rename-icon.png", "logout-icon.png", "waiting.gif", "mr-bean-sync-v2.gif"]);
function readSavedActiveTab() {
  try {
    const saved = localStorage.getItem(ACTIVE_TAB_STORAGE_KEY);
    return PERSISTED_TABS.has(saved) ? saved : "gallery";
  } catch {
    return "gallery";
  }
}
function persistActiveTab(tab) {
  if (!PERSISTED_TABS.has(tab)) return;
  try { localStorage.setItem(ACTIVE_TAB_STORAGE_KEY, tab); } catch {}
}
try { $("#query").value = localStorage.getItem(SEARCH_STORAGE_KEY) || ""; } catch {}
$("#galleryDate").value = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
function updateGalleryDateLabel() {
  const [year, month, day] = $("#galleryDate").value.split("-").map(Number);
  $("#galleryDateValue").textContent = new Date(year, month - 1, day).toLocaleDateString("en-GB", { timeZone: "Asia/Kolkata" });
}
updateGalleryDateLabel();
const state = { client: null, binPeer: null, jsonPeer: null, foldersPeer: null, deletePeer: null, rootFolderPeers: {}, rootChannelIds: {}, likesPeer: null, hiddenPeer: null, files: [], hiddenFiles: [], recycleFiles: [], previewFilesById: new Map(), newlyImportedFiles: [], selectedNewItemIds: new Set(), sortingNewItems: false, backedUpFiles: [], historyComplete: false, rendered: 0, activeTab: readSavedActiveTab(), likedFileIds: new Set(), selectedFileIds: new Set(), selectMode: false, urls: new Set(), cards: new Map(), modalUrl: null, pdfDocument: null, pdfObserver: null, pdfRenderTasks: new Map(), pdfGeneration: 0, liveTimer: null, likesTimer: null, working: false, backupActionInProgress: false, folders: [], folderAssignments: {}, hiddenFromHome: new Set(), currentFolderId: null, currentFolderName: "", previewsVisible: true };
function rebuildPreviewFileIndex() {
  state.previewFilesById = new Map();
  for (const file of state.files) state.previewFilesById.set(file.file_id, file);
  for (const file of state.hiddenFiles) state.previewFilesById.set(file.file_id, file);
  for (const file of state.recycleFiles) state.previewFilesById.set(file.file_id, file);
}
const telegramCallQueue = [];
let telegramCallActive = false;
let telegramCallLabel = "";
let telegramWaitLeft = 0;
function renderTelegramCallQueue() {
  const target = $("#telegramQueueStatus");
  if (!target) return;
  const count = telegramCallQueue.length + (telegramCallActive ? 1 : 0);
  target.classList.toggle("hidden", !count);
  if (!count) { target.textContent = ""; return; }
  target.textContent = telegramWaitLeft
    ? `Telegram queue · waiting ${telegramWaitLeft}s · ${telegramCallLabel} · ${count} action(s)`
    : `Telegram queue · ${telegramCallLabel} · ${count} action(s) in order`;
}
function telegramFloodWait(error) {
  const explicit = Number(error?.seconds || error?.secondsToWait || error?.waitSeconds || 0);
  const message = String(error?.message || error || "");
  const parsed = message.match(/wait\s+(\d+)\s+seconds?/i);
  return explicit || Number(parsed?.[1] || 0);
}
function waitSeconds(seconds) {
  telegramWaitLeft = Math.ceil(seconds);
  renderTelegramCallQueue();
  return new Promise((resolve) => {
    const timer = setInterval(() => {
      telegramWaitLeft--;
      renderTelegramCallQueue();
      if (telegramWaitLeft <= 0) { clearInterval(timer); resolve(); }
    }, 1000);
  });
}
function enqueueTelegramCall(label, run) {
  return new Promise((resolve, reject) => {
    telegramCallQueue.push({ label, run, resolve, reject });
    renderTelegramCallQueue();
    if (!telegramCallActive) void drainTelegramCalls();
  });
}
async function drainTelegramCalls() {
  if (telegramCallActive) return;
  telegramCallActive = true;
  while (telegramCallQueue.length) {
    const job = telegramCallQueue.shift();
    telegramCallLabel = job.label;
    renderTelegramCallQueue();
    try {
      let result;
      while (true) {
        try { result = await job.run(); break; }
        catch (error) {
          const seconds = telegramFloodWait(error);
          if (!seconds) throw error;
          await waitSeconds(seconds + 1);
        }
      }
      job.resolve(result);
      await new Promise((resolve) => setTimeout(resolve, 900));
    } catch (error) { job.reject(error); }
    renderTelegramCallQueue();
  }
  telegramCallActive = false;
  telegramCallLabel = "";
  telegramWaitLeft = 0;
  renderTelegramCallQueue();
}
function installTelegramCallQueue(client) {
  for (const method of ["sendFile", "sendMessage", "forwardMessages"]) {
    const original = client[method]?.bind(client);
    if (!original) continue;
    client[method] = (...args) => enqueueTelegramCall(method === "sendMessage" ? "sending request" : method === "forwardMessages" ? "moving Telegram media" : "sending media", () => original(...args));
  }
  const editMessage = client.editMessage?.bind(client);
  if (editMessage) client.editMessage = (peer, options, ...rest) => options?.file
    ? enqueueTelegramCall("replacing media", () => editMessage(peer, options, ...rest))
    : editMessage(peer, options, ...rest);
}
try { state.currentFolderId = localStorage.getItem(CURRENT_FOLDER_STORAGE_KEY) || null; } catch {}
try { state.previewsVisible = localStorage.getItem(PREVIEWS_VISIBLE_STORAGE_KEY) !== "false"; } catch {}
document.body.classList.toggle("previews-hidden", !state.previewsVisible);
$("#togglePreviews").setAttribute("aria-pressed", String(state.previewsVisible));
$("#previewToggleIcon").src = state.previewsVisible ? "/general/hide-preview-icon.png" : "/general/show-preview-icon.png";
$("#previewToggleLabel").textContent = state.previewsVisible ? "Hide previews" : "Show previews";
  let suppressSelectionClick = false;
let pwaRegistration = null;
let deferredInstallPrompt = null;
let virtualWindowKey = "";
let cachedMatches = null;
let actionToastTimer = null;
const originalDownloads = new Map();
const largeDownloads = new Set();
const PREVIEW_LIMIT = 450 * 1024 * 1024;
const previewQueue = [];
let previewsInFlight = 0;
function updateStorageSummary() {
  const summary = {
    bytes: state.backedUpFiles.reduce((sum, file) => sum + Math.max(0, Number(file.original_size) || 0), 0),
    fileCount: state.backedUpFiles.length,
    updatedAt: Date.now(),
  };
  try { localStorage.setItem(STORAGE_SUMMARY_KEY, JSON.stringify(summary)); }
  catch (error) { console.warn("Could not cache the JSON storage total", error); }
  setMeta("storageSummary", summary).catch((error) => console.warn("Could not save the JSON storage total", error));
  renderStorageSummary(summary);
}
function renderStorageSummary(summary) {
  $("#storageSummaryText").textContent = `Storage · ${formatSize(summary.bytes)} used`;
}
function ensureJsonProgressUI() {
  if ($("#jsonParsingProgress")) return;
  const summary = $("#storageSummary");
  if (!summary) return;
  const progress = document.createElement("div");
  progress.id = "jsonParsingProgress";
  progress.className = "json-parsing-progress";
  progress.setAttribute("role", "status");
  progress.setAttribute("aria-live", "polite");
  progress.innerHTML = '<svg class="json-progress-ring" viewBox="0 0 44 44" aria-hidden="true"><circle class="json-progress-track" cx="22" cy="22" r="18"></circle><circle id="jsonProgressArc" class="json-progress-arc" cx="22" cy="22" r="18"></circle><text id="jsonProgressPercent" x="22" y="26">0%</text></svg><div><strong>JSON manifests</strong><span id="jsonProgressLabel">0 parsed / 0 found</span></div>';
  summary.before(progress);
}
function renderJsonProgress(parsed, total) {
  ensureJsonProgressUI();
  const percent = total ? Math.min(100, Math.round(parsed / total * 100)) : 0;
  const arc = $("#jsonProgressArc");
  if (!arc) return;
  arc.style.strokeDashoffset = String(113.1 * (1 - percent / 100));
  $("#jsonProgressPercent").textContent = `${percent}%`;
  $("#jsonProgressLabel").textContent = `${parsed.toLocaleString()} parsed / ${total.toLocaleString()} found`;
}
async function initializeJsonProgress() {
  let parsed = await getMeta("jsonManifestsParsed");
  let total = await getMeta("jsonManifestsTotal");
  if (!Number.isFinite(parsed) || !Number.isFinite(total)) {
    const processed = (await dbRequest("processed", "readonly", "getAll")).filter((item) => typeof item.message_id === "number");
    total = processed.length;
    parsed = processed.filter((item) => item.synced_at).length;
    await Promise.all([setMeta("jsonManifestsParsed", parsed), setMeta("jsonManifestsTotal", total)]);
  }
  renderJsonProgress(parsed, total);
}
setInterval(() => {
  if (state.historyComplete) updateStorageSummary();
}, STORAGE_REFRESH_INTERVAL);
const thumbObserver = new IntersectionObserver((entries) => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    thumbObserver.unobserve(entry.target);
    const file = state.previewFilesById.get(entry.target.dataset.openFile);
    if (file) showPreview(entry.target, file);
  }
}, { rootMargin: matchMedia("(max-width: 760px)").matches ? "48px 0px" : "250px 0px" });
function setPreviewsVisible(visible) {
  state.previewsVisible = visible;
  document.body.classList.toggle("previews-hidden", !visible);
  try { localStorage.setItem(PREVIEWS_VISIBLE_STORAGE_KEY, String(visible)); }
  catch (error) { console.warn("Could not save preview visibility", error); }
  const toggle = $("#togglePreviews");
  toggle.setAttribute("aria-pressed", String(visible));
  $("#previewToggleIcon").src = visible ? "/general/hide-preview-icon.png" : "/general/show-preview-icon.png";
  $("#previewToggleLabel").textContent = visible ? "Hide previews" : "Show previews";
  if (!visible) {
    thumbObserver.disconnect();
    for (const job of previewQueue.splice(0)) job.resolve();
  } else render(false);
}
$("#togglePreviews").addEventListener("click", () => setPreviewsVisible(!state.previewsVisible));

const dbReady = new Promise((resolve, reject) => {
const request = indexedDB.open(DB_NAME, 3);
  request.onupgradeneeded = () => {
    const db = request.result;
    const files = db.objectStoreNames.contains("files") ? request.transaction.objectStore("files") : db.createObjectStore("files", { keyPath: "file_id" });
    if (!files.indexNames.contains("path")) files.createIndex("path", "path", { unique: false });
    if (!db.objectStoreNames.contains("thumbs")) db.createObjectStore("thumbs", { keyPath: "asset_id" });
    if (!db.objectStoreNames.contains("originals")) db.createObjectStore("originals", { keyPath: "file_id" });
    if (!db.objectStoreNames.contains("processed")) db.createObjectStore("processed", { keyPath: "message_id" });
    if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta", { keyPath: "key" });
  };
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

// Gallery metadata and cached previews are the user's durable local index. Ask
// the browser to protect this origin from automatic storage eviction.
async function protectLocalStorage() {
  if (!navigator.storage?.persist || await navigator.storage.persisted?.()) return;
  try {
    const persisted = await navigator.storage.persist();
    if (!persisted) console.info("Browser storage remains eligible for automatic eviction.");
  } catch (error) {
    console.warn("Could not request persistent browser storage", error);
  }
}

async function dbRequest(storeName, mode, method, value) {
  const db = await dbReady;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    const request = method === "getAllKeys" ? store.getAllKeys(value) : method === "getAll" ? store.getAll() : method === "clear" ? store.clear() : method === "delete" ? store.delete(value) : method === "get" ? store.get(value) : store.put(value);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function dbPutMany(storeName, values) {
  if (!values.length) return;
  const db = await dbReady;
  await new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    const store = tx.objectStore(storeName);
    for (const value of values) store.put(value);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("IndexedDB batch write aborted"));
  });
}
async function dbGetMany(storeName, keys) {
  if (!keys.length) return [];
  const db = await dbReady;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readonly"), store = tx.objectStore(storeName);
    const results = [];
    for (const key of new Set(keys)) {
      const request = store.get(key);
      request.onsuccess = () => { if (request.result) results.push(request.result); };
    }
    tx.oncomplete = () => resolve(results);
    tx.onerror = () => reject(tx.error);
  });
}
async function dbGetByIndexValues(storeName, indexName, values) {
  if (!values.length) return [];
  const db = await dbReady;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readonly"), index = tx.objectStore(storeName).index(indexName);
    const results = [];
    for (const value of new Set(values)) {
      const request = index.getAll(IDBKeyRange.only(value));
      request.onsuccess = () => results.push(...request.result);
    }
    tx.oncomplete = () => resolve(results);
    tx.onerror = () => reject(tx.error);
  });
}
async function mapBounded(values, concurrency, callback) {
  const results = new Array(values.length);
  let next = 0;
  async function worker() {
    while (true) {
      const index = next++;
      if (index >= values.length) return;
      results[index] = await callback(values[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, values.length) }, worker));
  return results;
}
async function pruneExpiredCaches() {
  for (const storeName of ["thumbs", "originals"]) {
    const rows = await dbRequest(storeName, "readonly", "getAll");
    await Promise.all(rows.filter((row) => !row.expires_at || row.expires_at <= Date.now())
      .map((row) => dbRequest(storeName, "readwrite", "delete", row.asset_id ?? row.file_id)));
  }
}
const getMeta = async (key) => (await dbRequest("meta", "readonly", "get", key))?.value;
const setMeta = (key, value) => dbRequest("meta", "readwrite", "put", { key, value });
async function saveChange(change) {
  const changes = await getMeta("changeLog") || [];
  const updated = changes.filter((item) => item.change_id !== change.change_id);
  updated.push(change);
  await setMeta("changeLog", updated.slice(-500));
}
async function cacheWaitingGif() {
  if (window.beanSeasonalPack) return;
  let blob = await getMeta("waitingGif");
  if (!(blob instanceof Blob)) {
    const response = await fetch("/general/waiting.gif");
    if (!response.ok) throw new Error("Could not load the waiting GIF.");
    blob = await response.blob();
    await setMeta("waitingGif", blob);
  }
  if (window.beanSeasonalPack) return;
  const url = URL.createObjectURL(blob);
  window.addEventListener("bean-occasion", () => {
    for (const icon of [$("#waiting"), $("#modalWaiting")]) {
      if (icon.src === url) icon.src = "/general/waiting.gif";
    }
    URL.revokeObjectURL(url);
  }, { once: true });
  $("#waiting").src = url;
  $("#modalWaiting").src = url;
}

function say(message) {
  $("#status").textContent = message;
  const loading = /^connecting directly to telegram/i.test(message) && !$("#login").classList.contains("hidden");
  $("#waiting").classList.toggle("hidden", !loading);
  $(".activity").classList.toggle("is-loading", loading);
}
const SORT_NEW_FILES_KEY = "bean-gallery-sort-new-files";
const sortNewFiles = $("#sortNewFiles");
function renderSortPreference() {
  sortNewFiles.setAttribute("aria-checked", String(state.sortNewFiles));
  $("#sortNewFilesStatus").textContent = state.sortNewFiles ? "On" : "Off";
}
state.sortNewFiles = false;
try { state.sortNewFiles = localStorage.getItem(SORT_NEW_FILES_KEY) === "true"; } catch {}
renderSortPreference();
sortNewFiles.addEventListener("click", () => {
  state.sortNewFiles = !state.sortNewFiles;
  renderSortPreference();
  if (!state.sortNewFiles) {
    state.newlyImportedFiles = [];
    updateNewItemsSuggestion();
  }
  try { localStorage.setItem(SORT_NEW_FILES_KEY, String(state.sortNewFiles)); }
  catch { showActionToast("This preference could only be changed for this tab.", "error"); }
});

function showNewItemsSuggestion(previousIds) {
  if (!state.sortNewFiles) return;
  const fresh = state.files.filter((file) => !previousIds.has(file.file_id));
  if (!fresh.length) return;
  state.newlyImportedFiles = [...new Map([...state.newlyImportedFiles, ...fresh].map((file) => [file.file_id, file])).values()];
  for (const file of fresh) state.selectedNewItemIds.add(file.file_id);
  updateNewItemsSuggestion();
  openNewItemsModal();
  const count = fresh.length;
  showActionToast(`${count.toLocaleString()} new ${count === 1 ? "item" : "items"} found. Choose files and a folder.`);
}
function updateNewItemsSuggestion() {
  const count = state.newlyImportedFiles.length;
  if (!count) {
    state.sortingNewItems = false;
    animateBannerOut($("#newItemsSuggestion"));
    closeModal($("#newItemsModal"));
    state.selectedNewItemIds.clear();
    return;
  }
  $("#newItemsSuggestionText").textContent = state.sortingNewItems
    ? `${count.toLocaleString()} ${count === 1 ? "item" : "items"} left to sort`
    : `${count.toLocaleString()} new ${count === 1 ? "item" : "items"} found`;
  $("#moveNewItems").textContent = state.sortingNewItems ? "Continue sorting" : "Move to folder";
  $("#dismissNewItems").textContent = "Cancel";
  animateBannerIn($("#newItemsSuggestion"));
}
function openNewItemsModal() {
  if (!state.sortNewFiles || !state.newlyImportedFiles.length) return;
  const count = state.newlyImportedFiles.length;
  $("#newItemsModalTitle").textContent = state.sortingNewItems
    ? `${count.toLocaleString()} ${count === 1 ? "item" : "items"} left to sort`
    : `${count.toLocaleString()} new ${count === 1 ? "item" : "items"} found`;
  const list = $("#newItemsFolderList");
  list.replaceChildren();
  const options = ["Home / no folder", ...state.folders.map((folder) => folderPath(folder.id))];
  options.forEach((label, index) => {
    const row = document.createElement("li");
    const button = document.createElement("button"); button.type = "button"; button.className = "secondary";
    button.textContent = `${index + 1}. ${label}`;
    button.addEventListener("click", () => { $("#newItemsFolderNumber").value = String(index + 1); });
    row.append(button); list.append(row);
  });
  const files = $("#newItemsFileList");
  files.replaceChildren();
  for (const file of state.newlyImportedFiles) {
    const row = document.createElement("label"); row.className = "new-items-file-row";
    const checkbox = document.createElement("input"); checkbox.type = "checkbox"; checkbox.dataset.newItemId = file.file_id;
    checkbox.checked = state.selectedNewItemIds.has(file.file_id);
    const hasPreview = hasCardPreview(file);
    const showPreview = hasPreview && state.previewsVisible;
    const preview = document.createElement(showPreview ? "img" : "div"); preview.className = "new-item-preview";
    if (showPreview) {
      preview.alt = "Preview"; preview.src = "/general/waiting.gif"; preview.dataset.openFile = file.file_id; thumbObserver.observe(preview);
    } else {
      preview.classList.add("preview-placeholder"); preview.textContent = hasPreview ? "Preview hidden" : "No preview";
    }
    const text = document.createElement("span"); text.className = "new-item-details";
    const name = document.createElement("strong"); name.textContent = file.display_name;
    const path = document.createElement("small"); path.textContent = file.path;
    text.append(name, path);
    row.append(checkbox, preview, text); files.append(row);
  }
  updateNewItemsSelectionCount();
  const currentIndex = state.currentFolderId ? state.folders.findIndex((folder) => folder.id === state.currentFolderId) + 2 : 0;
  $("#newItemsFolderNumber").value = String(currentIndex > 1 ? currentIndex : state.folders.length ? 2 : 1);
  openModal($("#newItemsModal"));
}
function updateNewItemsSelectionCount() {
  const count = state.newlyImportedFiles.filter((file) => state.selectedNewItemIds.has(file.file_id)).length;
  $("#newItemsSelectedCount").textContent = `${count} selected`;
  $("#confirmNewItemsMove").disabled = count === 0;
}
function showActionToast(message, kind = "success") {
  const toast = $("#actionToast");
  clearTimeout(actionToastTimer);
  toast.textContent = message;
  toast.dataset.kind = kind;
  showToast(toast);
  if (kind !== "working") actionToastTimer = setTimeout(() => hideToast(toast), kind === "error" ? 7000 : 4500);
}
function persistSearchQuery(value) {
  try { localStorage.setItem(SEARCH_STORAGE_KEY, value); } catch (error) { console.warn("Could not save the gallery search", error); }
}
function revealUpdatedFile(fileId) {
  if (!filteredFiles().some((file) => file.file_id === fileId)) {
    $("#query").value = "";
    persistSearchQuery("");
    if (state.activeTab === "likes" && !state.likedFileIds.has(fileId)) state.activeTab = "gallery";
  }
  cachedMatches = null;
  virtualWindowKey = "";
  render(true);
  requestAnimationFrame(() => {
    const card = state.cards.get(fileId);
    if (!card) return;
    card.scrollIntoView({ behavior: "smooth", block: "center" });
    card.classList.remove("card-updated");
    void card.offsetWidth;
    card.classList.add("card-updated");
  });
}
async function refreshPwaControls() {
  const button = $("#backgroundSync");
  const label = button.querySelector(".settings-action-label");
  if (!("serviceWorker" in navigator)) {
    label.textContent = "Background sync unsupported";
    button.disabled = true;
  } else if (!pwaRegistration || !pwaRegistration.periodicSync) {
    label.textContent = "Background sync unavailable";
    button.disabled = false;
  } else {
    const tags = await pwaRegistration.periodicSync.getTags();
    label.textContent = tags.includes(BACKGROUND_SYNC_TAG) ? "Disable background sync" : "Enable 6h sync";
    button.disabled = false;
  }
  const [lastSync, error] = await Promise.all([getMeta("backgroundSyncAt"), getMeta("backgroundSyncError")]);
  $("#backgroundSyncStatus").textContent = error
    ? `Background sync issue: ${error}`
    : lastSync ? `Last background sync: ${new Date(lastSync).toLocaleString()}` : "Background sync has not run yet. Browser timing is best effort.";
}
async function setupPwa() {
  if (!("serviceWorker" in navigator)) return;
  try {
    const workerUrl = import.meta.env.DEV ? "/src/sw.js" : "/sw.js";
    pwaRegistration = await navigator.serviceWorker.register(workerUrl, { type: "module" });
    await navigator.serviceWorker.ready;
    if (pwaRegistration.periodicSync) {
      const tags = await pwaRegistration.periodicSync.getTags().catch(() => []);
      if (tags.includes(BACKGROUND_SYNC_TAG) && Number(await getMeta("backgroundSyncInterval")) !== BACKGROUND_SYNC_MIN_INTERVAL) {
        await pwaRegistration.periodicSync.register(BACKGROUND_SYNC_TAG, { minInterval: BACKGROUND_SYNC_MIN_INTERVAL }).catch(() => {});
        await setMeta("backgroundSyncInterval", BACKGROUND_SYNC_MIN_INTERVAL);
      }
    }
    navigator.serviceWorker.addEventListener("message", async (event) => {
      if (event.data?.type === "gallery-background-sync-request") {
        if (!state.client || !state.jsonPeer || state.working) return;
        try {
          await pollNewJson();
          await setMeta("backgroundSyncAt", Date.now());
          await setMeta("backgroundSyncError", "");
        } catch (error) {
          await setMeta("backgroundSyncAt", Date.now());
          await setMeta("backgroundSyncError", error.message || String(error));
        }
        await refreshPwaControls();
        return;
      }
      if (event.data?.type !== "gallery-background-sync") return;
      const previousIds = new Set(state.files.map((file) => file.file_id));
      state.historyComplete = Boolean(await getMeta("historyComplete"));
      if (event.data.imported || state.historyComplete) await loadLocalFiles();
      if (event.data.imported && state.historyComplete) showNewItemsSuggestion(previousIds);
      await refreshPwaControls();
    });
    await refreshPwaControls();
  } catch (error) {
    console.warn("PWA service worker registration failed", error);
    $("#backgroundSyncStatus").textContent = "Background sync could not start in this browser.";
  }
}
function bytesToBlob(data, type = "application/octet-stream") {
  if (data instanceof Blob) return data;
  return new Blob([data], { type });
}
async function digest(bytes) {
  const buffer = bytes instanceof Blob ? await bytes.arrayBuffer() : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", buffer))].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function messageName(message) {
  return message?.file?.name || message?.media?.document?.attributes?.find((item) => item.fileName)?.fileName || "";
}
function normId(value) {
  const id = value?.toString?.() ?? String(value ?? "");
  return id.startsWith("-100") ? id.slice(4) : id;
}
function matchingDialog(dialog, target) {
  const wanted = normId(target);
  return [dialog?.id, dialog?.entity?.id, dialog?.entity?.channelId, dialog?.entity?.chatId]
    .some((id) => id !== undefined && normId(id) === wanted);
}
function peerId(peer) { return String(peer?.id ?? peer?.channelId ?? peer?.chatId ?? ""); }
function localDate(mtimeNs) {
  const ms = Number(mtimeNs || 0) / 1e6;
  return new Date(ms).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}
function manifestTimestamp(message) {
  const value = message?.date instanceof Date ? message.date.getTime() : Number(message?.date || 0);
  return value > 0 ? (value < 1e12 ? value * 1000 : value) : 0;
}
function uploadedDate(timestamp, fallback) {
  return timestamp ? new Date(timestamp).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) : fallback;
}
function fileSignature(file) {
  const parts = file.parts || [];
  const latestManifestId = Math.max(0, ...parts.map((part) => Number(part.manifest_message_id || 0)));
  return parts.filter((part) => Number(part.manifest_message_id || 0) === latestManifestId)
    .slice().sort((a, b) => a.part_number - b.part_number).map((part) => part.sha256 || "").join(":");
}
function fileVersionChanges(previous, current) {
  const changes = [];
  if (Number(previous.original_size) !== Number(current.original_size)) changes.push({ field: "Size", old_value: formatSize(previous.original_size), new_value: formatSize(current.original_size) });
  if (String(previous.mtime_ns || "") !== String(current.mtime_ns || "")) changes.push({ field: "Modified", old_value: previous.file_date || localDate(previous.mtime_ns), new_value: current.file_date || localDate(current.mtime_ns) });
  const oldSignature = fileSignature(previous), newSignature = fileSignature(current);
  if (oldSignature && newSignature && oldSignature !== newSignature) changes.push({ field: "Content checksum", old_value: oldSignature, new_value: newSignature });
  return changes;
}
async function fileId(path, size, mtimeNs) {
  return digest(new TextEncoder().encode(`${path}\0${size}\0${mtimeNs}`));
}
function extension(path) { return (path.split(".").pop() || "").toLowerCase(); }
function formatSize(value) {
  let number = Number(value || 0), unit = 0;
  const units = ["B", "KB", "MB", "GB", "TB"];
  while (number >= 1024 && unit < units.length - 1) { number /= 1024; unit++; }
  return unit ? `${number.toFixed(1)} ${units[unit]}` : `${number} B`;
}
function mimeFor(extensionName) {
  return ({ jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", avif: "image/avif", bmp: "image/bmp", ico: "image/x-icon", mp4: "video/mp4", mkv: "video/x-matroska", mov: "video/quicktime", m4v: "video/mp4", webm: "video/webm", ogv: "video/ogg", ...audioTypes, csv: "text/csv", pdf: "application/pdf" })[extensionName] || "application/octet-stream";
}

async function saveManifest(manifest, jsonMessage, sourcePeer = state.jsonPeer) {
  if (!manifest || manifest.schema !== "ubuntu-linked-backup-v1") return false;
  const files = new Map();
  const uploadedAt = uploadTime(manifest, manifestTimestamp(jsonMessage));
  const fileFor = async (entry) => {
    const path = String(entry.path || "");
    const size = Number(entry.original_size || 0);
    const mtimeNs = String(entry.mtime_ns || "0");
    const id = await fileId(path, size, mtimeNs);
    if (!files.has(id)) files.set(id, {
      file_id: id, path, display_name: path.split("/").pop() || path,
      original_size: size, mtime_ns: mtimeNs, file_date: localDate(mtimeNs), extension: extension(path),
      uploaded_at: uploadedAt,
      parts: [], assets: [],
    });
    return files.get(id);
  };

  for (const part of manifest.parts || []) {
    const record = await fileFor(part);
    record.parts.push({
      returned_from_likes: jsonMessage.message?.startsWith("BeanLikeReturn ") || false,
      part_id: String(part.part_id), batch_id: String(manifest.batch_id),
      manifest_message_id: Number(jsonMessage.id), part_number: Number(part.part_number || 1),
      total_parts: Number(part.total_parts || 1), size_bytes: Number(part.size_bytes || 0),
      sha256: part.sha256 || "", telegram_message_id: Number(part.telegram_message_id), manifest_chat_id: peerId(sourcePeer),
    });
  }
  for (const asset of manifest.assets || []) {
    const record = await fileFor(asset);
    record.assets.push({
      asset_id: String(asset.asset_id), kind: String(asset.kind || "thumbnail"),
      batch_id: String(manifest.batch_id), manifest_message_id: Number(jsonMessage.id),
      size_bytes: Number(asset.size_bytes || 0), sha256: asset.sha256 || "",
      telegram_message_id: Number(asset.telegram_message_id), manifest_chat_id: peerId(sourcePeer),
    });
  }

  const paths = [...new Set([...files.values()].map((record) => record.path))];
  const [existingFiles, versionsAtPaths] = await Promise.all([
    dbGetMany("files", [...files.keys()]), dbGetByIndexValues("files", "path", paths),
  ]);
  const existingById = new Map(existingFiles.map((file) => [file.file_id, file]));
  const latestByPath = new Map();
  for (const file of versionsAtPaths) {
    const previous = latestByPath.get(file.path);
    const messageId = Math.max(0, ...(file.parts || []).map((part) => Number(part.manifest_message_id || 0)));
    const previousMessageId = Math.max(0, ...(previous?.parts || []).map((part) => Number(part.manifest_message_id || 0)));
    if (!previous || Number(file.uploaded_at || 0) > Number(previous.uploaded_at || 0)
      || (Number(file.uploaded_at || 0) === Number(previous.uploaded_at || 0) && messageId > previousMessageId)) latestByPath.set(file.path, file);
  }
  const writes = [];
  for (const record of files.values()) {
    const previous = existingById.get(record.file_id);
    if (!mergeVisibility(record, previous, manifest, manifestTimestamp(jsonMessage))) continue;
    const previousVersion = latestByPath.get(record.path);
    if (!manifest.thumbnail_for && previousVersion && (!previousVersion.uploaded_at || !uploadedAt || uploadedAt >= previousVersion.uploaded_at)) {
      const differences = fileVersionChanges(previousVersion, record);
      if (differences.length && (previousVersion.file_id !== record.file_id || fileSignature(previousVersion) !== fileSignature(record))) {
        await saveChange({
          change_id: `${Number(jsonMessage.id)}:${record.file_id}`,
          path: record.path,
          changed_at: uploadedAt || Date.now(),
          manifest_message_id: Number(jsonMessage.id),
          old_file_id: previousVersion.file_id,
          new_file_id: record.file_id,
          old_size: previousVersion.original_size,
          new_size: record.original_size,
          old_version: { file_id: previousVersion.file_id, size: previousVersion.original_size, mtime_ns: previousVersion.mtime_ns, file_date: previousVersion.file_date, checksum: fileSignature(previousVersion) },
          new_version: { file_id: record.file_id, size: record.original_size, mtime_ns: record.mtime_ns, file_date: record.file_date, checksum: fileSignature(record) },
          differences,
        });
      }
    }
    const merge = (oldRows, newRows, key) => [...new Map([...(oldRows || []), ...newRows].map((row) => [row[key], row])).values()];
    record.parts = merge(previous?.parts, record.parts, "part_id");
    record.assets = merge(previous?.assets, record.assets, "asset_id");
    mergeUploadDate(record, previous, uploadedAt);
    writes.push(record);
  }
  await dbPutMany("files", writes);
  const operations = (manifest.gallery_operations || []).filter((operation) =>
    ["rename", "replace", "delete", "hide", "restore"].includes(operation.type)
    && typeof operation.old_file_id === "string"
    && (["delete", "hide"].includes(operation.type) || typeof operation.new_file_id === "string")
    && typeof operation.operation_id === "string")
    .map((operation) => ({ ...operation, manifest_message_id: Number(jsonMessage.id) }));
  if (operations.length) {
    const previousOperations = await getMeta("galleryOperations") || [];
    const mergedOperations = [...new Map([...previousOperations, ...operations].map((operation) => [operation.operation_id, operation])).values()]
      .sort((a, b) => Number(a.manifest_message_id || 0) - Number(b.manifest_message_id || 0));
    await setMeta("galleryOperations", mergedOperations);
  }
  return true;
}

async function processJsonMessage(message, source = "json", sourcePeer = state.jsonPeer, downloadedBytes = null) {
  if (!message || !message.media || !messageName(message).toLowerCase().endsWith(".json")) return false;
  const id = Number(message.id);
  const processedId = source === "json" ? id : `${source}:${peerId(sourcePeer)}:${id}`;
  const processed = await dbRequest("processed", "readonly", "get", processedId);
  if (processed?.parser_version >= PARSER_VERSION) return false;
  const downloaded = downloadedBytes || await state.client.downloadMedia(message);
  if (!downloaded) return false;
  const text = await bytesToBlob(downloaded, "application/json").text();
  let manifest;
  try { manifest = JSON.parse(text.replace(/^\uFEFF/, "")); }
  catch { await dbRequest("processed", "readwrite", "put", { message_id: processedId, parser_version: PARSER_VERSION, skipped: "invalid JSON" }); return false; }
  if (manifest?.schema === "bean-gallery-folders-v1" && source === "metadata") {
    const current = await getMeta("folderState");
    if (!current || Number(id) > Number(current.telegram_message_id || 0)) {
      await setMeta("folderState", { ...manifest, telegram_message_id: id });
      state.folders = Array.isArray(manifest.folders) ? manifest.folders : [];
      state.folderAssignments = manifest.assignments && typeof manifest.assignments === "object" ? manifest.assignments : {};
      state.hiddenFromHome = new Set(Array.isArray(manifest.hidden_from_home) ? manifest.hidden_from_home : []);
      state.rootChannelIds = manifest.root_channel_ids && typeof manifest.root_channel_ids === "object" ? manifest.root_channel_ids : {};
      state.rootFolderPeers = {};
      renderFolders(); render(true);
    }
    await dbRequest("processed", "readwrite", "put", { message_id: processedId, parser_version: PARSER_VERSION, synced_at: Date.now() });
    return true;
  }
  if (manifest?.schema === "bean-gallery-folders-v1") {
    await dbRequest("processed", "readwrite", "put", { message_id: processedId, parser_version: PARSER_VERSION, skipped: "folder state belongs in Folders channel" });
    return false;
  }
  if (manifest?.schema !== "ubuntu-linked-backup-v1") {
    await dbRequest("processed", "readwrite", "put", { message_id: processedId, parser_version: PARSER_VERSION, skipped: "unsupported schema" });
    return false;
  }
  await saveManifest(manifest, message, sourcePeer);
  await dbRequest("processed", "readwrite", "put", { message_id: processedId, parser_version: PARSER_VERSION, synced_at: Date.now() });
  return true;
}

async function processJsonMessages(messages, source = "json", sourcePeer = state.jsonPeer) {
  const candidates = messages.filter((message) => message?.media && messageName(message).toLowerCase().endsWith(".json"));
  const ids = candidates.map((message) => source === "json" ? Number(message.id) : `${source}:${peerId(sourcePeer)}:${Number(message.id)}`);
  const processedById = new Map((await dbGetMany("processed", ids)).map((record) => [String(record.message_id), record]));
  const pending = candidates.filter((message, index) => (processedById.get(String(ids[index]))?.parser_version || 0) < PARSER_VERSION);
  let imported = 0;
  for (let start = 0; start < pending.length; start += 4) {
    const batch = pending.slice(start, start + 4);
    const bodies = await mapBounded(batch, 4, async (message) => state.client.downloadMedia(message));
    let batchParsed = 0;
    for (let index = 0; index < batch.length; index++) {
      if (await processJsonMessage(batch[index], source, sourcePeer, bodies[index])) { imported++; batchParsed++; }
    }
    if (source === "json") {
      const total = Number(await getMeta("jsonManifestsTotal") || 0) + batch.length;
      const parsed = Number(await getMeta("jsonManifestsParsed") || 0) + batchParsed;
      await Promise.all([setMeta("jsonManifestsTotal", total), setMeta("jsonManifestsParsed", parsed)]);
      renderJsonProgress(parsed, total);
    }
  }
  return imported;
}

async function persistFolderState(recycleChange = {}) {
  const previous = await getMeta("folderState") || {};
  const next = { schema: "bean-gallery-folders-v1", recycle_state: { ...previous.recycle_state, ...recycleChange }, revision: Number(previous.revision || 0) + 1, updated_at: Date.now(), folders: state.folders, assignments: state.folderAssignments, hidden_from_home: [...state.hiddenFromHome], root_channel_ids: state.rootChannelIds, ...(previous.telegram_message_id ? { telegram_message_id: previous.telegram_message_id } : {}) };
  await setMeta("folderState", next);
  if (state.client && state.foldersPeer) {
    const file = new File([JSON.stringify(next, null, 2)], "folders.json", { type: "application/json" });
    const message = await state.client.sendFile(state.foldersPeer, { file, caption: `Mr. bean folders revision ${next.revision}` });
    if (!message?.id) throw new Error("Telegram did not confirm the folder update.");
    await setMeta("folderState", { ...next, telegram_message_id: Number(message.id) });
  }
  renderFolders();
  if (!$("#folderIconsModal").classList.contains("hidden")) renderFolderIconSettings();
}

function folderPath(id) {
  const names = []; let folder = state.folders.find((item) => item.id === id); let guard = 0;
  while (folder && guard++ < 100) { names.unshift(folder.name); folder = state.folders.find((item) => item.id === folder.parentId); }
  return names.join(" / ");
}
function setCurrentFolder(folderId) {
  state.currentFolderId = folderId || null;
  cachedMatches = null;
  virtualWindowKey = "";
  try {
    if (state.currentFolderId) localStorage.setItem(CURRENT_FOLDER_STORAGE_KEY, state.currentFolderId);
    else localStorage.removeItem(CURRENT_FOLDER_STORAGE_KEY);
  } catch (error) { console.warn("Could not save the open folder", error); }
}
function peerForManifestChat(chatId) {
  if (!chatId || chatId === peerId(state.jsonPeer)) return state.jsonPeer;
  if (state.hiddenPeer && peerId(state.hiddenPeer) === chatId) return state.hiddenPeer;
  if (state.likesPeer && peerId(state.likesPeer) === chatId) return state.likesPeer;
  if (state.deletePeer && peerId(state.deletePeer) === chatId) return state.deletePeer;
  return Object.values(state.rootFolderPeers).find((peer) => peerId(peer) === chatId) || null;
}
async function postManifestToPeer(peer, manifest, label) {
  const file = new File([JSON.stringify(manifest)], "media-manifest.json", { type: "application/json" });
  const message = await state.client.sendFile(peer, { file, caption: label });
  if (!message?.id) throw new Error("Telegram did not confirm the JSON manifest upload.");
  // Never index the Delete channel as a gallery folder.
  if (peer === state.deletePeer) return;
  const source = peer === state.jsonPeer ? "json" : peer === state.likesPeer ? "likes" : peer === state.hiddenPeer ? "hidden" : "folder";
  if (!await processJsonMessage(message, source, peer, new Uint8Array(await file.arrayBuffer()))) {
    throw new Error("Could not index the uploaded JSON. Source retained.");
  }
}
async function relocateFileManifests(file, destinationPeer, { likeEvent, confirmed, visibility } = {}) {
  const client = state.client;
  return transferManifests(file, destinationPeer, {
    client, jsonPeer: state.jsonPeer, peerId, peerForManifestChat, messageName, manifestTimestamp,
    visibility,
    label: visibility ? (visibility.hidden ? "BeanHidden" : "BeanUnhidden") : likeEvent ? manifestCaption(likeEvent) : undefined,
    repost: likeEvent?.liked === false, confirmed,
    postManifestToPeer: (...args) => {
      if (state.client !== client) throw new Error("Account changed");
      return postManifestToPeer(...args);
    },
  });
}
function rootFolderFor(folderId) {
  let folder = state.folders.find((item) => item.id === folderId);
  let guard = 0;
  while (folder?.parentId && guard++ < 100) folder = state.folders.find((item) => item.id === folder.parentId);
  return folder || null;
}
async function ensureRootChannel(root) {
  if (!root || !state.client) throw new Error("Choose a folder before moving files.");
  if (state.rootFolderPeers[root.id]) return state.rootFolderPeers[root.id];
  const dialogs = Array.from(await state.client.getDialogs({ limit: 1000 }));
  const savedId = state.rootChannelIds[root.id];
  let dialog = savedId ? dialogs.find((item) => matchingDialog(item, savedId)) : null;
  let peer = dialog?.entity || null;
  if (!peer) peer = await state.client.createChannel({ title: root.name, about: "Mr. bean folder " + root.id, megagroup: false });
  const id = String(dialog?.id ?? dialog?.entity?.id ?? peer?.id ?? peer?.channelId ?? "");
  if (!id || id === "undefined") throw new Error("Could not identify the Telegram channel for “" + root.name + "”.");
  state.rootChannelIds[root.id] = id;
  state.rootFolderPeers[root.id] = peer;
  return peer;
}
async function ensureDeleteChannel() {
  if (state.deletePeer) return state.deletePeer;
  const dialogs = Array.from(await state.client.getDialogs({ limit: 1000 }));
  const savedId = await getMeta("deleteChatId");
  let dialog = savedId ? dialogs.find((item) => matchingDialog(item, savedId)) : null;
  if (!dialog) dialog = dialogs.find((item) => String(item.title || item.entity?.title || "").trim().toLowerCase() === "delete");
  let peer = dialog?.entity || null;
  if (!peer) peer = await state.client.createChannel({ title: "Delete", about: "Mr. bean deleted JSON manifests; original media is kept", megagroup: false });
  const id = String(dialog?.id ?? dialog?.entity?.id ?? peer?.id ?? peer?.channelId ?? "");
  if (!id || id === "undefined") throw new Error("Could not identify the Telegram Delete channel.");
  state.deletePeer = peer;
  await setMeta("deleteChatId", id);
  return peer;
}
async function ensureTaskChannel() {
  if (state.taskPeer) return state.taskPeer;
  const dialogs = Array.from(await state.client.getDialogs({ limit: 1000 }));
  let dialog = dialogs.find((item) => String(item.title || item.entity?.title || "").trim().toLowerCase() === "task");
  let peer = dialog?.entity || null;
  if (!peer) peer = await state.client.createChannel({ title: "TASK", about: "Private Bean Gallery video download requests", megagroup: false });
  if (!peer) throw new Error("Could not open the Telegram TASK channel.");
  state.taskPeer = peer;
  return state.taskPeer;
}
async function pollTaskStatus() {
  if (!state.client) return;
  try {
    const peer = await ensureTaskChannel();
    const messages = Array.from(await state.client.getMessages(peer, { limit: 30 }));
    let latest = null;
    for (const message of messages) {
      try {
        const item = JSON.parse(message.message || "");
        if (item.schema === "bean-video-download-v1") { latest = item; break; }
      } catch {}
    }
    const target = $("#downloadVideoStatus");
    if (!latest) { target.textContent = "Ubuntu queue is ready · checks every 5 minutes"; return; }
    const labels = { pending: "waiting for Ubuntu", in_progress: "downloading / uploading", completed: "completed · sent to Bin", failed: "failed" };
    const status = labels[latest.status] || "queued";
    const time = latest.completed_at || latest.started_at || latest.created_at;
    const when = time ? new Date(typeof time === "number" ? time * 1000 : time).toLocaleTimeString() : "";
    target.textContent = `Latest ${latest.platform || "video"} request: ${status}${when ? ` · ${when}` : ""}${latest.error ? ` · ${latest.error}` : ""} · uploader checks every 5 minutes`;
  } catch (error) { $("#downloadVideoStatus").textContent = `Could not read Ubuntu queue status: ${error.message}`; }
}
async function recycleFilesFromRecords(records, peer) {
  const files = [];
  for (const record of records.values()) {
    if (!record.parts.size) continue;
    files.push({ ...record, file_id: await fileId(record.path, record.original_size, record.mtime_ns), parts: [...record.parts.values()], assets: [...record.assets.values()], _peer: state.binPeer || peer });
  }
  files.sort((a, b) => b.latest_message_id - a.latest_message_id);
  return files;
}
async function loadRecycleBin() {
  state.activeTab = "recycleBin";
  state.recycleFiles = [];
  rebuildPreviewFileIndex();
  state.cards.clear();
  state.selectedFileIds.clear(); updateSelectionUi();
  cachedMatches = null;
  render(true);
  say("Loading deleted JSON from Telegram Delete…");
  try {
    const peer = await ensureDeleteChannel();
    const records = new Map();
    let offsetId = 0, scanned = 0;
    while (true) {
      const messages = Array.from(await state.client.getMessages(peer, { limit: 100, offsetId }));
      if (!messages.length) break;
      scanned += messages.length;
      say(`Reading deleted JSON… ${scanned} messages scanned`);
      for (const message of messages) {
        if (!message?.media || !messageName(message).toLowerCase().endsWith(".json")) continue;
        if (message.message === "Mr. bean delete: file update") continue;
        try {
          const bytes = await state.client.downloadMedia(message);
          const body = await bytesToBlob(bytes, "application/json").text();
          const manifest = JSON.parse(body.replace(/^\uFEFF/, ""));
          if (manifest?.schema !== "ubuntu-linked-backup-v1") continue;
          const jsonId = Number(message.id);
          const addEntry = (entry, kind) => {
            const path = String(entry.path || "");
            if (!path) return;
            const originalSize = Number(entry.original_size || 0), mtimeNs = String(entry.mtime_ns || "0");
            const key = `${path}\u0000${originalSize}\u0000${mtimeNs}`;
            const record = records.get(key) || {
              path, display_name: path.split("/").pop() || path, original_size: originalSize, mtime_ns: mtimeNs,
              extension: extension(path), parts: new Map(), assets: new Map(), latest_message_id: 0, uploaded_at: manifestTimestamp(message), file_date: localDate(mtimeNs),
            };
            record.latest_message_id = Math.max(record.latest_message_id, jsonId);
            record.uploaded_at = Math.max(record.uploaded_at || 0, manifestTimestamp(message));
            const common = { batch_id: String(manifest.batch_id), manifest_message_id: jsonId, manifest_chat_id: peerId(peer) };
            if (kind === "part") {
              const row = { ...common, part_id: String(entry.part_id), part_number: Number(entry.part_number || 1), total_parts: Number(entry.total_parts || 1), size_bytes: Number(entry.size_bytes || 0), sha256: entry.sha256 || "", telegram_message_id: Number(entry.telegram_message_id) };
              const previous = record.parts.get(row.part_id);
              if (!previous || row.manifest_message_id >= previous.manifest_message_id) record.parts.set(row.part_id, row);
            } else {
              const row = { ...common, asset_id: String(entry.asset_id), kind: String(entry.kind || "thumbnail"), size_bytes: Number(entry.size_bytes || 0), sha256: entry.sha256 || "", telegram_message_id: Number(entry.telegram_message_id) };
              const previous = record.assets.get(row.asset_id);
              if (!previous || row.manifest_message_id >= previous.manifest_message_id) record.assets.set(row.asset_id, row);
            }
            records.set(key, record);
          };
          for (const part of manifest.parts || []) addEntry(part, "part");
          for (const asset of manifest.assets || []) addEntry(asset, "asset");
        } catch (error) { console.warn(`Could not read Recycle bin JSON ${message.id}`, error); }
      }
      const nextOffset = Math.min(...messages.map((message) => Number(message.id) || Infinity));
      state.recycleFiles = await recycleFilesFromRecords(records, peer);
      rebuildPreviewFileIndex();
      cachedMatches = null;
      render(true);
      say(`Recycle bin · ${state.recycleFiles.length.toLocaleString()} deleted files loaded · ${scanned} messages scanned`);
      if (messages.length < 100 || !Number.isFinite(nextOffset) || nextOffset === offsetId) break;
      offsetId = nextOffset;
    }
    state.recycleFiles = await recycleFilesFromRecords(records, peer);
    rebuildPreviewFileIndex();
    cachedMatches = null;
    render(true);
    say(state.recycleFiles.length ? `${state.recycleFiles.length.toLocaleString()} deleted files · saved in your Telegram Delete channel.` : "Recycle bin is empty.");
  } catch (error) {
    state.recycleFiles = [];
    rebuildPreviewFileIndex();
    cachedMatches = null;
    render(true);
    say(`Could not load Recycle bin: ${error.message}`);
  }
}
async function restoreDeletedFile(file) {
  if (state.backupActionInProgress) { showActionToast("Another backup update is already in progress.", "error"); return; }
  state.backupActionInProgress = true;
  try {
    showActionToast(`Restoring ${file.display_name} from Recycle bin…`, "working");
    // A previous restore may have split the same archived batch.
    const current = state.recycleFiles.find(item => item.file_id === file.file_id) || file;
    const cached = await dbRequest("files", "readonly", "get", current.file_id);
    const visibility = cached?.visibility?.hidden ? visibilityChange(cached, false) : undefined;
    const moved = await relocateFileManifests(current, state.jsonPeer, { visibility });
    if (!moved) throw new Error("The archived JSON could not be restored to the main JSON channel.");
    delete state.folderAssignments[file.file_id];
    state.hiddenFromHome.delete(file.file_id);
    await persistFolderState({ [file.file_id]: { deleted: false, time: Date.now() } });
    await loadLocalFiles();
    showActionToast("File restored from Recycle bin; original media kept.");
    await loadRecycleBin();
  } catch (error) { showActionToast(`Could not restore ${file.display_name}: ${error.message}`, "error"); }
  finally { state.backupActionInProgress = false; }
}
async function ensureRootChannels() {
  let changed = false;
  for (const root of state.folders.filter((folder) => !folder.parentId)) {
    const before = state.rootChannelIds[root.id];
    await ensureRootChannel(root);
    if (before !== state.rootChannelIds[root.id]) changed = true;
  }
  if (changed) await persistFolderState();
}
let lastFolderViewKey = "";
function renderFolders() {
  const panel = $("#folderPanel"), list = $("#folderList");
  const current = state.folders.find((folder) => folder.id === state.currentFolderId);
  const children = state.folders.filter((folder) => (folder.parentId || null) === (current?.id || null));
  const showPanel = state.activeTab === "gallery" && (Boolean(current) || children.length > 0);
  panel.classList.toggle("hidden", !showPanel);
  if (!showPanel) { lastFolderViewKey = ""; return; }
  const folderViewKey = `${state.activeTab}:${current?.id || "home"}:${children.map((folder) => folder.id).join(",")}`;
  $("#folderHeading").textContent = current ? current.name : "Folders";
  const breadcrumb = $("#folderPath"); breadcrumb.replaceChildren();
  const crumbs = [];
  let ancestor = current; let pathGuard = 0;
  while (ancestor && pathGuard++ < 100) { crumbs.unshift(ancestor); ancestor = state.folders.find((item) => item.id === ancestor.parentId); }
  const homeCrumb = document.createElement("button"); homeCrumb.type = "button"; homeCrumb.className = "folder-crumb"; homeCrumb.dataset.folderCrumb = ""; homeCrumb.textContent = "Home"; breadcrumb.append(homeCrumb);
  for (const folder of crumbs) {
    const separator = document.createElement("span"); separator.className = "folder-crumb-separator"; separator.textContent = "›"; breadcrumb.append(separator);
    const crumb = document.createElement("button"); crumb.type = "button"; crumb.className = "folder-crumb"; crumb.dataset.folderCrumb = folder.id; crumb.textContent = folder.name;
    if (folder.id === current?.id) crumb.setAttribute("aria-current", "page");
    breadcrumb.append(crumb);
  }
  $("#newSubfolder").classList.toggle("hidden", !current);
  $("#folderBack").classList.toggle("hidden", !current);
  $("#renameFolder").classList.toggle("hidden", !current);
  $("#deleteFolderFiles").classList.toggle("hidden", !current);
  $("#deleteFolder").classList.toggle("hidden", !current);
  list.replaceChildren();
  for (const folder of children) {
    const card = document.createElement("div"); card.className = "folder-card";
    const button = document.createElement("button"); button.type = "button"; button.className = "folder-item"; button.dataset.folderId = folder.id;
    const nested = state.folders.filter((child) => child.parentId === folder.id).length;
    const count = Object.values(state.folderAssignments).filter((id) => id === folder.id).length;
    const iconWrap = document.createElement("span"); iconWrap.className = "folder-icon-wrap";
    const icon = document.createElement("img"); icon.src = folder.iconData || "/general/folder-icon.png"; icon.alt = "";
    iconWrap.append(icon);
    if (!folder.iconData) {
      const initial = document.createElement("span"); initial.className = "folder-initial"; initial.setAttribute("aria-hidden", "true"); initial.textContent = [...folder.name.trim()][0]?.toLocaleUpperCase() || "?";
      iconWrap.append(initial);
    }
    button.title = folder.name; button.setAttribute("aria-label", "Open folder " + folder.name);
    const label = document.createElement("span"); label.className = "folder-label"; label.textContent = `${folder.name} · ${count} items${nested ? ` · ${nested} folders` : ""}`;
    const arrow = document.createElement("span"); arrow.className = "folder-chevron"; arrow.textContent = "›";
    button.append(iconWrap, label, arrow);
    card.append(button); list.append(card);
  }
  if (!children.length) { const empty = document.createElement("span"); empty.className = "sub"; empty.textContent = "No subfolders yet."; list.append(empty); }
  else if (folderViewKey !== lastFolderViewKey) animateFoldersEnter(list);
  lastFolderViewKey = folderViewKey;
}
function renderFolderIconSettings() {
  const list = $("#folderIconSettingsList"); list.replaceChildren();
  const folders = [...state.folders].sort((a, b) => folderPath(a.id).localeCompare(folderPath(b.id)));
  if (!folders.length) { const empty = document.createElement("p"); empty.className = "sub"; empty.textContent = "Create a folder first to set its icon."; list.append(empty); return; }
  for (const folder of folders) {
    const row = document.createElement("div"); row.className = "folder-icon-setting-row";
    const icon = document.createElement("img"); icon.className = "folder-icon-setting-preview"; icon.src = folder.iconData || "/general/folder-icon.png"; icon.alt = "";
    const name = document.createElement("span"); name.className = "folder-icon-setting-name"; name.textContent = folderPath(folder.id);
    const change = document.createElement("button"); change.type = "button"; change.className = "secondary"; change.dataset.folderIcon = folder.id; change.textContent = folder.iconData ? "Change" : "Set icon";
    row.append(icon, name, change);
    if (folder.iconData) { const reset = document.createElement("button"); reset.type = "button"; reset.className = "secondary"; reset.dataset.folderIconReset = folder.id; reset.textContent = "Reset"; row.append(reset); }
    list.append(row);
  }
}

async function findPeers(client) {
  const dialogs = Array.from(await client.getDialogs({ limit: 1000 }));
  const findAcrossAllDialogs = async (matches) => {
    const found = dialogs.find(matches);
    if (found) return found;
    if (typeof client.iterDialogs !== "function") return null;
    for await (const dialog of client.iterDialogs({})) if (matches(dialog)) return dialog;
    return null;
  };
  const folderIds = await getMeta("backupFolderIds");
  if (!folderIds) {
    // Migrate the existing hardcoded IDs automatically on this browser.
    await setMeta("backupFolderIds", { bin: BIN_CHAT_ID, json: JSON_CHAT_ID });
  }
  const saved = folderIds || { bin: BIN_CHAT_ID, json: JSON_CHAT_ID };
  let bin = dialogs.find((dialog) => matchingDialog(dialog, saved.bin));
  let json = dialogs.find((dialog) => matchingDialog(dialog, saved.json));
  if (!bin || !json) {
    const byName = (name) => dialogs.filter((dialog) => String(dialog.title || dialog.entity?.title || dialog.entity?.username || "").trim().toLowerCase() === name);
    const binMatches = byName("bin"), jsonMatches = byName("json");
    if (binMatches.length === 1 && jsonMatches.length === 1) {
      bin = binMatches[0]; json = jsonMatches[0];
      const idOf = (dialog) => String(dialog.id ?? dialog.entity?.id ?? dialog.entity?.channelId ?? dialog.entity?.chatId);
      await setMeta("backupFolderIds", { bin: idOf(bin), json: idOf(json) });
    } else {
      const choice = await chooseBackupFolders(dialogs, binMatches, jsonMatches);
      bin = choice.bin; json = choice.json;
      const idOf = (dialog) => String(dialog.id ?? dialog.entity?.id ?? dialog.entity?.channelId ?? dialog.entity?.chatId);
      await setMeta("backupFolderIds", { bin: idOf(bin), json: idOf(json) });
    }
  }
  const foldersChannelId = await getMeta("foldersChatId");
  let foldersDialog = foldersChannelId ? dialogs.find((dialog) => matchingDialog(dialog, foldersChannelId)) : null;
  if (!foldersDialog) foldersDialog = dialogs.find((dialog) => String(dialog.title || dialog.entity?.title || "").trim().toLowerCase() === "folders");
  if (!foldersDialog) foldersDialog = await findAcrossAllDialogs((dialog) => (foldersChannelId && matchingDialog(dialog, foldersChannelId)) || String(dialog.title || dialog.entity?.title || "").trim().toLowerCase() === "folders");
  let foldersPeer = foldersDialog?.entity || null;
  if (!foldersPeer) foldersPeer = await client.createChannel({ title: "Folders", about: "Mr. bean folder tree and file locations", megagroup: false });
  const foldersPeerId = String(foldersDialog?.id ?? foldersDialog?.entity?.id ?? foldersPeer?.id ?? foldersPeer?.channelId ?? "");
  if (foldersPeerId && foldersPeerId !== "undefined") await setMeta("foldersChatId", foldersPeerId);
  const likesId = await getMeta("likesChatId");
  let likesDialog = likesId ? dialogs.find((dialog) => matchingDialog(dialog, likesId)) : null;
  if (!likesDialog) {
    const matches = dialogs.filter((dialog) => String(dialog.title || dialog.entity?.title || "").trim().toLowerCase() === LIKES_CHANNEL_TITLE.toLowerCase());
    if (matches.length) likesDialog = matches[0];
  }
  if (!likesDialog) likesDialog = await findAcrossAllDialogs((dialog) => (likesId && matchingDialog(dialog, likesId)) || String(dialog.title || dialog.entity?.title || "").trim().toLowerCase() === LIKES_CHANNEL_TITLE.toLowerCase());
  let likesPeer;
  if (likesDialog) {
    likesPeer = likesDialog.entity;
  } else {
    const channel = await client.createChannel({ title: LIKES_CHANNEL_TITLE, about: "Mr. bean likes sync", megagroup: false });
    likesPeer = channel;
  }
  const likesPeerId = String(likesDialog?.id ?? likesDialog?.entity?.id ?? likesPeer?.id ?? likesPeer?.channelId);
  const legacyChannel = await getMeta("legacyLikesChannel") || likesId || likesPeerId;
  await setMeta("legacyLikesChannel", legacyChannel);
  state.importLegacyLikes = normId(legacyChannel) === normId(likesPeerId);
  if (likesPeerId && likesPeerId !== "undefined") await setMeta("likesChatId", likesPeerId);
  const hiddenId = await getMeta("hiddenChatId");
  let hiddenDialog = hiddenId ? dialogs.find((dialog) => matchingDialog(dialog, hiddenId)) : null;
  if (!hiddenDialog) hiddenDialog = dialogs.find((dialog) => String(dialog.title || dialog.entity?.title || "").trim().toLowerCase() === "hidden");
  if (!hiddenDialog) hiddenDialog = await findAcrossAllDialogs((dialog) => (hiddenId && matchingDialog(dialog, hiddenId)) || String(dialog.title || dialog.entity?.title || "").trim().toLowerCase() === "hidden");
  let hiddenPeer = hiddenDialog?.entity || null;
  if (!hiddenPeer) hiddenPeer = await client.createChannel({ title: "Hidden", about: "Private hidden JSON records for Mr. bean; original media stays in Bin", megagroup: false });
  const hiddenPeerId = String(hiddenDialog?.id ?? hiddenDialog?.entity?.id ?? hiddenDialog?.entity?.channelId ?? "");
  const resolvedHiddenPeerId = hiddenPeerId || String(hiddenPeer?.id ?? hiddenPeer?.channelId ?? hiddenPeer?.chatId ?? "");
  if (resolvedHiddenPeerId && resolvedHiddenPeerId !== "undefined") await setMeta("hiddenChatId", resolvedHiddenPeerId);
  return { binPeer: bin.entity, jsonPeer: json.entity, foldersPeer, likesPeer, hiddenPeer };
}

function chooseBackupFolders(dialogs, binMatches = [], jsonMatches = []) {
  const binSelect = $("#binFolder"), jsonSelect = $("#jsonFolder");
  const labelOf = (dialog) => String(dialog.title || dialog.entity?.title || dialog.entity?.username || `Telegram chat ${dialog.id ?? dialog.entity?.id}`);
  const fill = (select, preferred) => {
    select.replaceChildren();
    for (const dialog of dialogs) {
      const option = document.createElement("option");
      option.value = String(dialog.id ?? dialog.entity?.id ?? dialog.entity?.channelId ?? dialog.entity?.chatId);
      option.textContent = labelOf(dialog);
      option._dialog = dialog;
      select.append(option);
    }
    if (preferred[0]) select.value = String(preferred[0].id ?? preferred[0].entity?.id ?? preferred[0].entity?.channelId ?? preferred[0].entity?.chatId);
  };
  fill(binSelect, binMatches); fill(jsonSelect, jsonMatches);
  $("#folderPicker").classList.remove("hidden");
  return new Promise((resolve, reject) => {
    const button = $("#saveFolders");
    const onClick = () => {
      const bin = binSelect.selectedOptions[0]?._dialog, json = jsonSelect.selectedOptions[0]?._dialog;
      if (!bin || !json || bin === json) { $("#loginError").textContent = "Choose two different Telegram chats."; return; }
      button.removeEventListener("click", onClick);
      $("#folderPicker").classList.add("hidden");
      resolve({ bin, json });
    };
    button.addEventListener("click", onClick);
  });
}

async function connectTelegram(apiIdValue, apiHashValue, phoneValue, restore = false) {
  const apiId = Number(apiIdValue);
  const apiHash = apiHashValue.trim();
  if (!Number.isInteger(apiId) || apiId < 1 || !apiHash) throw new Error("Enter the API ID and API hash from my.telegram.org.");
  const savedSession = await getMeta("telegramSession") || "";
  const client = new TelegramClient(new StringSession(savedSession), apiId, apiHash, { connectionRetries: 5 });
  const ask = (label) => {
    const value = window.prompt(label);
    if (!value) throw new Error("Telegram sign-in cancelled.");
    return value.trim();
  };
  try {
    if (restore) {
      await client.connect();
      if (!await client.checkAuthorization()) throw new Error("Saved Telegram login expired. Connect again.");
    } else {
      await client.start({
        phoneNumber: async () => phoneValue.trim() || ask("Telegram phone number (include country code):"),
        phoneCode: async (_isCodeViaApp, info) => ask(`Telegram login code${info?.type ? ` (${info.type})` : ""}:`),
        password: async () => ask("Telegram two-step verification password:"),
        emailAddress: async () => ask("Telegram login email:"),
        emailVerification: async () => ask("Telegram email verification code:"),
        onError: (error) => { console.warn("Telegram authorization error", error.message); },
      });
    }
    const peers = await findPeers(client);
    await setMeta("telegramSession", client.session.save());
    await setMeta("telegramApi", { apiId, apiHash });
    installTelegramCallQueue(client);
    state.client = client;
    state.binPeer = peers.binPeer;
    state.jsonPeer = peers.jsonPeer;
    state.foldersPeer = peers.foldersPeer;
    state.rootFolderPeers = {};
    state.likesPeer = peers.likesPeer;
    state.hiddenPeer = peers.hiddenPeer;
    return client.getMe();
  } catch (error) {
    await client.disconnect().catch(() => {});
    throw error;
  }
}

let uploadAccount = null;
function uploadDestination() {
  if (!uploadAccount || !state.client || !state.binPeer || !state.jsonPeer) return null;
  const folderId = state.currentFolderId;
  const owner = [uploadAccount, peerId(state.binPeer), peerId(state.jsonPeer), peerId(state.foldersPeer)].join(":");
  const label = state.activeTab === "gallery" ? (folderId ? folderPath(folderId) : "Home / Bin") : "";
  return { owner, folderId, label };
}
function checkUpload(job) {
  if (job.owner !== uploadDestination()?.owner) throw new Error("Telegram account or backup channels changed.");
  if (job.folderId && !rootFolderFor(job.folderId)) throw new Error("Destination folder is unavailable.");
}
const uploads = bindUploads({
  destination: uploadDestination, digest, toast: showActionToast, refresh: loadLocalFiles,
  async send(job, blob, name, progressCallback) {
    checkUpload(job);
    const file = new File([blob], name, { type: blob.type || "application/octet-stream" });
    const message = await state.client.sendFile(state.binPeer, { file, forceDocument: true, progressCallback, caption: name.replace(/\.[^.]+$/, "") });
    if (!message?.id) throw new Error("Telegram did not confirm the file.");
    return Number(message.id);
  },
  async publish(job, manifest, checkpoint) {
    checkUpload(job);
    const peer = job.folderId ? await ensureRootChannel(rootFolderFor(job.folderId)) : state.jsonPeer;
    const id = await fileId(job.entry.path, job.entry.original_size, job.entry.mtime_ns);
    checkUpload(job);
    if (job.message && job.message.chat !== peerId(peer)) throw new Error("Destination channel changed.");
    if (job.folderId && !job.message) {
      state.folderAssignments[id] = job.folderId;
      state.hiddenFromHome.add(id);
      await persistFolderState();
    }
    checkUpload(job);
    if (!job.message) {
      const file = new File([JSON.stringify(manifest)], "media-manifest.json", { type: "application/json" });
      const message = await state.client.sendFile(peer, { file, caption: "Mr. bean browser upload" });
      if (!message?.id) throw new Error("Telegram did not confirm the manifest.");
      job.message = { id: Number(message.id), date: manifestTimestamp(message), chat: peerId(peer) };
      await checkpoint(job);
    }
    checkUpload(job);
    await saveManifest(manifest, job.message, peer);
    const message_id = job.folderId ? "folder:" + peerId(peer) + ":" + job.message.id : job.message.id;
    await dbRequest("processed", "readwrite", "put", { message_id, parser_version: PARSER_VERSION });
  },
});

const RELOAD_VIEW_KEY = "bean-gallery-reload-view";
const RESUME_KEY = "bean-gallery-resume-enabled";
const LAST_VIEW_KEY = "bean-gallery-last-view";
const resumeGallery = $("#resumeGallery");

function resumeEnabled() {
  try { return localStorage.getItem(RESUME_KEY) === "true"; }
  catch { return false; }
}
function renderResumePreference() {
  const enabled = resumeEnabled();
  resumeGallery.setAttribute("aria-checked", String(enabled));
  $("#resumeGalleryStatus").textContent = enabled ? "On" : "Off";
}
renderResumePreference();
resumeGallery.addEventListener("click", () => {
  const enabled = !resumeEnabled();
  try {
    localStorage.setItem(RESUME_KEY, String(enabled));
    if (!enabled) localStorage.removeItem(LAST_VIEW_KEY);
  } catch { showActionToast("Could not save the resume setting.", "error"); }
  renderResumePreference();
});
const whisperHighAccuracyBtn = $("#whisperHighAccuracy");
const whisperPackageBtn = $("#whisperPackageBtn");
let whisperPackageDownloading = false;

async function renderWhisperPreference() {
  const enabled = getHighAccuracyMode();
  if (whisperHighAccuracyBtn) {
    whisperHighAccuracyBtn.setAttribute("aria-checked", String(enabled));
  }
  const statusEl = $("#whisperHighAccuracyStatus");
  if (statusEl) statusEl.textContent = enabled ? "On" : "Off";

  const detailEl = $("#whisperModeDetail");
  const pkgDetailEl = $("#whisperPackageDetail");
  const pkgPillEl = $("#whisperPackagePill");

  const runtime = getWhisperRuntimeState();
  const summary = await getActiveWhisperSummary().catch(() => null);
  const modelLabel = summary?.modelLabel || (enabled ? "Whisper Base" : "Whisper Tiny");
  const backend = summary ? (summary.device === "webgpu" ? "WebGPU" : "WASM") : "";

  if (detailEl) {
    detailEl.textContent = backend
      ? `${modelLabel} · ${enabled ? "Accurate" : "Fast"} · ${backend}`
      : (enabled ? "Whisper Base · High Accuracy" : "Whisper Tiny · Fast");
  }

  if (!pkgDetailEl || !pkgPillEl) return;
  pkgPillEl.classList.remove("is-ready", "is-loading", "is-missing");

  if (runtime.busy || whisperPackageDownloading) {
    const pct = typeof runtime.percent === "number" ? `${runtime.percent}%` : "…";
    const activeModel = runtime.modelLabel || modelLabel;
    const activeDev = runtime.device ? (runtime.device === "webgpu" ? "WebGPU" : "WASM") : backend;
    pkgDetailEl.textContent = runtime.stage === "transcribing"
      ? `Transcribing with ${activeModel}${activeDev ? ` (${activeDev})` : ""}…`
      : `Downloading ${activeModel}${activeDev ? ` (${activeDev})` : ""}…`;
    pkgPillEl.textContent = runtime.stage === "downloading" ? pct : (runtime.stage === "transcribing" ? "Busy" : "Loading…");
    pkgPillEl.classList.add("is-loading");
    return;
  }

  if (summary?.cache?.downloaded) {
    const sizeText = summary.cache.totalBytes > 0 ? ` · ${formatSize(summary.cache.totalBytes)}` : "";
    pkgDetailEl.textContent = `${modelLabel}${sizeText} · Ready offline`;
    pkgPillEl.textContent = "Downloaded ✓";
    pkgPillEl.classList.add("is-ready");
  } else if (summary?.cache?.partial) {
    pkgDetailEl.textContent = `${modelLabel} · Incomplete · Tap to finish`;
    pkgPillEl.textContent = "Incomplete";
    pkgPillEl.classList.add("is-missing");
  } else {
    pkgDetailEl.textContent = `${modelLabel} (${summary?.approxSize || "~45 MB"}) · Tap to download`;
    pkgPillEl.textContent = "Not downloaded";
    pkgPillEl.classList.add("is-missing");
  }
}

void renderWhisperPreference();
subscribeWhisperState(() => { void renderWhisperPreference(); });

whisperHighAccuracyBtn?.addEventListener("click", () => {
  const next = setHighAccuracyMode(!getHighAccuracyMode());
  void renderWhisperPreference();
  showActionToast(next
    ? "High Accuracy Mode ON · Using Whisper Base (downloads once, cached locally)."
    : "High Accuracy Mode OFF · Using Whisper Tiny (fastest for mobile).");
});

whisperPackageBtn?.addEventListener("click", async () => {
  if (whisperPackageDownloading || getWhisperRuntimeState().busy) {
    showActionToast("Voice AI package is already downloading or running…");
    return;
  }
  const summary = await getActiveWhisperSummary().catch(() => null);
  if (summary?.cache?.downloaded) {
    const sizeText = summary.cache.totalBytes > 0 ? ` (${formatSize(summary.cache.totalBytes)})` : "";
    showActionToast(`${summary.modelLabel}${sizeText} is already downloaded and ready offline!`);
    return;
  }
  whisperPackageDownloading = true;
  void renderWhisperPreference();
  showActionToast(`Downloading ${summary?.modelLabel || "Whisper"} package for offline voice transcription…`, "working");
  try {
    const ready = await warmupWhisperModel({
      highAccuracy: getHighAccuracyMode(),
      onProgress: () => { void renderWhisperPreference(); },
    });
    const dev = ready?.device === "webgpu" ? "WebGPU" : "WASM";
    showActionToast(`${ready?.modelLabel || "Whisper"} downloaded (${dev}) · Ready for offline transcription!`);
  } catch (error) {
    showActionToast(`Could not download Voice AI package: ${error?.message || "Check internet connection."}`, "error");
  } finally {
    whisperPackageDownloading = false;
    void renderWhisperPreference();
  }
});
const occasionSelector = initOccasionSelector({ closeSettingsMenu, toast: showActionToast });
window.addEventListener("storage", event => {
  if (event.key === RESUME_KEY || event.key === null) renderResumePreference();
});

history.scrollRestoration = "manual";
function saveGalleryView() {
  if (!uploadAccount) return;
  const card = [...document.querySelectorAll("#grid [data-card-file-id]")].find(item => {
    const rect = item.getBoundingClientRect();
    return rect.bottom > 0 && rect.top < window.innerHeight;
  });
  try {
    const snapshot = JSON.stringify({
      account: uploadAccount, tab: state.activeTab, folder: state.currentFolderId,
      query: $("#query").value, scrollY: window.scrollY,
      anchor: card?.dataset.cardFileId, top: card?.getBoundingClientRect().top,
      fileId: $("#modal").dataset.fileId, modalTop: $("#modal .modalbox").scrollTop,
      pdfTop: $("#fullPdf").scrollTop,
    });
    sessionStorage.setItem(RELOAD_VIEW_KEY, snapshot);
    if (resumeEnabled()) localStorage.setItem(LAST_VIEW_KEY, snapshot);
  } catch (error) { console.warn("Could not save gallery position", error); }
}
window.addEventListener("pagehide", saveGalleryView);
document.addEventListener("visibilitychange", () => {
  // Mobile browsers may terminate a backgrounded app without firing pagehide.
  if (document.hidden && resumeEnabled()) saveGalleryView();
});

function readGalleryView(account) {
  const reload = performance.getEntriesByType("navigation")[0]?.type === "reload";
  try {
    const snapshot = reload ? sessionStorage.getItem(RELOAD_VIEW_KEY)
      : resumeEnabled() ? localStorage.getItem(LAST_VIEW_KEY) : null;
    const view = JSON.parse(snapshot);
    if (view?.account === account && ["gallery", "likes", "work", "hidden", "recycleBin"].includes(view.tab)) return view;
  } catch (error) { console.warn("Could not read gallery position", error); }
}

async function restoreGalleryView(view) {
  if (view.tab === "work") {
    if (state.activeTab === "work") work.render();
    return;
  }
  if (view.tab === "recycleBin") await loadRecycleBin();
  if (state.activeTab !== view.tab || state.currentFolderId !== view.folder || $("#query").value !== view.query) return;
  // Recalculate virtual spacers using the actual card height before scrolling.
  render(false, true);
  const first = $("#grid .card");
  const index = view.anchor ? cachedMatches.findIndex(file => file.file_id === view.anchor) : -1;
  let y = view.scrollY;
  if (first && index >= 0 && y > 0) {
    const grid = getComputedStyle($("#grid"));
    const columns = grid.gridTemplateColumns.split(" ").length;
    const rect = first.getBoundingClientRect();
    const rowHeight = rect.height + (parseFloat(grid.rowGap) || 0);
    const firstRowTop = rect.top - first.previousElementSibling.getBoundingClientRect().height;
    y = window.scrollY + firstRowTop + Math.floor(index / columns) * rowHeight - view.top;
  }
  window.scrollTo(0, y);
  render(false, true, true);
  const file = view.fileId && cachedMatches.find(item => item.file_id === view.fileId);
  if (file) await openOriginal(file, view);
}

async function activateTelegram(user, { fromBackground = false } = {}) {
  const userId = String(user.id);
  await setMeta("telegramUserId", userId);
  hideTelegramConnBanner();
  lastTelegramConnectError = null;
  await startLikes(userId);
  await protectLocalStorage();
  $("#login").classList.add("hidden");
  $("#toolbar").classList.remove("hidden");
  $("#accountActions").classList.remove("hidden");
  await initializeJsonProgress();
  await pruneExpiredCaches();
  $("#apiHash").value = ""; $("#phone").value = "";
  const savedTab = readSavedActiveTab();
  const view = fromBackground ? null : readGalleryView(userId);
  if (!fromBackground) {
    if (view) {
      const targetTab = ["hidden", "recycleBin"].includes(view.tab) ? view.tab : savedTab;
      setActiveTab(targetTab);
      setCurrentFolder(view.folder);
      if (targetTab !== "work") $("#query").value = view.query;
    } else {
      setActiveTab(savedTab);
    }
  }
  void syncLikes();
  if (uploadAccount !== userId) {
    uploadAccount = userId;
    work.setAccount(userId);
  }
  void work.sync(false);
  const historyComplete = Boolean(await getMeta("historyComplete"));
  state.historyComplete = historyComplete;
  if (!historyComplete) $("#storageSummaryText").textContent = "Storage · parsing JSON…";
  uploadAccount = userId;
  await loadCardPreviews();
  await loadLocalFiles();
  syncCardPreviews();
  if (view) restoreGalleryView(view).catch(error => console.warn("Could not restore gallery view", error));
  try { await syncFoldersChannel(); }
  catch (error) { console.warn("Folder-channel sync failed; keeping the Telegram session active", error); }
  await loadLocalFiles();
  if (!$("#shareTargetModal")?.classList.contains("hidden") && activeShareState?.classified?.kind === "files") {
    const chosen = $("#shareTargetFolderSelect")?.value || "";
    populateShareFolderSelect();
    if (chosen && [...$("#shareTargetFolderSelect").options].some((opt) => opt.value === chosen)) {
      $("#shareTargetFolderSelect").value = chosen;
    }
  }
  if (historyComplete) {
    refreshUploadDates().then(repairHomeIndex).catch(error => console.warn("Home index check deferred", error));
  }
  uploads.resume();
  void processPendingShareRequest();
  if (state.activeTab !== "work") {
    say(`Connected as ${user.firstName || user.username || "Telegram user"}. New JSON check runs every 5 minutes.`);
  }
  await Promise.allSettled([pollNewJson(), pollTaskStatus()]);
  if (state.liveTimer) clearInterval(state.liveTimer);
  state.liveTimer = setInterval(() => { pollNewJson(); pollTaskStatus(); }, 5 * 60 * 1000);
  if (state.likesTimer) clearInterval(state.likesTimer);
  state.likesTimer = setInterval(() => {
    void Promise.allSettled([syncLikes(), syncCardPreviews(), work.sync(false)]);
  }, 5 * 60 * 1000);
  if (!historyComplete) setTimeout(syncHistory, 1000);
}

// Older clients indexed Delete as a folder and dated rewritten batches as new uploads.
// Check only cached Home references, without downloading media or deleting local data.
async function repairHomeIndex() {
  if (!state.client || !state.jsonPeer) return;
  const { client, jsonPeer } = state;
  const homeId = peerId(jsonPeer);
  const key = "homeTransferRepair:" + homeId;
  if (await getMeta(key)) return;
  const files = state.files.filter(file => !state.folderAssignments[file.file_id]);
  const ids = new Set();
  for (const file of files) {
    for (const part of file.parts) {
      if (!part.manifest_chat_id || part.manifest_chat_id === homeId) ids.add(part.manifest_message_id);
    }
  }
  const messages = new Map();
  const all = [...ids];
  for (let i = 0; i < all.length; i += 100) {
    const batch = all.slice(i, i + 100);
    const result = Array.from(await lookupBackupMessages(client, jsonPeer, batch));
    if (result.length !== batch.length) throw new Error("Incomplete Telegram lookup");
    for (const id of batch) messages.set(id, null);
    for (const message of result) {
      if (!message) continue;
      // An edited shared batch retains its Telegram ID even after rows move out.
      if (message.editDate && message.message === "Mr. bean remaining file records") {
        const bytes = await state.client.downloadMedia(message);
        const batch = JSON.parse(await bytesToBlob(bytes, "application/json").text());
        if (batch.schema === "ubuntu-linked-backup-v1" && Array.isArray(batch.parts)) {
          messages.set(Number(message.id), new Set(batch.parts.map(part => String(part.part_id))));
          continue;
        }
      }
      messages.set(Number(message.id), true);
    }
  }
  if (state.client !== client) return;
  const changes = files.filter(file => missingHomeManifest(file, homeId, messages));
  for (const file of changes) {
    const current = await dbRequest("files", "readonly", "get", file.file_id);
    if (current && missingHomeManifest(current, homeId, messages)) {
      await dbRequest("files", "readwrite", "put", { ...current, stale_manifest: true });
    }
  }
  await setMeta(key, true);
  if (changes.length) await loadLocalFiles();
}

// Share the existing rate limit and FLOOD_WAIT handling with uploads.
function lookupBackupMessages(client, peer, ids) {
  return enqueueTelegramCall("checking backup dates and locations", () => {
    if (state.client !== client) throw new Error("Account changed");
    return client.getMessages(peer, { ids });
  });
}

let resolvingDates = false;
async function refreshUploadDates() {
  if (resolvingDates || !state.client || !state.binPeer) return;
  resolvingDates = true;
  const { client, binPeer } = state;
  try {
    const db = await dbReady;
    let lastRender = Date.now();
    const count = await resolveUploadDates(state.files, ids => lookupBackupMessages(client, binPeer, ids), async updates => {
      if (client !== state.client) throw new Error("Account changed");
      await saveUploadDates(db, updates);
      if (Date.now() - lastRender > 5000 && !state.backupActionInProgress) {
        await loadLocalFiles();
        lastRender = Date.now();
      }
    });
    if (count && client === state.client) await loadLocalFiles();
  } catch (error) {
    console.warn("Will retry Bin upload dates on the next sync", error);
  } finally { resolvingDates = false; }
}

async function loadLocalFiles() {
  const previouslyRendered = state.rendered;
  const [files, galleryOperations] = await Promise.all([
    dbRequest("files", "readonly", "getAll"), getMeta("galleryOperations"),
  ]);
  const folderState = await getMeta("folderState");
  state.folders = Array.isArray(folderState?.folders) ? folderState.folders : [];
  if (folderState && state.currentFolderId && !state.folders.some((folder) => folder.id === state.currentFolderId)) setCurrentFolder(null);
  state.folderAssignments = folderState?.assignments && typeof folderState.assignments === "object" ? folderState.assignments : {};
  state.hiddenFromHome = new Set(Array.isArray(folderState?.hidden_from_home) ? folderState.hidden_from_home : []);
  state.rootChannelIds = folderState?.root_channel_ids && typeof folderState.root_channel_ids === "object" ? folderState.root_channel_ids : {};
  const retiredFileIds = new Set();
  const hiddenById = new Map();
  for (const operation of galleryHistory(galleryOperations, folderState, files)) {
    if (["rename", "replace"].includes(operation.type)) {
      retiredFileIds.add(operation.old_file_id);
      retiredFileIds.delete(operation.new_file_id);
      hiddenById.delete(operation.old_file_id);
    } else if (operation.type === "delete") {
      retiredFileIds.add(operation.old_file_id);
      hiddenById.delete(operation.old_file_id);
    } else if (operation.type === "hide") {
      retiredFileIds.add(operation.old_file_id);
      if (operation.hidden_file) hiddenById.set(operation.old_file_id, operation.hidden_file);
    } else if (operation.type === "restore") {
      retiredFileIds.delete(operation.old_file_id);
      hiddenById.delete(operation.old_file_id);
    }
  }
  state.hiddenFiles = [...hiddenById.values()].map((file) => ({ ...file, _peer: file.hidden_storage === "manifest" || file.hidden_storage === "json" || file.hidden_message_id ? state.binPeer : state.hiddenPeer }));
  const deleteId = normId(await getMeta("deleteChatId"));
  const currentFiles = files.filter(file => file.parts?.length && !file.stale_manifest &&
    !retiredFileIds.has(file.file_id) && (!deleteId || file.parts.some(part => normId(part.manifest_chat_id) !== deleteId)));
  state.backedUpFiles = [...currentFiles, ...state.hiddenFiles];
  state.files = currentFiles.filter((file) => file.path.startsWith("browser/") || !APP_UI_ASSET_NAMES.has((file.display_name || file.path.split("/").pop() || "").toLowerCase()));
  rebuildPreviewFileIndex();
  if (state.historyComplete) updateStorageSummary();
  for (const file of state.files) {
    file._latestManifestId = Math.max(0, ...(file.parts || []).map((part) => Number(part.manifest_message_id || 0)));
  }
  state.files.sort((a, b) => {
    const aUploaded = Number(a.uploaded_at || 0), bUploaded = Number(b.uploaded_at || 0);
    if (aUploaded !== bUploaded) return bUploaded - aUploaded;
    if (a._latestManifestId !== b._latestManifestId) return b._latestManifestId - a._latestManifestId;
    const aTime = BigInt(a.mtime_ns || "0"), bTime = BigInt(b.mtime_ns || "0");
    if (aTime !== bTime) return aTime > bTime ? -1 : 1;
    return 0;
  });
  renderFolders();
  $("#toolbar").classList.remove("hidden");
  $("#accountActions").classList.remove("hidden");
  $("#login").classList.add("hidden");
  render(previouslyRendered === 0, previouslyRendered > 0);
}

let likesSession = null;
let likesStatus = "Saved locally";

async function startLikes(account) {
  const client = state.client, peer = state.likesPeer;
  const key = "likes:" + account;
  const db = await dbReady;
  const read = () => getMeta(key);
  function update(change) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction("meta", "readwrite");
      const store = tx.objectStore("meta");
      const request = store.get(key);
      let data;
      request.onsuccess = () => {
        data = request.result?.value || migrateLikes();
        change(data);
        store.put({ key, value: data });
      };
      tx.oncomplete = () => resolve(data);
      tx.onabort = () => reject(tx.error);
    });
  }
  const channel = normId(peer.id ?? peer.channelId);
  const legacyKeys = ["likedFileIds", "likeRecords", "pendingLikeEvents"];
  const legacy = state.importLegacyLikes && !await read() ? await Promise.all(legacyKeys.map(getMeta)) : null;
  const initial = await update(data => {
    if (!data.channel && legacy) Object.assign(data, migrateLikes(...legacy));
    if (data.channel !== channel) {
      data.cursor = 0;
      data.returnedCursor = 0;
      delete data.cleanup;
      data.channel = channel;
    }
  });
  if (legacy) await Promise.all(legacyKeys.map(k => dbRequest("meta", "readwrite", "delete", k)));
  const jsonPeer = state.jsonPeer;
  async function index(message, sourcePeer) {
    if (state.client !== client) throw new Error("Account changed");
    const source = sourcePeer === peer ? "likes" : "json";
    if (await processJsonMessage(message, source, sourcePeer)) session.dirty = true;
    else {
      const id = source === "json" ? Number(message.id) : `likes:${peerId(peer)}:${message.id}`;
      const entry = await dbRequest("processed", "readonly", "get", id);
      if (!entry || entry.skipped) throw new Error("Could not index the Likes manifest");
    }
  }
  async function move(event) {
    const file = await dbRequest("files", "readonly", "get", event.file_id);
    if (file?.visibility?.hidden) return;
    if (client !== state.client || !file || file.stale_manifest) throw new Error("Sync the gallery before moving this JSON.");
    const confirmed = groups => update(data => {
      data.cleanup = { groups, event };
    });
    if (!await relocateFileManifests(file, event.liked ? peer : jsonPeer, { likeEvent: event, confirmed })) throw new Error("Missing file manifest");
    session.dirty = true;
  }
  async function cleanup(groups) {
    for (const { chatId, ids } of groups) {
      const source = peerForManifestChat(chatId);
      if (!source || client !== state.client) throw new Error("Reconnect to finish the JSON transfer");
      for (let i = 0; i < ids.length; i += 100) {
        await client.deleteMessages(source, ids.slice(i, i + 100), { revoke: true });
      }
    }
    session.dirty = true;
  }
  const session = { client, peer, jsonPeer, read, update, index, move, cleanup };
  likesSession = session;
  setTabSyncing("likes", false);
  likesStatus = "Saved locally";
  applyLikes(initial);
}

function applyLikes(data) {
  const ids = new Set();
  for (const event of data.records.values()) if (event.liked) ids.add(event.file_id);
  state.likedFileIds = ids;
}

async function saveLikes(changes) {
  if (!likesSession && backgroundConnectPromise) {
    showActionToast("Connecting to Telegram…", "working");
    await backgroundConnectPromise;
  }
  const session = likesSession;
  if (!session) {
    if (lastTelegramConnectError) showTelegramConnError(lastTelegramConnectError);
    showActionToast("Telegram is not connected — tap Retry or Reconnect above to sync Likes.", "error");
    return;
  }
  const data = await session.update(current => editLikes(current, changes));
  if (session !== likesSession) return;
  applyLikes(data);
  render(true);
  void syncLikes(false, true);
}

function syncLikes(full = false, edited = false) {
  const session = likesSession;
  if (!session) return Promise.resolve(false);
  if (session.running) {
    session.again ||= edited || full;
    session.full ||= full;
    return session.running;
  }
  setTabSyncing("likes", true);
  likesStatus = "Syncing with Telegram…";
  if (state.activeTab === "likes") render(false, true);
  session.running = (async () => {
    try {
      let data;
      do {
        session.again = false;
        await syncChannel(session, full);
        if (session.dirty && likesSession === session) {
          await loadLocalFiles();
          session.dirty = false;
        }
        data = await session.read();
        full = session.full;
        session.full = false;
      } while (session.again && session === likesSession);
      if (session !== likesSession) return false;
      applyLikes(data);
      likesStatus = data.pending.size ? "Changes pending" : "Synced with Telegram";
      return !data.pending.size;
    } catch (error) {
      console.warn("Likes sync failed", error);
      if (session === likesSession) {
        likesStatus = "Sync failed · tap Sync to retry";
        if (edited) showActionToast("Likes saved locally. Tap Sync in Likes to retry.", "error");
      }
      return false;
    } finally {
      session.running = null;
      if (session === likesSession) {
        setTabSyncing("likes", false);
        render();
      }
    }
  })();
  return session.running;
}

const homeTypes = new Set(["photo", "video", "pdf", "html"]);
const photoExtensions = new Set(["jpg", "jpeg", "png", "gif", "webp", "avif", "bmp", "heic", "heif", "tif", "tiff", "svg", "ico", "jpe", "jxl"]);
const videoExtensions = new Set(["mp4", "mov", "mkv", "webm", "avi", "m4v", "3gp", "mpeg", "mpg", "m2ts", "flv", "wmv", "ogv"]);

function isVideoFile(file) {
  return videoExtensions.has(file.extension) || (file.extension === "ts" && file.assets?.some(a => a.kind === "preview"));
}

function filteredFiles() {
  const query = $("#query").value.toLowerCase().trim();
  const onHome = state.activeTab === "gallery" && !state.currentFolderId;
  const selectedDate = $("#galleryDate").value;
  // Compare timestamps directly instead of formatting every catalog item with
  // Intl.DateTimeFormat. On a large desktop gallery, the date filter runs once
  // across the whole index whenever the view is rebuilt.
  const dateBounds = selectedDate ? (() => {
    const [year, month, day] = selectedDate.split("-").map(Number);
    const start = Date.UTC(year, month - 1, day) - 330 * 60 * 1000;
    return [start, start + 24 * 60 * 60 * 1000];
  })() : null;
  const tokens = query.split(/\s+/).filter(Boolean);
  const aliases = new Map([
    ["photo", "photo"], ["photos", "photo"], ["image", "photo"], ["images", "photo"], ["picture", "photo"], ["pictures", "photo"], ["pic", "photo"], ["pics", "photo"],
    ["video", "video"], ["videos", "video"], ["pdf", "pdf"], ["csv", "csv"], [".csv", "csv"], ["html", "html"], ["htmls", "html"], [".html", "html"], [".htm", "html"], ["webpage", "html"], ["webpages", "html"],
  ]);
  const requestedTypes = new Set(tokens.map((token) => aliases.get(token)).filter(Boolean));
  const textQuery = tokens.filter((token) => !aliases.has(token)).join(" ");
  const typeOf = (item) => photoExtensions.has(item.extension) ? "photo" : isVideoFile(item) ? "video" : ["pdf", "csv"].includes(item.extension) ? item.extension : ["html", "htm", "xhtml"].includes(item.extension) ? "html" : "other";
  const source = state.activeTab === "hidden" ? state.hiddenFiles
    : state.activeTab === "recycleBin" ? state.recycleFiles
      : state.activeTab === "likes" ? state.files.filter((item) => state.likedFileIds.has(item.file_id)) : state.files;
  return source.filter((item) => {
    if (onHome && state.hiddenFromHome.has(item.file_id)) return false;
    if (onHome && !query && dateBounds) {
      const uploadedAt = Number(item.uploaded_at || 0);
      if (uploadedAt ? uploadedAt < dateBounds[0] || uploadedAt >= dateBounds[1] : item.file_date !== selectedDate) return false;
    }
    if (state.activeTab === "gallery" && state.currentFolderId && state.folderAssignments[item.file_id] !== state.currentFolderId) return false;
    const type = typeOf(item);
    if (onHome && !query && !homeTypes.has(type)) return false;
    return (!requestedTypes.size || requestedTypes.has(type)) && (!textQuery || `${item.display_name} ${item.path}`.toLowerCase().includes(textQuery));
  });
}
function releaseUrls() { for (const url of state.urls) URL.revokeObjectURL(url); state.urls.clear(); }
function createUrl(blob) { const url = URL.createObjectURL(blob); state.urls.add(url); return url; }
function latestFileBatch(file) {
  const batches = new Map();
  for (const part of file.parts || []) {
    const batch = batches.get(part.batch_id) || { manifestId: 0, parts: [] };
    batch.manifestId = Math.max(batch.manifestId, Number(part.manifest_message_id || 0));
    batch.parts.push(part);
    batches.set(part.batch_id, batch);
  }
  return [...batches.values()].sort((a, b) => b.manifestId - a.manifestId)[0];
}
function manifestForFile(file) {
  const batch = latestFileBatch(file);
  if (!batch?.parts.length) throw new Error(`No JSON manifest is saved for ${file.display_name}.`);
  const batchId = batch.parts[0].batch_id;
  const parts = batch.parts.slice().sort((a, b) => a.part_number - b.part_number).map((part) => ({
    path: file.path, original_size: file.original_size, mtime_ns: file.mtime_ns,
    part_id: part.part_id, part_number: part.part_number, total_parts: part.total_parts,
    size_bytes: part.size_bytes, sha256: part.sha256, telegram_message_id: part.telegram_message_id,
  }));
  const assets = (file.assets || []).filter((asset) => asset.batch_id === batchId).map((asset) => ({
    path: file.path, original_size: file.original_size, mtime_ns: file.mtime_ns,
    asset_id: asset.asset_id, kind: asset.kind, size_bytes: asset.size_bytes,
    sha256: asset.sha256, telegram_message_id: asset.telegram_message_id,
  }));
  return { schema: "ubuntu-linked-backup-v1", batch_id: batchId, parts, assets };
}
function downloadJsonFiles(files) {
  try {
    const entries = files.map((file) => ({ file_id: file.file_id, display_name: file.display_name, manifest: manifestForFile(file) }));
    const payload = entries.length === 1 ? entries[0].manifest : {
      schema: "bean-gallery-json-bundle-v1", exported_at: new Date().toISOString(), files: entries,
    };
    const json = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(json);
    const link = document.createElement("a");
    const safeNames = files[0].display_name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").replace(/\.\w+$/, "");
    link.href = url;
    link.download = entries.length === 1 ? `${safeNames || "file"}.json` : `bean-gallery-${entries.length}-files.json`;
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showActionToast(entries.length === 1 ? "JSON manifest downloaded." : `JSON bundle for ${entries.length} files downloaded.`);
  } catch (error) { showActionToast("Could not download JSON: " + error.message, "error"); }
}
async function postGalleryManifest(manifest, actionLabel, onPosted = () => {}) {
  const jsonFile = new File([JSON.stringify(manifest)], `bean-gallery-${Date.now()}.json`, { type: "application/json" });
  const message = await state.client.sendFile(state.jsonPeer, { file: jsonFile, caption: `Mr. bean ${actionLabel}: ${manifest.parts[0]?.path || "file update"}` });
  onPosted(message);
  await saveManifest(manifest, message);
  await dbRequest("processed", "readwrite", "put", { message_id: Number(message.id), parser_version: PARSER_VERSION, synced_at: Date.now() });
  await loadLocalFiles();
}
async function ensureHiddenPeer() {
  if (state.hiddenPeer) return state.hiddenPeer;
  const channel = await state.client.createChannel({ title: "Hidden", about: "Private hidden media for Mr. bean", megagroup: false });
  state.hiddenPeer = channel;
  await setMeta("hiddenChatId", String(channel.id));
  return channel;
}
async function deleteInBatches(peer, messageIds) {
  for (let index = 0; index < messageIds.length; index += 100) {
    await state.client.deleteMessages(peer, messageIds.slice(index, index + 100), { revoke: true });
  }
}
async function forwardInBatches(toPeer, fromPeer, messageIds) {
  const forwarded = [];
  for (let index = 0; index < messageIds.length; index += 100) {
    const messages = await state.client.forwardMessages(toPeer, {
      messages: messageIds.slice(index, index + 100), fromPeer, dropAuthor: true,
    });
    forwarded.push(...messages);
  }
  return forwarded;
}
async function hideMedia(file) {
  if (state.backupActionInProgress) { showActionToast("Another backup update is in progress.", "error"); return; }
  const signature = fileSignature(file);
  const alreadyHidden = state.hiddenFiles.some((hidden) => hidden.file_id === file.file_id
    || (signature && Number(hidden.original_size) === Number(file.original_size) && fileSignature(hidden) === signature));
  if (alreadyHidden) {
    showActionToast("This photo is already in Hidden.", "error");
    return;
  }
  state.backupActionInProgress = true;
  try {
    showActionToast("Moving JSON to Hidden…", "working");
    if (likesSession?.running) await likesSession.running;
    const latest = await dbRequest("files", "readonly", "get", file.file_id);
    if (!latest?.parts?.length || latest.stale_manifest) throw new Error("Sync this file first.");
    const hiddenPeer = await ensureHiddenPeer();
    if (!await relocateFileManifests(latest, hiddenPeer, { visibility: visibilityChange(latest, true) })) {
      throw new Error("Missing source manifest.");
    }
    if (state.likedFileIds.has(file.file_id) && likesSession) {
      const data = await likesSession.update(current => {
        editLikes(current, [[file.file_id, false]]);
        current.pending.delete(file.file_id);
      });
      applyLikes(data);
    }
    await loadLocalFiles();
    showActionToast("JSON moved to Hidden. Original media remains in Bin.");
  } catch (error) {
    await loadLocalFiles().catch(() => {});
    showActionToast(`Could not hide file: ${error.message}`, "error");
  } finally { state.backupActionInProgress = false; }
}
async function restoreHiddenMedia(file, { confirmed = false, preserveTab = false } = {}) {
  if (state.backupActionInProgress) { showActionToast("Another backup update is in progress.", "error"); return; }
  if (!state.hiddenPeer) { showActionToast("Telegram Hidden channel is unavailable. Reconnect and try again.", "error"); return; }
  const parts = (file.parts || []).slice().sort((a, b) => a.part_number - b.part_number);
  if (!parts.length) { showActionToast("This hidden file has no Telegram parts to restore.", "error"); return; }
  if (!confirmed && !window.confirm(`Restore ${file.display_name} from Hidden to the gallery?`)) return;
  state.backupActionInProgress = true;
  let manifestPosted = false;
  try {
    showActionToast(`Restoring ${file.display_name}…`, "working");
    if (file.hidden_storage === "manifest") {
      const latest = await dbRequest("files", "readonly", "get", file.file_id);
      if (!latest?.visibility?.hidden || !await relocateFileManifests(latest, state.jsonPeer, { visibility: visibilityChange(latest, false) })) {
        throw new Error("Sync Hidden and try again.");
      }
      if (state.folderAssignments[file.file_id] || state.hiddenFromHome.has(file.file_id)) {
        delete state.folderAssignments[file.file_id];
        state.hiddenFromHome.delete(file.file_id);
        await persistFolderState();
      }
      if (!preserveTab) state.activeTab = "gallery";
      await loadLocalFiles();
      showActionToast("JSON returned to Json. Original media remains in Bin.");
      return;
    }
    let hiddenMessageIds = [];
    let restoredManifest = { batch_id: crypto.randomUUID(), parts: [], assets: [] };
    if (file.hidden_storage === "json" || file.hidden_message_id) {
      if (!Number.isSafeInteger(Number(file.hidden_message_id))) throw new Error("This hidden JSON record has no Telegram message ID to remove.");
      hiddenMessageIds = [Number(file.hidden_message_id)];
    } else {
      const assets = file.assets || [];
      hiddenMessageIds = [...parts.map((part) => Number(part.telegram_message_id)), ...assets.map((asset) => Number(asset.telegram_message_id))];
      const forwarded = await forwardInBatches(state.binPeer, state.hiddenPeer, hiddenMessageIds);
      if (forwarded.length !== hiddenMessageIds.length || forwarded.some((message) => !message?.id)) throw new Error("Telegram did not restore every legacy hidden media part.");
      const movedId = new Map(hiddenMessageIds.map((id, index) => [id, Number(forwarded[index].id)]));
      const batchId = crypto.randomUUID();
      restoredManifest = {
        batch_id: batchId,
        parts: parts.map((part) => ({ path: file.path, original_size: file.original_size, mtime_ns: file.mtime_ns,
          part_id: part.part_id, part_number: part.part_number, total_parts: part.total_parts,
          size_bytes: part.size_bytes, sha256: part.sha256, telegram_message_id: movedId.get(Number(part.telegram_message_id)) })),
        assets: assets.map((asset) => ({ path: file.path, original_size: file.original_size, mtime_ns: file.mtime_ns,
          asset_id: asset.asset_id, kind: asset.kind, size_bytes: asset.size_bytes,
          sha256: asset.sha256, telegram_message_id: movedId.get(Number(asset.telegram_message_id)) })),
      };
    }
    const operation = { operation_id: crypto.randomUUID(), type: "restore", old_file_id: file.file_id, new_file_id: file.file_id, path: file.path, updated_at: Date.now() };
    await postGalleryManifest({ schema: "ubuntu-linked-backup-v1", ...restoredManifest, gallery_operations: [operation] }, "restore", () => { manifestPosted = true; });
    await deleteInBatches(state.hiddenPeer, hiddenMessageIds);
    if (!preserveTab) state.activeTab = "gallery";
    render(true);
    say(`${file.display_name} restored to the gallery.`);
    showActionToast("Media restored to the gallery.");
  } catch (error) {
    say(manifestPosted ? `Restore manifest posted, but Hidden cleanup failed: ${error.message}` : `Could not restore ${file.display_name}: ${error.message}`);
    showActionToast(manifestPosted ? "Unhidden, but cleanup in Telegram Hidden failed." : `Could not restore media: ${error.message}`, "error");
  } finally { state.backupActionInProgress = false; }
}
async function moveLikeToReplacement(oldFileId, newFileId) {
  if (!state.likedFileIds.has(oldFileId)) return;
  await saveLikes([[oldFileId, false], [newFileId, true]]);
}
async function renameMedia(file, requestedBaseName = null) {
  const currentFilename = file.path.split("/").pop() || file.display_name;
  const dotIndex = currentFilename.lastIndexOf(".");
  const extensionSuffix = dotIndex > 0 ? currentFilename.slice(dotIndex) : "";
  const currentBaseName = extensionSuffix ? currentFilename.slice(0, -extensionSuffix.length) : currentFilename;
  const promptLabel = extensionSuffix ? `New name only (${extensionSuffix} stays unchanged):` : "New name only:";
  const enteredName = (requestedBaseName === null ? window.prompt(promptLabel, currentBaseName) : requestedBaseName)?.trim();
  if (!enteredName) return;
  const nextBaseName = extensionSuffix && enteredName.toLowerCase().endsWith(extensionSuffix.toLowerCase())
    ? enteredName.slice(0, -extensionSuffix.length).trim()
    : enteredName;
  if (/[\\/\0]/.test(nextBaseName) || !nextBaseName) {
    say("Enter a file name only; folders are not allowed here.");
    showActionToast("Enter a name only; the extension stays unchanged.", "error");
    return;
  }
  if (nextBaseName === currentBaseName) return;
  const nextName = `${nextBaseName}${extensionSuffix}`;
  const parentPath = file.path.includes("/") ? file.path.slice(0, file.path.lastIndexOf("/") + 1) : "";
  const nextPath = `${parentPath}${nextName}`;
  if (state.files.some((item) => item.path === nextPath && item.file_id !== file.file_id)) {
    say("A file with that path already exists in the gallery.");
    showActionToast("That name is already used in the gallery.", "error");
    return;
  }
  const batch = latestFileBatch(file);
  if (!batch?.parts.length) { say("This file has no stored Telegram parts to rename."); showActionToast("This file has no Telegram parts to rename.", "error"); return; }
  if (state.backupActionInProgress) { say("Another backup update is already in progress."); showActionToast("Another backup update is in progress.", "error"); return; }
  state.backupActionInProgress = true;
  try {
    say(`Updating backup name for ${file.display_name}…`);
    showActionToast(`Renaming ${file.display_name}…`, "working");
    const nextFileId = await fileId(nextPath, file.original_size, file.mtime_ns);
    const batchId = crypto.randomUUID();
    const parts = batch.parts.slice().sort((a, b) => a.part_number - b.part_number).map((part) => ({
      path: nextPath, original_size: file.original_size, mtime_ns: file.mtime_ns,
      part_id: part.part_id, part_number: part.part_number, total_parts: part.total_parts,
      size_bytes: part.size_bytes, sha256: part.sha256, telegram_message_id: part.telegram_message_id,
    }));
    const assets = (file.assets || []).filter((asset) => asset.batch_id === batch.parts[0].batch_id).map((asset) => ({
      path: nextPath, original_size: file.original_size, mtime_ns: file.mtime_ns,
      asset_id: asset.asset_id, kind: asset.kind, size_bytes: asset.size_bytes,
      sha256: asset.sha256, telegram_message_id: asset.telegram_message_id,
    }));
    const operation = { operation_id: crypto.randomUUID(), type: "rename", old_file_id: file.file_id, new_file_id: nextFileId, path: nextPath, updated_at: Date.now() };
    await postGalleryManifest({ schema: "ubuntu-linked-backup-v1", batch_id: batchId, parts, assets, gallery_operations: [operation] }, "rename");
    await moveLikeToReplacement(file.file_id, nextFileId);
    revealUpdatedFile(nextFileId);
    say(`Backup renamed to ${nextName}.`);
    showActionToast(`Renamed to ${nextName}. Updated item is highlighted.`, "success");
  } catch (error) { say(`Rename failed: ${error.message}`); showActionToast(`Rename failed: ${error.message}`, "error"); }
  finally { state.backupActionInProgress = false; }
}

async function deleteMedia(file, { confirmed = false } = {}) {
  if (state.backupActionInProgress) {
    showActionToast("Another backup update is in progress.", "error");
    return;
  }
  const batch = latestFileBatch(file);
  if (!batch?.parts.length) {
    showActionToast("This file has no JSON manifest records to remove.", "error");
    return;
  }
  if (!confirmed && !await askDeleteConfirm({
    title: "Are you sure you want to delete?",
    message: `Move “${file.display_name}”'s JSON manifest to the private Delete channel and remove it from the gallery? The original media will remain in Bin.`,
    confirmLabel: "Yes, delete",
  })) return;
  state.backupActionInProgress = true;
  state.files = state.files.filter((item) => item.file_id !== file.file_id);
  state.hiddenFiles = state.hiddenFiles.filter((item) => item.file_id !== file.file_id);
  cachedMatches = null;
  render(true);
  try {
    showActionToast(`Moving ${file.display_name}'s JSON to the private Delete channel…`, "working");
    const deletePeer = await ensureDeleteChannel();
    const latest = await dbRequest("files", "readonly", "get", file.file_id) || file;
    const archived = await relocateFileManifests(latest, deletePeer);
    if (!archived) throw new Error("The source JSON manifest could not be moved to the Delete channel.");
    delete state.folderAssignments[file.file_id];
    state.hiddenFromHome.delete(file.file_id);
    await persistFolderState({ [file.file_id]: { deleted: true, time: Date.now() } });
    if (state.likedFileIds.has(file.file_id)) {
      const data = await likesSession.update(current => {
        editLikes(current, [[file.file_id, false]]);
        current.pending.delete(file.file_id);
      });
      applyLikes(data);
    }
    if (file.hidden_message_id && state.hiddenPeer) {
      await deleteInBatches(state.hiddenPeer, [Number(file.hidden_message_id)]).catch((error) => console.warn("Could not remove the hidden JSON record", error));
    }
    await loadLocalFiles();
    say(`${file.display_name}'s JSON moved to the private Delete channel. Original media remains in Bin.`);
    showActionToast("JSON moved to Delete; original media kept.");
    return true;
  } catch (error) {
    await loadLocalFiles().catch(() => {});
    say(`Could not move JSON for ${file.display_name} to Delete: ${error.message}`);
    showActionToast(`Could not move JSON to Delete: ${error.message}`, "error");
  } finally { state.backupActionInProgress = false; }
}
async function replaceMedia(file, replacement) {
  if (!replacement) return;
  if (extension(replacement.name) !== file.extension) { say(`Choose a replacement .${file.extension} file.`); showActionToast(`Choose a .${file.extension} replacement file.`, "error"); return; }
  if (replacement.size > 450 * 1024 * 1024) { say("Replacement files must be 450 MiB or smaller."); showActionToast("Replacement files must be 450 MiB or smaller.", "error"); return; }
  if (state.backupActionInProgress) { say("Another backup update is already in progress."); showActionToast("Another backup update is in progress.", "error"); return; }
  if (!window.confirm(`Replace ${file.display_name} in its existing Telegram message(s)? If the new file needs fewer split messages, unused old parts will be deleted. Older manifests that reference edited messages will show the replacement too.`)) return;
  state.backupActionInProgress = true;
  let editedParts = [];
  let manifestPosted = false;
  try {
    say(`Preparing to replace ${file.display_name} in its existing Telegram message(s)…`);
    showActionToast(`Preparing ${file.display_name} for replacement…`, "working");
    const batch = latestFileBatch(file);
    if (!batch?.parts.length) throw new Error("This file has no stored Telegram parts to replace.");
    const oldParts = batch.parts.slice().sort((a, b) => a.part_number - b.part_number);
    if (oldParts.length !== Number(oldParts[0].total_parts)) throw new Error("Some original Telegram parts are missing, so this item cannot be replaced safely.");
    if (!replacement.size) throw new Error("Choose a non-empty replacement file.");
    await dbRequest("originals", "readwrite", "delete", file.file_id);
    const oldContent = await fetchOriginal(file);
    const oldTotalSize = oldParts.reduce((sum, part) => sum + Number(part.size_bytes || 0), 0);
    if (oldTotalSize !== oldContent.size) throw new Error("Original part sizes did not match the saved file. No Telegram messages were changed.");
    const oldMessages = [];
    for (const part of oldParts) {
      const result = await state.client.getMessages(state.binPeer, { ids: [Number(part.telegram_message_id)] });
      const message = Array.from(result)[0];
      if (!message) throw new Error(`Telegram message ${part.telegram_message_id} was not found.`);
      oldMessages.push(message);
    }
    const previousMtimeNs = BigInt(file.mtime_ns || "0");
    const requestedMtimeNs = BigInt(Math.trunc(replacement.lastModified || Date.now())) * 1_000_000n;
    const mtimeNs = (requestedMtimeNs > previousMtimeNs ? requestedMtimeNs : previousMtimeNs + 1n).toString();
    const nextFileId = await fileId(file.path, replacement.size, mtimeNs);
    const batchId = crypto.randomUUID();
    const operation = { operation_id: crypto.randomUUID(), type: "replace", old_file_id: file.file_id, new_file_id: nextFileId, path: file.path, updated_at: Date.now() };
    const replacementParts = [];
    const partCount = Math.min(oldParts.length, replacement.size);
    let previousOffset = 0;
    for (let index = 0; index < partCount; index++) {
      const start = Math.floor(replacement.size * index / partCount);
      const end = Math.floor(replacement.size * (index + 1) / partCount);
      const sourcePart = replacement.slice(start, end, replacement.type || mimeFor(file.extension));
      const originalMessage = oldMessages[index];
      const oldSize = Number(oldParts[index].size_bytes || 0);
      const oldPartBlob = oldContent.slice(previousOffset, previousOffset + oldSize, originalMessage.file?.mimeType || "application/octet-stream");
      previousOffset += oldSize;
      const originalName = originalMessage.file?.name || file.display_name;
      const nextPartFile = new File([sourcePart], originalName, { type: sourcePart.type, lastModified: replacement.lastModified });
      const rollbackFile = new File([oldPartBlob], originalName, { type: oldPartBlob.type, lastModified: originalMessage.date instanceof Date ? originalMessage.date.getTime() : Date.now() });
      const part = { path: file.path, original_size: replacement.size, mtime_ns: mtimeNs, part_id: crypto.randomUUID(), part_number: index + 1, total_parts: partCount, size_bytes: sourcePart.size, sha256: await digest(sourcePart), telegram_message_id: Number(oldParts[index].telegram_message_id) };
      replacementParts.push({ part, nextPartFile, rollbackFile, originalMessage });
    }
    editedParts = [];
    for (const item of replacementParts) {
      say(`Replacing Telegram message ${editedParts.length + 1} of ${replacementParts.length}…`);
      showActionToast(`Replacing media ${editedParts.length + 1} of ${replacementParts.length}…`, "working");
      const editedMessage = await state.client.editMessage(state.binPeer, {
        message: Number(item.part.telegram_message_id), file: item.nextPartFile, forceDocument: true,
        text: item.originalMessage.message || "", formattingEntities: item.originalMessage.entities || [],
      });
      editedParts.push(item);
      if (Number(editedMessage.id) !== Number(item.part.telegram_message_id)) throw new Error("Telegram did not keep the original message ID.");
    }
    const manifest = {
      schema: "ubuntu-linked-backup-v1", batch_id: batchId,
      parts: replacementParts.map((item) => item.part),
      assets: [], gallery_operations: [operation],
    };
    await postGalleryManifest(manifest, "replace", () => { manifestPosted = true; });
    const usedMessageIds = new Set(replacementParts.map((item) => Number(item.part.telegram_message_id)));
    const unusedPartIds = oldParts.map((part) => Number(part.telegram_message_id)).filter((id) => !usedMessageIds.has(id));
    if (unusedPartIds.length) await state.client.deleteMessages(state.binPeer, unusedPartIds, { revoke: true });
    for (const asset of file.assets || []) await dbRequest("thumbs", "readwrite", "delete", asset.asset_id);
    await moveLikeToReplacement(file.file_id, nextFileId);
    revealUpdatedFile(nextFileId);
    say(`Backup replaced for ${file.display_name}.`);
    showActionToast(`Replaced ${file.display_name} in Telegram. Updated item is highlighted.`, "success");
  } catch (error) {
    if (editedParts.length && !manifestPosted) {
      const rollbackFailures = [];
      for (const item of editedParts.slice().reverse()) {
        try {
          await state.client.editMessage(state.binPeer, {
            message: Number(item.part.telegram_message_id), file: item.rollbackFile, forceDocument: true,
            text: item.originalMessage.message || "", formattingEntities: item.originalMessage.entities || [],
          });
        } catch (rollbackError) { rollbackFailures.push(rollbackError.message); }
      }
      const message = rollbackFailures.length
        ? `Replace failed and some Telegram messages could not be restored: ${rollbackFailures.join("; ")}`
        : `Replace failed; the original Telegram media was restored. ${error.message}`;
      say(message);
      showActionToast(message, "error");
    } else if (manifestPosted) {
      const message = `Telegram media was replaced and the manifest was posted, but a follow-up cleanup or local refresh failed: ${error.message}`;
      say(message);
      showActionToast(message, "error");
    } else {
      say(`Replace failed: ${error.message}`);
      showActionToast(`Replace failed: ${error.message}`, "error");
    }
  } finally { state.backupActionInProgress = false; }
}
function setModalUrl(blob) {
  if (state.modalUrl) URL.revokeObjectURL(state.modalUrl);
  state.modalUrl = URL.createObjectURL(blob);
  return state.modalUrl;
}
function resetPdfViewer() {
  state.pdfGeneration++;
  state.pdfObserver?.disconnect();
  state.pdfObserver = null;
  for (const task of state.pdfRenderTasks.values()) task.cancel();
  state.pdfRenderTasks.clear();
  const previousDocument = state.pdfDocument;
  state.pdfDocument = null;
  previousDocument?.destroy().catch(() => {});
  $("#pdfPages").replaceChildren();
  return state.pdfGeneration;
}
async function renderPdfPage(pageBox, generation) {
  if (generation !== state.pdfGeneration || !state.pdfDocument || pageBox.dataset.rendering === "true" || pageBox.dataset.rendered === "true") return;
  pageBox.dataset.rendering = "true";
  try {
    const page = await state.pdfDocument.getPage(Number(pageBox.dataset.pageNumber));
    if (generation !== state.pdfGeneration) return;
    const baseViewport = page.getViewport({ scale: 1 });
    const scale = Math.min(2, Math.max(0.1, (pageBox.clientWidth || $("#pdfPages").clientWidth) / baseViewport.width));
    const outputScale = Math.min(window.devicePixelRatio || 1, 1.5);
    const viewport = page.getViewport({ scale: scale * outputScale });
    const canvas = document.createElement("canvas");
    canvas.className = "pdf-page-canvas";
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", `Page ${pageBox.dataset.pageNumber}`);
    pageBox.style.aspectRatio = `${baseViewport.width} / ${baseViewport.height}`;
    pageBox.replaceChildren(canvas);
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) throw new Error("This browser could not create a PDF drawing surface.");
    const task = page.render({ canvasContext: context, viewport });
    state.pdfRenderTasks.set(pageBox, task);
    await task.promise;
    if (generation === state.pdfGeneration) pageBox.dataset.rendered = "true";
  } catch (error) {
    if (error?.name !== "RenderingCancelledException" && generation === state.pdfGeneration) {
      console.warn("PDF page rendering failed", error);
      pageBox.classList.add("pdf-page-error");
      pageBox.textContent = `Page ${pageBox.dataset.pageNumber} could not be displayed.`;
    }
  } finally {
    state.pdfRenderTasks.delete(pageBox);
    delete pageBox.dataset.rendering;
  }
}
async function showPdfViewer(blob) {
  const generation = resetPdfViewer();
  const viewer = $("#fullPdf");
  const pages = $("#pdfPages");
  viewer.classList.remove("hidden");
  const loadingTask = pdfjsLib.getDocument({ data: await blob.arrayBuffer() });
  const pdfDocument = await loadingTask.promise;
  if (generation !== state.pdfGeneration) { await pdfDocument.destroy(); return 0; }
  state.pdfDocument = pdfDocument;
  for (let pageNumber = 1; pageNumber <= pdfDocument.numPages; pageNumber++) {
    const pageBox = document.createElement("div");
    pageBox.className = "pdf-page";
    pageBox.dataset.pageNumber = String(pageNumber);
    pageBox.style.aspectRatio = "0.707";
    pages.append(pageBox);
  }
  state.pdfObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const pageBox = entry.target;
      if (entry.isIntersecting) {
        renderPdfPage(pageBox, generation);
      } else if (pageBox.dataset.rendered === "true" && !state.pdfRenderTasks.has(pageBox)) {
        pageBox.replaceChildren();
        delete pageBox.dataset.rendered;
      }
    }
  }, { root: viewer, rootMargin: "900px 0px" });
  for (const pageBox of pages.children) state.pdfObserver.observe(pageBox);
  return pdfDocument.numPages;
}

async function fetchTelegramMedia(chat, messageId, progressCallback) {
  if (!state.client && backgroundConnectPromise) await backgroundConnectPromise;
  const targetChat = chat || state.binPeer;
  if (!state.client || !targetChat) {
    if (lastTelegramConnectError) showTelegramConnError(lastTelegramConnectError);
    throw new Error("Telegram is not connected. Tap Retry or Reconnect Telegram above.");
  }
  const result = await state.client.getMessages(targetChat, { ids: [Number(messageId)] });
  const message = Array.from(result)[0];
  if (!message) throw new Error(`Telegram message ${messageId} was not found.`);
  const data = await state.client.downloadMedia(message, progressCallback ? { progressCallback } : undefined);
  if (!data) throw new Error(`Telegram message ${messageId} has no downloadable media.`);
  return { message, blob: bytesToBlob(data, message.file?.mimeType || "application/octet-stream") };
}

function showPreview(media, file) {
  return new Promise((resolve) => {
    previewQueue.push({ media, file, resolve });
    previewQueue.sort((a, b) => {
      const uploadedDifference = Number(b.file.uploaded_at || 0) - Number(a.file.uploaded_at || 0);
      if (uploadedDifference) return uploadedDifference;
      const manifestDifference = Number(b.file._latestManifestId || 0) - Number(a.file._latestManifestId || 0);
      if (manifestDifference) return manifestDifference;
      return BigInt(b.file.mtime_ns || "0") > BigInt(a.file.mtime_ns || "0") ? 1
        : BigInt(b.file.mtime_ns || "0") < BigInt(a.file.mtime_ns || "0") ? -1 : 0;
    });
    pumpPreviewQueue();
  });
}
function pumpPreviewQueue() {
  if (!state.previewsVisible) {
    for (const job of previewQueue.splice(0)) job.resolve();
    return;
  }
  const limit = matchMedia("(max-width: 760px)").matches ? 1 : 4;
  while (previewsInFlight < limit && previewQueue.length) {
    const job = previewQueue.shift();
    if (!job.media.isConnected || job.media.dataset.previewReady === "true") { job.resolve(); continue; }
    previewsInFlight++;
    loadPreview(job.media, job.file).finally(() => {
      previewsInFlight--; job.resolve(); pumpPreviewQueue();
    });
  }
}
function fileCard(file, tag = "button") {
  const card = document.createElement(tag);
  card.className = "file-card";
  if (tag === "button") {
    card.type = "button";
    card.classList.add("thumb");
    card.dataset.openFile = file.file_id;
    card.dataset.previewDisabled = "true";
    card.setAttribute("aria-label", "Open " + file.display_name);
  }
  const type = document.createElement("strong"), name = document.createElement("span"), size = document.createElement("small");
  type.textContent = (file.display_name.includes(".") ? file.extension : "file").toUpperCase().slice(0, 14);
  name.textContent = file.display_name;
  size.textContent = formatSize(file.original_size);
  card.append(type, name, size);
  return card;
}

let previewSync;
let cardPreviews = new Map();

async function loadCardPreviews() {
  previewSync?.stop();
  if (!uploadAccount) return;
  const prefix = `card-preview:${uploadAccount}:`;
  const keys = await dbRequest("meta", "readonly", "getAllKeys", IDBKeyRange.bound(prefix, prefix + "\uffff"));
  let ready = false;
  previewSync = createPreviewSync({
    db: await dbReady, account: uploadAccount, client: state.client, digest,
    changed(rows) {
      const next = new Map();
      for (const [id, row] of rows) {
        if (row.type !== "reset") next.set(id, row.hash || "legacy");
      }
      const different = next.size !== cardPreviews.size || [...next].some(([id, version]) => cardPreviews.get(id) !== version);
      cardPreviews = next;
      if (ready && different) {
        render(false, true);
        $("#previewDownloads [data-saved-actions]")?.dispatchEvent(new Event("previewchange"));
      }
    },
  });
  await previewSync.init(keys);
  ready = true;
}

async function syncCardPreviews(notify = false) {
  const session = previewSync;
  if (!session) return;
  try {
    await session.sync();
    if (session !== previewSync) return;
    // Retry cards that first appeared while their Telegram file was offline.
    if (document.querySelector(".card[data-asset-version^='custom:'] [data-preview-disabled]")) {
      for (const card of state.cards.values()) {
        if (card.dataset.assetVersion.startsWith("custom:") && card.querySelector("[data-preview-disabled]")) {
          card.dataset.assetVersion = "";
        }
      }
      render(false, true);
    }
    if (notify) showActionToast("Gallery previews synced with Telegram");
  } catch (error) {
    console.warn("Gallery preview sync will retry", error);
    if (session === previewSync) showActionToast("Preview sync pending. Will retry automatically.", "error");
  }
}
window.addEventListener("online", () => syncCardPreviews());

function hasCardPreview(file) {
  if (cardPreviews.has(file.file_id)) return true;
  return Boolean(file.assets?.length || (file.parts?.length && (file.extension === "csv" || canRebuild(file))));
}

function previewAsset(file, animated = false) {
  const isVideo = isVideoFile(file);
  const isHtml = ["html", "htm", "xhtml"].includes(file.extension);
  const isCsv = file.extension === "csv";
  const preferredKinds = isCsv ? ["csv_thumbnail"] : isHtml ? ["html_thumbnail", "thumbnail", "preview"]
    : isVideo ? (animated ? ["preview", "thumbnail"] : ["thumbnail"])
    : file.extension === "pdf" ? ["pdf_thumbnail", "thumbnail", "preview"]
      : ["thumbnail", "preview"];
  let asset = preferredKinds.map((kind) => (file.assets || [])
    .filter((row) => row.kind === kind)
    .sort((a, b) => b.telegram_message_id - a.telegram_message_id)[0])
    .find(Boolean);
  // Older backups only have a plain-text preview or no asset. Cache a local
  // table thumbnail from the first original part without rewriting Telegram.
  if (isCsv && !asset) {
    const first = latestFileBatch(file)?.parts.find(part => part.part_number === 1);
    if (first) asset = { ...first, kind: "local_csv", asset_id: `csv:${file.file_id}:${first.telegram_message_id}:${first.sha256}` };
    else asset = file.assets?.find(entry => entry.kind === "thumbnail");
  }
  if (!asset && canRebuild(file)) {
    const parts = latestFileBatch(file)?.parts || [];
    if (parts.length === 1) asset = { ...parts[0], kind: "local_file", asset_id: "local:" + file.file_id };
  }
  return asset;
}

async function previewBlob(file, asset) {
  const cached = await dbRequest("thumbs", "readonly", "get", asset.asset_id);
  let blob = cached?.expires_at > Date.now() ? cached.blob : null;
  if (blob) {
    cached.expires_at = Date.now() + THUMB_CACHE_MS;
    await dbRequest("thumbs", "readwrite", "put", cached);
  } else if (cached) await dbRequest("thumbs", "readwrite", "delete", asset.asset_id);
  if (!blob) {
    if (!state.client) return null;
    const item = await fetchTelegramMedia(file._peer || state.binPeer, asset.telegram_message_id);
    blob = item.blob;
    if (asset.sha256 && await digest(blob) !== asset.sha256.toLowerCase()) throw new Error("Preview checksum mismatch.");
    if (asset.kind === "local_csv") blob = await csvThumbnail(blob);
    if (asset.kind === "local_file") blob = await thumbnail(blob, file.display_name, file.extension);
    if (!blob) throw new Error("No thumbnail available");
    await dbRequest("thumbs", "readwrite", "put", { asset_id: asset.asset_id, blob, expires_at: Date.now() + THUMB_CACHE_MS });
  }
  if (asset.kind !== "preview" && (await blob.slice(0, 64).text()).trimStart().startsWith("<svg")) {
    blob = blob.slice(0, blob.size, "image/svg+xml");
  }
  return blob;
}

async function loadPreview(media, file) {
  const mobile = matchMedia("(max-width: 760px)").matches;
  const isVideo = isVideoFile(file);
  const key = file.file_id;
  const custom = cardPreviews.has(key);
  const asset = previewAsset(file, media instanceof HTMLVideoElement);
  if (!custom && !asset) {
    if (media.classList.contains("thumb")) media.replaceWith(fileCard(file));
    return;
  }
  if (media.dataset.previewLoading === "true") return;
  media.dataset.previewLoading = "true";
  let previewUrl = null;
  try {
    let blob = custom ? await previewSync.blob(key) : await previewBlob(file, asset);
    if (!blob) return;
    if (!custom && mobile && isVideo && blob.type.startsWith("image/") && blob.type !== "image/svg+xml") {
      const bitmap = await createImageBitmap(blob);
      const scale = Math.min(1, 320 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      blob = await new Promise((resolve, reject) => canvas.toBlob((result) => result ? resolve(result) : reject(new Error("Could not make a still video thumbnail.")), "image/png"));
    }
    if (!media.isConnected) return;
    const url = previewUrl = createUrl(blob);
    media.dataset.previewUrl = url;
    if (media instanceof HTMLImageElement) {
      const probe = new Image();
      probe.src = url;
      await probe.decode();
      if (custom) media.style.objectFit = "contain";
      media.src = url;
    } else {
      media.src = url;
      if (!mobile) media.play().catch(() => {});
    }
    media.dataset.previewReady = "true";
    media.classList.remove("thumb-missing");
    animateThumbReveal(media);
  } catch (error) {
    if (previewUrl) { URL.revokeObjectURL(previewUrl); state.urls.delete(previewUrl); }
    media.title = error.message;
    if (media.classList.contains("thumb")) media.replaceWith(fileCard(file));
    else media.classList.add("hidden");
  } finally {
    delete media.dataset.previewLoading;
  }
}

function assetVersion(file) {
  const version = cardPreviews.get(file.file_id);
  if (version) return "custom:" + version;
  return (file.assets || []).map(a => a.asset_id + ":" + a.telegram_message_id).join(",");
}

function makeCard(file) {
  const article = document.createElement("article"); article.className = "card";
  article.dataset.cardFileId = file.file_id;
  const isVideo = isVideoFile(file);
  const hasPreview = hasCardPreview(file);
  const mobile = matchMedia("(max-width: 760px)").matches;
  const playClip = isVideo && !mobile && !cardPreviews.has(file.file_id) && file.assets?.some((asset) => asset.kind === "preview");
  const image = hasPreview ? document.createElement(playClip ? "video" : "img") : fileCard(file);
  image.classList.add("thumb");
  image.dataset.openFile = file.file_id;
  if (playClip) { image.muted = true; image.loop = true; image.autoplay = true; image.playsInline = true; image.preload = "none"; image.poster = "/general/waiting.gif"; image.setAttribute("aria-label", "Video preview"); }
  else if (hasPreview) { image.loading = "lazy"; image.alt = "Thumbnail"; image.src = "/general/waiting.gif"; }
  if (hasPreview) image.onerror = () => image.replaceWith(fileCard(file));
  article.dataset.assetVersion = assetVersion(file);
  const media = document.createElement("div"); media.className = "media";
  const date = document.createElement("time"); date.className = "date";
  date.dateTime = uploadedDate(file.uploaded_at, file.file_date);
  date.textContent = file.uploaded_at ? `Uploaded ${date.dateTime}` : date.dateTime;
  const like = document.createElement("button"); like.className = "like-toggle"; like.dataset.likeFile = file.file_id;
  if (state.activeTab === "recycleBin" || state.activeTab === "hidden") like.classList.add("hidden");
  like.setAttribute("aria-pressed", String(state.likedFileIds.has(file.file_id)));
  like.setAttribute("aria-label", state.likedFileIds.has(file.file_id) ? "Remove from likes" : "Add to likes");
  like.textContent = state.likedFileIds.has(file.file_id) ? "♥" : "♡";
  const selectHandle = document.createElement("button"); selectHandle.className = "card-select-handle"; selectHandle.type = "button";
  selectHandle.dataset.selectionHandle = file.file_id; selectHandle.setAttribute("aria-label", `Select ${file.display_name}`); selectHandle.title = "Drag to select files";
  selectHandle.innerHTML = '<span aria-hidden="true"></span>';
  const actions = document.createElement("div"); actions.className = "media-actions";
  const menuToggle = document.createElement("button"); menuToggle.className = "media-menu-toggle"; menuToggle.dataset.mediaMenu = file.file_id;
  menuToggle.type = "button"; menuToggle.textContent = "⋮"; menuToggle.setAttribute("aria-label", `Actions for ${file.display_name}`); menuToggle.setAttribute("aria-expanded", "false");
  const menu = document.createElement("div"); menu.className = "media-menu hidden"; menu.setAttribute("role", "menu");
  const actionsForCard = state.activeTab === "recycleBin"
    ? [["restore", "Restore to gallery"], ["download_json", "Download JSON"]]
    : state.activeTab === "hidden"
    ? [["restore", "Restore to gallery"], ["download_json", "Download JSON"], ["delete", "Delete"]]
    : [["rename", "Rename"], ["replace", "Replace"], ["download_json", "Download JSON"], ["delete", "Delete"]];
  for (const [action, label] of actionsForCard) {
    const option = document.createElement("button"); option.type = "button"; option.dataset.mediaAction = action; option.dataset.fileId = file.file_id; option.setAttribute("role", "menuitem"); option.textContent = label; menu.append(option);
  }
  actions.append(menuToggle, menu);
  const share = $("#shareModal").cloneNode(true);
  share.removeAttribute("id");
  share.dataset.mediaAction = "share";
  share.dataset.fileId = file.file_id;
  share.setAttribute("aria-label", `Share ${file.display_name}`);
  media.append(image, date, like, selectHandle, actions, share); article.append(media);
  const info = document.createElement("div"); info.className = "info";
  const name = document.createElement("div"); name.className = "name"; name.textContent = file.display_name; name.title = file.display_name;
  const titleRow = document.createElement("div"); titleRow.className = "card-title-row";
  titleRow.append(name);
  if (state.activeTab !== "hidden" && state.activeTab !== "recycleBin") {
    const hideButton = document.createElement("button"); hideButton.className = "card-hide"; hideButton.type = "button";
    hideButton.dataset.mediaAction = "hide"; hideButton.dataset.fileId = file.file_id; hideButton.textContent = "Hide";
    hideButton.setAttribute("aria-label", `Hide ${file.display_name}`);
    titleRow.append(hideButton);
  }
  const meta = document.createElement("div"); meta.className = "meta"; meta.textContent = formatSize(file.original_size);
  const path = document.createElement("div"); path.className = "path"; path.textContent = file.path; path.title = file.path;
  const button = document.createElement("button"); button.className = "open"; button.dataset.downloadFile = file.file_id; button.textContent = "Full HD download";
  info.append(titleRow, meta, path, button); article.append(info);
  return article;
}

function selectionSource() { return state.activeTab === "hidden" ? state.hiddenFiles : state.activeTab === "recycleBin" ? state.recycleFiles : state.files; }
function updateSelectionUi() {
  const count = state.selectedFileIds.size;
  const matches = cachedMatches || filteredFiles();
  const allMatchesSelected = matches.length > 0 && matches.every((file) => state.selectedFileIds.has(file.file_id));
  if (count === 0) state.selectMode = false;
  $("#grid").classList.toggle("select-mode", state.selectMode);
  $("#selectionCount").textContent = `${count.toLocaleString()} selected`;
  $("#selectionCount").classList.toggle("hidden", !state.selectMode && count === 0);
  $("#selectionActions").classList.toggle("hidden", count === 0);
  const selectAll = $("#selectAllResults");
  selectAll.classList.toggle("hidden", count === 0);
  selectAll.textContent = allMatchesSelected ? "Unselect all" : "Select all";
  selectAll.disabled = matches.length === 0;
  selectAll.setAttribute("aria-pressed", String(allMatchesSelected));
  selectAll.title = allMatchesSelected ? `Unselect the ${matches.length.toLocaleString()} matching files` : `Select all ${matches.length.toLocaleString()} matching files`;
  for (const [id, card] of state.cards) card.classList.toggle("selected", state.selectedFileIds.has(id));
}
function toggleSelected(fileId) {
  if (state.selectedFileIds.has(fileId)) state.selectedFileIds.delete(fileId);
  else state.selectedFileIds.add(fileId);
  updateSelectionUi();
}
function closeSelectionMenu() { closeMenu($("#selectionContextMenu"), { origin: "top left", y: -6 }); }
function showSelectionMenu(x, y) {
  const menu = $("#selectionContextMenu");
  const count = state.selectedFileIds.size;
  const hidden = state.activeTab === "hidden", recycleBin = state.activeTab === "recycleBin";
  const currentFolder = state.folders.find((folder) => folder.id === state.currentFolderId);
  const files = selectionSource().filter((file) => state.selectedFileIds.has(file.file_id));
  const options = recycleBin
    ? [["restore", "Restore to gallery"], ["download_json", "Download JSON"], ["unselect", "Unselect all"]]
    : hidden
    ? [["restore", "Restore to gallery"], ["download_json", "Download JSON"], ["delete", "Delete"], ["download", "Download"]]
    : [["hide", "Hide"], ["download_json", "Download JSON"], ["delete", "Delete"], ["like", "Like / Unlike"], ["download", "Download"]];
  if (!hidden && !recycleBin) options.unshift(
    ["move_hide", currentFolder ? "Move to another folder" : "Move to folder & hide from Home"],
    ["copy", "Copy to folder"],
  );
  if (count === 1 && !hidden && !recycleBin) options.push(["rename", "Rename"], ["replace", "Replace"]);
  else if (!hidden && !recycleBin) options.push(["bulk_rename", "Rename (add prefix)"]);
  options.push(["unselect", "Unselect all"]);
  menu.replaceChildren();
  const heading = document.createElement("strong"); heading.textContent = `${count} selected`; menu.append(heading);
  for (const [action, label] of options) {
    const button = document.createElement("button"); button.type = "button"; button.dataset.selectionAction = action;
    if (action === "copy" || action === "move_hide") { const icon = document.createElement("img"); icon.src = "/general/folder-move-icon.png"; icon.alt = ""; icon.className = "selection-action-icon"; button.append(icon); }
    const text = document.createElement("span"); text.textContent = label; button.append(text); button.setAttribute("role", "menuitem"); menu.append(button);
  }
  closeMenu(menu, { immediate: true });
  menu.classList.remove("hidden");
  const rect = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(x, innerWidth - rect.width - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(y, innerHeight - rect.height - 8))}px`;
  menu._files = files;
  openMenu(menu, { origin: "top left", y: -6 });
}
async function setFilesLiked(files) {
  const allLiked = files.every((file) => state.likedFileIds.has(file.file_id));
  await saveLikes(files.map(file => [file.file_id, !allLiked]));
}
async function runSelectionAction(action, files, destinationNumber = null) {
  if (!files.length) return;
  closeSelectionMenu();
  if (action === "delete" && !await askDeleteConfirm({
    title: "Are you sure you want to delete?",
    message: `Move JSON manifests for ${files.length} selected file(s) to the private Delete channel and remove them from the gallery? Original media will remain in Bin.`,
    confirmLabel: "Yes, delete",
  })) return;
  if (action === "hide") {
    showActionToast(`Hiding ${files.length} selected file(s)…`, "working");
    for (const file of files) await hideMedia(file);
  } else if (action === "restore") {
    if (state.activeTab === "recycleBin") {
      if (!window.confirm(`Restore ${files.length} selected file(s) from Recycle bin?`)) return;
      for (const file of files) await restoreDeletedFile(file);
    } else {
      if (!window.confirm(`Restore ${files.length} selected file(s) from Hidden?`)) return;
      for (const file of files) await restoreHiddenMedia(file, { confirmed: true, preserveTab: true });
    }
  } else if (action === "delete") {
    showActionToast(`Moving JSON manifests for ${files.length} selected file(s) to Delete…`, "working");
    for (const file of files) await deleteMedia(file, { confirmed: true });
  } else if (action === "like") await setFilesLiked(files);
  else if (action === "copy" || action === "move_hide") {
    if (state.backupActionInProgress) return showActionToast("Another backup update is in progress.", "error");
    const copying = action === "copy";
    const verb = copying ? "Copy" : "Move";
    const fromFolder = state.activeTab === "gallery" && Boolean(state.currentFolderId);
    const available = destinationNumber !== null ? state.folders : state.folders.filter((folder) => !fromFolder || folder.id !== state.currentFolderId);
    const choices = ["Home / no folder", ...available.map((folder) => folderPath(folder.id))];
    const suggestedChoice = copying && !fromFolder ? "2" : fromFolder ? "1" : state.currentFolderId ? String(available.findIndex((folder) => folder.id === state.currentFolderId) + 2) : "1";
    const answer = destinationNumber === null
      ? window.prompt(`${verb} ${files.length} item(s) to which folder? Enter a number:\n${choices.map((choice, index) => `${index + 1}. ${choice}`).join("\n")}`, suggestedChoice)
      : String(destinationNumber);
    if (answer !== null) {
      const index = Number(answer) - 1;
      if (!Number.isInteger(index) || index < 0 || index >= choices.length) showActionToast("Choose a valid folder number.", "error");
      else {
        const destination = index === 0 ? null : available[index - 1].id;
        if (copying && !destination && !fromFolder) return showActionToast("Choose a folder to copy into.", "error");
        state.backupActionInProgress = true;
        let changed = false;
        try {
          const destinationPeer = destination ? await ensureRootChannel(rootFolderFor(destination)) : state.jsonPeer;
          showActionToast(copying ? "Copying JSON manifests…" : "Moving JSON manifests…", "working");
          for (const file of files) {
            const latest = await dbRequest("files", "readonly", "get", file.file_id) || file;
            let id = latest.file_id;
            if (copying) {
              const copy = copyManifest(manifestForFile(latest), latest, crypto.randomUUID());
              id = await fileId(copy.parts[0].path, latest.original_size, latest.mtime_ns);
              await postManifestToPeer(destinationPeer, copy, "Mr. bean copied file manifest");
            } else if (!state.likedFileIds.has(id) && !await relocateFileManifests(latest, destinationPeer)) {
              throw new Error("Sync the folder channels and try again.");
            }
            changed = true;
            if (destination) {
              state.folderAssignments[id] = destination;
              state.hiddenFromHome.add(id);
            } else {
              delete state.folderAssignments[id];
              state.hiddenFromHome.delete(id);
            }
          }
          await persistFolderState();
          await loadLocalFiles();
          if (!copying) {
            const movedIds = new Set(files.map((file) => file.file_id));
            const previousCount = state.newlyImportedFiles.length;
            state.newlyImportedFiles = state.newlyImportedFiles.filter((fresh) => !movedIds.has(fresh.file_id));
            state.selectedNewItemIds = new Set(state.newlyImportedFiles.map((fresh) => fresh.file_id));
            if (state.newlyImportedFiles.length < previousCount) state.sortingNewItems = true;
            updateNewItemsSuggestion();
            if (state.newlyImportedFiles.length) openNewItemsModal();
          }
        } catch (error) {
          if (changed) await persistFolderState().catch(() => {});
          await loadLocalFiles();
          showActionToast("Could not complete the folder " + verb.toLowerCase() + ": " + error.message, "error");
          return;
        } finally { state.backupActionInProgress = false; }
        const movedMessage = `${copying ? "Copied" : "Moved"} ${files.length} item(s) to ${destination ? folderPath(destination) : "Home"}.`;
        const remainingMessage = state.newlyImportedFiles.length ? ` ${state.newlyImportedFiles.length} item(s) left to sort.` : "";
        showActionToast(movedMessage + remainingMessage);
      }
    }
  }
  else if (action === "download_json") downloadJsonFiles(files);
  else if (action === "download") {
    showActionToast(`Preparing ${files.length} download(s)…`, "working");
    let completed = 0;
    for (const file of files) {
      if (await downloadFullHd(file, document.createElement("button"))) completed++;
    }
    showActionToast(`${completed} of ${files.length} downloads prepared.`, completed === files.length ? "success" : "error");
  } else if (files.length === 1 && action === "rename") await renameMedia(files[0]);
  else if (action === "bulk_rename") {
    const prefix = window.prompt(`Text to add before each of the ${files.length} selected file names:`, "")?.trim();
    if (prefix) {
      if (/[\\/\0]/.test(prefix)) showActionToast("Enter text only; folders are not allowed in file names.", "error");
      else {
        for (const file of files) {
          const currentFilename = file.path.split("/").pop() || file.display_name;
          const dotIndex = currentFilename.lastIndexOf(".");
          const extensionSuffix = dotIndex > 0 ? currentFilename.slice(dotIndex) : "";
          const currentBaseName = extensionSuffix ? currentFilename.slice(0, -extensionSuffix.length) : currentFilename;
          await renameMedia(file, `${prefix} ${currentBaseName}`);
        }
      }
    }
  }
  else if (files.length === 1 && action === "replace") {
    const input = $("#replaceFileInput"); input.dataset.fileId = files[0].file_id; input.value = ""; input.click();
  }
  state.selectedFileIds.clear(); state.selectMode = false; updateSelectionUi(); render(true);
}

let lastAnimatedViewKey = "";
const GALLERY_SEARCH_PLACEHOLDER = "File name or folder path · photo / video / PDF / HTML / CSV";
const WORK_SEARCH_PLACEHOLDER = "Search tasks · title, tag, pending, in progress, completed, notes…";
let savedGalleryQuery = $("#query").value;
let savedWorkQuery = "";
if (state.activeTab === "work") {
  $("#query").value = "";
  $("#query").placeholder = WORK_SEARCH_PLACEHOLDER;
}

const tabSyncing = {
  gallery: false,
  likes: false,
  work: false,
  hidden: false,
  recycleBin: false,
};
const SYNC_LABELS = {
  gallery: "Sync gallery with Telegram",
  likes: "Sync likes with Telegram",
  work: "Sync Work tasks with Telegram",
  hidden: "Sync hidden files with Telegram",
  recycleBin: "Refresh recycle bin",
};

function updateSyncButtonUi() {
  const btn = $("#sync");
  const icon = $("#syncIcon");
  if (!btn) return;
  const tab = state.activeTab || "gallery";
  const busy = Boolean(tabSyncing[tab]);
  btn.disabled = busy;
  btn.classList.toggle("is-syncing", busy);
  const label = SYNC_LABELS[tab] || SYNC_LABELS.gallery;
  btn.title = busy ? `${label} (in progress)` : label;
  btn.setAttribute("aria-label", label);
  if (icon) {
    const wanted = busy ? "/general/mr-bean-sync-v2.gif" : "/general/sync-icon.png";
    if (icon.dataset.syncRole !== wanted) {
      icon.dataset.syncRole = wanted;
      icon.src = wanted;
    }
  }
}

function setTabSyncing(tab, busy) {
  tabSyncing[tab] = Boolean(busy);
  updateSyncButtonUi();
}

function setActiveTab(nextTab) {
  const prevTab = state.activeTab;
  if (prevTab === "work" && nextTab !== "work") {
    savedWorkQuery = $("#query").value;
    $("#query").value = savedGalleryQuery;
    $("#query").placeholder = GALLERY_SEARCH_PLACEHOLDER;
  } else if (prevTab !== "work" && nextTab === "work") {
    savedGalleryQuery = $("#query").value;
    $("#query").value = savedWorkQuery;
    $("#query").placeholder = WORK_SEARCH_PLACEHOLDER;
  }
  state.activeTab = nextTab;
  persistActiveTab(nextTab);
  updateSyncButtonUi();
}

function render(reset = false, preserveCount = false, quiet = false) {
  const onWork = state.activeTab === "work";
  $("#workPanel").classList.toggle("hidden", !onWork);
  $("#grid").classList.toggle("hidden", onWork);
  $("#openWork").classList.toggle("active", onWork);
  $("#openWork").setAttribute("aria-selected", String(onWork));
  $("#query").placeholder = onWork ? WORK_SEARCH_PLACEHOLDER : GALLERY_SEARCH_PLACEHOLDER;
  updateSyncButtonUi();

  if (onWork) {
    if (quiet) return;
    $("#galleryDate").parentElement.classList.remove("hidden");
    $("#folderPanel").classList.add("hidden");
    $("#recycleBinPanel").classList.add("hidden");
    $("#sentinel").classList.add("hidden");
    $("#galleryTab").classList.remove("active");
    $("#galleryTab").setAttribute("aria-selected", "false");
    $("#likesTab").classList.remove("active");
    $("#likesTab").setAttribute("aria-selected", "false");
    state.selectedFileIds.clear();
    state.selectMode = false;
    updateSelectionUi();
    if (!quiet) $("#likesCount").textContent = String(state.files.filter((file) => state.likedFileIds.has(file.file_id)).length);
    $("#settingsHiddenCount").textContent = String(state.hiddenFiles.length);
    work.render(reset);
    return;
  }

  if (reset) state.rendered = 0;
  if (!quiet || !cachedMatches) cachedMatches = filteredFiles();
  const matches = cachedMatches;
  if (state.selectedFileIds.size) {
    const matchingIds = new Set(matches.map((file) => file.file_id));
    for (const id of state.selectedFileIds) if (!matchingIds.has(id)) state.selectedFileIds.delete(id);
  }
  $("#galleryDate").parentElement.classList.toggle("hidden", state.activeTab !== "gallery" || Boolean(state.currentFolderId) || Boolean($("#query").value.trim()));
  const grid = $("#grid");
  $("#recycleBinPanel").classList.toggle("hidden", state.activeTab !== "recycleBin");
  const columns = Math.max(1, getComputedStyle(grid).gridTemplateColumns.split(" ").length);
  const measuredCard = grid.querySelector(".card");
  const rowHeight = (measuredCard?.getBoundingClientRect().height || 340) + (Number.parseFloat(getComputedStyle(grid).rowGap) || 0);
  const gridTop = grid.getBoundingClientRect().top + window.scrollY;
  if (reset && window.scrollY > gridTop) window.scrollTo(0, gridTop);
  const overscanRows = matchMedia("(max-width: 760px)").matches ? 1 : VIRTUAL_OVERSCAN_ROWS;
  const firstVisibleRow = reset ? 0 : Math.max(0, Math.floor((window.scrollY - gridTop) / rowHeight) - overscanRows);
  const visibleRows = Math.ceil(window.innerHeight / rowHeight) + overscanRows * 2;
  const start = Math.min(matches.length, firstVisibleRow * columns);
  const end = Math.min(matches.length, start + visibleRows * columns);
  const windowKey = `${state.activeTab}:${state.currentFolderId || "home"}:${$("#query").value}:${start}:${end}:${matches.length}`;
  if (quiet && virtualWindowKey === windowKey) return;
  virtualWindowKey = windowKey;
  const desired = matches.slice(start, end).map((file) => {
    let card = state.cards.get(file.file_id);
    if (card && card.dataset.assetVersion !== assetVersion(file)) {
      const old = card.querySelector(".thumb");
      thumbObserver.unobserve(old);
      if (old instanceof HTMLVideoElement) old.pause();
      if (old.dataset.previewUrl) {
        URL.revokeObjectURL(old.dataset.previewUrl);
        state.urls.delete(old.dataset.previewUrl);
      }
      card = null;
    }
    if (!card) {
      card = makeCard(file);
      state.cards.set(file.file_id, card);
    }
    const date = card.querySelector(".date");
    date.dateTime = uploadedDate(file.uploaded_at, file.file_date);
    date.textContent = file.uploaded_at ? `Uploaded ${date.dateTime}` : date.dateTime;
    const like = card.querySelector(".like-toggle");
    const liked = state.likedFileIds.has(file.file_id);
    card.classList.toggle("selected", state.selectedFileIds.has(file.file_id));
    like.setAttribute("aria-pressed", String(liked));
    like.setAttribute("aria-label", liked ? "Remove from likes" : "Add to likes");
    like.textContent = liked ? "♥" : "♡";
    const preview = card.querySelector(".thumb");
    if (state.previewsVisible && preview.dataset.previewReady !== "true" && preview.dataset.previewDisabled !== "true" && !preview.classList.contains("thumb-missing") && hasCardPreview(file) && preview.dataset.previewLoading !== "true") thumbObserver.observe(preview);
    return card;
  });
  const topSpacer = document.createElement("div");
  topSpacer.className = "virtual-spacer";
  topSpacer.style.height = `${Math.floor(start / columns) * rowHeight}px`;
  const bottomSpacer = document.createElement("div");
  bottomSpacer.className = "virtual-spacer";
  bottomSpacer.style.height = `${Math.max(0, Math.ceil(matches.length / columns) - Math.ceil(end / columns)) * rowHeight}px`;
  if (matches.length === 0) {
    for (const card of state.cards.values()) {
      const media = card.querySelector(".thumb");
      thumbObserver.unobserve(media);
      if (media instanceof HTMLVideoElement) media.pause();
      const url = media.dataset.previewUrl;
      if (url) { URL.revokeObjectURL(url); state.urls.delete(url); }
    }
    state.cards.clear();
    let empty = grid.querySelector(".empty");
    if (!empty) {
      empty = document.createElement("div");
      empty.className = "empty";
      empty.textContent = state.activeTab === "likes"
        ? "No liked files yet. Tap ♡ on a card to save it here."
        : state.activeTab === "hidden" ? "No hidden files yet. Use a card’s ⋮ menu to hide media."
          : state.activeTab === "recycleBin" ? "Recycle bin is empty."
          : "No saved previews yet. Click Sync latest + history to import the manifests.";
      grid.replaceChildren(empty);
    }
  } else {
    grid.replaceChildren(topSpacer, ...desired, bottomSpacer);
    const viewKey = `${state.activeTab}:${state.currentFolderId || "home"}:${$("#query").value.trim()}:${$("#galleryDate").value}`;
    if (!quiet && desired.length && (reset || viewKey !== lastAnimatedViewKey)) {
      lastAnimatedViewKey = viewKey;
      animateCardsEnter(desired);
    }
    const visibleIds = new Set(matches.slice(start, end).map((file) => file.file_id));
    for (const [id, card] of state.cards) if (!visibleIds.has(id)) {
      const media = card.querySelector(".thumb");
      thumbObserver.unobserve(media);
      if (media instanceof HTMLVideoElement) media.pause();
      const url = media.dataset.previewUrl;
      if (url) { URL.revokeObjectURL(url); state.urls.delete(url); }
      state.cards.delete(id);
    }
  }
  state.rendered = matches.length;
  $("#sentinel").classList.add("hidden");
  $("#galleryTab").classList.toggle("active", state.activeTab === "gallery");
  $("#likesTab").classList.toggle("active", state.activeTab === "likes");
  $("#galleryTab").setAttribute("aria-selected", String(state.activeTab === "gallery"));
  $("#likesTab").setAttribute("aria-selected", String(state.activeTab === "likes"));
  // Scroll-driven virtual renders run every animation frame. Keep this full
  // catalog scan out of that hot path; normal renders refresh the count after
  // file or Likes state changes.
  if (!quiet) $("#likesCount").textContent = String(state.files.filter((file) => state.likedFileIds.has(file.file_id)).length);
  $("#settingsHiddenCount").textContent = String(state.hiddenFiles.length);
  if (!quiet) renderFolders();
  updateSelectionUi();
  if (!quiet && !(state.activeTab === "gallery" && state.working)) say(state.activeTab === "likes"
    ? `${matches.length.toLocaleString()} liked files · ${likesStatus}.`
    : state.activeTab === "hidden" ? `${matches.length.toLocaleString()} hidden files · saved in your Telegram Hidden channel.`
    : state.activeTab === "recycleBin" ? `${matches.length.toLocaleString()} deleted files · saved in your Telegram Delete channel.`
    : `${matches.length.toLocaleString()} files saved locally · checks for new JSON every 5 minutes while this page stays open.`);
}

async function syncHistory() {
  if (!state.client || state.working) return;
  const previousFileIds = new Set(state.files.map((file) => file.file_id));
  const hadCompletedHistory = state.historyComplete;
  const sayGallery = (text) => { if (state.activeTab === "gallery") say(text); };
  state.working = true;
  setTabSyncing("gallery", true);
  try {
    let latestImported = 0;
    sayGallery("Syncing folder channels and Likes…");
    try { await syncFoldersChannel(); }
    catch (error) { console.warn("Folder-channel manual sync failed", error); }
    const likesOk = await syncLikes();
    await syncCardPreviews(true);
    sayGallery("Checking recent JSON manifests…");
    const recentMessages = Array.from(await state.client.getMessages(state.jsonPeer, { limit: 60 }));
    latestImported = await processJsonMessages(recentMessages.slice().reverse());
    await loadLocalFiles();
    if (recentMessages.length) {
      const newestId = Math.max(...recentMessages.map((message) => Number(message.id)));
      await setMeta("liveCursor", Math.max(Number(await getMeta("liveCursor") || 0), newestId));
    }

    let cursor = Number(await getMeta("historyCursor") || 0), scanned = Number(await getMeta("historyScanned") || 0), imported = Number(await getMeta("historyImported") || 0);
    const historyComplete = await getMeta("historyComplete");
    while (!historyComplete) {
      const messages = Array.from(await state.client.getMessages(state.jsonPeer, { limit: HISTORY_PAGE, offsetId: cursor }));
      if (!messages.length) { await setMeta("historyComplete", true); break; }
      const nextCursor = Math.min(...messages.map((message) => Number(message.id)));
      scanned += messages.length;
      try { imported += await processJsonMessages(messages); }
      catch (error) { console.warn(`Manifest page failed and will retry`, error); throw error; }
      cursor = nextCursor; await setMeta("historyCursor", cursor); await setMeta("historyScanned", scanned); await setMeta("historyImported", imported);
      sayGallery(`Reading JSON chat…\n${scanned.toLocaleString()} messages scanned · ${imported.toLocaleString()} manifests parsed`);
      if (scanned <= HISTORY_PAGE || scanned % (HISTORY_PAGE * 10) < messages.length) await loadLocalFiles();
      if (messages.length < HISTORY_PAGE) { await setMeta("historyComplete", true); break; }
      await new Promise((resolve) => setTimeout(resolve, 180));
    }
    state.historyComplete = Boolean(await getMeta("historyComplete"));
    await loadLocalFiles();
    await refreshUploadDates();
    await repairHomeIndex();
    if (hadCompletedHistory) showNewItemsSuggestion(previousFileIds);
    sayGallery(`Sync complete · folder channels and JSON checked · ${likesOk ? "Likes synced" : "Likes sync pending"} · ${latestImported.toLocaleString()} recent manifests updated · ${scanned.toLocaleString()} history messages scanned · ${imported.toLocaleString()} older manifests parsed · saved in this browser.`);
  } catch (error) { await loadLocalFiles(); sayGallery(`Sync paused: ${error.message}\nTap Sync to resume.`); }
  finally {
    state.working = false;
    setTabSyncing("gallery", false);
    scrollObserver.unobserve($("#sentinel")); scrollObserver.observe($("#sentinel"));
  }
}

function jsonStatusName(name) {
  const chars = Array.from(name);
  const limit = matchMedia("(max-width: 760px)").matches ? 24 : 48;
  // Keep the end of the file ID and the .json extension visible.
  return chars.length <= limit ? name : chars.slice(0, limit - 10).join("") + "…" + chars.slice(-9).join("");
}

async function pollNewJson() {
  if (!state.client || !state.jsonPeer || state.working) return;
  const previousFileIds = new Set(state.files.map((file) => file.file_id));
  const canSuggest = state.historyComplete;
  try {
    let importedRecent = await syncFoldersChannel();
    // Recheck recent messages so upgrades can backfill manifests already seen by an older app version.
    const recentMessages = Array.from(await state.client.getMessages(state.jsonPeer, { limit: 60 }));
    for (const message of recentMessages.reverse()) {
      if (messageName(message).toLowerCase().endsWith(".json") && await processJsonMessage(message)) importedRecent = true;
    }
    if (importedRecent) await loadLocalFiles();
    if (state.historyComplete) await refreshUploadDates();

    let cursor = Number(await getMeta("liveCursor") || 0);
    if (!cursor) {
      const newest = Array.from(await state.client.getMessages(state.jsonPeer, { limit: 1 }))[0];
      cursor = Number(newest?.id || 0); await setMeta("liveCursor", cursor);
      if (importedRecent && canSuggest) showNewItemsSuggestion(previousFileIds);
      return;
    }
    const messages = Array.from(await state.client.getMessages(state.jsonPeer, { minId: cursor, limit: 60, reverse: true }));
    for (const message of messages) if (await processJsonMessage(message)) {
        importedRecent = true;
        cursor = Math.max(cursor, Number(message.id));
        await setMeta("liveCursor", cursor);
        await loadLocalFiles();
        say(`New JSON manifest parsed · ${jsonStatusName(messageName(message))} · saved in this browser.`);
      }
    if (messages.length) await setMeta("liveCursor", Math.max(cursor, ...messages.map((message) => Number(message.id))));
    if (importedRecent) {
      await loadLocalFiles();
      await refreshUploadDates();
      if (canSuggest) showNewItemsSuggestion(previousFileIds);
    }
  } catch (error) { console.warn("Live JSON check failed", error); }
}

async function syncHidden(full = false) {
  const { client, hiddenPeer, jsonPeer } = state;
  if (!client || !hiddenPeer || !jsonPeer) return false;
  const cursors = { ...(await getMeta("hiddenCursors") || {}) };
  let imported = false;
  for (const [peer, source, caption] of [[hiddenPeer, "hidden", "BeanHidden"], [jsonPeer, "json", "BeanUnhidden"]]) {
    const key = `${source}:${peerId(peer)}:${caption}`;
    const minId = full ? 0 : Number(cursors[key] || 0);
    let newest = minId;
    let offsetId = 0;
    while (true) {
      const messages = Array.from(await client.getMessages(peer, { search: caption, limit: 100, minId, offsetId }));
      if (client !== state.client) return imported;
      const matches = messages.filter(message => message.message === caption && Number(message.id) > minId);
      if (await processJsonMessages(matches, source, peer)) imported = true;
      for (const message of matches) newest = Math.max(newest, Number(message.id));
      if (messages.length < 100) break;
      const next = Math.min(...messages.map(message => Number(message.id)));
      if (!next || next <= minId || next === offsetId) break;
      offsetId = next;
    }
    if (newest > Number(cursors[key] || 0)) {
      cursors[key] = newest;
      await setMeta("hiddenCursors", cursors);
    }
  }
  return imported;
}

async function syncFoldersChannel() {
  if (!state.client || !state.foldersPeer) return false;
  let imported = false;
  const messages = Array.from(await state.client.getMessages(state.foldersPeer, { limit: 100 }));
  for (const message of messages.reverse()) {
    if (messageName(message).toLowerCase() === "folders.json" && await processJsonMessage(message, "metadata", state.foldersPeer)) imported = true;
  }
  if (await syncHidden().catch(error => { console.warn("Hidden refresh failed", error); return false; })) imported = true;
  await ensureRootChannels();
  const rootCursors = await getMeta("rootHistoryCursors") || {};
  const rootLiveCursors = await getMeta("rootLiveCursors") || {};
  for (const root of state.folders.filter((folder) => !folder.parentId)) {
    const peer = await ensureRootChannel(root);
    const recent = Array.from(await state.client.getMessages(peer, { limit: 60 }));
    for (const message of recent.reverse()) {
      if (messageName(message).toLowerCase().endsWith(".json") && await processJsonMessage(message, "folder", peer)) imported = true;
    }
    let liveCursor = Number(rootLiveCursors[root.id] || 0);
    if (!liveCursor) liveCursor = Math.max(0, ...recent.map((message) => Number(message.id)));
    else {
      const newMessages = Array.from(await state.client.getMessages(peer, { minId: liveCursor, limit: 100, reverse: true }));
      for (const message of newMessages) {
        if (messageName(message).toLowerCase().endsWith(".json") && await processJsonMessage(message, "folder", peer)) imported = true;
      }
      if (newMessages.length) liveCursor = Math.max(liveCursor, ...newMessages.map((message) => Number(message.id)));
    }
    rootLiveCursors[root.id] = liveCursor;
    await setMeta("rootLiveCursors", rootLiveCursors);
    let cursor = Number(rootCursors[root.id] || 0);
    let keepScanning = true;
    while (keepScanning) {
      const batch = Array.from(await state.client.getMessages(peer, { limit: HISTORY_PAGE, offsetId: cursor }));
      if (!batch.length) { rootCursors[root.id] = cursor; break; }
      const nextCursor = Math.min(...batch.map((message) => Number(message.id)));
      for (const message of batch) {
        if (messageName(message).toLowerCase().endsWith(".json") && await processJsonMessage(message, "folder", peer)) imported = true;
      }
      cursor = nextCursor;
      rootCursors[root.id] = cursor;
      await setMeta("rootHistoryCursors", rootCursors);
      keepScanning = batch.length === HISTORY_PAGE;
    }
  }
  await loadLocalFiles();
  for (const file of state.files) {
    const destination = state.folderAssignments[file.file_id];
    if (!destination || !state.hiddenFromHome.has(file.file_id) || state.likedFileIds.has(file.file_id)) continue;
    const root = rootFolderFor(destination);
    const targetPeer = root && state.rootFolderPeers[root.id];
    if (!targetPeer) continue;
    if (file.visibility?.hidden === false || file.parts.some(part => part.returned_from_likes)) continue;
    const hasJsonSource = [...(file.parts || []), ...(file.assets || [])]
      .some((entry) => !entry.manifest_chat_id || entry.manifest_chat_id === peerId(state.jsonPeer));
    if (hasJsonSource) {
      try {
        const moved = await relocateFileManifests(file, targetPeer);
        if (!moved) console.warn("Skipped stale folder migration; no source manifest is available", file.path);
      } catch (error) { console.warn("Could not migrate this folder manifest yet", file.path, error); }
    }
  }
  await loadLocalFiles();
  return imported;
}

function fetchOriginal(file, report = say) {
  const activeDownload = originalDownloads.get(file.file_id);
  if (activeDownload) return activeDownload;

  const download = fetchOriginalOnce(file, report).finally(() => {
    if (originalDownloads.get(file.file_id) === download) originalDownloads.delete(file.file_id);
  });
  originalDownloads.set(file.file_id, download);
  return download;
}

async function fetchOriginalOnce(file, report) {
  const cached = await dbRequest("originals", "readonly", "get", file.file_id);
  if (cached?.expires_at > Date.now()) {
    cached.expires_at = Date.now() + ORIGINAL_CACHE_MS;
    await dbRequest("originals", "readwrite", "put", cached);
    return cached.blob;
  }
  if (cached) await dbRequest("originals", "readwrite", "delete", file.file_id);
  const chunks = [];
  await readOriginalParts(file, chunk => chunks.push(chunk), report, true);
  const blob = new Blob(chunks, { type: mimeFor(file.extension) });
  try {
    await dbRequest("originals", "readwrite", "put", { file_id: file.file_id, blob, expires_at: Date.now() + ORIGINAL_CACHE_MS });
  } catch (error) { console.warn("Could not cache this original in browser storage", error); }
  return blob;
}

async function readOriginalParts(file, write, report, preview = false) {
  const sourcePeer = file._peer || state.binPeer;
  const parts = latestFileBatch(file)?.parts;
  if (!parts?.length) throw new Error("No original-file parts were found in the saved manifests.");
  parts.sort((a, b) => a.part_number - b.part_number);
  if (parts.some((part, i) => part.part_number !== i + 1 || part.total_parts !== parts.length)) {
    throw new Error("Missing or duplicate original-file parts in the manifest.");
  }
  const total = Number(file.original_size);
  if (preview && total > PREVIEW_LIMIT) throw new Error("Use Download original for large files.");
  let completed = 0;
  for (const part of parts) {
    let previous = -1;
    const progress = downloaded => {
      const bytes = Math.min(part.size_bytes, Number(downloaded));
      const percent = Math.min(100, Math.floor((completed + bytes) / total * 100));
      if (percent === previous) return;
      previous = percent;
      report(`Downloading ${file.display_name}: ${percent}% · part ${part.part_number} of ${parts.length}`);
    };
    progress(0);
    const { blob } = await fetchTelegramMedia(sourcePeer, part.telegram_message_id, progress);
    if ((part.size_bytes && blob.size !== part.size_bytes) || completed + blob.size > total) throw new Error(`Size mismatch in part ${part.part_number}.`);
    if (part.sha256 && await digest(blob) !== part.sha256.toLowerCase()) throw new Error(`Checksum mismatch in part ${part.part_number}.`);
    await write(blob);
    completed += blob.size;
  }
  if (completed !== total) throw new Error("Assembled file size does not match the manifest.");
}

let viewerRequest = 0;
function resetFileViewer() {
  const summary = $("#fileSummary");
  const url = summary.querySelector("img")?.dataset.previewUrl;
  if (url) { URL.revokeObjectURL(url); state.urls.delete(url); }
  summary.replaceChildren();
  summary.classList.add("hidden");
  $("#fullDocument").replaceChildren();
  $("#fullDocument").classList.add("hidden");
  const audio = $("#fullAudio");
  audio.pause();
  audio.removeAttribute("src");
  audio.load();
  audio.classList.add("hidden");
}

function showSummary(file) {
  const container = $("#fileSummary");
  const image = new Image();
  image.alt = "File preview";
  const info = fileCard(file, "div");
  container.replaceChildren(info);
  container.classList.remove("hidden");
  if (file.assets?.length) {
    container.prepend(image);
    loadPreview(image, file).then(() => {
      if (image.dataset.previewReady === "true") info.classList.add("hidden");
      else image.remove();
    });
  }
}

function showTelegramLink(file) {
  const channel = normId(peerId(file._peer || state.binPeer));
  if (!/^[1-9]\d*$/.test(channel)) return;
  const parts = latestFileBatch(file)?.parts.filter(part =>
    Number.isSafeInteger(part.telegram_message_id) && part.telegram_message_id > 0
  ).sort((a, b) => a.part_number - b.part_number);
  if (!parts?.length) return;

  const picker = $("#telegramPart");
  const link = $("#viewTelegram");
  for (const part of parts) {
    picker.add(new Option(`Part ${part.part_number} of ${part.total_parts}`, part.telegram_message_id));
  }
  picker.classList.toggle("hidden", parts.length === 1 && parts[0].total_parts <= 1);
  picker.onchange = () => { link.href = `https://t.me/c/${channel}/${picker.value}`; };
  picker.onchange();
  $("#telegramActions").classList.remove("hidden");
}

async function previewExtension(blob) {
  // Some Telegram backups report application/octet-stream for every asset.
  const bytes = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
  const header = String.fromCharCode(...bytes);
  if (header.startsWith("GIF8")) return "gif";
  if (header.startsWith("\xff\xd8")) return "jpg";
  if (header.startsWith("\x89PNG")) return "png";
  if (header.slice(8, 12) === "WEBP") return "webp";
  if (header.slice(8, 12) === "avif") return "avif";
  if (header.slice(4, 8) === "ftyp") return "mp4";
  if (header.startsWith("\x1a\x45\xdf\xa3")) return "webm";
  return ({ "image/svg+xml": "svg", "image/avif": "avif", "video/mp4": "mp4",
    "video/webm": "webm", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" })[blob.type] || "bin";
}

async function editCardPreview(file, blob, action, request, setPreview) {
  const ext = await previewExtension(blob);
  const video = ext !== "gif" && (blob.type.startsWith("video/") || ["mp4", "webm"].includes(ext));
  if (ext === "gif" && blob.type !== "image/gif") blob = blob.slice(0, blob.size, "image/gif");
  const source = video ? document.createElement("video") : new Image();
  const url = URL.createObjectURL(blob);
  try {
    if (video) {
      source.muted = true;
      source.playsInline = true;
      source.preload = "auto";
    }
    await new Promise((resolve, reject) => {
      source.onerror = () => reject(new Error("Browser could not decode this preview."));
      source[video ? "onloadeddata" : "onload"] = resolve;
      source.src = url;
    });
    if (request !== viewerRequest) return;
    const dialog = openMediaEditor(source, file, blob, action, downloadBlob, setPreview);
    await new Promise(resolve => dialog.addEventListener("close", resolve, { once: true }));
  } finally {
    source.removeAttribute("src");
    if (video) source.load();
    URL.revokeObjectURL(url);
  }
}

function showPreviewDownloads(file, request, container = $("#previewDownloads")) {
  const inMenu = container.classList.contains("menu-previews");
  const still = previewAsset(file);
  const video = isVideoFile(file);
  const clip = video && previewAsset(file, true);
  const hasClip = clip?.kind === "preview";
  const stem = file.display_name.replace(/\.[^.]+$/, "");
  const key = file.file_id;
  const savedActions = document.createElement("span");
  savedActions.dataset.savedActions = "";
  savedActions.style.display = "contents";
  async function setPreview(blob) {
    if (request !== viewerRequest) return;
    const session = previewSync;
    await session.save(key, blob);
    if (session !== previewSync) return;
    showActionToast(blob ? "Preview saved · syncing to Telegram…" : "Default restored · syncing to Telegram…");
    syncCardPreviews(true);
  }
  function refreshSavedActions() {
    savedActions.replaceChildren();
    if (!cardPreviews.has(key)) return;
    const download = document.createElement("button");
    download.textContent = "Download saved preview";
    download.onclick = async () => {
      try {
        const blob = await previewSync.blob(key);
        downloadBlob({ display_name: `${stem}-saved.${await previewExtension(blob)}` }, blob);
      } catch { showActionToast("Saved preview unavailable", "error"); }
    };
    const reset = document.createElement("button");
    reset.className = "secondary";
    reset.textContent = "Reset preview";
    reset.onclick = () => setPreview(null).catch(error => showActionToast(error.message, "error"));
    savedActions.append(download, reset);
  }
  function add(label, asset, { suffix = "preview", gif = false, edit = "" } = {}) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "secondary";
    button.textContent = label;
    button.onclick = async () => {
      button.disabled = true;
      button.textContent = "Preparing…";
      if (inMenu) showActionToast(`Preparing ${file.display_name.slice(0, 32)}…`);
      try {
        let blob = asset ? await previewBlob(file, asset) : await fetchOriginal(file);
        if (request !== viewerRequest) return;
        if (edit) {
          const original = edit === "rotate" || edit === "crop";
          await editCardPreview(file, blob, edit, request, original ? undefined : setPreview);
          return;
        }
        let ext = await previewExtension(blob);
        if (gif && ext !== "gif") {
          const { previewGif } = await import("./preview-gif.js");
          blob = await previewGif(blob, (frame, total) => {
            button.textContent = `GIF ${frame + 1}/${total}`;
            if (inMenu && request === viewerRequest) showActionToast(button.textContent);
            return request === viewerRequest;
          });
          ext = "gif";
        }
        if (!blob || request !== viewerRequest) return;
        downloadBlob({ display_name: `${stem}-${suffix}.${ext}` }, blob);
        if (inMenu) showActionToast("Download started");
      } catch (error) {
        if (request === viewerRequest) showActionToast(`${label} failed: ${error.message}`, "error");
      } finally {
        button.disabled = false;
        button.textContent = label;
      }
    };
    if (inMenu && edit) button.dataset.edit = edit;
    container.append(button);
  }
  if (inMenu && (video || photoExtensions.has(file.extension)) && file.original_size <= PREVIEW_LIMIT) {
    add("Rotate", null, { edit: "rotate" });
    add("Crop", null, { edit: "crop" });
  }
  if (hasClip) add("Download preview", clip);
  if (still && hasClip) add("Download thumbnail", still, { suffix: "thumbnail" });
  else if (still) add("Download preview", still);
  if (hasClip || ((video || file.extension === "gif") && file.original_size <= PREVIEW_LIMIT)) {
    add("Download GIF", hasClip ? clip : null, { gif: true });
    add("Edit GIF", hasClip ? clip : null, { edit: "GIF" });
  }
  if (still || hasClip || ((video || photoExtensions.has(file.extension)) && file.original_size <= PREVIEW_LIMIT)) {
    add("Edit thumbnail", still || (hasClip ? clip : null), { edit: "thumbnail" });
  }
  savedActions.addEventListener("previewchange", refreshSavedActions);
  refreshSavedActions();
  if (container.childElementCount || savedActions.childElementCount) container.append(savedActions);
  if (inMenu) {
    container.prepend(...container.querySelectorAll("[data-edit]"));
    for (const button of container.querySelectorAll("button")) button.setAttribute("role", "menuitem");
    container.addEventListener("click", event => {
      if (!event.target.closest("button")) return;
      request = ++viewerRequest;
      closeMediaMenu();
    }, { capture: true });
  }
}

function resetViewers() {
  document.querySelector("dialog.media-editor")?.close();
  $("#photoDetails").replaceChildren();
  $("#previewDownloads").replaceChildren();
  $("#shareModal").onclick = null;
  delete $("#modal").dataset.fileId;
  $("#saveLargeFile").classList.add("hidden");
  $("#saveLargeFile").onclick = null;
  $("#telegramActions").classList.add("hidden");
  $("#viewTelegram").removeAttribute("href");
  $("#telegramPart").replaceChildren();
  $("#telegramPart").onchange = null;
  $("#googleEditor").replaceChildren();
  $("#googleEditor").classList.add("hidden");
  resetFileViewer();
  $("#fullCsv").replaceChildren();
  $("#fullCsv").classList.add("hidden");
  return ++viewerRequest;
}

async function openOriginal(file, view = null) {
  const request = resetViewers();
  closeModal($("#fileInfoDialog"), undefined, { immediate: true });
  $("#modal").dataset.fileId = file.file_id;
  $("#shareModal").onclick = () => shareMedia(file);
  $("#fileInfoModal").onclick = () => {
    const rows = $("#fileInfoRows");
    rows.replaceChildren();
    const info = [["Name", file.display_name], ["Type", (file.extension || "Unknown").toUpperCase()], ["Size", formatSize(file.original_size)], ["Path", file.path], ["Modified", file.mtime_ns ? new Date(Number(file.mtime_ns) / 1e6).toLocaleString() : "Not available"], ["Uploaded", file.uploaded_at ? new Date(Number(file.uploaded_at)).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : "Not available"]];
    for (const [label, value] of info) {
      const term = document.createElement("dt"), detail = document.createElement("dd");
      term.textContent = label; detail.textContent = value || "Not available"; rows.append(term, detail);
    }
    openModal($("#fileInfoDialog"));
  };
  showPreviewDownloads(file, request);
  const photo = photoExtensions.has(file.extension);
  function restoreModalScroll() {
    if (!view || request !== viewerRequest) return;
    $("#modal .modalbox").scrollTop = view.modalTop;
    $("#fullPdf").scrollTop = view.pdfTop;
  }
  resetPdfViewer();
  const video = $("#fullVideo");
  video.pause();
  video.removeAttribute("src");
  video.load();
  $("#modalTitle").textContent = file.display_name;
  showTelegramLink(file);
  $("#modalStatus").textContent = "Fetching original from Telegram…";
  $("#modalWaiting").classList.remove("hidden");
  $("#fullImage").classList.add("hidden"); video.classList.add("hidden"); $("#fullPdf").classList.add("hidden"); $("#fullHtml").classList.add("hidden"); $("#fullHtml").srcdoc = ""; $("#downloadOriginal").classList.add("hidden"); openModal($("#modal"), { onBack: () => $("#closeModal").click() });
  try {
    if (file.original_size > PREVIEW_LIMIT) {
      $("#modalWaiting").classList.add("hidden");
      $("#modalStatus").textContent = file.path + " · " + formatSize(file.original_size) + " · Download to open the full file";
      if (photo) setupPhotoDetails($("#photoDetails"), file, null);
      const save = $("#saveLargeFile");
      save.disabled = false;
      save.onclick = () => downloadFullHd(file, save, request);
      save.classList.remove("hidden");
      showSummary(file);
      restoreModalScroll();
      return;
    }
    let blob = await fetchOriginal(file);
    if (file.extension === "ts" && await isTransport(blob)) blob = blob.slice(0, blob.size, "video/mp2t");
    if (request !== viewerRequest) return;
    const url = setModalUrl(blob);
    $("#modalWaiting").classList.add("hidden");
    const details = `${file.path} · ${formatSize(blob.size)}`;
    $("#modalStatus").textContent = `${details} · cached for 7 days`;
    const setPhotoSize = photo || blob.type.startsWith("image/")
      ? setupPhotoDetails($("#photoDetails"), file, blob) : null;
    function enableEditing(source) {
      if (request !== viewerRequest) return;
      const toolbar = $("#previewDownloads");
      for (const [action, label] of [["crop", "Crop"], ["rotate", "Rotate"]]) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "edit-media";
        button.textContent = label;
        button.onclick = () => openMediaEditor(source, file, blob, action, downloadBlob);
        toolbar.prepend(button);
      }
    }
    function showMediaDimensions(width, height) {
      if (request !== viewerRequest || !width || !height) return;
      setPhotoSize?.(width, height);
      let a = width, b = height;
      while (b) [a, b] = [b, a % b];
      const longSide = Math.max(width, height);
      const shortSide = Math.min(width, height);
      let ratio = `${width / a}:${height / a}`;
      if (longSide / a > 21) {
        const scale = Number((longSide / shortSide).toFixed(2));
        ratio = width > height ? `≈ ${scale}:1` : `≈ 1:${scale}`;
      }
      $("#modalStatus").textContent = `${details} · Aspect ratio ${ratio} · Dimensions ${width} × ${height} px · cached for 7 days`;
      restoreModalScroll();
    }
    const link = $("#downloadOriginal"); link.href = url; link.download = file.display_name; link.classList.remove("hidden");
    const destination = uploadDestination();
    const folderId = state.folderAssignments[file.file_id] || null;
    const label = folderId ? folderPath(folderId) : "Home / Bin";
    const target = destination && label && ["gallery", "likes"].includes(state.activeTab)
      ? { owner: destination.owner, folderId, label } : null;
    showGoogleEditor($("#googleEditor"), { file, blob, download: link, target, save: uploads.enqueue });
    if (Object.hasOwn(audioTypes, file.extension)) {
      showSummary(file);
      $("#fullAudio").src = url;
      $("#fullAudio").classList.remove("hidden");
      animateMediaReveal($("#fullAudio"));
    }
    else if (file.extension === "csv") { showCsv($("#fullCsv"), blob); animateMediaReveal($("#fullCsv")); }
    else if (file.extension === "svg") {
      const image = $("#fullImage");
      image.onload = () => showMediaDimensions(image.naturalWidth, image.naturalHeight);
      image.onerror = () => { if (request === viewerRequest) showSummary(file); };
      image.src = url;
      image.classList.remove("hidden");
      animateMediaReveal(image);
    }
    else if (blob.type.startsWith("image/")) {
      const image = $("#fullImage");
      image.onload = () => {
        showMediaDimensions(image.naturalWidth, image.naturalHeight);
        enableEditing(image);
      };
      image.onerror = () => {
        if (request !== viewerRequest) return;
        image.classList.add("hidden");
        showSummary(file);
      };
      image.src = url;
      image.classList.remove("hidden");
      animateMediaReveal(image);
    }
    else if (blob.type.startsWith("video/")) {
      video.onloadedmetadata = () => {
        showMediaDimensions(video.videoWidth, video.videoHeight);
        if (video.videoWidth && video.videoHeight) enableEditing(video);
      };
      video.onerror = () => { if (request === viewerRequest) showSummary(file); };
      video.src = url; video.classList.remove("hidden"); video.load(); animateMediaReveal(video); }
    else if (file.extension === "pdf" || blob.type === "application/pdf") {
      const pageCount = await showPdfViewer(blob);
      if (request !== viewerRequest) return;
      $("#modalStatus").textContent = `${file.path} · ${formatSize(blob.size)} · ${pageCount} pages · cached for 7 days`;
      animateMediaReveal($("#fullPdf"));
    }
    else if (["html", "htm", "xhtml"].includes(file.extension) || blob.type === "text/html") {
      const parsed = new DOMParser().parseFromString(await blob.text(), "text/html");
      if (request !== viewerRequest) return;
      const policy = document.createElement("meta");
      policy.httpEquiv = "Content-Security-Policy";
      policy.content = "default-src 'none'; img-src data: blob:; media-src data: blob:; style-src 'unsafe-inline' data:; font-src data:;";
      parsed.head.prepend(policy);
      const viewer = $("#fullHtml");
      viewer.srcdoc = `<!doctype html>${parsed.documentElement.outerHTML}`;
      viewer.classList.remove("hidden");
      animateMediaReveal(viewer);
      $("#modalStatus").textContent = `${file.path} · ${formatSize(blob.size)} · scripts and external requests blocked`;
    }
    else {
      const viewer = document.createElement("div");
      const readable = await showDocument(viewer, file, blob);
      if (request !== viewerRequest) return;
      if (readable) {
        $("#fullDocument").replaceChildren(viewer);
        $("#fullDocument").classList.remove("hidden");
        animateMediaReveal($("#fullDocument"));
      } else showSummary(file);
    }
    restoreModalScroll();
  } catch (error) {
    if (request !== viewerRequest) return;
    $("#modalWaiting").classList.add("hidden");
    if (photo && !$("#photoDetails").firstChild) setupPhotoDetails($("#photoDetails"), file, null);
    $("#modalStatus").textContent = file.path + " · " + error.message;
    showSummary(file);
  }
}

function shareMedia(file) {
  if (largeDownloads.has(file.file_id)) {
    showActionToast("This file is already downloading.");
    return;
  }
  return shareOriginal(file.display_name, async (report, isOpen) => {
    if (file.original_size <= PREVIEW_LIMIT) return fetchOriginal(file, report);
    // Large originals bypass the preview cache, just like browser downloads.
    const chunks = [];
    largeDownloads.add(file.file_id);
    try {
      await readOriginalParts(file, chunk => {
        if (!isOpen()) throw new DOMException("Share cancelled", "AbortError");
        chunks.push(chunk);
      }, report);
      return new Blob(chunks, { type: mimeFor(file.extension) });
    } finally {
      largeDownloads.delete(file.file_id);
    }
  }, original => {
    if (original) downloadBlob(file, original);
    else downloadFullHd(file, document.createElement("button"));
  });
}

function downloadBlob(file, blob) {
  const url = URL.createObjectURL(blob), link = document.createElement("a");
  link.href = url;
  link.download = file.display_name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

async function saveLargeOriginal(file, report) {
  if (!window.showSaveFilePicker || navigator.userActivation?.isActive === false) {
    // A browser download also works without a picker, including later files in a selection.
    const chunks = [];
    await readOriginalParts(file, chunk => chunks.push(chunk), report);
    downloadBlob(file, new Blob(chunks, { type: "application/octet-stream" }));
    report(`Sent ${file.display_name} to browser downloads.`);
    return;
  }
  const handle = await window.showSaveFilePicker({ suggestedName: file.display_name });
  const stream = await handle.createWritable();
  try {
    await readOriginalParts(file, chunk => stream.write(chunk), report);
    await stream.close();
  } catch (error) {
    await stream.abort().catch(() => {});
    throw error;
  }
  report(`Saved ${file.display_name} · ${formatSize(file.original_size)}`);
}

async function downloadFullHd(file, button, request) {
  const report = message => {
    say(message);
    if (request === viewerRequest) $("#modalStatus").textContent = message;
  };
  if (originalDownloads.has(file.file_id) || largeDownloads.has(file.file_id)) {
    report(`${file.display_name} is already downloading.`);
    return;
  }
  button.disabled = true;
  try {
    if (file.original_size > PREVIEW_LIMIT) {
      largeDownloads.add(file.file_id);
      await saveLargeOriginal(file, report);
    } else {
      downloadBlob(file, await fetchOriginal(file));
      report(`${file.display_name} downloaded · cached for 7 days.`);
    }
    return true;
  } catch (error) {
    report(error.name === "AbortError" ? "Download cancelled." : `Download failed: ${error.message}`);
  } finally {
    largeDownloads.delete(file.file_id);
    if (request === undefined || request === viewerRequest) button.disabled = false;
  }
}

async function copyText(value, successMessage) {
  try {
    await navigator.clipboard.writeText(value);
    say(successMessage);
  } catch (error) {
    say(`Copy failed: ${error.message}`);
  }
}

async function showChanges() {
  const changes = (await getMeta("changeLog") || []).sort((a, b) => Number(b.changed_at) - Number(a.changed_at));
  const list = $("#changesList");
  list.replaceChildren();
  if (!changes.length) {
    const empty = document.createElement("p");
    empty.className = "empty-change";
    empty.textContent = "No old/new file changes have been captured yet. Changes are recorded as new manifests are parsed.";
    list.append(empty);
  }
  for (const change of changes) {
    const card = document.createElement("article"); card.className = "change-card";
    const path = document.createElement("strong"); path.className = "change-path"; path.textContent = change.path;
    const date = document.createElement("time"); date.className = "change-date"; date.textContent = uploadedDate(change.changed_at, "");
    const details = document.createElement("div"); details.className = "change-details";
    for (const difference of change.differences) {
      const row = document.createElement("p");
      row.textContent = `${difference.field}: ${difference.old_value} → ${difference.new_value}`;
      details.append(row);
    }
    const actions = document.createElement("div"); actions.className = "change-actions";
    for (const side of ["old", "new"]) {
      const button = document.createElement("button"); button.className = "secondary"; button.dataset.copyChange = change.change_id; button.dataset.copySide = side;
      button.textContent = `Copy ${side} data`; actions.append(button);
    }
    card.append(path, date, details, actions); list.append(card);
  }
  openModal($("#changesModal"));
}

$("#loginForm").addEventListener("submit", async (event) => {
  event.preventDefault(); $("#loginError").textContent = ""; $("#connect").disabled = true;
  try {
    say("Connecting directly to Telegram…");
    const user = await connectTelegram($("#apiId").value, $("#apiHash").value, $("#phone").value);
    await activateTelegram(user);
  } catch (error) { $("#loginError").textContent = error.message; say("Telegram connection did not complete."); }
  finally { $("#connect").disabled = false; }
});
$("#sync").addEventListener("click", async () => {
  const targetTab = state.activeTab || "gallery";
  if (!state.client) {
    const ok = await retryTelegramConnection({ showProgress: true });
    if (!ok) return;
  }
  if (targetTab === "work") {
    void work.syncFromToolbar();
    return;
  }
  if (targetTab === "likes") {
    void syncLikes(true).then((ok) => {
      showActionToast(ok ? "Likes synced with Telegram." : "Likes sync incomplete. Retry when connected.", ok ? "success" : "error");
    });
    return;
  }
  if (targetTab === "hidden") {
    if (tabSyncing.hidden) return;
    setTabSyncing("hidden", true);
    void syncHidden()
      .then(loadLocalFiles)
      .then(() => showActionToast("Hidden files synced with Telegram."))
      .catch((error) => showActionToast("Hidden sync failed. " + error.message, "error"))
      .finally(() => setTabSyncing("hidden", false));
    return;
  }
  if (targetTab === "recycleBin") {
    if (tabSyncing.recycleBin) return;
    setTabSyncing("recycleBin", true);
    void Promise.resolve(loadRecycleBin())
      .finally(() => setTabSyncing("recycleBin", false));
    return;
  }
  void syncHistory();
});
const checkFrontendUpdate = bindFrontendUpdate({
  busy: () => state.working || state.backupActionInProgress || originalDownloads.size || largeDownloads.size ||
    (!$("#uploadPanel").hidden && $("#uploadPanel button").hidden),
  toast: showActionToast,
});

const downloadUploader = $("#downloadUploader");
downloadUploader.insertAdjacentHTML("afterbegin", uploaderIcon);
function showUploaderVersion(version) {
  if (!Number.isSafeInteger(version) || version < 1) return;
  const badge = downloadUploader.querySelector("[data-version]");
  badge.textContent = "V" + version;
  badge.setAttribute("font-size", String(Math.min(18, 60 / badge.textContent.length)));
  downloadUploader.setAttribute("aria-label", "Download Uploader version " + version);
  downloadUploader.title = "Download Uploader V" + version;
}
showUploaderVersion(__UPLOADER_RELEASE__.version);

async function refreshUploaderVersion() {
  try {
    const response = await fetch("/uploader-release.json", { cache: "no-store" });
    if (response.ok) showUploaderVersion((await response.json()).version);
  } catch {
    // Keep the last known release when offline.
  }
}

downloadUploader.addEventListener("click", () => {
  closeSettingsMenu();
  window.location.assign("/download-uploader");
});
$("#downloadVideo").addEventListener("click", () => {
  closeSettingsMenu();
  $("#downloadVideoError").textContent = "";
  pollTaskStatus();
  openModal($("#downloadVideoModal"));
  $("#downloadVideoUrl").focus();
});
$("#closeDownloadVideo").addEventListener("click", () => closeModal($("#downloadVideoModal")));
$("#downloadVideoForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const url = $("#downloadVideoUrl").value.trim();
  const platformName = detectVideoPlatform(url);
  if (!platformName) {
    let validUrl = false;
    try { new URL(url); validUrl = true; } catch {}
    $("#downloadVideoError").textContent = validUrl
      ? "Only Instagram and YouTube links are supported."
      : "Enter a valid Instagram or YouTube URL.";
    return;
  }
  const submit = $("#submitDownloadVideo"); submit.disabled = true; $("#downloadVideoError").textContent = "";
  try {
    if (!state.client && savedBootCredentials) {
      $("#downloadVideoStatus").textContent = "Connecting to Telegram…";
      await retryTelegramConnection({ showProgress: false, silent: true });
    }
    if (!state.client) throw new Error("Connect Telegram first to queue video downloads.");
    const peer = await ensureTaskChannel();
    const request = { schema: "bean-video-download-v1", id: crypto.randomUUID(), platform: platformName, url, created_at: new Date().toISOString() };
    const sent = await state.client.sendMessage(peer, { message: JSON.stringify(request) });
    if (!sent?.id) throw new Error("Telegram did not confirm the request.");
    closeModal($("#downloadVideoModal")); $("#downloadVideoUrl").value = "";
    showActionToast("Video request added to the Ubuntu download queue.");
  } catch (error) { $("#downloadVideoError").textContent = error.message || "Could not add the request."; }
  finally { submit.disabled = false; }
});

// Android Share Sheet (PWA Web Share Target) incoming payload handling.
let pendingShareRequest = extractShareRequestFromLocation(window.location, window.history);
let activeShareState = null;
let sharePreviewUrls = [];

function clearSharePreviewUrls() {
  for (const url of sharePreviewUrls) {
    try { URL.revokeObjectURL(url); } catch {}
  }
  sharePreviewUrls = [];
}

function closeShareTargetModal({ keepPayload = false } = {}) {
  clearSharePreviewUrls();
  const previous = activeShareState;
  activeShareState = null;
  if (!keepPayload && previous?.shareId) {
    void deleteSharedPayload(previous.shareId);
  }
  $("#shareTargetError").textContent = "";
  closeModal($("#shareTargetModal"));
}

function populateShareFolderSelect() {
  const select = $("#shareTargetFolderSelect");
  if (!select) return;
  select.replaceChildren();
  const rootOpt = document.createElement("option");
  rootOpt.value = "";
  rootOpt.textContent = "Home / Bin";
  select.appendChild(rootOpt);
  const sorted = [...(state.folders || [])]
    .map((folder) => ({ id: folder.id, label: folderPath(folder.id) || folder.name }))
    .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: "base" }));
  for (const item of sorted) {
    const opt = document.createElement("option");
    opt.value = item.id;
    opt.textContent = item.label;
    select.appendChild(opt);
  }
  if (state.currentFolderId && sorted.some((item) => item.id === state.currentFolderId)) {
    select.value = state.currentFolderId;
  } else {
    select.value = "";
  }
}

function shareFileBadge(file) {
  const type = String(file?.type || "").toLowerCase();
  const name = String(file?.name || "");
  const ext = name.includes(".") ? name.split(".").pop().toLowerCase() : "";
  if (type.startsWith("video/") || ["mp4", "mov", "webm", "mkv"].includes(ext)) return "VID";
  if (type.startsWith("audio/") || ["mp3", "m4a", "ogg", "wav", "opus"].includes(ext)) return "AUD";
  if (type === "application/pdf" || ext === "pdf") return "PDF";
  if (ext) return ext.slice(0, 4).toUpperCase();
  return "FILE";
}

function openDownloadVideoWithSharedUrl(videoUrl, platformName) {
  closeSettingsMenu();
  $("#downloadVideoError").textContent = "";
  $("#downloadVideoUrl").value = videoUrl;
  const label = platformName === "instagram" ? "Instagram" : "YouTube";
  $("#downloadVideoStatus").textContent = `Shared ${label} link ready — tap "Add to download queue".`;
  openModal($("#downloadVideoModal"));
  pollTaskStatus();
  $("#submitDownloadVideo")?.focus();
}

function openShareTargetModal(classified, shareId) {
  clearSharePreviewUrls();
  activeShareState = { classified, shareId };
  const heading = $("#shareTargetHeadingText");
  const sub = $("#shareTargetSub");
  const filesBox = $("#shareTargetFiles");
  const folderRow = $("#shareTargetFolderRow");
  const noteBox = $("#shareTargetNotePreview");
  const errEl = $("#shareTargetError");
  const primary = $("#shareTargetPrimary");
  const secondary = $("#shareTargetSecondary");

  errEl.textContent = "";
  primary.disabled = false;
  secondary.disabled = false;

  if (classified.kind === "files") {
    const count = classified.files.length;
    const totalBytes = classified.files.reduce((sum, file) => sum + Number(file.size || 0), 0);
    heading.textContent = count === 1 ? "Upload shared file" : `Upload ${count} shared files`;
    sub.textContent = `${count} ${count === 1 ? "file" : "files"} (${formatStorageSize(totalBytes)}) ready to back up to Telegram.`;
    filesBox.replaceChildren();
    for (const file of classified.files) {
      const row = document.createElement("div");
      row.className = "share-target-file";
      if (String(file.type || "").startsWith("image/")) {
        const img = document.createElement("img");
        img.className = "share-target-thumb";
        const previewUrl = URL.createObjectURL(file);
        sharePreviewUrls.push(previewUrl);
        img.src = previewUrl;
        img.alt = "";
        row.appendChild(img);
      } else {
        const badge = document.createElement("span");
        badge.className = "share-target-thumb";
        badge.textContent = shareFileBadge(file);
        row.appendChild(badge);
      }
      const meta = document.createElement("div");
      meta.className = "share-target-file-meta";
      const nameEl = document.createElement("div");
      nameEl.className = "share-target-file-name";
      nameEl.textContent = file.name || "shared-file";
      const infoEl = document.createElement("div");
      infoEl.className = "share-target-file-info";
      infoEl.textContent = `${formatStorageSize(Number(file.size || 0))}${file.type ? ` · ${file.type}` : ""}`;
      meta.append(nameEl, infoEl);
      row.appendChild(meta);
      filesBox.appendChild(row);
    }
    populateShareFolderSelect();
    filesBox.classList.remove("hidden");
    folderRow.classList.remove("hidden");
    noteBox.classList.add("hidden");
    primary.textContent = count === 1 ? "Upload to Telegram" : `Upload ${count} files`;
    secondary.classList.add("hidden");
  } else {
    heading.textContent = "Shared text / link";
    sub.textContent = "Save this directly as a Work task in Mr. bean.";
    filesBox.classList.add("hidden");
    folderRow.classList.add("hidden");
    noteBox.classList.remove("hidden");
    $("#shareTargetNoteTitle").textContent = classified.taskTitle || "Shared note";
    $("#shareTargetNoteBody").textContent = classified.taskNotes || classified.url || "";
    primary.textContent = "Save as Work task";
    if (classified.url) {
      secondary.textContent = "Open Video Downloader";
      secondary.classList.remove("hidden");
    } else {
      secondary.classList.add("hidden");
    }
  }

  openModal($("#shareTargetModal"), { onBack: () => closeShareTargetModal() });
}

$("#closeShareTarget")?.addEventListener("click", () => closeShareTargetModal());
$("#shareTargetModal")?.addEventListener("click", (event) => {
  if (event.target.id === "shareTargetModal") closeShareTargetModal();
});
$("#shareTargetSecondary")?.addEventListener("click", () => {
  const current = activeShareState;
  if (!current) return;
  const sharedUrl = current.classified?.url || "";
  closeShareTargetModal();
  $("#downloadVideoError").textContent = "";
  $("#downloadVideoUrl").value = sharedUrl;
  openModal($("#downloadVideoModal"));
  pollTaskStatus();
  $("#downloadVideoUrl")?.focus();
});
$("#shareTargetPrimary")?.addEventListener("click", async () => {
  const current = activeShareState;
  if (!current) return;
  const primary = $("#shareTargetPrimary");
  const errEl = $("#shareTargetError");
  errEl.textContent = "";

  if (current.classified.kind === "note") {
    const { taskTitle, taskNotes } = current.classified;
    closeShareTargetModal();
    setActiveTab("work");
    work.openCreate({ title: taskTitle, notes: taskNotes });
    return;
  }

  primary.disabled = true;
  const originalLabel = primary.textContent;
  try {
    if ((!state.client || !state.binPeer || !state.jsonPeer) && savedBootCredentials) {
      primary.textContent = "Connecting Telegram…";
      await retryTelegramConnection({ showProgress: false, silent: true });
    }
    const baseTarget = uploadDestination();
    if (!baseTarget?.owner) {
      throw new Error("Connect your Telegram account first to upload shared files.");
    }
    const folderId = $("#shareTargetFolderSelect")?.value || null;
    const label = folderId ? (folderPath(folderId) || "Selected folder") : "Home / Bin";
    const target = { owner: baseTarget.owner, folderId, label };
    primary.textContent = "Staging files…";
    const result = await uploads.enqueueMany(current.classified.files, target);
    if (!result.saved) throw new Error("Could not stage the shared files for upload.");
    closeShareTargetModal();
    setActiveTab("gallery");
    if (folderId !== state.currentFolderId) {
      setCurrentFolder(folderId);
      renderFolders();
      render();
    }
    showActionToast(`Uploading ${result.saved} shared ${result.saved === 1 ? "file" : "files"} → ${label}`);
  } catch (error) {
    errEl.textContent = error.message || "Could not upload shared files.";
    primary.textContent = originalLabel;
  } finally {
    primary.disabled = false;
  }
});

async function processPendingShareRequest() {
  const request = pendingShareRequest;
  if (!request) return;
  pendingShareRequest = null;
  try {
    let payload = null;
    let shareId = null;
    if (request.type === "id") {
      shareId = request.id;
      payload = await readSharedPayload(shareId);
    } else if (request.type === "inline") {
      payload = request.payload;
    }
    if (!payload) return;
    const classified = classifySharedPayload(payload);
    if (classified.kind === "empty") {
      if (shareId) void deleteSharedPayload(shareId);
      return;
    }
    if (classified.kind === "video-url") {
      if (shareId) void deleteSharedPayload(shareId);
      openDownloadVideoWithSharedUrl(classified.videoUrl, classified.platform);
      return;
    }
    openShareTargetModal(classified, shareId);
  } catch (error) {
    console.warn("Could not load incoming shared content", error);
    showActionToast("Could not open shared item.", "error");
  }
}
$("#showChanges").addEventListener("click", () => {
  closeSettingsMenu();
  showChanges().catch((error) => say(`Could not load change history: ${error.message}`));
});
$("#closeChanges").addEventListener("click", () => closeModal($("#changesModal")));
function formatStorageSize(bytes) {
  if (!Number.isFinite(bytes)) return "Unavailable";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let size = bytes / 1024, unit = 0;
  while (size >= 1024 && unit < units.length - 1) { size /= 1024; unit++; }
  return `${size.toFixed(size >= 100 ? 0 : size >= 10 ? 1 : 2)} ${units[unit]}`;
}
window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  deferredInstallPrompt = event;
  $("#installApp").classList.remove("hidden");
});
window.addEventListener("appinstalled", () => {
  deferredInstallPrompt = null;
  $("#installApp").classList.add("hidden");
  say("Mr. bean installed. You can enable background sync now.");
});
$("#installApp").addEventListener("click", async () => {
  closeSettingsMenu();
  if (!deferredInstallPrompt) return;
  await deferredInstallPrompt.prompt();
  deferredInstallPrompt = null;
  $("#installApp").classList.add("hidden");
});
$("#backgroundSync").addEventListener("click", async () => {
  closeSettingsMenu();
  if (!state.client) { say("Connect Telegram before enabling background sync."); return; }
  if (!pwaRegistration?.periodicSync) {
    say("This browser does not support periodic background sync. Install the PWA in a supported browser and try again.");
    return;
  }
  try {
    const tags = await pwaRegistration.periodicSync.getTags();
    if (tags.includes(BACKGROUND_SYNC_TAG)) {
      await pwaRegistration.periodicSync.unregister(BACKGROUND_SYNC_TAG);
      await setMeta("backgroundSyncInterval", 0);
      say("Background sync disabled.");
    } else {
      await pwaRegistration.periodicSync.register(BACKGROUND_SYNC_TAG, { minInterval: BACKGROUND_SYNC_MIN_INTERVAL });
      await setMeta("backgroundSyncInterval", BACKGROUND_SYNC_MIN_INTERVAL);
      let notification = "Notifications unavailable";
      if ("Notification" in window) {
        const permission = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
        notification = permission === "granted" ? "new-file notifications enabled" : "notifications not allowed";
      }
      say(`Background sync requested for about every 6 hours; ${notification}. The browser controls the actual timing.`);
    }
    await refreshPwaControls();
  } catch (error) {
    say(`Could not enable background sync. Install Mr. bean as an app first, then retry: ${error.message}`);
  }
});
$("#changesList").addEventListener("click", async (event) => {
  const button = event.target.closest("[data-copy-change]");
  if (!button) return;
  const change = (await getMeta("changeLog") || []).find((item) => item.change_id === button.dataset.copyChange);
  if (!change) return;
  const oldData = { path: change.path, ...change.old_version };
  const newData = { path: change.path, ...change.new_version };
  await copyText(JSON.stringify(button.dataset.copySide === "old" ? oldData : newData, null, 2), `Copied ${button.dataset.copySide} version data.`);
});
$("#query").addEventListener("input", () => {
  if (state.activeTab === "work") {
    savedWorkQuery = $("#query").value;
    work.render();
    return;
  }
  savedGalleryQuery = $("#query").value;
  persistSearchQuery($("#query").value);
  render(true);
});
$("#galleryDateBtn")?.addEventListener("click", () => {
  closeSettingsMenu();
  closeMediaMenu();
  const picker = getBeanDatePicker();
  picker?.open({
    value: $("#galleryDate").value,
    title: state.activeTab === "work" ? "Work date" : "Gallery date",
    showDots: state.activeTab === "work",
    onSelect(iso) {
      $("#galleryDate").value = iso;
      $("#galleryDate").dispatchEvent(new Event("change", { bubbles: true }));
    },
  });
});
$("#galleryDate").addEventListener("change", () => {
  updateGalleryDateLabel();
  if (state.activeTab === "work") {
    work.onDateChange();
    return;
  }
  cachedMatches = null;
  virtualWindowKey = "";
  render(true);
});
$("#galleryTab").addEventListener("click", () => {
  closeSettingsMenu();
  closeMediaMenu();
  setActiveTab("gallery");
  state.selectedFileIds.clear();
  updateSelectionUi();
  render(true);
});
$("#likesTab").addEventListener("click", () => {
  closeSettingsMenu();
  closeMediaMenu();
  setActiveTab("likes");
  state.selectedFileIds.clear();
  updateSelectionUi();
  render(true);
  void syncLikes();
});
$("#openWork").addEventListener("click", () => {
  closeSettingsMenu();
  closeMediaMenu();
  setActiveTab("work");
  state.selectedFileIds.clear();
  updateSelectionUi();
  render(true);
  void work.sync(false);
});
async function catchUpIfSyncDue() {
  if (!state.client || !state.jsonPeer || state.working || !pwaRegistration?.periodicSync) return;
  const tags = await pwaRegistration.periodicSync.getTags().catch(() => []);
  if (!tags.includes(BACKGROUND_SYNC_TAG)) return;
  const lastSync = Number(await getMeta("backgroundSyncAt") || 0);
  if (Date.now() - lastSync < BACKGROUND_SYNC_MIN_INTERVAL) return;
  try {
    await pollNewJson();
    await setMeta("backgroundSyncAt", Date.now());
    await setMeta("backgroundSyncError", "");
    await refreshPwaControls();
  } catch (error) {
    console.warn("Catch-up sync failed", error);
  }
}
window.addEventListener("online", () => { void syncLikes(); void catchUpIfSyncDue(); });
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") return;
  if (state.activeTab === "likes") void syncLikes();
  void catchUpIfSyncDue();
});
$("#openHidden").addEventListener("click", () => {
  closeSettingsMenu();
  state.selectedFileIds.clear(); updateSelectionUi();
  setActiveTab("hidden");
  render(true);
  syncHidden().then(loadLocalFiles).catch(error => showActionToast("Hidden sync failed. " + error.message, "error"));
});
$("#openRecycleBin").addEventListener("click", () => {
  closeSettingsMenu();
  setActiveTab("recycleBin");
  loadRecycleBin();
});
async function copyUploaderCommand(command, label) {
  closeSettingsMenu();
  try {
    await navigator.clipboard.writeText(command);
    showActionToast(label + " command copied");
  } catch {
    window.prompt("Clipboard unavailable. Copy the command manually.", command);
  }
}
const copyRunCommand = () => copyUploaderCommand(runCommand(), "Run");
$("#copyRedoThumbnails").addEventListener("click", () => copyUploaderCommand(runCommand() + " --redo-thumbnails", "Repair thumbnails"));
$("#copyCurrentUploadCommand").addEventListener("click", () => copyUploaderCommand(runCommand() + " --current-upload", "Current upload"));
if (platform() === "linux") {
  $("#copyFolderPickerCommand").classList.remove("hidden");
  for (const [id, command, label] of [
    ["#copyAutoOn", autoBackupOn, "Auto backup ON"],
    ["#copyAutoOff", autoBackupOff, "Auto backup OFF"],
  ]) {
    $(id).classList.remove("hidden");
    $(id).addEventListener("click", () => copyUploaderCommand(command, label));
  }
}
$("#copyRunCommand").addEventListener("click", copyRunCommand);
$("#copyFolderPickerCommand").addEventListener("click", () => copyUploaderCommand(localFolderPickerCommand, "Local folder picker"));
// Observe the stationary slot so moving the menu cannot retrigger the observer.
const headerSettings = $("#headerSettings");
const accountActions = $("#accountActions");
new IntersectionObserver(([entry]) => {
  const compact = !entry.isIntersecting && entry.boundingClientRect.bottom <= 0;
  const target = compact ? $("#searchHeading") : headerSettings;
  if (accountActions.parentElement !== target) {
    if (compact) target.insertBefore(accountActions, $("#galleryDate").parentElement);
    else target.append(accountActions);
    animateCompactSlot($("#settingsToggle"));
  }
}).observe(headerSettings);

bindSettingsHold($("#settingsToggle"), () => {
  setSettingsMenuOpen(!isOverlayOpen($("#settingsMenu")));
}, copyRunCommand);
$("#chooseFolders").addEventListener("click", async () => {
  closeSettingsMenu();
  if (!state.client) return;
  try {
    const dialogs = Array.from(await state.client.getDialogs({ limit: 1000 }));
    const closeFolderLogin = () => {
      for (const child of $("#loginForm").children) child.classList.remove("hidden");
      $("#folderPicker").classList.add("hidden");
      closeModal($("#login"));
    };
    openModal($("#login"), { onBack: closeFolderLogin });
    for (const child of $("#loginForm").children) if (child.id !== "folderPicker") child.classList.add("hidden");
    $("#folderPicker").classList.remove("hidden");
    const chosen = await chooseBackupFolders(dialogs);
    const idOf = (dialog) => String(dialog.id ?? dialog.entity?.id ?? dialog.entity?.channelId ?? dialog.entity?.chatId);
    await setMeta("backupFolderIds", { bin: idOf(chosen.bin), json: idOf(chosen.json) });
    state.binPeer = chosen.bin.entity; state.jsonPeer = chosen.json.entity;
    closeFolderLogin();
    uploads.resume();
    say("Backup folders saved in this browser.");
  } catch (error) { say(`Could not select backup folders: ${error.message}`); }
});
function setSettingsMenuOpen(open) {
  const menu = $("#settingsMenu");
  const wasOpen = isOverlayOpen(menu);
  if (open) {
    checkFrontendUpdate();
    refreshUploaderVersion();
    void renderWhisperPreference();
    occasionSelector.refreshSummary();
  }
  const inSearch = Boolean(menu.closest("#searchHeading"));
  const origin = inSearch ? "top left" : "top right";
  if (open) openMenu(menu, { origin, y: -8, onBack: () => setSettingsMenuOpen(false) });
  else closeMenu(menu, { origin, y: -6 });
  $("#settingsToggle").setAttribute("aria-expanded", String(open));
  $("#settingsIcon").src = open ? "/general/settings-open.png" : "/general/settings-closed.png";
  if (open !== wasOpen) animateToggleIcon($("#settingsIcon"), open);
}
function closeMediaMenu(immediate = false) {
  const toggle = $("#grid").querySelector('[data-media-menu][aria-expanded="true"]');
  if (!toggle) return;
  toggle.setAttribute("aria-expanded", "false");
  const menu = toggle.parentElement.querySelector(".media-menu");
  const up = menu.dataset.openDirection === "up";
  closeMenu(menu, { origin: up ? "right bottom" : "right top", y: up ? 6 : -6, immediate: immediate === true });
}

function toggleMediaMenu(toggle) {
  const menu = toggle.parentElement.querySelector(".media-menu");
  const opening = !isOverlayOpen(menu);
  closeMediaMenu(opening);
  if (!opening) return;
  const files = state.activeTab === "hidden" ? state.hiddenFiles : state.files;
  const file = files.find(item => item.file_id === toggle.dataset.mediaMenu);
  menu.querySelector(".menu-previews")?.remove();
  if (file && state.activeTab !== "recycleBin") {
    const previews = document.createElement("div");
    previews.className = "menu-previews";
    showPreviewDownloads(file, undefined, previews);
    if (previews.childElementCount) menu.querySelector('[data-media-action="download_json"]').before(previews);
  }
  toggle.setAttribute("aria-expanded", "true");
  closeMenu(menu, { immediate: true });
  menu.style.maxHeight = "";
  menu.classList.remove("hidden");
  const rect = toggle.getBoundingClientRect();
  const gap = 8;
  const toolbar = $("#toolbar");
  const toolbarBottom = toolbar && !toolbar.classList.contains("hidden") ? toolbar.getBoundingClientRect().bottom : 0;
  const musicPlayer = $("#musicPlayer");
  const musicBottom = musicPlayer && !musicPlayer.hidden ? musicPlayer.getBoundingClientRect().bottom : 0;
  const topLimit = Math.max(0, toolbarBottom, musicBottom);
  const below = innerHeight - rect.bottom - gap * 2;
  const above = rect.top - topLimit - gap * 2;
  const up = below < menu.scrollHeight && above > below;
  menu.dataset.openDirection = up ? "up" : "down";
  const maxHeight = Math.max(96, Math.min(up ? above : below, innerHeight - topLimit - gap * 2));
  menu.style.maxHeight = maxHeight + "px";
  menu.style.left = Math.max(gap, Math.min(rect.right - menu.offsetWidth, innerWidth - menu.offsetWidth - gap)) + "px";
  const rawTop = up ? rect.top - gap - menu.offsetHeight : rect.bottom + gap;
  menu.style.top = Math.max(topLimit + gap, Math.min(rawTop, innerHeight - menu.offsetHeight - gap)) + "px";
  menu.scrollTop = 0;
  openMenu(menu, { origin: up ? "right bottom" : "right top", y: up ? 8 : -8, onBack: () => closeMediaMenu() });
}

document.addEventListener("keydown", event => {
  if (event.key !== "Escape") return;
  const toggle = $("#grid").querySelector('[data-media-menu][aria-expanded="true"]');
  closeMediaMenu();
  toggle?.focus({ preventScroll: true });
});
window.addEventListener("scroll", () => closeMediaMenu(), { passive: true });
window.addEventListener("resize", () => closeMediaMenu());

function closeSettingsMenu() {
  setSettingsMenuOpen(false);
}
document.addEventListener("click", (event) => {
  if (!event.target.closest("#accountActions")) {
    closeSettingsMenu();
  }
  if (!event.target.closest(".media-actions")) {
    closeMediaMenu();
  }
});
const scrollObserver = new IntersectionObserver((entries) => {
  if (entries.some((entry) => entry.isIntersecting) && !state.working && !$("#sentinel").classList.contains("hidden")) render(false);
}, { rootMargin: "800px 0px" });
scrollObserver.observe($("#sentinel"));
let scrollRenderQueued = false;
window.addEventListener("scroll", () => {
  if (scrollRenderQueued) return;
  scrollRenderQueued = true;
  requestAnimationFrame(() => { scrollRenderQueued = false; render(false, true, true); });
}, { passive: true });
window.addEventListener("resize", () => render(false, true, true));
function askClearLocalIndex() {
  const modal = $("#clearConfirmModal");
  return new Promise((resolve) => {
    let settled = false;
    const finish = (confirmed) => {
      if (settled) return;
      settled = true;
      closeModal(modal);
      $("#confirmClear").removeEventListener("click", onConfirm);
      $("#cancelClear").removeEventListener("click", onCancel);
      modal.removeEventListener("click", onBackdrop);
      document.removeEventListener("keydown", onKeydown);
      resolve(confirmed);
    };
    const onConfirm = () => finish(true);
    const onCancel = () => finish(false);
    const onBackdrop = (event) => { if (event.target === modal) onCancel(); };
    const onKeydown = (event) => { if (event.key === "Escape") onCancel(); };
    openModal(modal, { onBack: onCancel });
    $("#confirmClear").addEventListener("click", onConfirm);
    $("#cancelClear").addEventListener("click", onCancel);
    modal.addEventListener("click", onBackdrop);
    document.addEventListener("keydown", onKeydown);
    $("#cancelClear").focus();
  });
}
$("#clear").addEventListener("click", async () => {
  if (!await askClearLocalIndex()) return;
  if (pwaRegistration?.periodicSync) await pwaRegistration.periodicSync.unregister(BACKGROUND_SYNC_TAG).catch(() => {});
  releaseUrls(); state.cards.clear();
  await Promise.all(["files", "thumbs", "originals", "processed"].map((name) => dbRequest(name, "readwrite", "clear")));
  await Promise.all(["historyCursor", "historyScanned", "historyImported", "historyComplete", "jsonManifestsParsed", "jsonManifestsTotal", "rootHistoryCursors", "rootLiveCursors", "hiddenCursors", "changeLog", "likedFileIds", "likeRecords", "pendingLikeEvents", "likesCursor", "galleryOperations"].map((key) => dbRequest("meta", "readwrite", "delete", key)));
  if (likesSession) await likesSession.update(data => { data.cursor = 0; data.returnedCursor = 0; });
  renderJsonProgress(0, 0);
  state.historyComplete = false;
  $("#storageSummaryText").textContent = "Storage · not calculated";
  closeSettingsMenu();
  await loadLocalFiles();
  await refreshPwaControls();
});
$("#logout").addEventListener("click", async () => {
  previewSync?.stop();
  previewSync = null;
  uploadAccount = null;
  cardPreviews.clear();
  try { sessionStorage.removeItem(RELOAD_VIEW_KEY); } catch {}
  try { localStorage.removeItem(LAST_VIEW_KEY); } catch {}
  uploads.hide();
  if (state.liveTimer) clearInterval(state.liveTimer);
  if (state.likesTimer) clearInterval(state.likesTimer);
  if (pwaRegistration?.periodicSync) await pwaRegistration.periodicSync.unregister(BACKGROUND_SYNC_TAG).catch(() => {});
  likesSession = null;
  state.likedFileIds.clear();
  await state.client?.disconnect(); state.client = null; state.binPeer = null; state.jsonPeer = null; state.foldersPeer = null; state.deletePeer = null; state.rootFolderPeers = {}; state.likesPeer = null; state.hiddenPeer = null;
  await Promise.all(["telegramSession", "telegramApi", "telegramUserId"].map((key) => dbRequest("meta", "readwrite", "delete", key)));
  savedBootCredentials = null;
  lastTelegramConnectError = null;
  hideTelegramConnBanner();
  $("#login").classList.remove("hidden"); $("#toolbar").classList.add("hidden"); $("#accountActions").classList.add("hidden"); closeSettingsMenu();
  say("Telegram disconnected. The saved local gallery index remains in this browser.");
  await refreshPwaControls();
});
$("#grid").addEventListener("click", async (event) => {
  const card = event.target.closest("[data-card-file-id]");
  if (suppressSelectionClick) { suppressSelectionClick = false; event.preventDefault(); return; }
  if (state.selectMode && card && !event.target.closest("button,a,input,[data-media-action],[data-media-menu],[data-like-file],[data-download-file]")) {
    toggleSelected(card.dataset.cardFileId); return;
  }
  const menuToggle = event.target.closest("[data-media-menu]");
  if (menuToggle) {
    toggleMediaMenu(menuToggle);
    return;
  }
  const mediaAction = event.target.closest("[data-media-action]");
  if (mediaAction) {
    closeMediaMenu();
    const sourceFiles = state.activeTab === "hidden" ? state.hiddenFiles : state.activeTab === "recycleBin" ? state.recycleFiles : state.files;
    const file = sourceFiles.find((item) => item.file_id === mediaAction.dataset.fileId);
    if (!file) return;
    if (mediaAction.dataset.mediaAction === "share") await shareMedia(file);
    else if (mediaAction.dataset.mediaAction === "rename") await renameMedia(file);
    else if (mediaAction.dataset.mediaAction === "hide") await hideMedia(file);
    else if (mediaAction.dataset.mediaAction === "restore") {
      if (state.activeTab === "recycleBin") await restoreDeletedFile(file);
      else await restoreHiddenMedia(file);
    }
    else if (mediaAction.dataset.mediaAction === "delete") await deleteMedia(file);
    else if (mediaAction.dataset.mediaAction === "download_json") downloadJsonFiles([file]);
    else {
      const input = $("#replaceFileInput");
      input.dataset.fileId = file.file_id;
      input.value = "";
      input.click();
    }
    return;
  }
  const likeButton = event.target.closest("[data-like-file]");
  if (likeButton) {
    if (state.backupActionInProgress) return showActionToast("Wait for the current file move to finish.", "error");
    const fileId = likeButton.dataset.likeFile;
    const liked = !state.likedFileIds.has(fileId);
    animateLikePop(likeButton, liked);
    try {
      await saveLikes([[fileId, liked]]);
      say(liked ? "Moving JSON to Likes…" : "Returning JSON to Json…");
    } catch (error) {
      say(`Could not save like: ${error.message}`);
    }
    return;
  }
  const downloadButton = event.target.closest("[data-download-file]");
  const image = event.target.closest("[data-open-file]");
  const id = downloadButton?.dataset.downloadFile || image?.dataset.openFile;
  if (!id) return;
  const sourceFiles = state.activeTab === "hidden" ? state.hiddenFiles : state.activeTab === "recycleBin" ? state.recycleFiles : state.files;
  const file = sourceFiles.find((item) => item.file_id === id);
  if (downloadButton) await downloadFullHd(file, downloadButton);
  else await openOriginal(file);
});
$("#grid").addEventListener("contextmenu", (event) => {
  if (event.button !== 2) return;
  const card = event.target.closest("[data-card-file-id]");
  if (!card) return;
  event.preventDefault();
  const id = card.dataset.cardFileId;
  if (!state.selectedFileIds.has(id)) { state.selectedFileIds.clear(); state.selectedFileIds.add(id); }
  state.selectMode = true; updateSelectionUi(); showSelectionMenu(event.clientX, event.clientY);
});
$("#selectionContextMenu").addEventListener("click", (event) => {
  const button = event.target.closest("[data-selection-action]");
  if (button) runSelectionAction(button.dataset.selectionAction, $("#selectionContextMenu")._files || []);
});
$("#selectAllResults").addEventListener("click", () => {
  const matches = cachedMatches || filteredFiles();
  const allSelected = matches.length > 0 && matches.every((file) => state.selectedFileIds.has(file.file_id));
  state.selectedFileIds.clear();
  if (!allSelected) {
    for (const file of matches) state.selectedFileIds.add(file.file_id);
    state.selectMode = matches.length > 0;
  } else {
    state.selectMode = false;
  }
  updateSelectionUi();
});
$("#selectionActions").addEventListener("click", (event) => {
  const rect = event.currentTarget.getBoundingClientRect();
  showSelectionMenu(rect.left, rect.bottom + 6);
});
$("#moveNewItems").addEventListener("click", async () => {
  openNewItemsModal();
});
$("#newItemsFileList").addEventListener("change", (event) => {
  const checkbox = event.target.closest("[data-new-item-id]");
  if (!checkbox) return;
  if (checkbox.checked) state.selectedNewItemIds.add(checkbox.dataset.newItemId);
  else state.selectedNewItemIds.delete(checkbox.dataset.newItemId);
  updateNewItemsSelectionCount();
});
$("#selectAllNewItems").addEventListener("click", () => {
  state.selectedNewItemIds = new Set(state.newlyImportedFiles.map((file) => file.file_id));
  $("#newItemsFileList").querySelectorAll("[data-new-item-id]").forEach((checkbox) => { checkbox.checked = true; });
  updateNewItemsSelectionCount();
});
$("#unselectAllNewItems").addEventListener("click", () => {
  state.selectedNewItemIds.clear();
  $("#newItemsFileList").querySelectorAll("[data-new-item-id]").forEach((checkbox) => { checkbox.checked = false; });
  updateNewItemsSelectionCount();
});
$("#dismissNewItems").addEventListener("click", () => {
  state.newlyImportedFiles = [];
  state.selectedNewItemIds.clear();
  state.sortingNewItems = false;
  updateNewItemsSuggestion();
  closeModal($("#newItemsModal"));
  showActionToast("Sorting cancelled. New files remain in Gallery.");
});
$("#sortLater").addEventListener("click", () => {
  state.sortingNewItems = true;
  updateNewItemsSuggestion();
  closeModal($("#newItemsModal"));
  showActionToast("Sorting paused. You can continue later.");
});
$("#cancelNewItems").addEventListener("click", () => {
  state.newlyImportedFiles = [];
  state.selectedNewItemIds.clear();
  state.sortingNewItems = false;
  updateNewItemsSuggestion();
  closeModal($("#newItemsModal"));
  showActionToast("Sorting cancelled. New files remain in Gallery.");
});
$("#confirmNewItemsMove").addEventListener("click", async () => {
  const number = Number($("#newItemsFolderNumber").value);
  if (!Number.isInteger(number) || number < 1 || number > state.folders.length + 1) {
    showActionToast("Enter a folder number from the list.", "error");
    return;
  }
  const files = state.newlyImportedFiles.filter((file) => state.selectedNewItemIds.has(file.file_id));
  if (!files.length) return;
  closeModal($("#newItemsModal"));
  await runSelectionAction("move_hide", files, number);
});
$("#newItemsModal").addEventListener("click", (event) => {
  if (event.target.id === "newItemsModal") $("#sortLater").click();
});
$("#folderList").addEventListener("click", (event) => {
  const button = event.target.closest("[data-folder-id]");
  if (!button) return;
  setCurrentFolder(button.dataset.folderId);
  state.selectedFileIds.clear(); updateSelectionUi(); renderFolders(); render(true);
});
$("#folderPath").addEventListener("click", (event) => {
  const crumb = event.target.closest("[data-folder-crumb]");
  if (!crumb) return;
  setCurrentFolder(crumb.dataset.folderCrumb || null);
  state.selectedFileIds.clear(); updateSelectionUi(); renderFolders(); render(true);
});
$("#manageFolderIcons").addEventListener("click", () => {
  closeSettingsMenu(); renderFolderIconSettings(); openModal($("#folderIconsModal"));
});
$("#closeFolderIcons").addEventListener("click", () => closeModal($("#folderIconsModal")));
$("#folderIconsModal").addEventListener("click", (event) => {
  if (event.target.id === "folderIconsModal") closeModal($("#folderIconsModal"));
  const change = event.target.closest("[data-folder-icon]");
  if (change) { const input = $("#folderIconInput"); input.dataset.folderId = change.dataset.folderIcon; input.value = ""; input.click(); return; }
  const reset = event.target.closest("[data-folder-icon-reset]");
  if (!reset) return;
  const folder = state.folders.find((item) => item.id === reset.dataset.folderIconReset);
  if (!folder) return;
  delete folder.iconData;
  persistFolderState().then(() => { renderFolderIconSettings(); showActionToast("Folder icon reset."); })
    .catch((error) => showActionToast("Could not save folder icon: " + error.message, "error"));
});
$("#folderIconInput").addEventListener("change", async (event) => {
  const input = event.currentTarget, imageFile = input.files?.[0], folderId = input.dataset.folderId;
  input.value = "";
  if (!imageFile || !folderId) return;
  if (!imageFile.type.startsWith("image/")) { showActionToast("Choose an image file.", "error"); return; }
  try {
    const bitmap = await createImageBitmap(imageFile);
    const scale = Math.min(1, 128 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    context.clearRect(0, 0, canvas.width, canvas.height); context.drawImage(bitmap, 0, 0, canvas.width, canvas.height); bitmap.close();
    const folder = state.folders.find((item) => item.id === folderId);
    if (!folder) return;
    folder.iconData = canvas.toDataURL("image/png");
    await persistFolderState();
    renderFolderIconSettings();
    showActionToast("Custom folder icon saved and synced.");
  } catch (error) { showActionToast("Could not use this image: " + error.message, "error"); }
});
async function createFolder(parentId = state.currentFolderId) {
  const name = window.prompt("Folder name:");
  if (!name?.trim()) return;
  const parent = parentId || null;
  if (state.folders.some((folder) => (folder.parentId || null) === parent && folder.name.toLowerCase() === name.trim().toLowerCase())) { showActionToast("A folder with that name already exists here.", "error"); return; }
  const folder = { id: crypto.randomUUID(), parentId: parent, name: name.trim(), created_at: Date.now() };
  state.folders.push(folder);
  try {
    if (!folder.parentId && state.client) await ensureRootChannel(folder);
    await persistFolderState();
    renderFolders();
    showActionToast(`Created ${folder.parentId ? "subfolder" : "folder"} “${folder.name}”.`);
  } catch (error) { state.folders = state.folders.filter((item) => item.id !== folder.id); showActionToast("Could not create folder: " + error.message, "error"); }
}
$("#newFolder").addEventListener("click", async () => { closeSettingsMenu(); await createFolder(); });
$("#newSubfolder").addEventListener("click", async () => { await createFolder(state.currentFolderId); });
$("#folderBack").addEventListener("click", () => {
  const current = state.folders.find((folder) => folder.id === state.currentFolderId);
  setCurrentFolder(current?.parentId || null);
  renderFolders(); render(true);
});
function folderSubtreeIds(folderId) {
  const ids = new Set([folderId]);
  let changed = true;
  while (changed) { changed = false; for (const item of state.folders) if (ids.has(item.parentId) && !ids.has(item.id)) { ids.add(item.id); changed = true; } }
  return ids;
}
async function deleteFilesFromFolder(folderIds) {
  const files = state.files.filter((file) => folderIds.has(state.folderAssignments[file.file_id]));
  if (!files.length) { showActionToast("There are no files in this folder."); return; }
  if (!await askDeleteConfirm({
    title: "Are you sure you want to delete?",
    message: `Move JSON manifests for all ${files.length} file(s) in this folder and its subfolders to the private Delete channel? Original media will remain in Bin.`,
    confirmLabel: "Yes, delete",
  })) return;
  showActionToast(`Moving JSON manifests for ${files.length} file(s) to Delete…`, "working");
  for (const file of files) if (!await deleteMedia(file, { confirmed: true })) return;
  state.selectedFileIds.clear(); state.selectMode = false; updateSelectionUi();
  showActionToast(`Moved ${files.length} JSON manifest(s) to Delete; original media kept.`);
}
$("#deleteFolderFiles").addEventListener("click", () => {
  if (!state.currentFolderId) return;
  deleteFilesFromFolder(folderSubtreeIds(state.currentFolderId)).catch((error) => showActionToast("Could not delete folder files: " + error.message, "error"));
});
$("#renameFolder").addEventListener("click", async () => {
  const folder = state.folders.find((item) => item.id === state.currentFolderId);
  if (!folder) return;
  const name = window.prompt("New folder name:", folder.name);
  if (!name?.trim()) return;
  if (state.folders.some((item) => item.id !== folder.id && item.parentId === folder.parentId && item.name.toLowerCase() === name.trim().toLowerCase())) { showActionToast("A folder with that name already exists here.", "error"); return; }
  const oldName = folder.name;
  folder.name = name.trim();
  if (!folder.parentId && state.rootFolderPeers[folder.id]) {
    try { await state.client.editTitle(state.rootFolderPeers[folder.id], folder.name); }
    catch (error) { folder.name = oldName; showActionToast("Could not rename the Telegram channel: " + error.message, "error"); return; }
  }
  await persistFolderState();
});
$("#deleteFolder").addEventListener("click", async () => {
  const folder = state.folders.find((item) => item.id === state.currentFolderId);
  if (!folder) return;
  const remove = folderSubtreeIds(folder.id);
  const movingBack = state.files.filter((file) => remove.has(state.folderAssignments[file.file_id]));
  const destinations = state.folders.filter((item) => !remove.has(item.id));
  let deleteFiles = false;
  let destination = null;
  if (movingBack.length) {
    const choices = ["Move files to Home", "Move all file JSON to Delete (keep media)", ...destinations.map((item) => `Move files to ${folderPath(item.id)}`)];
    const answer = window.prompt(`Delete “${folder.name}” and its subfolders? Choose what to do with its ${movingBack.length} file(s):\n${choices.map((choice, index) => `${index + 1}. ${choice}`).join("\n")}`, "1");
    if (answer === null) return;
    const choiceIndex = Number(answer) - 1;
    if (!Number.isInteger(choiceIndex) || choiceIndex < 0 || choiceIndex >= choices.length) { showActionToast("Choose a valid option.", "error"); return; }
    deleteFiles = choiceIndex === 1;
    destination = choiceIndex >= 2 ? destinations[choiceIndex - 2].id : null;
  }
  const confirmMessage = deleteFiles && movingBack.length
    ? `Delete folder “${folder.name}” and move JSON manifests for ${movingBack.length} file(s) to the private Delete channel? Original media will remain in Bin.`
    : movingBack.length
      ? `Delete folder “${folder.name}” and its subfolders? Its ${movingBack.length} file(s) will be moved to ${destination ? folderPath(destination) : "Home"}.`
      : `Delete folder “${folder.name}” and its subfolders?`;
  if (!await askDeleteConfirm({
    title: "Are you sure you want to delete?",
    message: confirmMessage,
    confirmLabel: "Yes, delete",
  })) return;
  try {
    if (deleteFiles && movingBack.length) {
      showActionToast(`Moving JSON manifests for ${movingBack.length} file(s) to Delete…`, "working");
      for (const file of movingBack) if (!await deleteMedia(file, { confirmed: true })) return;
    } else if (movingBack.length) {
      const destinationPeer = destination ? await ensureRootChannel(rootFolderFor(destination)) : state.jsonPeer;
      showActionToast(destination ? `Moving files to ${folderPath(destination)}…` : "Moving files to Home…", "working");
      for (const file of movingBack) {
        const latest = await dbRequest("files", "readonly", "get", file.file_id) || file;
        const moved = state.likedFileIds.has(file.file_id) || await relocateFileManifests(latest, destinationPeer);
        if (!moved) throw new Error(`Could not move ${file.display_name}; sync folder channels and try again.`);
      }
    }
  } catch (error) { showActionToast("Could not delete this folder: " + error.message, "error"); return; }
  for (const [fileId, folderId] of Object.entries(state.folderAssignments)) if (remove.has(folderId)) {
    if (!deleteFiles && destination) state.folderAssignments[fileId] = destination;
    else delete state.folderAssignments[fileId];
    if (!deleteFiles && destination) state.hiddenFromHome.add(fileId);
    else state.hiddenFromHome.delete(fileId);
  }
  for (const rootId of remove) { delete state.rootChannelIds[rootId]; delete state.rootFolderPeers[rootId]; }
  state.folders = state.folders.filter((item) => !remove.has(item.id)); setCurrentFolder(folder.parentId || null);
  await persistFolderState(); render(true);
});
document.addEventListener("pointerdown", (event) => {
  if (event.button !== 0 || event.pointerType === "touch") return;
  const grid = $("#grid");
  if (!grid.contains(event.target)) return;
  const handle = event.target.closest("[data-selection-handle]");
  if (handle) {
    event.preventDefault();
    state.selectMode = true;
    const id = handle.dataset.selectionHandle;
    if (state.selectedFileIds.has(id)) state.selectedFileIds.delete(id);
    else state.selectedFileIds.add(id);
    updateSelectionUi();
    beginSelectionSweep(event, state.selectedFileIds.has(id) ? id : null);
    return;
  }
  const interactive = event.target.closest("button,a,input,[data-media-action],[data-media-menu],[data-like-file],[data-download-file]");
  if (!state.selectMode || interactive) return;
  beginSelectionSweep(event);
});
function beginSelectionSweep(pointerEvent, seedId = null) {
  const grid = $("#grid");
  const box = $("#selectionMarquee");
  const origin = { x: pointerEvent.clientX, y: pointerEvent.clientY };
  let dragging = false;
  const update = (moveEvent) => {
    if (!dragging && Math.hypot(moveEvent.clientX - origin.x, moveEvent.clientY - origin.y) < 6) return;
    dragging = true;
    const x1 = Math.min(origin.x, moveEvent.clientX), y1 = Math.min(origin.y, moveEvent.clientY);
    const x2 = Math.max(origin.x, moveEvent.clientX), y2 = Math.max(origin.y, moveEvent.clientY);
    box.style.left = `${x1}px`; box.style.top = `${y1}px`; box.style.width = `${Math.max(4, x2 - x1)}px`; box.style.height = `${Math.max(4, y2 - y1)}px`; box.classList.remove("hidden");
    if (seedId) state.selectedFileIds.add(seedId);
    for (const item of grid.querySelectorAll("[data-card-file-id]")) {
      const rect = item.getBoundingClientRect();
      if (rect.left <= x2 && rect.right >= x1 && rect.top <= y2 && rect.bottom >= y1) state.selectedFileIds.add(item.dataset.cardFileId);
    }
    updateSelectionUi();
  };
  const finish = () => {
    document.removeEventListener("pointermove", update);
    document.removeEventListener("pointerup", finish);
    document.removeEventListener("pointercancel", finish);
    box.classList.add("hidden");
    if (dragging) { suppressSelectionClick = true; setTimeout(() => { suppressSelectionClick = false; }, 300); }
  };
  document.addEventListener("pointermove", update);
  document.addEventListener("pointerup", finish, { once: true });
  document.addEventListener("pointercancel", finish, { once: true });
}

let touchSelection = null;
$("#grid").addEventListener("touchstart", (event) => {
  const touch = event.touches[0];
  const card = event.target.closest("[data-card-file-id]");
  if (!touch || !card || event.target.closest("button,a,input,[data-media-action],[data-media-menu],[data-like-file],[data-download-file]")) return;
  const session = { id: card.dataset.cardFileId, x: touch.clientX, y: touch.clientY, active: false, timer: null };
  session.timer = setTimeout(() => {
    session.active = true;
    state.selectMode = true;
    state.selectedFileIds.add(session.id);
    updateSelectionUi();
    const box = $("#selectionMarquee");
    box.style.left = `${session.x}px`; box.style.top = `${session.y}px`; box.style.width = "4px"; box.style.height = "4px"; box.classList.remove("hidden");
    touchSelection = session;
  }, 450);
  touchSelection = session;
}, { passive: true });
document.addEventListener("touchmove", (event) => {
  const session = touchSelection;
  if (!session) return;
  const touch = event.touches[0];
  if (!touch) return;
  if (!session.active && Math.hypot(touch.clientX - session.x, touch.clientY - session.y) > 10) {
    clearTimeout(session.timer); touchSelection = null; return;
  }
  if (!session.active) return;
  event.preventDefault();
  const x1 = Math.min(session.x, touch.clientX), y1 = Math.min(session.y, touch.clientY);
  const x2 = Math.max(session.x, touch.clientX), y2 = Math.max(session.y, touch.clientY);
  const box = $("#selectionMarquee");
  box.style.left = `${x1}px`; box.style.top = `${y1}px`; box.style.width = `${Math.max(4, x2 - x1)}px`; box.style.height = `${Math.max(4, y2 - y1)}px`;
  state.selectedFileIds.add(session.id);
  for (const card of $("#grid").querySelectorAll("[data-card-file-id]")) {
    const rect = card.getBoundingClientRect();
    if (rect.left <= x2 && rect.right >= x1 && rect.top <= y2 && rect.bottom >= y1) state.selectedFileIds.add(card.dataset.cardFileId);
  }
  updateSelectionUi();
}, { passive: false });
const finishTouchSelection = () => {
  if (!touchSelection) return;
  clearTimeout(touchSelection.timer);
  if (touchSelection.active) {
    $("#selectionMarquee").classList.add("hidden");
    suppressSelectionClick = true;
    setTimeout(() => { suppressSelectionClick = false; }, 400);
  }
  touchSelection = null;
};
document.addEventListener("touchend", finishTouchSelection, { passive: true });
document.addEventListener("touchcancel", finishTouchSelection, { passive: true });
document.addEventListener("click", (event) => {
  if (!event.target.closest("#selectionContextMenu,#selectionActions")) closeSelectionMenu();
});
$("#replaceFileInput").addEventListener("change", async (event) => {
  const input = event.currentTarget;
  const file = state.files.find((item) => item.file_id === input.dataset.fileId);
  const replacement = input.files?.[0];
  if (file && replacement) await replaceMedia(file, replacement);
  input.value = "";
});
$("#fullVideo").addEventListener("error", () => {
  const code = $("#fullVideo").error?.code;
  const message = code === MediaError.MEDIA_ERR_DECODE
    ? "This browser could not decode this video. Its codec may not be supported; use Full HD download to open it in another player."
    : code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED
      ? "This browser does not support this video format or codec. Use Full HD download to open it in another player."
      : "The video could not be loaded. Use Full HD download to try again.";
  $("#modalStatus").textContent = message;
});
$("#closeModal").addEventListener("click", () => {
  const closedRequest = resetViewers();
  const video = $("#fullVideo");
  video.pause();
  closeModal($("#fileInfoDialog"), undefined, { immediate: true });
  closeModal($("#modal"), () => {
    if (viewerRequest !== closedRequest) return;
    $("#fullImage").src = "";
    video.removeAttribute("src");
    video.load();
    $("#fullPdf").classList.add("hidden");
    $("#fullHtml").classList.add("hidden");
    $("#fullHtml").srcdoc = "";
    resetPdfViewer();
    if (state.modalUrl) URL.revokeObjectURL(state.modalUrl);
    state.modalUrl = null;
  });
});
$("#closeFileInfo").addEventListener("click", () => closeModal($("#fileInfoDialog")));
$("#fileInfoDialog").addEventListener("click", (event) => { if (event.target.id === "fileInfoDialog") closeModal($("#fileInfoDialog")); });
$("#modal").addEventListener("click", (event) => { if (event.target.id === "modal") $("#closeModal").click(); });

const work = initWork({
  getClient: () => state.client,
  getAccountId: () => uploadAccount || "default",
  isActive: () => state.activeTab === "work",
  getFile: (id) => state.previewFilesById.get(id) || state.files.find((item) => item.file_id === id) || null,
  openFile: (file) => openOriginal(file),
  uploadToBin: async (rawFile) => {
    if (!state.client || !state.binPeer || !state.jsonPeer) throw new Error("Connect Telegram before attaching files.");
    const sent = await state.client.sendFile(state.binPeer, { file: rawFile, forceDocument: true, caption: rawFile.name.replace(/\.[^.]+$/, "") });
    if (!sent?.id) throw new Error("Telegram did not confirm the attachment.");
    const mtimeNs = String((rawFile.lastModified || Date.now()) * 1_000_000);
    const path = `work/${rawFile.name}`;
    const sha256 = await digest(rawFile);
    const manifest = {
      schema: "ubuntu-linked-backup-v1",
      batch_id: crypto.randomUUID(),
      generated_at: new Date().toISOString(),
      parts: [{
        part_id: crypto.randomUUID(),
        path,
        original_size: rawFile.size,
        mtime_ns: mtimeNs,
        part_number: 1,
        total_parts: 1,
        size_bytes: rawFile.size,
        sha256,
        telegram_message_id: Number(sent.id),
      }],
      assets: [],
    };
    const manifestFile = new File([JSON.stringify(manifest)], "work-media-manifest.json", { type: "application/json" });
    const manifestMsg = await state.client.sendFile(state.jsonPeer, { file: manifestFile, caption: "Mr. bean Work attachment" });
    if (!manifestMsg?.id) throw new Error("Telegram did not confirm the attachment manifest.");
    await saveManifest(manifest, { id: Number(manifestMsg.id), date: manifestTimestamp(manifestMsg), chat: peerId(state.jsonPeer) }, state.jsonPeer);
    await dbRequest("processed", "readwrite", "put", { message_id: Number(manifestMsg.id), parser_version: PARSER_VERSION });
    await loadLocalFiles();
    const id = await fileId(path, rawFile.size, mtimeNs);
    return state.previewFilesById.get(id) || { file_id: id, original_size: rawFile.size, mime_type: rawFile.type };
  },
  saveVoiceBlob: async (voiceId, blob) => {
    await dbRequest("originals", "readwrite", "put", {
      file_id: `work-voice:${voiceId}`,
      blob,
      expires_at: Date.now() + 365 * 24 * 60 * 60 * 1000,
    });
  },
  readVoiceBlob: async (voiceId) => {
    const cached = await dbRequest("originals", "readonly", "get", `work-voice:${voiceId}`);
    return cached?.blob || null;
  },
  deleteVoiceBlob: async (voiceId) => {
    await dbRequest("originals", "readwrite", "delete", `work-voice:${voiceId}`).catch(() => {});
  },
  toast: showActionToast,
  onStatus: (text) => { if (state.activeTab === "work") say(text); },
  onSyncStateChange: (busy) => setTabSyncing("work", busy),
});

cacheWaitingGif().catch((error) => console.warn("Waiting GIF could not be saved in IndexedDB", error));
setupPwa();

let backgroundConnectPromise = null;
let lastTelegramConnectError = null;
let savedBootCredentials = null;
let localBootLoaded = false;

function hideTelegramConnBanner() {
  const banner = $("#telegramConnBanner");
  if (!banner || banner.classList.contains("hidden")) return;
  animateBannerOut(banner);
}

function showTelegramConnConnecting() {
  const banner = $("#telegramConnBanner");
  if (!banner) return;
  banner.dataset.kind = "connecting";
  $("#telegramConnTitle").textContent = "Connecting to Telegram in background…";
  $("#telegramConnHelp").textContent = "Local gallery, Likes, and Work tasks are ready to use while Telegram reconnects.";
  $("#telegramConnRetry").disabled = true;
  $("#telegramConnRetry").textContent = "Connecting…";
  $("#telegramConnFix").classList.add("hidden");
  if (banner.classList.contains("hidden")) animateBannerIn(banner);
}

function showTelegramConnError(error) {
  const banner = $("#telegramConnBanner");
  if (!banner) return;
  const info = classifyTelegramConnectError(error, { online: navigator.onLine });
  banner.dataset.kind = info.kind;
  $("#telegramConnTitle").textContent = info.title;
  $("#telegramConnHelp").textContent = info.help;
  $("#telegramConnRetry").disabled = false;
  $("#telegramConnRetry").textContent = "Retry";
  const fixBtn = $("#telegramConnFix");
  fixBtn.textContent = info.fixLabel || "Reconnect Telegram";
  fixBtn.classList.toggle("hidden", !info.showReconnect);
  if (banner.classList.contains("hidden")) animateBannerIn(banner);
}

async function resolveCachedAccountId() {
  const saved = await getMeta("telegramUserId");
  if (saved) return String(saved);
  try {
    const keys = await dbRequest("meta", "readonly", "getAllKeys", IDBKeyRange.bound("likes:", "likes:\uffff"));
    const first = Array.isArray(keys) ? keys.find((key) => typeof key === "string" && key.startsWith("likes:") && key.length > 6) : null;
    if (first) return first.slice(6);
  } catch {}
  return "";
}

async function hydrateLocalLikes(accountId) {
  if (!accountId) return;
  try {
    const data = await getMeta("likes:" + accountId);
    if (data?.records) applyLikes(data);
  } catch (error) {
    console.warn("Could not read cached likes from IndexedDB", error);
  }
}

async function retryTelegramConnection({ showProgress = false, silent = false } = {}) {
  if (state.client) return true;
  if (backgroundConnectPromise) return backgroundConnectPromise;
  const credentials = savedBootCredentials || await getMeta("telegramApi");
  if (!credentials?.apiId || !credentials?.apiHash) {
    $("#login").classList.remove("hidden");
    return false;
  }
  savedBootCredentials = credentials;
  if (showProgress) showTelegramConnConnecting();
  backgroundConnectPromise = (async () => {
    try {
      const user = await connectTelegram(credentials.apiId, credentials.apiHash, "", true);
      await activateTelegram(user, { fromBackground: localBootLoaded });
      return true;
    } catch (error) {
      lastTelegramConnectError = error;
      console.warn("Background Telegram connect failed", error);
      showTelegramConnError(error);
      return false;
    } finally {
      backgroundConnectPromise = null;
    }
  })();
  return backgroundConnectPromise;
}

$("#telegramConnRetry")?.addEventListener("click", () => {
  void retryTelegramConnection({ showProgress: true });
});
$("#telegramConnFix")?.addEventListener("click", () => {
  const info = classifyTelegramConnectError(lastTelegramConnectError, { online: navigator.onLine });
  if (savedBootCredentials?.apiId) $("#apiId").value = String(savedBootCredentials.apiId);
  if (savedBootCredentials?.apiHash) $("#apiHash").value = savedBootCredentials.apiHash;
  $("#loginError").textContent = `${info.title}. ${info.help}`;
  openModal($("#login"));
});
$("#telegramConnDismiss")?.addEventListener("click", () => hideTelegramConnBanner());
$("#login")?.addEventListener("click", (event) => {
  // Allow returning to locally cached data if user opened Reconnect from the banner.
  if (event.target.id === "login" && localBootLoaded) closeModal($("#login"));
});
window.addEventListener("online", () => {
  if (!state.client && savedBootCredentials) {
    void retryTelegramConnection({ showProgress: !$("#telegramConnBanner").classList.contains("hidden"), silent: true });
  }
});

(async function restoreSavedTelegramLogin() {
  try {
    const [session, credentials, cachedAccountId, historyComplete] = await Promise.all([
      getMeta("telegramSession"),
      getMeta("telegramApi"),
      resolveCachedAccountId(),
      getMeta("historyComplete"),
    ]);
    if (!session || !credentials?.apiId || !credentials?.apiHash) {
      $("#login").classList.remove("hidden");
      say("Connect your Telegram account to start.");
      return;
    }
    savedBootCredentials = credentials;
    $("#apiId").value = String(credentials.apiId);
    $("#apiHash").value = credentials.apiHash;

    // Instant local-first boot from IndexedDB + localStorage (no blocking restore screen).
    $("#login").classList.add("hidden");
    $("#toolbar").classList.remove("hidden");
    $("#accountActions").classList.remove("hidden");
    state.historyComplete = Boolean(historyComplete);
    if (cachedAccountId) {
      uploadAccount = cachedAccountId;
      await hydrateLocalLikes(cachedAccountId);
      work.setAccount(cachedAccountId);
    }
    const savedTab = readSavedActiveTab();
    const view = cachedAccountId ? readGalleryView(cachedAccountId) : null;
    if (view) {
      const targetTab = ["hidden", "recycleBin"].includes(view.tab) ? view.tab : savedTab;
      setActiveTab(targetTab);
      setCurrentFolder(view.folder);
      if (targetTab !== "work") $("#query").value = view.query;
    } else {
      setActiveTab(savedTab);
    }

    await loadCardPreviews();
    await loadLocalFiles();
    localBootLoaded = true;
    if (view) restoreGalleryView(view).catch((error) => console.warn("Could not restore gallery view", error));
    void processPendingShareRequest();

    // Verify & connect Telegram silently in the background; show actionable banner only if it fails.
    void retryTelegramConnection({ showProgress: false, silent: true });
  } catch (error) {
    lastTelegramConnectError = error;
    if (localBootLoaded) {
      showTelegramConnError(error);
    } else {
      $("#login").classList.remove("hidden");
      $("#loginError").textContent = `Couldn't restore the saved login: ${error.message}. Connect again to continue.`;
      say("Telegram reconnect needed.");
    }
  }
})();
