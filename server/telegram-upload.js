import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

function idOf(dialog) { return String(dialog?.id ?? dialog?.entity?.id ?? dialog?.entity?.channelId ?? dialog?.entity?.chatId ?? ""); }
function hasId(dialog, id) { return [dialog?.id, dialog?.entity?.id, dialog?.entity?.channelId, dialog?.entity?.chatId].some(value => value !== undefined && String(value) === String(id)); }
function safeName(input) {
  const name = String(input || "").replaceAll("\\", "/").split("/").at(-1).replace(/[\x00-\x1f\x7f]/g, "").trim();
  if (!name || name === "." || name === "..") throw new TypeError("A valid upload filename is required");
  return name.slice(0, 240);
}
function numericProgress(value) {
  try { return Number(value?.toString?.() ?? value); } catch { return 0; }
}

export class TelegramUploadService {
  constructor({ auth, gallery, store, maxFileBytes = Number(process.env.BEAN_MAX_UPLOAD_BYTES) || 1_900_000_000 }) {
    this.auth = auth;
    this.gallery = gallery;
    this.store = store;
    this.maxFileBytes = maxFileBytes;
    this.jobs = new Map();
    this.stagingDir = path.join(store.dataDir, "staging");
  }

  createJob({ name, size, mime, mtimeNs }) {
    const cleanName = safeName(name);
    const byteSize = Number(size);
    if (!Number.isSafeInteger(byteSize) || byteSize < 0 || byteSize > this.maxFileBytes) throw new TypeError(`File size must be between 0 and ${this.maxFileBytes} bytes`);
    const id = randomUUID();
    const job = { id, name: cleanName, size: byteSize, mime: String(mime || "application/octet-stream"), mtime_ns: String(mtimeNs || Date.now() * 1_000_000), phase: "created", received: 0, sent: 0, error: null, created_at: Date.now(), finished_at: null, file_id: null };
    this.jobs.set(id, job);
    return this.publicJob(job);
  }

  publicJob(job) {
    if (!job) return null;
    return { id: job.id, name: job.name, size: job.size, mime: job.mime, phase: job.phase, received: job.received, sent: job.sent, error: job.error, created_at: job.created_at, finished_at: job.finished_at, file_id: job.file_id };
  }

  status(id) { return this.publicJob(this.jobs.get(id)); }

  async receiveAndUpload(id, requestStream) {
    const job = this.jobs.get(id);
    if (!job) throw Object.assign(new Error("Upload job not found"), { status: 404 });
    if (job.phase !== "created") throw Object.assign(new Error("Upload content was already received"), { status: 409 });
    await mkdir(this.stagingDir, { recursive: true, mode: 0o700 });
    const stagedPath = path.join(this.stagingDir, `${job.id}.upload`);
    job.phase = "receiving";
    try {
      const meter = new Transform({ transform: (chunk, _encoding, callback) => {
        job.received += chunk.length;
        if (job.received > this.maxFileBytes || job.received > job.size) return callback(new Error("Upload body exceeded the declared file size"));
        callback(null, chunk);
      } });
      await pipeline(requestStream, meter, createWriteStream(stagedPath, { flags: "wx", mode: 0o600 }));
      if (job.received !== job.size) throw new Error(`Upload ended early (${job.received} of ${job.size} bytes)`);
      job.phase = "sending";
      const checksum = await this.hashFile(stagedPath);
      const { client, binPeer, jsonPeer, jsonChatId } = await this.resolvePeers();
      const sent = await client.sendFile(binPeer, {
        file: stagedPath,
        forceDocument: true,
        caption: job.name.replace(/\.[^.]+$/, ""),
        progressCallback: (done, total) => {
          const totalBytes = numericProgress(total) || job.size;
          job.sent = Math.min(job.size, numericProgress(done));
          if (totalBytes > 0 && job.size === 0) job.sent = totalBytes;
        },
      });
      const mediaMessages = (Array.isArray(sent) ? sent : [sent]).filter(message => Number(message?.id) > 0);
      if (!mediaMessages.length) throw new Error("Telegram did not confirm the uploaded media");
      job.phase = "publishing";
      const filePath = job.name;
      const fileId = createHash("sha256").update(`${filePath}\0${job.size}\0${job.mtime_ns}`).digest("hex");
      const batchId = randomUUID();
      const parts = mediaMessages.map((message, index) => ({
        part_id: randomUUID(), path: filePath, original_size: job.size, mtime_ns: job.mtime_ns,
        part_number: index + 1, total_parts: mediaMessages.length, size_bytes: job.size,
        sha256: checksum, telegram_message_id: Number(message.id),
      }));
      const manifest = { schema: "ubuntu-linked-backup-v1", batch_id: batchId, parts, assets: [] };
      const manifestPath = path.join(this.stagingDir, `${job.id}.json`);
      await writeFile(manifestPath, JSON.stringify(manifest), { mode: 0o600 });
      try {
        const manifestMessage = await client.sendFile(jsonPeer, { file: manifestPath, caption: "Mr. bean Node upload" });
        if (!manifestMessage?.id) throw new Error("Telegram did not confirm the JSON manifest");
      } finally { await rm(manifestPath, { force: true }); }
      const uploadedAt = Date.now();
      this.store.upsertFiles([{ file_id: fileId, name: job.name, path: filePath, mime: job.mime, size: job.size, modified_at: uploadedAt, payload: {
        original_size: job.size, mtime_ns: job.mtime_ns, uploaded_at: uploadedAt,
        parts: parts.map(part => ({ ...part, batch_id: batchId, manifest_chat_id: jsonChatId })), assets: [],
      } }]);
      job.file_id = fileId;
      job.phase = "complete";
      job.sent = job.size;
      job.finished_at = Date.now();
      return this.publicJob(job);
    } catch (error) {
      job.phase = "failed";
      job.error = error.message;
      job.finished_at = Date.now();
      throw error;
    } finally { await rm(stagedPath, { force: true }); }
  }

  async hashFile(filePath) {
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(filePath)) hash.update(chunk);
    return hash.digest("hex");
  }

  async resolvePeers() {
    const selection = this.gallery.selection();
    if (!selection?.bin || !selection?.json) throw new Error("Choose Bin and JSON backup chats before uploading");
    const client = this.auth.getClient();
    const dialogs = Array.from(await client.getDialogs({ limit: 1000 }));
    const binDialog = dialogs.find(dialog => hasId(dialog, selection.bin));
    const jsonDialog = dialogs.find(dialog => hasId(dialog, selection.json));
    if (!binDialog || !jsonDialog) throw new Error("Selected backup chats are unavailable");
    return { client, binPeer: binDialog.entity || binDialog, jsonPeer: jsonDialog.entity || jsonDialog, jsonChatId: idOf(jsonDialog) };
  }
}
