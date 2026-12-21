import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { Readable } from "node:stream";
import os from "node:os";
import path from "node:path";
import { openDataStore } from "../server/data-store.js";
import { TelegramUploadService } from "../server/telegram-upload.js";

function setup({ failMedia = false, maxFileBytes = 1000 } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "bean-upload-test-"));
  const store = openDataStore({ dataDir: path.join(root, "data"), cacheDir: path.join(root, "cache") });
  const sent = [];
  let messageId = 100;
  const client = {
    async getDialogs() { return [{ id: "bin", entity: { id: "bin" } }, { id: "json", entity: { id: "json" } }]; },
    async sendFile(peer, options) {
      if (failMedia && peer.id === "bin") throw new Error("Telegram upload failed");
      if (peer.id === "json") sent.push(JSON.parse(readFileSync(options.file, "utf8")));
      options.progressCallback?.(10, 10);
      return { id: messageId++ };
    },
  };
  const gallery = { selection: () => ({ bin: "bin", json: "json" }) };
  const service = new TelegramUploadService({ auth: { getClient: () => client }, gallery, store, maxFileBytes });
  return { root, store, service, sent, close() { store.close(); rmSync(root, { recursive: true, force: true }); } };
}

test("upload job validates metadata and streams file, publishes Telegram manifest, indexes it and cleans staging", async () => {
  const f = setup();
  try {
    assert.throws(() => f.service.createJob({ name: "../bad.txt", size: -1 }), /File size/);
    const job = f.service.createJob({ name: "../../notes.txt", size: 10, mime: "text/plain", mtimeNs: "1700000000000000000" });
    assert.equal(job.name, "notes.txt");
    assert.equal(f.service.status("missing"), null);
    await assert.rejects(f.service.receiveAndUpload(job.id, Readable.from([Buffer.from("short")])), /ended early/);
    assert.equal(f.service.status(job.id).phase, "failed");
    const good = f.service.createJob({ name: "notes.txt", size: 10, mime: "text/plain", mtimeNs: "1700000000000000000" });
    const finished = await f.service.receiveAndUpload(good.id, Readable.from([Buffer.from("01234"), Buffer.from("56789")]));
    assert.equal(finished.phase, "complete");
    assert.equal(finished.sent, 10);
    assert.equal(f.sent.length, 1);
    assert.equal(f.sent[0].schema, "ubuntu-linked-backup-v1");
    assert.equal(f.sent[0].parts[0].path, "notes.txt");
    assert.equal(f.sent[0].parts[0].total_parts, 1);
    assert.equal(f.store.getFile(finished.file_id).payload.parts[0].telegram_message_id, 100);
    assert.equal(statSync(f.service.stagingDir).isDirectory(), true);
  } finally { f.close(); }
});

test("upload body size limit and Telegram failures mark jobs failed", async () => {
  const f = setup({ failMedia: true, maxFileBytes: 5 });
  try {
    assert.throws(() => f.service.createJob({ name: "large.bin", size: 6 }), /File size/);
    const job = f.service.createJob({ name: "five.bin", size: 5 });
    await assert.rejects(f.service.receiveAndUpload(job.id, Readable.from([Buffer.from("12345")])), /Telegram upload failed/);
    assert.equal(f.service.status(job.id).phase, "failed");
    assert.match(f.service.status(job.id).error, /Telegram upload failed/);
    await assert.rejects(f.service.receiveAndUpload(job.id, Readable.from([Buffer.from("12345")])), /already received/);
  } finally { f.close(); }
});
