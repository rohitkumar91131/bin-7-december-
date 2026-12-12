import { TelegramClient } from "teleproto";
import { StringSession } from "teleproto/sessions";

const DB_NAME = "bin-gallery-local";
const BIN_CHAT_ID = "-1005959711219";
const JSON_CHAT_ID = "-1005818508537";
const SYNC_TAG = "bean-gallery-telegram-sync";
const PARSER_VERSION = 3;

const dbReady = new Promise((resolve, reject) => {
  const request = indexedDB.open(DB_NAME, 2);
  request.onupgradeneeded = () => {
    const db = request.result;
    if (!db.objectStoreNames.contains("files")) db.createObjectStore("files", { keyPath: "file_id" });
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
    const store = db.transaction(storeName, method === "get" ? "readonly" : "readwrite").objectStore(storeName);
    const request = method === "get" ? store.get(value) : method === "getAll" ? store.getAll() : store.put(value);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }));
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

async function parseMessage(client, message) {
  if (!message?.media || !messageName(message).toLowerCase().endsWith(".json")) return false;
  const messageId = Number(message.id);
  const processed = await dbRequest("processed", "get", messageId);
  if (processed?.parser_version >= PARSER_VERSION) return false;
  const downloaded = await client.downloadMedia(message);
  if (!downloaded) return false;
  const bytes = downloaded instanceof Blob ? await downloaded.arrayBuffer() : downloaded;
  let manifest;
  try { manifest = JSON.parse(new TextDecoder().decode(bytes).replace(/^\uFEFF/, "")); }
  catch {
    await dbRequest("processed", "put", { message_id: messageId, parser_version: PARSER_VERSION, skipped: "invalid JSON" });
    return false;
  }
  if (manifest?.schema !== "ubuntu-linked-backup-v1") {
    await dbRequest("processed", "put", { message_id: messageId, parser_version: PARSER_VERSION, skipped: "unsupported schema" });
    return false;
  }

  const uploadedAt = toTimestamp(message.date);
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
      part_id: String(part.part_id), batch_id: String(manifest.batch_id), manifest_message_id: messageId,
      part_number: Number(part.part_number || 1), total_parts: Number(part.total_parts || 1),
      size_bytes: Number(part.size_bytes || 0), sha256: part.sha256 || "", telegram_message_id: Number(part.telegram_message_id),
    });
  }
  for (const asset of manifest.assets || []) {
    const record = await ensureFile(asset);
    record.assets.push({
      asset_id: String(asset.asset_id), kind: String(asset.kind || "thumbnail"), batch_id: String(manifest.batch_id),
      manifest_message_id: messageId, size_bytes: Number(asset.size_bytes || 0), sha256: asset.sha256 || "",
      telegram_message_id: Number(asset.telegram_message_id),
    });
  }

  const existingFiles = await dbRequest("files", "getAll");
  for (const record of records.values()) {
    const previous = await dbRequest("files", "get", record.file_id);
    const previousVersion = existingFiles.filter((file) => file.path === record.path)
      .sort((a, b) => Number(b.uploaded_at || 0) - Number(a.uploaded_at || 0)
        || Math.max(0, ...(b.parts || []).map((part) => Number(part.manifest_message_id || 0)))
        - Math.max(0, ...(a.parts || []).map((part) => Number(part.manifest_message_id || 0))))[0];
    if (previousVersion && (!previousVersion.uploaded_at || !uploadedAt || uploadedAt >= previousVersion.uploaded_at)) {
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
    record.uploaded_at = Math.max(uploadedAt, Number(previous?.uploaded_at || 0));
    record.parts = merge(previous?.parts, record.parts, "part_id");
    record.assets = merge(previous?.assets, record.assets, "asset_id");
    await dbRequest("files", "put", record);
  }
  await dbRequest("processed", "put", { message_id: messageId, parser_version: PARSER_VERSION, synced_at: Date.now() });
  return true;
}

async function syncTelegram() {
  const [session, credentials] = await Promise.all([getMeta("telegramSession"), getMeta("telegramApi")]);
  if (!session || !credentials?.apiId || !credentials?.apiHash) return;
  const client = new TelegramClient(new StringSession(session), Number(credentials.apiId), credentials.apiHash, { connectionRetries: 2 });
  try {
    await client.connect();
    if (!await client.checkAuthorization()) throw new Error("Saved Telegram session expired.");
    const dialogs = Array.from(await client.getDialogs({ limit: 1000 }));
    const folderIds = await getMeta("backupFolderIds") || { bin: BIN_CHAT_ID, json: JSON_CHAT_ID };
    const bin = dialogs.find((dialog) => dialogMatches(dialog, folderIds.bin));
    const json = dialogs.find((dialog) => dialogMatches(dialog, folderIds.json));
    if (!bin || !json) throw new Error("Required Telegram backup chats are unavailable.");

    const recent = Array.from(await client.getMessages(json.entity, { limit: 60 }));
    let imported = false;
    for (const message of recent.reverse()) if (await parseMessage(client, message)) imported = true;
    let cursor = Number(await getMeta("liveCursor") || 0);
    if (cursor) {
      const messages = Array.from(await client.getMessages(json.entity, { minId: cursor, limit: 60, reverse: true }));
      for (const message of messages) if (await parseMessage(client, message)) imported = true;
      if (messages.length) cursor = Math.max(cursor, ...messages.map((message) => Number(message.id)));
    } else {
      cursor = Math.max(0, ...recent.map((message) => Number(message.id)));
    }
    if (cursor) await setMeta("liveCursor", cursor);
    await setMeta("backgroundSyncAt", Date.now());
    await setMeta("backgroundSyncError", "");
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const windowClient of windows) windowClient.postMessage({ type: "gallery-background-sync", imported });
  } catch (error) {
    await setMeta("backgroundSyncAt", Date.now());
    await setMeta("backgroundSyncError", error.message || String(error));
    throw error;
  } finally {
    await client.disconnect().catch(() => {});
  }
}

self.addEventListener("install", (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("periodicsync", (event) => {
  if (event.tag === SYNC_TAG) event.waitUntil(syncTelegram());
});
