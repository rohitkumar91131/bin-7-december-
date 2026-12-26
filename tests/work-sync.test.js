import test from "node:test";
import assert from "node:assert/strict";
import {
  WORK_STATE_CAPTION,
  WORK_STATE_FILENAME,
  WORK_STATE_SCHEMA,
  mergeWorkStates,
  pickWorkDialog,
  rolloverDailyTasks,
  syncWorkWithTelegram,
} from "../src/work-sync.js";

function makeFakeTelegram(initialMessages = [], extraDialogs = []) {
  let nextId = 500;
  const peer = { id: 999111, title: "Work", broadcast: true, className: "Channel" };
  const dialogs = [
    { id: "-100999111", title: "Work", isChannel: true, entity: peer, message: { id: 200 } },
    ...extraDialogs,
  ];
  const messages = [...initialMessages];
  const deleted = [];
  const uploads = [];
  let failUpload = false;

  const client = {
    async getDialogs() { return dialogs; },
    async getMessages() { return [...messages]; },
    async downloadMedia(message) { return new TextEncoder().encode(message._body); },
    async sendFile(_peer, { file, caption }) {
      if (failUpload) throw new Error("Simulated Telegram failure");
      const text = typeof file.text === "function" ? await file.text() : String(file);
      const id = ++nextId;
      const msg = { id, message: caption, media: true, file: { name: file.name || WORK_STATE_FILENAME }, _body: text };
      messages.unshift(msg);
      uploads.push({ id, caption, body: JSON.parse(text) });
      return msg;
    },
    async deleteMessages(_peer, ids) {
      deleted.push(...ids);
      for (let i = messages.length - 1; i >= 0; i--) {
        if (ids.includes(messages[i].id)) messages.splice(i, 1);
      }
    },
    async createChannel() { throw new Error("Should not create duplicate Work channel"); },
  };
  return { client, messages, deleted, uploads, setFailUpload: (v) => { failUpload = v; } };
}

test("concurrent tasks from two devices merge without losing either device's changes", async () => {
  const now = Date.now();
  const snapA = {
    schema: WORK_STATE_SCHEMA,
    updated_at: now - 2000,
    tasks: [{ id: "t-phone", title: "Buy milk", date: "2026-12-26", status: "pending", updated_at: now - 2000 }],
    categories: ["Personal"],
  };
  const snapB = {
    schema: WORK_STATE_SCHEMA,
    updated_at: now - 1000,
    tasks: [{ id: "t-ubuntu", title: "Fix server", date: "2026-12-26", status: "pending", updated_at: now - 1000 }],
    categories: ["Coding"],
  };
  const tg = makeFakeTelegram([
    { id: 102, message: WORK_STATE_CAPTION, media: true, file: { name: WORK_STATE_FILENAME }, _body: JSON.stringify(snapB) },
    { id: 101, message: WORK_STATE_CAPTION, media: true, file: { name: WORK_STATE_FILENAME }, _body: JSON.stringify(snapA) },
  ]);

  const local = {
    schema: WORK_STATE_SCHEMA,
    updated_at: now,
    tasks: [{ id: "t-local", title: "Call mom", date: "2026-12-26", status: "pending", updated_at: now }],
    categories: ["Home"],
  };

  const result = await syncWorkWithTelegram(tg.client, local, { today: "2026-12-26" });
  const ids = result.state.tasks.map((t) => t.id).sort();
  assert.deepEqual(ids, ["t-local", "t-phone", "t-ubuntu"]);
  assert.deepEqual(result.state.categories, ["Coding", "Home", "Personal"]);
  assert.equal(result.uploaded, true);
  assert.deepEqual(tg.deleted.sort((a, b) => a - b), [101, 102]);
});

test("deleted tasks propagate via tombstones across devices and never resurrect", async () => {
  const now = Date.now();
  const remote = {
    schema: WORK_STATE_SCHEMA,
    updated_at: now - 100,
    tasks: [{ id: "t-1", title: "Old task", date: "2026-12-26", status: "pending", updated_at: now - 100, deleted_at: now - 100 }],
    categories: [],
  };
  const localStale = {
    schema: WORK_STATE_SCHEMA,
    updated_at: now - 5000,
    tasks: [{ id: "t-1", title: "Old task", date: "2026-12-26", status: "pending", updated_at: now - 5000, deleted_at: 0 }],
    categories: [],
  };
  const merged = mergeWorkStates(localStale, remote);
  assert.equal(merged.tasks.length, 1);
  assert.ok(merged.tasks[0].deleted_at > 0);
});

test("legacy bean-work-day-v1 and categories messages import seamlessly into v2", async () => {
  const legacyDay = {
    schema: "bean-work-day-v1",
    date: "2026-12-21",
    tasks: [{ id: "legacy-1", title: "Old Work task", description: "Step 1", category: "Office", status: "pending", updated_at: "2026-12-21T10:00:00.000Z" }],
  };
  const legacyCats = { schema: "bean-work-categories-v1", categories: ["Office", "Study"] };
  const tg = makeFakeTelegram([
    { id: 50, message: "Work categories", media: true, file: { name: "categories.json" }, _body: JSON.stringify(legacyCats) },
    { id: 49, message: "Work tasks 2026-12-21", media: true, file: { name: "work-2026-12-21.json" }, _body: JSON.stringify(legacyDay) },
  ]);

  const result = await syncWorkWithTelegram(tg.client, null, { today: "2026-12-26" });
  assert.equal(result.state.tasks.length, 1);
  assert.equal(result.state.tasks[0].title, "Old Work task");
  assert.equal(result.state.tasks[0].notes, "Step 1");
  assert.deepEqual(result.state.categories, ["Office", "Study"]);
  assert.equal(tg.uploads.length, 1);
});

test("failed upload preserves previous Telegram snapshots without deleting them", async () => {
  const now = Date.now();
  const snap = { schema: WORK_STATE_SCHEMA, updated_at: now - 2000, tasks: [{ id: "t-keep", title: "Keep me", date: "2026-12-26", updated_at: now - 2000 }], categories: [] };
  const tg = makeFakeTelegram([
    { id: 77, message: WORK_STATE_CAPTION, media: true, file: { name: WORK_STATE_FILENAME }, _body: JSON.stringify(snap) },
  ]);
  tg.setFailUpload(true);

  const local = { schema: WORK_STATE_SCHEMA, updated_at: now, tasks: [{ id: "t-new", title: "New", date: "2026-12-26", updated_at: now }], categories: [] };
  await assert.rejects(() => syncWorkWithTelegram(tg.client, local, { today: "2026-12-26" }), /Simulated Telegram failure/);
  assert.deepEqual(tg.deleted, []);
  assert.equal(tg.messages.length, 1);
});

test("pickWorkDialog chooses saved or most active private Work channel over empty duplicates", () => {
  const emptyDup = { id: "-100111", title: "Work", isChannel: true, entity: { id: 111, broadcast: true }, message: { id: 1 } };
  const activeChan = { id: "-100222", title: "Work", isChannel: true, entity: { id: 222, broadcast: true }, message: { id: 85 } };
  const publicChan = { id: "-100333", title: "Work", isChannel: true, entity: { id: 333, username: "publicwork", broadcast: true }, message: { id: 999 } };

  assert.equal(pickWorkDialog([emptyDup, activeChan, publicChan]).id, "-100222");
  assert.equal(pickWorkDialog([emptyDup, activeChan, publicChan], "111").id, "-100111");
});

test("daily repeating tasks roll over cleanly to today without duplicating entries", () => {
  const rolled = rolloverDailyTasks([
    { id: "d1", title: "Gym", date: "2026-12-25", status: "completed", daily: true, last_completed_date: "2026-12-25", updated_at: 1000, deleted_at: 0 },
  ], "2026-12-26");
  assert.equal(rolled.changed, true);
  assert.equal(rolled.tasks.length, 1);
  assert.equal(rolled.tasks[0].date, "2026-12-26");
  assert.equal(rolled.tasks[0].status, "pending");
});
