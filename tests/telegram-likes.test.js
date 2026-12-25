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
  return { root, store, service, sent, id1, id2, close() { store.close(); rmSync(root, { recursive: true, force: true }); } };
}
function eventMessage(id, fileId, liked, updatedAt) { return { id, message: `BEAN_GALLERY_LIKE_V1 ${JSON.stringify({ file_id: fileId, liked, updated_at: updatedAt })}` }; }

test("likes channel sync imports newest records, updates cursor, writes events and filters liked files", async () => {
  const f = setup({ messages: [eventMessage(10, "a".repeat(64), true, 100), eventMessage(9, "b".repeat(64), true, 90), { id: 8, message: "invalid event" }] });
  try {
    const initial = await f.service.sync();
    assert.equal(initial.scanned, 3);
    assert.equal(initial.count, 2);
    assert.equal(f.store.listFiles({ liked: "1" }).items.length, 2);
    assert.equal(f.store.getSyncState("likes_cursor"), 10);
    const unlike = await f.service.setLike(f.id1, false);
    assert.equal(unlike.liked, false);
    assert.match(f.sent[0], /BEAN_GALLERY_LIKE_V1/);
    assert.equal(f.store.getFile(f.id1).liked, false);
    assert.equal((await f.service.sync()).count, 1);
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
