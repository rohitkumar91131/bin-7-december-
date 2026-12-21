import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDataStore } from "../server/data-store.js";
import { TelegramGalleryService } from "../server/telegram-gallery.js";

function setup(messages = []) {
  const root = mkdtempSync(path.join(os.tmpdir(), "bean-gallery-test-"));
  const store = openDataStore({ dataDir: path.join(root, "data"), cacheDir: path.join(root, "cache") });
  const calls = [];
  const mediaDownloads = [];
  const dialogs = [
    { id: "bin", title: "Bin", entity: { id: "bin" }, isChannel: true },
    { id: "json", title: "JSON", entity: { id: "json" }, isChannel: true },
  ];
  const client = {
    nextId: 500,
    async getDialogs() { return dialogs; },
    async getMessages(peer, options) { calls.push([peer.id, options]); if (options.ids) return messages.filter(message => options.ids.includes(message.id)); return messages.filter(message => !options.offsetId || message.id < options.offsetId).slice(0, options.limit); },
    async sendFile(peer, options) { const body = readFileSync(options.file, "utf8"); return { id: this.nextId++, date: new Date(), media: { document: { attributes: [{ fileName: "update.json" }] } }, body, peer }; },
    async downloadMedia(message, options) { mediaDownloads.push(message.id); if (options?.outputFile) { writeFileSync(options.outputFile, message.data || message.body); return options.outputFile; } return Buffer.from(message.body); },
  };
  const auth = { getClient: () => client };
  const gallery = new TelegramGalleryService({ auth, store });
  return { root, store, gallery, calls, client, mediaDownloads, close() { store.close(); rmSync(root, { recursive: true, force: true }); } };
}
function manifestMessage(id, manifest, name = "backup.json") {
  return { id, date: 1_700_000_000 + id, media: { document: { attributes: [{ fileName: name }] } }, body: JSON.stringify(manifest) };
}
function manifest(overrides = {}) {
  return { schema: "ubuntu-linked-backup-v1", batch_id: "batch-1", parts: [{ part_id: "part-1", path: "Photos/one.jpg", original_size: 101, mtime_ns: "1700000000000000000", part_number: 1, total_parts: 1, telegram_message_id: 77, sha256: "sum" }], assets: [{ asset_id: "asset-1", kind: "thumbnail", path: "Photos/one.jpg", original_size: 101, mtime_ns: "1700000000000000000", telegram_message_id: 78 }], ...overrides };
}

test("chat discovery and selection validate distinct available Bin/JSON chats", async () => {
  const f = setup();
  try {
    assert.deepEqual((await f.gallery.dialogs()).map(dialog => dialog.title), ["Bin", "JSON"]);
    assert.equal(f.gallery.selection(), null);
    await assert.rejects(f.gallery.setSelection({ binId: "bin", jsonId: "bin" }), /different/);
    await assert.rejects(f.gallery.setSelection({ binId: "missing", jsonId: "json" }), /unavailable/);
    const selection = await f.gallery.setSelection({ binId: "bin", jsonId: "json" });
    assert.equal(selection.bin, "bin");
    assert.equal(f.gallery.selection().json, "json");
    assert.throws(() => f.gallery.startSync("unknown"), /latest or history/);
  } finally { f.close(); }
});

test("latest sync scans JSON manifests, indexes file parts and applies delete/hide operations", async () => {
  const input = [
    manifestMessage(10, manifest({ gallery_operations: [{ type: "hide", old_file_id: "obsolete" }] })),
    manifestMessage(9, { schema: "unsupported" }),
    manifestMessage(8, manifest(), "notes.txt"),
  ];
  const f = setup(input);
  try {
    f.store.upsertFiles([{ file_id: "obsolete", name: "old.jpg" }]);
    await f.gallery.setSelection({ binId: "bin", jsonId: "json" });
    assert.equal(f.gallery.syncStatus().phase, "idle");
    const queued = f.gallery.startSync("latest");
    assert.equal(queued.phase, "queued");
    for (let i = 0; i < 100 && ["queued", "running"].includes(f.gallery.syncStatus().phase); i++) await new Promise(resolve => setTimeout(resolve, 5));
    const status = f.gallery.syncStatus();
    assert.equal(status.phase, "complete");
    assert.equal(status.progress.scanned, 3);
    assert.equal(status.progress.imported, 1);
    const page = f.store.listFiles({ q: "one", limit: 10 });
    assert.equal(page.items.length, 1);
    assert.equal(page.items[0].payload.parts[0].telegram_message_id, 77);
    assert.equal(page.items[0].payload.assets[0].kind, "thumbnail");
    assert.equal(f.store.getFile("obsolete").hidden, true);
    assert.equal(f.calls[0][0], "json");
    assert.equal(f.calls[0][1].limit, 60);
  } finally { f.close(); }
});

test("manifest parser rejects malformed JSON and merges newer manifest parts by stable ID", async () => {
  const f = setup();
  try {
    assert.throws(() => f.gallery.startSync("latest"), /Choose the JSON/);
    const malformed = manifestMessage(1, {}, "not-json.json");
    malformed.body = "{";
    assert.equal(await f.gallery.processMessage(malformed, "json"), false);
    const first = manifestMessage(1, manifest());
    const second = manifestMessage(2, manifest({ batch_id: "batch-2", parts: [{ ...manifest().parts[0], part_id: "part-2", telegram_message_id: 99 }], assets: [] }));
    assert.equal(await f.gallery.processMessage(first, "json"), true);
    assert.equal(await f.gallery.processMessage(second, "json"), true);
    const record = f.store.listFiles({ q: "one" }).items[0];
    assert.deepEqual(record.payload.parts.map(part => part.part_id).sort(), ["part-1", "part-2"]);
    assert.equal(record.payload.parts.find(part => part.part_id === "part-2").telegram_message_id, 99);
  } finally { f.close(); }
});

test("original parts and thumbnail stream to disk cache and are reused", async () => {
  const media = [{ id: 11, data: Buffer.from("ABC") }, { id: 12, data: Buffer.from("DEF") }, { id: 13, data: Buffer.from("THUMB") }];
  const f = setup(media);
  const fileId = "a".repeat(64);
  try {
    f.store.upsertFiles([{ file_id: fileId, name: "six.txt", path: "six.txt", mime: "text/plain", size: 6, payload: {
      parts: [{ part_number: 1, telegram_message_id: 11 }, { part_number: 2, telegram_message_id: 12 }],
      assets: [{ kind: "thumbnail", telegram_message_id: 13, manifest_message_id: 1 }],
    } }]);
    f.store.setSyncState("backup_chats", { bin: "bin", json: "json" });
    const original = await f.gallery.downloadAsset(fileId, "original");
    assert.equal(readFileSync(original.path, "utf8"), "ABCDEF");
    const cached = await f.gallery.downloadAsset(fileId, "original");
    assert.equal(cached.cached, true);
    assert.equal(f.mediaDownloads.length, 2);
    const old = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
    utimesSync(original.path, old, old);
    assert.equal((await f.gallery.downloadAsset(fileId, "original")).cached, false);
    assert.equal(f.mediaDownloads.length, 4);
    const thumbnail = await f.gallery.downloadAsset(fileId, "thumbnail");
    assert.equal(readFileSync(thumbnail.path, "utf8"), "THUMB");
    assert.equal(thumbnail.mime, "image/jpeg");
    await assert.rejects(f.gallery.downloadAsset("bad", "original"), /Invalid file ID/);
    await assert.rejects(f.gallery.downloadAsset(fileId, "video"), /Asset kind/);
    await assert.rejects(f.gallery.downloadAsset("b".repeat(64), "original"), error => error.status === 404);
  } finally { f.close(); }
});

test("hide, restore, rename and delete publish operations and update the local index", async () => {
  const f = setup();
  try {
    await f.gallery.setSelection({ binId: "bin", jsonId: "json" });
    const initialMessage = manifestMessage(5, manifest());
    await f.gallery.processMessage(initialMessage, "json");
    const originalId = f.store.listFiles({ q: "one" }).items[0].file_id;
    await assert.rejects(f.gallery.performAction(originalId, "unsupported"), /Unsupported/);
    await f.gallery.performAction(originalId, "hide");
    assert.equal(f.store.getFile(originalId).hidden, true);
    await assert.rejects(f.gallery.performAction(originalId, "hide"), /already hidden/);
    await f.gallery.performAction(originalId, "restore");
    assert.equal(f.store.getFile(originalId).hidden, false);
    await assert.rejects(f.gallery.performAction(originalId, "rename", { name: "../unsafe.jpg" }), /filename only/);
    const renamed = await f.gallery.performAction(originalId, "rename", { name: "renamed.jpg" });
    assert.notEqual(renamed.newFileId, originalId);
    assert.equal(renamed.file.name, "renamed.jpg");
    assert.equal(f.store.getFile(originalId).hidden, true);
    await f.gallery.performAction(renamed.newFileId, "delete");
    assert.equal(f.store.getFile(renamed.newFileId), null);
    assert.equal(f.store.countFiles(), 0);
  } finally { f.close(); }
});
