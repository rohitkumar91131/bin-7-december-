import { mergeUploadDate, resolveUploadDates, saveUploadDates } from "./upload-dates.js";
import { catchUpJsonChannel } from "./json-sync.js";
import { uploadTime, galleryHistory, mergeVisibility } from "./manifest-transfer.js";
import { SHARE_TARGET_PATH, saveSharedPayload } from "./share-target.js";
import { TelegramClient } from "teleproto";
import { StringSession } from "teleproto/sessions";

const DB_NAME = "bin-gallery-local";
const BIN_CHAT_ID = "-1005959711219";
const JSON_CHAT_ID = "-1005818508537";
const SYNC_TAG = "bean-gallery-telegram-sync";
const PARSER_VERSION = 7;
const HISTORY_PAGE = 24;
const SYNC_TIME_BUDGET_MS = 22_000;
const CONNECT_TIMEOUT_MS = 12_000;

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

function dbRequest(storeName, method, value) {
  return dbReady.then((db) => new Promise((resolve, reject) => {
    const store = db.transaction(storeName, method === "get" || method === "getAll" ? "readonly" : "readwrite").objectStore(storeName);
    const request = method === "get" ? store.get(value) : method === "getAll" ? store.getAll() : store.put(value);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }));
}

async function dbGetByIndexValues(storeName, indexName, values) {
  if (!values.length) return [];
  const db = await dbReady;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readonly");
    const index = tx.objectStore(storeName).index(indexName);
    const results = [];
    for (const value of new Set(values)) {
      const request = index.getAll(IDBKeyRange.only(value));
      request.onsuccess = () => results.push(...request.result);
    }
    tx.oncomplete = () => resolve(results);
    tx.onerror = () => reject(tx.error);
  });
}

const getMeta = async (key) => (await dbRequest("meta", "get", key))?.value;
const setMeta = (key, value) => dbRequest("meta", "put", { key, value });
function toTimestamp(date) {
  const value = date instanceof Date ? date.getTime() : Number(date || 0);
  return value > 0 ? (value < 1e12 ? value * 1000 : value) : 0;
}
function dateFromNs(value) {
  return new Date(Number(value || 0) / 1e6).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}
function sizeLabel(value) {
  let number = Number(value || 0), unit = 0;
  const units = ["B", "KB", "MB", "GB", "TB"];
  while (number >= 1024 && unit < units.length - 1) { number /= 1024; unit++; }
  return unit ? `${number.toFixed(1)} ${units[unit]}` : `${number} B`;
}
function fileSignature(file) {
  const parts = file.parts || [];
  const latestId = Math.max(0, ...parts.map((part) => Number(part.manifest_message_id || 0)));
  return parts.filter((part) => Number(part.manifest_message_id || 0) === latestId)
    .slice().sort((a, b) => a.part_number - b.part_number).map((part) => part.sha256 || "").join(":");
}
function differences(oldFile, newFile) {
  const result = [];
  if (Number(oldFile.original_size) !== Number(newFile.original_size)) result.push({ field: "Size", old_value: sizeLabel(oldFile.original_size), new_value: sizeLabel(newFile.original_size) });
  if (String(oldFile.mtime_ns || "") !== String(newFile.mtime_ns || "")) result.push({ field: "Modified", old_value: oldFile.file_date || dateFromNs(oldFile.mtime_ns), new_value: newFile.file_date || dateFromNs(newFile.mtime_ns) });
  const oldHash = fileSignature(oldFile), newHash = fileSignature(newFile);
  if (oldHash && newHash && oldHash !== newHash) result.push({ field: "Content checksum", old_value: oldHash, new_value: newHash });
  return result;
}
function messageName(message) {
  return message?.file?.name || message?.media?.document?.attributes?.find((item) => item.fileName)?.fileName || "";
}
function normalizedId(value) {
  const id = String(value ?? "");
  return id.startsWith("-100") ? id.slice(4) : id;
}
function dialogMatches(dialog, target) {
  const wanted = normalizedId(target);
  return [dialog?.id, dialog?.entity?.id, dialog?.entity?.channelId, dialog?.entity?.chatId]
    .some((id) => id !== undefined && normalizedId(id) === wanted);
}
async function makeFileId(path, size, mtimeNs) {
  const bytes = new TextEncoder().encode(`${path}\0${size}\0${mtimeNs}`);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...hash].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
async function saveChange(change) {
  const changes = await getMeta("changeLog") || [];
  await setMeta("changeLog", [...changes.filter((item) => item.change_id !== change.change_id), change].slice(-500));
}

async function parseMessage(client, message, source = "json", sourcePeer = null, importedFiles = null) {
  if (!message?.media || !messageName(message).toLowerCase().endsWith(".json")) return false;
  const messageId = Number(message.id);
  const sourcePeerId = String(sourcePeer?.id ?? sourcePeer?.channelId ?? "");
  const processedId = source === "json" ? messageId : `${source}:${sourcePeerId}:${messageId}`;
  const processed = await dbRequest("processed", "get", processedId);
  if (processed?.parser_version >= PARSER_VERSION) return false;
  const downloaded = await client.downloadMedia(message);
  if (!downloaded) return false;
  const bytes = downloaded instanceof Blob ? await downloaded.arrayBuffer() : downloaded;
  let manifest;
  try { manifest = JSON.parse(new TextDecoder().decode(bytes).replace(/^\uFEFF/, "")); }
  catch {
    await dbRequest("processed", "put", { message_id: processedId, parser_version: PARSER_VERSION, skipped: "invalid JSON" });
    return false;
  }
  if (manifest?.schema === "bean-gallery-folders-v1" && source === "metadata") {
    const current = await getMeta("folderState");
    if (!current || Number(messageId) > Number(current.telegram_message_id || 0)) await setMeta("folderState", { ...manifest, telegram_message_id: Number(messageId) });
    await dbRequest("processed", "put", { message_id: processedId, parser_version: PARSER_VERSION, synced_at: Date.now() });
    return true;
  }
  if (manifest?.schema === "bean-gallery-folders-v1") {
    await dbRequest("processed", "put", { message_id: processedId, parser_version: PARSER_VERSION, skipped: "folder state belongs in Folders channel" });
    return false;
  }
  if (manifest?.schema !== "ubuntu-linked-backup-v1") {
    await dbRequest("processed", "put", { message_id: processedId, parser_version: PARSER_VERSION, skipped: "unsupported schema" });
    return false;
  }

  const uploadedAt = uploadTime(manifest, toTimestamp(message.date));
  const records = new Map();
  const ensureFile = async (entry) => {
    const path = String(entry.path || "");
    const size = Number(entry.original_size || 0);
    const mtimeNs = String(entry.mtime_ns || "0");
    const fileId = await makeFileId(path, size, mtimeNs);
    if (!records.has(fileId)) records.set(fileId, {
      file_id: fileId, path, display_name: path.split("/").pop() || path,
      original_size: size, mtime_ns: mtimeNs, file_date: dateFromNs(mtimeNs),
      extension: (path.split(".").pop() || "").toLowerCase(), uploaded_at: uploadedAt, parts: [], assets: [],
    });
    return records.get(fileId);
  };
  for (const part of manifest.parts || []) {
    const record = await ensureFile(part);
    record.parts.push({
      returned_from_likes: message.message?.startsWith("BeanLikeReturn ") || false,
      part_id: String(part.part_id), batch_id: String(manifest.batch_id), manifest_message_id: messageId,
      part_number: Number(part.part_number || 1), total_parts: Number(part.total_parts || 1),
      size_bytes: Number(part.size_bytes || 0), sha256: part.sha256 || "", telegram_message_id: Number(part.telegram_message_id), manifest_chat_id: sourcePeerId,
    });
  }
  for (const asset of manifest.assets || []) {
    const record = await ensureFile(asset);
    record.assets.push({
      asset_id: String(asset.asset_id), kind: String(asset.kind || "thumbnail"), batch_id: String(manifest.batch_id),
      manifest_message_id: messageId, size_bytes: Number(asset.size_bytes || 0), sha256: asset.sha256 || "",
      telegram_message_id: Number(asset.telegram_message_id), manifest_chat_id: sourcePeerId,
    });
  }

  const paths = [...new Set([...records.values()].map((record) => record.path))];
  const versionsAtPaths = await dbGetByIndexValues("files", "path", paths);
  const byPath = new Map();
  for (const file of versionsAtPaths) {
    const list = byPath.get(file.path) || [];
    list.push(file);
    byPath.set(file.path, list);
  }
  for (const record of records.values()) {
    const previous = await dbRequest("files", "get", record.file_id);
    const samePath = byPath.get(record.path) || [];
    const previousVersion = samePath.slice()
      .sort((a, b) => Number(b.uploaded_at || 0) - Number(a.uploaded_at || 0)
        || Math.max(0, ...(b.parts || []).map((part) => Number(part.manifest_message_id || 0)))
        - Math.max(0, ...(a.parts || []).map((part) => Number(part.manifest_message_id || 0))))[0];
    if (!manifest.thumbnail_for && previousVersion && (!previousVersion.uploaded_at || !uploadedAt || uploadedAt >= previousVersion.uploaded_at)) {
      const changed = differences(previousVersion, record);
      if (changed.length && (previousVersion.file_id !== record.file_id || fileSignature(previousVersion) !== fileSignature(record))) {
        await saveChange({
          change_id: `${messageId}:${record.file_id}`, path: record.path, changed_at: uploadedAt || Date.now(),
          manifest_message_id: messageId, old_file_id: previousVersion.file_id, new_file_id: record.file_id,
          old_size: previousVersion.original_size, new_size: record.original_size,
          old_version: { file_id: previousVersion.file_id, size: previousVersion.original_size, mtime_ns: previousVersion.mtime_ns, file_date: previousVersion.file_date, checksum: fileSignature(previousVersion) },
          new_version: { file_id: record.file_id, size: record.original_size, mtime_ns: record.mtime_ns, file_date: record.file_date, checksum: fileSignature(record) },
          differences: changed,
        });
      }
    }
    const merge = (oldRows, newRows, key) => [...new Map([...(oldRows || []), ...newRows].map((row) => [row[key], row])).values()];
    if (!mergeVisibility(record, previous, manifest, toTimestamp(message.date))) continue;
    record.parts = merge(previous?.parts, record.parts, "part_id");
    record.assets = merge(previous?.assets, record.assets, "asset_id");
    mergeUploadDate(record, previous, uploadedAt);
    await dbRequest("files", "put", record);
    importedFiles?.set(record.file_id, record);
    const nextList = samePath.filter((file) => file.file_id !== record.file_id);
    nextList.push(record);
    byPath.set(record.path, nextList);
  }
  const operations = (manifest.gallery_operations || []).filter((operation) =>
    ["rename", "replace", "delete", "hide", "restore"].includes(operation.type)
    && typeof operation.old_file_id === "string"
    && (["delete", "hide"].includes(operation.type) || typeof operation.new_file_id === "string")
    && typeof operation.operation_id === "string")
    .map((operation) => ({ ...operation, manifest_message_id: messageId }));
  if (operations.length) {
    const previousOperations = await getMeta("galleryOperations") || [];
    const mergedOperations = [...new Map([...previousOperations, ...operations].map((operation) => [operation.operation_id, operation])).values()]
      .sort((a, b) => Number(a.manifest_message_id || 0) - Number(b.manifest_message_id || 0));
    await setMeta("galleryOperations", mergedOperations);
  }
  await dbRequest("processed", "put", { message_id: processedId, parser_version: PARSER_VERSION, synced_at: Date.now() });
  return true;
}

async function updateStorageSummary() {
  if (!await getMeta("historyComplete")) return null;
  const [files, operations] = await Promise.all([dbRequest("files", "getAll"), getMeta("galleryOperations")]);
  const retired = new Set(), hidden = new Map();
  for (const operation of galleryHistory(operations, await getMeta("folderState"), files)) {
    if (["rename", "replace"].includes(operation.type)) {
      retired.add(operation.old_file_id);
      retired.delete(operation.new_file_id);
      hidden.delete(operation.old_file_id);
    } else if (operation.type === "delete") {
      retired.add(operation.old_file_id);
      hidden.delete(operation.old_file_id);
    } else if (operation.type === "hide") {
      retired.add(operation.old_file_id);
      if (operation.hidden_file) hidden.set(operation.old_file_id, operation.hidden_file);
    } else if (operation.type === "restore") {
      retired.delete(operation.old_file_id);
      hidden.delete(operation.old_file_id);
    }
  }
  const backedUpFiles = [...files.filter((file) => !file.stale_manifest && !retired.has(file.file_id)), ...hidden.values()];
  const summary = {
    bytes: backedUpFiles.reduce((sum, file) => sum + Math.max(0, Number(file.original_size) || 0), 0),
    fileCount: backedUpFiles.length,
    updatedAt: Date.now(),
  };
  await setMeta("storageSummary", summary);
  return summary;
}

function withTimeout(promise, ms, message) {
  let timer;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); }),
  ]);
}

async function syncTelegram() {
  const [session, credentials] = await Promise.all([getMeta("telegramSession"), getMeta("telegramApi")]);
  if (!session || !credentials?.apiId || !credentials?.apiHash) return;

  const initialWindows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  const visibleWindow = initialWindows.find((windowClient) => windowClient.visibilityState === "visible");
  if (visibleWindow) {
    visibleWindow.postMessage({ type: "gallery-background-sync-request" });
    return;
  }

  const startedAt = Date.now();
  const withinBudget = () => Date.now() - startedAt < SYNC_TIME_BUDGET_MS;
  const client = new TelegramClient(new StringSession(session), Number(credentials.apiId), credentials.apiHash, { connectionRetries: 2 });
  const importedFiles = new Map();
  const parse = (message, source, peer) => parseMessage(client, message, source, peer, importedFiles);

  try {
    await withTimeout(client.connect(), CONNECT_TIMEOUT_MS, "Telegram connection timed out in background.");
    if (!await client.checkAuthorization()) throw new Error("Saved Telegram session expired.");
    const dialogs = Array.from(await client.getDialogs({ limit: 1000 }));
    const folderIds = await getMeta("backupFolderIds") || { bin: BIN_CHAT_ID, json: JSON_CHAT_ID };
    const bin = dialogs.find((dialog) => dialogMatches(dialog, folderIds.bin));
    const json = dialogs.find((dialog) => dialogMatches(dialog, folderIds.json));
    if (!bin || !json) throw new Error("Required Telegram backup chats are unavailable.");

    let imported = false;

    // 1. Prioritize newest JSON manifests first so quick wakeups catch all fresh backups within budget.
    const catchUp = await catchUpJsonChannel({
      fetchPage: (options) => client.getMessages(json.entity, options),
      processPage: async (messages) => {
        let pageImported = 0;
        let pagePending = 0;
        let lastProcessedId = 0;
        for (const message of messages) {
          if (!withinBudget()) break;
          const mid = Number(message?.id || 0);
          if (message?.media && messageName(message).toLowerCase().endsWith(".json")) {
            const existing = await dbRequest("processed", "get", mid);
            if ((existing?.parser_version || 0) < PARSER_VERSION) {
              pagePending++;
              if (await parse(message, "json", json.entity)) pageImported++;
            }
          }
          if (mid > lastProcessedId) lastProcessedId = mid;
        }
        if (pagePending > 0) {
          const total = Number(await getMeta("jsonManifestsTotal") || 0) + pagePending;
          const parsed = Number(await getMeta("jsonManifestsParsed") || 0) + pageImported;
          await Promise.all([setMeta("jsonManifestsTotal", total), setMeta("jsonManifestsParsed", parsed)]);
        }
        return { imported: pageImported, pending: pagePending, lastProcessedId };
      },
      getCursor: () => getMeta("liveCursor"),
      saveCursor: (next) => setMeta("liveCursor", next),
      pageSize: 100,
      recentWindow: 100,
      maxBackfillPages: 1,
      shouldContinue: withinBudget,
    });
    if (catchUp.imported > 0) imported = true;

    // 2. Sync Hidden / Unhidden incremental cursors while within budget.
    if (withinBudget()) {
      const hiddenId = await getMeta("hiddenChatId");
      const hidden = (hiddenId && dialogs.find((dialog) => dialogMatches(dialog, hiddenId)))
        || dialogs.find((dialog) => String(dialog.title || dialog.entity?.title || "").trim().toLowerCase() === "hidden" && dialog.isChannel && !dialog.entity?.username);
      if (hidden) {
        const hiddenCursors = { ...(await getMeta("hiddenCursors") || {}) };
        for (const [peer, source, caption] of [[hidden.entity, "hidden", "BeanHidden"], [json.entity, "json", "BeanUnhidden"]]) {
          if (!withinBudget()) break;
          const peerKey = String(peer?.id ?? peer?.channelId ?? "");
          const key = `${source}:${peerKey}:${caption}`;
          const minId = Number(hiddenCursors[key] || 0);
          let newest = minId;
          let offsetId = 0;
          while (withinBudget()) {
            const batch = Array.from(await client.getMessages(peer, { search: caption, limit: 100, minId, offsetId }));
            for (const message of batch) {
              if (!withinBudget()) break;
              if (message.message !== caption || Number(message.id) <= minId) continue;
              if (await parse(message, source, peer)) imported = true;
              newest = Math.max(newest, Number(message.id));
            }
            if (batch.length < 100) break;
            const next = Math.min(...batch.map((message) => Number(message.id)));
            if (!next || next <= minId || next === offsetId) break;
            offsetId = next;
          }
          if (newest > Number(hiddenCursors[key] || 0)) {
            hiddenCursors[key] = newest;
            await setMeta("hiddenCursors", hiddenCursors);
          }
        }
      }
    }

    // 3. Sync Folders metadata and incremental root folder channels while within budget.
    if (withinBudget()) {
      const foldersId = await getMeta("foldersChatId");
      let folders = foldersId ? dialogs.find((dialog) => dialogMatches(dialog, foldersId)) : null;
      if (!folders) folders = dialogs.find((dialog) => String(dialog.title || dialog.entity?.title || "").trim().toLowerCase() === "folders");
      if (folders) {
        const folderMessages = Array.from(await client.getMessages(folders.entity, { limit: 30 }));
        for (const message of folderMessages.reverse()) {
          if (!withinBudget()) break;
          if (messageName(message).toLowerCase() === "folders.json" && await parse(message, "metadata", folders.entity)) imported = true;
        }
        const folderState = await getMeta("folderState");
        const rootHistoryCursors = await getMeta("rootHistoryCursors") || {};
        const rootLiveCursors = await getMeta("rootLiveCursors") || {};
        for (const [rootFolderId, channelId] of Object.entries(folderState?.root_channel_ids || {})) {
          if (!withinBudget()) break;
          const rootDialog = dialogs.find((dialog) => dialogMatches(dialog, channelId));
          if (!rootDialog) continue;
          let live = Number(rootLiveCursors[rootFolderId] || 0);
          if (!live) {
            const rootMessages = Array.from(await client.getMessages(rootDialog.entity, { limit: 40 }));
            for (const message of rootMessages.reverse()) {
              if (!withinBudget()) break;
              if (messageName(message).toLowerCase().endsWith(".json") && await parse(message, "folder", rootDialog.entity)) imported = true;
            }
            live = Math.max(0, ...rootMessages.map((message) => Number(message.id)));
          } else {
            const newMessages = Array.from(await client.getMessages(rootDialog.entity, { minId: live, limit: 100, reverse: true }));
            for (const message of newMessages) {
              if (!withinBudget()) break;
              if (messageName(message).toLowerCase().endsWith(".json") && await parse(message, "folder", rootDialog.entity)) imported = true;
              live = Math.max(live, Number(message.id));
            }
          }
          if (live) rootLiveCursors[rootFolderId] = live;
          let historyCursor = Number(rootHistoryCursors[rootFolderId] || 0);
          if (historyCursor !== -1 && withinBudget()) {
            const batch = Array.from(await client.getMessages(rootDialog.entity, { limit: HISTORY_PAGE, offsetId: historyCursor || 0 }));
            if (!batch.length) {
              rootHistoryCursors[rootFolderId] = -1;
            } else {
              for (const message of batch) {
                if (!withinBudget()) break;
                if (messageName(message).toLowerCase().endsWith(".json") && await parse(message, "folder", rootDialog.entity)) imported = true;
              }
              rootHistoryCursors[rootFolderId] = batch.length < HISTORY_PAGE ? -1 : Math.min(...batch.map((message) => Number(message.id)));
            }
            await setMeta("rootHistoryCursors", rootHistoryCursors);
          }
        }
        await setMeta("rootLiveCursors", rootLiveCursors);
      }
    }

    // 4. Advance older JSON history in bounded chunks only while budget remains.
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    let historyComplete = Boolean(await getMeta("historyComplete"));
    let historyScanned = Number(await getMeta("historyScanned") || 0);
    let historyImported = Number(await getMeta("historyImported") || 0);
    if (!historyComplete && windows.length === 0 && withinBudget()) {
      let historyCursor = Number(await getMeta("historyCursor") || 0);
      while (!historyComplete && withinBudget()) {
        const messages = Array.from(await client.getMessages(json.entity, { limit: HISTORY_PAGE, offsetId: historyCursor }));
        if (!messages.length) {
          historyComplete = true;
          await setMeta("historyComplete", true);
          break;
        }
        const nextCursor = Math.min(...messages.map((message) => Number(message.id)));
        for (const message of messages) {
          historyScanned++;
          if (messageName(message).toLowerCase().endsWith(".json") && await parse(message, "json", json.entity)) historyImported++;
        }
        historyCursor = nextCursor;
        await Promise.all([
          setMeta("historyCursor", historyCursor),
          setMeta("historyScanned", historyScanned),
          setMeta("historyImported", historyImported),
        ]);
        imported = true;
        if (messages.length < HISTORY_PAGE) {
          historyComplete = true;
          await setMeta("historyComplete", true);
        } else if (withinBudget()) {
          await new Promise((resolve) => setTimeout(resolve, 120));
        }
      }
    }

    // 5. Resolve upload dates for newly imported items only if budget remains.
    if (importedFiles.size && withinBudget()) {
      const db = await dbReady;
      await resolveUploadDates([...importedFiles.values()], async (ids) => {
        if (!withinBudget()) return [];
        await new Promise((resolve) => setTimeout(resolve, 400));
        return withinBudget() ? client.getMessages(bin.entity, { ids }) : [];
      }, (updates) => saveUploadDates(db, updates));
    }

    const storageSummary = imported && historyComplete ? await updateStorageSummary() : null;
    await setMeta("backgroundSyncAt", Date.now());
    await setMeta("backgroundSyncError", "");
    if (imported && self.registration.showNotification && self.Notification?.permission === "granted") {
      await self.registration.showNotification("Mr. bean backup updated", {
        body: "New Telegram JSON manifests were synced.",
        icon: "/general/favicon.png",
        badge: "/general/favicon.png",
        tag: "bean-gallery-new-files",
      }).catch((error) => console.warn("Background sync notification failed", error));
    }
    for (const windowClient of windows) windowClient.postMessage({ type: "gallery-background-sync", imported, historyComplete, storageSummary });
  } catch (error) {
    await setMeta("backgroundSyncAt", Date.now());
    await setMeta("backgroundSyncError", error.message || String(error));
    throw error;
  } finally {
    await client.disconnect().catch(() => {});
  }
}

async function handleShareTarget(request) {
  try {
    let title = "";
    let text = "";
    let url = "";
    let files = [];
    if (request.method === "POST") {
      const formData = await request.formData();
      title = String(formData.get("title") || "");
      text = String(formData.get("text") || "");
      url = String(formData.get("url") || "");
      files = formData.getAll("media").filter((item) => item instanceof Blob && item.size > 0);
    } else {
      const reqUrl = new URL(request.url);
      title = String(reqUrl.searchParams.get("title") || "");
      text = String(reqUrl.searchParams.get("text") || "");
      url = String(reqUrl.searchParams.get("url") || "");
    }
    if (!title.trim() && !text.trim() && !url.trim() && !files.length) {
      return Response.redirect("/", 303);
    }
    const shareId = await saveSharedPayload({ title, text, url, files });
    return Response.redirect(`/?share=${encodeURIComponent(shareId)}`, 303);
  } catch (error) {
    console.warn("Share target handling failed", error);
    return Response.redirect("/", 303);
  }
}

self.addEventListener("fetch", (event) => {
  const reqUrl = new URL(event.request.url);
  if (reqUrl.origin !== self.location.origin || reqUrl.pathname !== SHARE_TARGET_PATH) return;
  if (event.request.method === "POST" || (event.request.method === "GET" && reqUrl.search)) {
    event.respondWith(handleShareTarget(event.request));
  }
});

self.addEventListener("install", (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
    const existing = clients.find((client) => "focus" in client);
    return existing ? existing.focus() : self.clients.openWindow("/");
  }));
});
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("periodicsync", (event) => {
  if (event.tag === SYNC_TAG) event.waitUntil(syncTelegram());
});
self.addEventListener("sync", (event) => {
  if (event.tag === SYNC_TAG) event.waitUntil(syncTelegram());
});
