import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDataStore } from "../server/data-store.js";
import { TelegramFolderService } from "../server/telegram-folders.js";

function folderMessage(id, state) { return { id, media: { document: { attributes: [{ fileName: "folders.json" }] } }, data: Buffer.from(JSON.stringify({ schema: "bean-gallery-folders-v1", ...state })) }; }
function setup({ dialogs = [{ id: "folders", title: "Folders", entity: { id: "folders" } }], messages = [] } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "bean-folders-test-"));
  const store = openDataStore({ dataDir: path.join(root, "data"), cacheDir: path.join(root, "cache") });
  store.upsertFiles([{ file_id: "a".repeat(64), name: "one.jpg", path: "one.jpg" }]);
  const sent = [];
  let nextId = 40;
  const client = {
    async getDialogs() { return dialogs; },
    async createChannel() { return { id: "new-folders" }; },
    async getMessages() { return messages; },
    async downloadMedia(message) { return message.data; },
    async sendFile(peer, options) { const payload = JSON.parse(readFileSync(options.file, "utf8")); sent.push({ peer, caption: options.caption, payload }); return { id: nextId++ }; },
  };
  const service = new TelegramFolderService({ auth: { getClient: () => client }, store });
  return { root, store, service, sent, close() { store.close(); rmSync(root, { recursive: true, force: true }); } };
}

test("folder sync selects the highest revision from Telegram", async () => {
  const f = setup({ messages: [folderMessage(8, { revision: 3, folders: [{ id: "old", name: "Old" }], assignments: {} }), folderMessage(9, { revision: 4, folders: [{ id: "new", name: "New", parentId: null }], assignments: {} })] });
  try {
    const result = await f.service.sync();
    assert.equal(result.synced, true);
    assert.equal(result.revision, 4);
    assert.equal(result.folders[0].name, "New");
  } finally { f.close(); }
});

test("folder create, rename, move and delete publish compatible folder state", async () => {
  const f = setup();
  try {
    await assert.rejects(f.service.create({ name: "../bad" }), /valid folder name/);
    const parent = await f.service.create({ name: "Media" });
    const child = await f.service.create({ name: "Photos", parentId: parent.id });
    await assert.rejects(f.service.create({ name: "Media" }), /already exists/);
    await assert.rejects(f.service.remove(parent.id), /child folders/);
    await f.service.rename(child.id, "Images");
    await f.service.move("a".repeat(64), { folderId: child.id, hiddenFromHome: true });
    assert.equal(f.store.listFiles({ folderId: child.id }).items.length, 1);
    assert.equal(f.store.listFiles({ folderId: "home" }).items.length, 0);
    assert.equal(f.sent.at(-1).payload.schema, "bean-gallery-folders-v1");
    assert.deepEqual(f.sent.at(-1).payload.hidden_from_home, ["a".repeat(64)]);
    await f.service.move("a".repeat(64), { folderId: null });
    await f.service.remove(child.id);
    assert.equal(f.service.get().folders.length, 1);
  } finally { f.close(); }
});

test("folder service creates a channel and validates missing folder/file IDs", async () => {
  const f = setup({ dialogs: [] });
  try {
    const peer = await f.service.resolvePeer();
    assert.equal(peer.peer.id, "new-folders");
    await assert.rejects(f.service.rename("missing", "New"), error => error.status === 404);
    await assert.rejects(f.service.remove("missing"), error => error.status === 404);
    await assert.rejects(f.service.move("missing", { folderId: null }), error => error.status === 404);
    f.service.busy = true;
    await assert.rejects(f.service.sync(), /already running/);
  } finally { f.close(); }
});
