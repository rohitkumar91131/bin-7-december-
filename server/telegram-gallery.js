import { transferManifests, visibilityChange, mergeVisibility } from "../src/manifest-transfer.js";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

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

function hiddenChannel(dialogs, store) {
  const id = store.getSyncState("hidden_chat_id");
  const dialog = (id && dialogs.find(item => peerMatches(item, id))) ||
    dialogs.find(item => dialogTitle(item).trim().toLowerCase() === "hidden" && item.isChannel && !item.entity?.username);
  return dialog?.entity || dialog;
}

export class TelegramGalleryService {
  constructor({ auth, store, cacheLimitBytes = Number(process.env.BEAN_MEDIA_CACHE_LIMIT_BYTES) || 2 * 1024 ** 3 }) {
    this.auth = auth;
    this.store = store;
    this.cacheLimitBytes = cacheLimitBytes;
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
    const hidden = hiddenChannel(Array.from(dialogs), this.store);
    const visibilityScans = [
      ...(hidden ? [[hidden, dialogId(hidden), "BeanHidden", "hidden_cursor:" + dialogId(hidden)]] : []),
      [peer, selection.json, "BeanUnhidden", "unhidden_cursor:" + dialogId(peer)],
    ];
    for (const [sourcePeer, chatId, caption, key] of visibilityScans) {
      let offsetId = 0;
      const minId = task.mode === "history" ? 0 : Number(this.store.getSyncState(key) || 0);
      let newest = minId;
      while (true) {
        const batch = Array.from(await client.getMessages(sourcePeer, { limit: 100, minId, offsetId, search: caption }));
        for (const message of batch) {
          if (message.message !== caption || Number(message.id) <= minId) continue;
          if (!await this.processMessage(message, chatId)) throw new Error(`Could not read ${caption} JSON`);
          newest = Math.max(newest, Number(message.id));
          task.progress.imported++;
          task.progress.scanned++;
        }
        if (batch.length < 100) break;
        const next = Math.min(...batch.map(message => Number(message.id)));
        if (!next || next <= minId || next === offsetId) break;
        offsetId = next;
      }
      if (newest > minId || task.mode === "history") this.store.setSyncState(key, newest);
    }
    if (task.mode === "history") this.store.setSyncState("history_complete", true);
    task.phase = "complete";
    task.finished_at = Date.now();
  }

  async processMessage(message, jsonChatId, uploadedBytes = null) {
    if (!message?.media || !messageFilename(message).toLowerCase().endsWith(".json")) return false;
    const downloaded = uploadedBytes || await this.auth.getClient().downloadMedia(message);
    if (!downloaded) return false;
    let manifest;
    try { manifest = JSON.parse(bytesToBuffer(downloaded).toString("utf8").replace(/^\uFEFF/, "")); }
    catch { return false; }
    if (!manifest || manifest.schema !== "ubuntu-linked-backup-v1") return false;
    const uploadedAt = Number(manifest.original_uploaded_at) || messageTimestamp(message);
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
      if (!mergeVisibility(record, previous?.payload, manifest, messageTimestamp(message))) {
        records.delete(record.file_id);
        continue;
      }
      if (record.visibility) {
        record.payload.visibility = record.visibility;
        record.hidden = record.visibility.hidden;
      } else if (previous) {
        record.hidden = Boolean(previous.hidden);
      }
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
      if (!["delete", "hide", "restore", "rename", "replace"].includes(operation?.type) || typeof operation.old_file_id !== "string") continue;
      if (operation.type === "delete") this.store.deleteFile(operation.old_file_id);
      else this.store.setFileHidden(operation.old_file_id, operation.type !== "restore");
    }
    return true;
  }

  async moveManifest(file, destination, jsonPeer, peers, options) {
    const client = this.auth.getClient();
    const source = { ...file.payload, file_id: file.file_id, path: file.path, original_size: file.size };
    const normalized = id => String(id).replace(/^-100/, "");
    const moved = await transferManifests(source, destination, {
      ...options, client, jsonPeer, peerId: dialogId, messageName: messageFilename, manifestTimestamp: messageTimestamp,
      peerForManifestChat: id => peers.find(item => normalized(dialogId(item)) === normalized(id)),
      postManifestToPeer: async (target, manifest, caption) => {
        const upload = new File([JSON.stringify(manifest)], "media-manifest.json", { type: "application/json" });
        const sent = await client.sendFile(target, { file: upload, caption });
        if (!sent?.id || !await this.processMessage(sent, dialogId(target), await upload.arrayBuffer())) {
          throw new Error("Could not confirm the destination manifest");
        }
      },
    });
    if (!moved) throw new Error("Sync the source JSON before moving this file");
  }

  async performAction(fileId, type, input = {}) {
    if (!["hide", "restore", "delete", "rename"].includes(type)) throw new TypeError("Unsupported file action");
    const file = this.store.getFile(fileId);
    if (!file) throw Object.assign(new Error("File not found"), { status: 404 });
    if (type === "hide" && file.hidden) throw new Error("File is already hidden");
    if (type === "restore" && !file.hidden) throw new Error("File is not hidden");
    const selection = this.selection();
    if (!selection?.json) throw new Error("Choose the JSON backup chat before changing files");
    const client = this.auth.getClient();
    const dialogs = Array.from(await client.getDialogs({ limit: 1000 }));
    const jsonDialog = dialogs.find(dialog => peerMatches(dialog, selection.json));
    if (!jsonDialog) throw new Error("Selected JSON chat is unavailable");
    const jsonPeer = jsonDialog.entity || jsonDialog;
    if (type === "hide" || (type === "restore" && file.payload.visibility?.hidden)) {
      const hiding = type === "hide";
      let hidden = hiddenChannel(dialogs, this.store);
      if (!hidden && hiding) hidden = await client.createChannel({ title: "Hidden", about: "Private hidden JSON manifests", megagroup: false });
      if (!dialogId(hidden) || dialogId(hidden) === dialogId(jsonPeer)) throw new Error("Hidden channel unavailable");
      this.store.setSyncState("hidden_chat_id", dialogId(hidden));
      const peers = [...dialogs.map(item => item.entity || item), hidden].filter(Boolean);
      await this.moveManifest(file, hiding ? hidden : jsonPeer, jsonPeer, peers, {
        label: hiding ? "BeanHidden" : "BeanUnhidden",
        visibility: visibilityChange({ ...file.payload, file_id: fileId }, hiding),
      });
      if (hiding && file.liked) this.store.setLike(fileId, false, Date.now(), true);
      return { type, oldFileId: fileId, newFileId: null, file: this.store.getFile(fileId) };
    }
    const batchId = randomUUID();
    let nextPath = file.path;
    let nextFileId = file.file_id;
    let parts = [];
    let assets = [];
    if (type === "rename") {
      const nextName = String(input.name || "").trim();
      if (!nextName || /[\\/\0]/.test(nextName)) throw new TypeError("Enter a filename only");
      const parent = file.path.includes("/") ? file.path.slice(0, file.path.lastIndexOf("/") + 1) : "";
      nextPath = parent + nextName;
      if (nextPath === file.path) throw new TypeError("The file already has that name");
      if (this.store.pathExists(nextPath, fileId)) throw new Error("A file with that path already exists");
      nextFileId = makeFileId(nextPath, file.size, String(file.payload.mtime_ns || "0"));
      parts = (file.payload.parts || []).map(part => ({ path: nextPath, original_size: file.size, mtime_ns: String(file.payload.mtime_ns || "0"), part_id: part.part_id, part_number: part.part_number, total_parts: part.total_parts, size_bytes: part.size_bytes, sha256: part.sha256, telegram_message_id: part.telegram_message_id }));
      assets = (file.payload.assets || []).map(asset => ({ path: nextPath, original_size: file.size, mtime_ns: String(file.payload.mtime_ns || "0"), asset_id: asset.asset_id, kind: asset.kind, size_bytes: asset.size_bytes, sha256: asset.sha256, telegram_message_id: asset.telegram_message_id }));
    }
    const operation = { operation_id: randomUUID(), type, old_file_id: fileId, ...(type === "rename" ? { new_file_id: nextFileId } : {}), path: nextPath, updated_at: Date.now() };
    const manifest = { schema: "ubuntu-linked-backup-v1", batch_id: batchId, parts, assets, gallery_operations: [operation] };
    await mkdir(this.store.dataDir, { recursive: true, mode: 0o700 });
    const filename = path.join(this.store.dataDir, `${randomUUID()}.json`);
    await writeFile(filename, JSON.stringify(manifest), { mode: 0o600 });
    try {
      const message = await client.sendFile(jsonPeer, { file: filename, caption: `Mr. bean ${type}: ${nextPath}` });
      if (!message?.id) throw new Error("Telegram did not confirm the file update");
      const manifestMessage = { ...message, date: message.date || new Date(), media: message.media || { document: { attributes: [{ fileName: `bean-gallery-${type}.json` }] } } };
      await this.processMessage(manifestMessage, selection.json);
      if (type === "rename" && file.liked) {
        this.store.setLike(nextFileId, true, Date.now());
        this.store.setLike(fileId, false, Date.now());
      }
    } finally { await rm(filename, { force: true }); }
    const updated = type === "rename" ? this.store.getFile(nextFileId) : this.store.getFile(fileId);
    return { type, oldFileId: fileId, newFileId: type === "rename" ? nextFileId : null, file: updated };
  }

  async downloadAsset(fileId, kind = "original") {
    if (!/^[a-f0-9]{64}$/i.test(fileId)) throw new TypeError("Invalid file ID");
    if (!["original", "thumbnail"].includes(kind)) throw new TypeError("Asset kind must be original or thumbnail");
    const file = this.store.getFile(fileId);
    if (!file) throw Object.assign(new Error("File not found"), { status: 404 });
    const rows = kind === "thumbnail" ? [...(file.payload.assets || [])].filter(asset => asset.kind === "thumbnail").sort((a, b) => b.manifest_message_id - a.manifest_message_id) : [...(file.payload.parts || [])].sort((a, b) => a.part_number - b.part_number);
    if (!rows.length) throw Object.assign(new Error(kind === "thumbnail" ? "Thumbnail is not available" : "Original file parts are not available"), { status: 404 });
    const cachedPath = path.join(this.store.cacheDir, kind === "thumbnail" ? "thumbnails" : "files", `${fileId}${kind === "thumbnail" ? ".thumb" : ".original"}`);
    const maxAge = kind === "thumbnail" ? 30 * 24 * 60 * 60 * 1000 : 7 * 24 * 60 * 60 * 1000;
    try {
      const info = await stat(cachedPath);
      if (Date.now() - info.mtimeMs <= maxAge) return { path: cachedPath, size: info.size, name: file.name, mime: kind === "thumbnail" ? "image/jpeg" : file.mime, cached: true };
    } catch {}
    const selection = this.selection();
    if (!selection?.bin) throw new Error("Choose the Bin chat before downloading Telegram media");
    const client = this.auth.getClient();
    const dialogs = Array.from(await client.getDialogs({ limit: 1000 }));
    const binDialog = dialogs.find(dialog => peerMatches(dialog, selection.bin));
    if (!binDialog) throw new Error("Selected Bin chat is not available in Telegram dialogs");
    const selectedRows = kind === "thumbnail" ? [rows[0]] : rows;
    const ids = selectedRows.map(row => Number(row.telegram_message_id)).filter(Number.isSafeInteger);
    const messages = Array.from(await client.getMessages(binDialog.entity || binDialog, { ids }));
    const byId = new Map(messages.map(message => [Number(message.id), message]));
    if (ids.some(id => !byId.has(id))) throw new Error("Telegram is missing one or more media parts");
    const records = selectedRows.map(row => ({ message: byId.get(Number(row.telegram_message_id)) }));
    await mkdir(path.dirname(cachedPath), { recursive: true, mode: 0o700 });
    const temporary = `${cachedPath}.${process.pid}.${randomUUID()}.tmp`;
    try {
      const output = await open(temporary, "w", 0o600);
      try {
        for (const [index, record] of records.entries()) {
          const partPath = `${temporary}.${index}`;
          await client.downloadMedia(record.message, { outputFile: partPath });
          for await (const chunk of createReadStream(partPath)) await output.write(chunk);
          await rm(partPath, { force: true });
        }
      } finally { await output.close(); }
      await rename(temporary, cachedPath);
      await this.pruneCache(cachedPath);
    } catch (error) { await rm(temporary, { force: true }); throw error; }
    const info = await stat(cachedPath);
    return { path: cachedPath, size: info.size, name: file.name, mime: kind === "thumbnail" ? "image/jpeg" : file.mime, cached: false };
  }

  async pruneCache(protectedPath) {
    const entries = [];
    for (const directory of [path.join(this.store.cacheDir, "files"), path.join(this.store.cacheDir, "thumbnails")]) {
      let names = [];
      try { names = await readdir(directory); } catch {}
      for (const name of names) {
        const entryPath = path.join(directory, name);
        try { const info = await stat(entryPath); if (info.isFile()) entries.push({ path: entryPath, size: info.size, mtimeMs: info.mtimeMs }); } catch {}
      }
    }
    let total = entries.reduce((sum, entry) => sum + entry.size, 0);
    for (const entry of entries.filter(entry => entry.path !== protectedPath).sort((a, b) => a.mtimeMs - b.mtimeMs)) {
      if (total <= this.cacheLimitBytes) break;
      await rm(entry.path, { force: true }); total -= entry.size;
    }
  }
}
