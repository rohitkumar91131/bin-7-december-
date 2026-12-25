import { createHash } from "node:crypto";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDataStore } from "../server/data-store.js";
import { TelegramLikesService } from "../server/telegram-likes.js";

function setup({ dialogs = [{ id: "likes", title: "Likes Private Channel", entity: { id: "likes" } }], messages = [] } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "bean-likes-test-"));
  const store = openDataStore({ dataDir: path.join(root, "data"), cacheDir: path.join(root, "cache") });
  const sent = [];
  const client = {
    async getDialogs() { return dialogs; },
    async getMessages(_peer, options) { if (options.minId) return messages.filter(message => message.id > options.minId).slice(0, options.limit); return messages.filter(message => !options.offsetId || message.id < options.offsetId).slice(0, options.limit); },
    async sendMessage(_peer, payload) { sent.push(payload.message); return { id: 50 }; },
    async createChannel() { return { id: "new-likes" }; },
  };
  const service = new TelegramLikesService({ auth: { getClient: () => client }, store });
  const id1 = "a".repeat(64), id2 = "b".repeat(64);
  store.upsertFiles([{ file_id: id1, name: "one.jpg", path: "one.jpg" }, { file_id: id2, name: "two.jpg", path: "two.jpg" }]);
  return { root, store, service, client, sent, id1, id2, close() { store.close(); rmSync(root, { recursive: true, force: true }); } };
}
function eventMessage(id, fileId, liked, updatedAt) { return { id, message: `BEAN_GALLERY_LIKE_V1 ${JSON.stringify({ file_id: fileId, liked, updated_at: updatedAt })}` }; }

test("likes channel sync imports newest records, updates cursor and filters liked files", async () => {
  const f = setup({ messages: [eventMessage(10, "a".repeat(64), true, 100), eventMessage(9, "b".repeat(64), true, 90), { id: 8, message: "invalid event" }] });
  try {
    const initial = await f.service.sync();
    assert.equal(initial.scanned, 3);
    assert.equal(initial.count, 2);
    assert.equal(f.store.listFiles({ liked: "1" }).items.length, 2);
    assert.equal(f.store.getSyncState("likes_cursor"), 10);
    await assert.rejects(f.service.setLike(f.id1, false), /JSON backup channel/);
    assert.equal(f.sent.length, 0);
    await assert.rejects(f.service.setLike("missing", true), error => error.status === 404);
    await assert.rejects(f.service.setLike(f.id2, "yes"), /liked must be true or false/);
  } finally { f.close(); }
});

test("missing Likes channel is created and concurrent sync is rejected", async () => {
  const f = setup({ dialogs: [] });
  try {
    const result = await f.service.resolvePeer();
    assert.equal(result.id, "new-likes");
    assert.equal(f.store.getSyncState("likes_chat_id"), "new-likes");
    f.service.syncing = true;
    await assert.rejects(f.service.sync(), /already running/);
  } finally { f.close(); }
});

test("likes arriving before gallery indexing are retained", async () => {
  const f = setup({ messages: [eventMessage(5, "late", true, 100)] });
  try {
    await f.service.sync();
    f.store.upsertFiles([{ file_id: "late", name: "late.jpg" }]);
    assert.equal(f.store.getFile("late").liked, true);
  } finally { f.close(); }
});

test("like and unlike move only the selected manifest, including its preview, across devices", async () => {
  const dialogs = ["json","likes"].map(id => ({ id, title: id === "likes" ? "Likes Private Channel" : "Json", entity: { id } }));
  const a = setup({ dialogs }), b = setup({ dialogs });
  const channels = { json: [], likes: [] };
  const target = { path: "one.jpg", original_size: 12, mtime_ns: "7", part_id: "one", telegram_message_id: 41 };
  const other = { ...target, path: "two.jpg", part_id: "two", telegram_message_id: 42 };
  const id = createHash("sha256").update(["one.jpg", "12", "7"].join("\0")).digest("hex");
  let counter = 0;
  const post = (peer, file, caption) => {
    const sent = { id: ++counter, media: {}, file, message: caption, date: 1700000000 };
    channels[peer].unshift(sent);
    return sent;
  };
  const first = post("json", new File([JSON.stringify({
    schema: "ubuntu-linked-backup-v1", batch_id: "shared", parts: [target, other],
    assets: [{ ...target, asset_id: "preview", telegram_message_id: 43 }],
  })], "media-manifest.json"), "Backup");
  try {
    for (const f of [a,b]) {
      f.store.setSyncState("backup_chats", { json: "json", bin: "bin" });
      f.client.getMessages = async (peer, { ids, search, minId }) => channels[peer.id].filter(m =>
        ids ? ids.includes(m.id) : m.id > minId && (!search || m.message.includes(search)));
      f.client.downloadMedia = message => message.file.arrayBuffer();
      f.client.sendFile = async (peer, { file, caption }) => post(peer.id, file, caption);
      f.client.deleteMessages = async (peer, ids) => { channels[peer.id] = channels[peer.id].filter(m => !ids.includes(m.id)); };
    }
    await a.service.gallery.processMessage(first, "json");
    await a.service.setLike(id, true);
    const payload = async peer => JSON.parse(await channels[peer][0].file.text());
    assert.deepEqual((await payload("json")).parts, [other]);
    assert.deepEqual((await payload("likes")).parts, [target]);
    assert.equal((await payload("likes")).assets[0].telegram_message_id, 43);
    await b.service.sync();
    assert.equal(b.store.getFile(id).liked, true);
    await b.service.setLike(id, false);
    assert.equal(channels.likes.length, 0);
    assert.deepEqual((await payload("json")).parts, [target]);
    assert.equal(channels.json.length, 2);
    await a.service.sync();
    assert.equal(a.store.getFile(id).liked, false);
    assert.equal(a.sent.length + b.sent.length, 0);
  } finally { a.close(); b.close(); }
});
