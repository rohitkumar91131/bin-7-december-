import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDataStore } from "../server/data-store.js";
import { TelegramWorkService } from "../server/telegram-work.js";

function setup({ dialogs = [{ id: "work", title: "Work", entity: { id: "work" } }], messages = [] } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "bean-work-test-"));
  const store = openDataStore({ dataDir: path.join(root, "data"), cacheDir: path.join(root, "cache") });
  const sent = [], edited = [];
  let nextId = 100;
  const client = {
    async getDialogs() { return dialogs; },
    async createChannel() { return { id: "new-work" }; },
    async getMessages() { return messages; },
    async downloadMedia(message) { return message.data; },
    async sendFile(peer, options) { sent.push({ peer, caption: options.caption, payload: JSON.parse(readFileSync(options.file, "utf8")) }); return { id: nextId++ }; },
    async editMessage(peer, options) { edited.push({ peer, caption: options.text, id: options.message, payload: JSON.parse(readFileSync(options.file, "utf8")) }); return { id: options.message }; },
  };
  const service = new TelegramWorkService({ auth: { getClient: () => client }, store });
  return { root, store, service, sent, edited, close() { store.close(); rmSync(root, { recursive: true, force: true }); } };
}
function workMessage(id, caption, data) { return { id, message: caption, data: Buffer.from(JSON.stringify(data)) }; }

test("Work sync reads latest daily task and category manifests into SQLite", async () => {
  const task = { id: "t1", date: "2026-12-22", title: "Ship gallery", category: "Engineering", status: "in_progress", description: "Check Node API", updated_at: "2026-12-22T10:00:00.000Z" };
  const f = setup({ messages: [
    workMessage(20, "Work tasks 2026-12-22", { schema: "bean-work-day-v1", date: "2026-12-22", tasks: [task] }),
    workMessage(21, "Work categories", { schema: "bean-work-categories-v1", categories: ["Engineering", "Home"] }),
  ] });
  try {
    const result = await f.service.sync();
    assert.equal(result.tasks, 1);
    assert.equal(result.scannedDays, 1);
    assert.deepEqual(result.categories, ["Engineering", "Home"]);
    assert.equal(f.service.list({ status: "in_progress", q: "Node" }).items[0].id, "t1");
    assert.equal(f.store.getSyncState("work_day:2026-12-22"), 20);
    assert.equal(f.store.getSyncState("work_categories_message"), 21);
  } finally { f.close(); }
});

test("Work save, update and delete publish Telegram day/category files", async () => {
  const priorTask = { id: "t1", date: "2026-12-22", title: "Old title", category: "Home", status: "pending", updated_at: "2026-12-22T10:00:00.000Z" };
  const f = setup({ messages: [
    workMessage(20, "Work tasks 2026-12-22", { schema: "bean-work-day-v1", date: "2026-12-22", tasks: [priorTask] }),
    workMessage(21, "Work categories", { schema: "bean-work-categories-v1", categories: ["Home"] }),
  ] });
  try {
    await f.service.sync();
    await assert.rejects(f.service.save({ date: "2026-12-22", title: "" }), /title is required/);
    const saved = await f.service.save({ id: "t1", date: "2026-12-22", title: "New title", category: "Admin", status: "completed" });
    assert.equal(saved.title, "New title");
    assert.equal(f.store.getWorkTask("t1").status, "completed");
    assert.equal(f.edited.length, 2);
    assert.equal(f.edited[0].payload.tasks[0].title, "New title");
    assert.ok(f.edited[1].payload.categories.includes("Admin"));
    await assert.rejects(f.service.remove("missing"), error => error.status === 404);
    assert.equal((await f.service.remove("t1")).deleted, true);
    assert.equal(f.edited.at(-1).payload.tasks.length, 0);
  } finally { f.close(); }
});

test("Work creates a private channel when none exists and guards concurrent sync", async () => {
  const f = setup({ dialogs: [] });
  try {
    const resolved = await f.service.resolvePeer();
    assert.equal(resolved.peer.id, "new-work");
    assert.equal(f.store.getSyncState("work_chat_id"), "new-work");
    f.service.busy = true;
    await assert.rejects(f.service.sync(), /already running/);
  } finally { f.close(); }
});
