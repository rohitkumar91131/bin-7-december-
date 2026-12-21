import { createHash, randomUUID } from "node:crypto";

function dialogId(dialog) {
  const value = dialog?.id ?? dialog?.entity?.id ?? dialog?.entity?.channelId ?? dialog?.entity?.chatId;
  return value === undefined || value === null ? "" : String(value);
}
function dialogTitle(dialog) {
  return String(dialog?.title || dialog?.entity?.title || dialog?.entity?.username || `Telegram chat ${dialogId(dialog)}`);
}
function messageFilename(message) {
  return message?.file?.name || message?.media?.document?.attributes?.find(attribute => attribute.fileName)?.fileName || "";
}
function messageTimestamp(message) {
  const value = message?.date instanceof Date ? message.date.getTime() : Number(message?.date || 0);
  return value > 0 ? (value < 1e12 ? value * 1000 : value) : Date.now();
}
function makeFileId(filePath, size, mtimeNs) {
  return createHash("sha256").update(`${filePath}\0${size}\0${mtimeNs}`).digest("hex");
}
function bytesToBuffer(data) {
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof Uint8Array) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  throw new TypeError("Telegram returned a non-binary manifest body");
}
function extension(filePath) { return (filePath.split(".").pop() || "").toLowerCase(); }
function mimeFor(filePath) {
  const ext = extension(filePath);
  return ({ jpg:"image/jpeg",jpeg:"image/jpeg",png:"image/png",webp:"image/webp",gif:"image/gif",avif:"image/avif",bmp:"image/bmp",mp4:"video/mp4",mkv:"video/x-matroska",mov:"video/quicktime",webm:"video/webm",mp3:"audio/mpeg",wav:"audio/wav",ogg:"audio/ogg",m4a:"audio/mp4",pdf:"application/pdf",csv:"text/csv",html:"text/html",htm:"text/html" })[ext] || "application/octet-stream";
}
function fileDate(mtimeNs) {
  const milliseconds = Number(mtimeNs || 0) / 1e6;
  if (!Number.isFinite(milliseconds) || milliseconds <= 0) return "";
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(milliseconds));
}
function peerMatches(dialog, id) {
  const expected = String(id);
  return [dialog?.id, dialog?.entity?.id, dialog?.entity?.channelId, dialog?.entity?.chatId].some(value => value !== undefined && String(value) === expected);
}

export class TelegramGalleryService {
  constructor({ auth, store }) {
    this.auth = auth;
    this.store = store;
    this.syncTask = null;
  }

  async dialogs() {
    const client = this.auth.getClient();
    const rows = Array.from(await client.getDialogs({ limit: 1000 }));
    return rows.map(dialog => ({ id: dialogId(dialog), title: dialogTitle(dialog), isUser: Boolean(dialog?.isUser), isGroup: Boolean(dialog?.isGroup), isChannel: Boolean(dialog?.isChannel) })).filter(dialog => dialog.id);
  }

  selection() { return this.store.getSyncState("backup_chats") || null; }

  async setSelection({ binId, jsonId }) {
    const bin = String(binId || "");
    const json = String(jsonId || "");
    if (!bin || !json || bin === json) throw new TypeError("Choose two different Telegram chats for Bin and JSON");
    const dialogs = await this.dialogs();
    if (!dialogs.some(dialog => dialog.id === bin) || !dialogs.some(dialog => dialog.id === json)) throw new TypeError("Selected Telegram chat is unavailable");
    const value = { bin, json, updated_at: Date.now() };
    this.store.setSyncState("backup_chats", value);
    return value;
  }

  syncStatus() { return this.syncTask ? { ...this.syncTask, progress: { ...this.syncTask.progress } } : { phase: "idle", mode: null, progress: { scanned: 0, imported: 0 } }; }

  startSync(mode = "latest") {
    if (!["latest", "history"].includes(mode)) throw new TypeError("Sync mode must be latest or history");
    if (this.syncTask && ["queued", "running"].includes(this.syncTask.phase)) throw new Error("A Telegram sync is already running");
    const selection = this.selection();
    if (!selection?.json) throw new Error("Choose the JSON backup chat before syncing");
    this.syncTask = { id: randomUUID(), mode, phase: "queued", started_at: Date.now(), finished_at: null, error: null, progress: { scanned: 0, imported: 0 } };
    const taskId = this.syncTask.id;
    setImmediate(() => this.runSync(taskId).catch(error => {
      if (this.syncTask?.id !== taskId) return;
      this.syncTask.phase = "failed";
      this.syncTask.error = error.message;
      this.syncTask.finished_at = Date.now();
    }));
    return this.syncStatus();
  }

  async runSync(taskId) {
    if (this.syncTask?.id !== taskId) return;
    const task = this.syncTask;
    task.phase = "running";
    const selection = this.selection();
    const dialogs = await this.auth.getClient().getDialogs({ limit: 1000 });
    const jsonDialog = Array.from(dialogs).find(dialog => peerMatches(dialog, selection.json));
    if (!jsonDialog) throw new Error("Selected JSON chat is not available in Telegram dialogs");
    const peer = jsonDialog.entity || jsonDialog;
    const client = this.auth.getClient();
    let offsetId = task.mode === "history" ? Number(this.store.getSyncState("history_offset_id") || 0) : 0;
    let done = false;
    while (!done) {
      const limit = task.mode === "latest" ? 60 : 100;
      const messages = Array.from(await client.getMessages(peer, { limit, ...(offsetId ? { offsetId } : {}) }));
      if (!messages.length) { done = true; break; }
      for (const message of messages) {
        task.progress.scanned++;
        if (await this.processMessage(message, selection.json)) task.progress.imported++;
      }
      const oldest = messages.at(-1);
      const nextOffset = Number(oldest?.id || 0);
      if (!nextOffset || nextOffset === offsetId) { done = true; break; }
      offsetId = nextOffset;
      if (task.mode === "history") this.store.setSyncState("history_offset_id", offsetId);
      if (task.mode === "latest" || messages.length < limit) done = true;
    }
    if (task.mode === "history") this.store.setSyncState("history_complete", true);
    task.phase = "complete";
    task.finished_at = Date.now();
  }

  async processMessage(message, jsonChatId) {
    if (!message?.media || !messageFilename(message).toLowerCase().endsWith(".json")) return false;
    const downloaded = await this.auth.getClient().downloadMedia(message);
    if (!downloaded) return false;
    let manifest;
    try { manifest = JSON.parse(bytesToBuffer(downloaded).toString("utf8").replace(/^\uFEFF/, "")); }
    catch { return false; }
    if (!manifest || manifest.schema !== "ubuntu-linked-backup-v1") return false;
    const uploadedAt = messageTimestamp(message);
    const partsById = new Map();
    const assetsById = new Map();
    const records = new Map();
    const getRecord = entry => {
      const filePath = String(entry?.path || "");
      if (!filePath) return null;
      const originalSize = Number(entry.original_size || 0);
      const mtimeNs = String(entry.mtime_ns || "0");
      const id = makeFileId(filePath, originalSize, mtimeNs);
      if (!records.has(id)) records.set(id, { file_id: id, name: filePath.split("/").at(-1) || filePath, path: filePath, mime: mimeFor(filePath), size: originalSize, modified_at: uploadedAt, hidden: false, payload: { original_size: originalSize, mtime_ns: mtimeNs, file_date: fileDate(mtimeNs), extension: extension(filePath), uploaded_at: uploadedAt, parts: [], assets: [] } });
      return records.get(id);
    };
    for (const part of Array.isArray(manifest.parts) ? manifest.parts : []) {
      const record = getRecord(part); if (!record) continue;
      const row = { part_id: String(part.part_id || ""), batch_id: String(manifest.batch_id || ""), manifest_message_id: Number(message.id || 0), part_number: Number(part.part_number || 1), total_parts: Number(part.total_parts || 1), size_bytes: Number(part.size_bytes || 0), sha256: String(part.sha256 || ""), telegram_message_id: Number(part.telegram_message_id || 0), manifest_chat_id: jsonChatId };
      partsById.set(`${record.file_id}:${row.part_id}`, { record, row });
    }
    for (const asset of Array.isArray(manifest.assets) ? manifest.assets : []) {
      const record = getRecord(asset); if (!record) continue;
      const row = { asset_id: String(asset.asset_id || ""), kind: String(asset.kind || "thumbnail"), batch_id: String(manifest.batch_id || ""), manifest_message_id: Number(message.id || 0), size_bytes: Number(asset.size_bytes || 0), sha256: String(asset.sha256 || ""), telegram_message_id: Number(asset.telegram_message_id || 0), manifest_chat_id: jsonChatId };
      assetsById.set(`${record.file_id}:${row.asset_id}`, { record, row });
    }
    for (const { record, row } of partsById.values()) record.payload.parts.push(row);
    for (const { record, row } of assetsById.values()) record.payload.assets.push(row);
    for (const record of records.values()) {
      const previous = this.store.getFile(record.file_id);
      if (previous) {
        const merge = (oldRows, newRows, key) => [...new Map([...(oldRows || []), ...newRows].map(row => [row[key], row])).values()];
        record.payload.parts = merge(previous.payload?.parts, record.payload.parts, "part_id");
        record.payload.assets = merge(previous.payload?.assets, record.payload.assets, "asset_id");
        record.payload.uploaded_at = Math.max(Number(previous.payload?.uploaded_at || 0), uploadedAt);
      }
    }
    this.store.upsertFiles([...records.values()]);
    const operations = Array.isArray(manifest.gallery_operations) ? manifest.gallery_operations : [];
    for (const operation of operations) {
      if (!["delete", "hide", "restore"].includes(operation?.type) || typeof operation.old_file_id !== "string") continue;
      this.store.setFileHidden(operation.old_file_id, operation.type !== "restore");
    }
    return true;
  }
}
