import test from "node:test";
import assert from "node:assert/strict";
import {
  LEGACY_WORK_STATE_CAPTION,
  LEGACY_WORK_STATE_FILENAME,
  LEGACY_WORK_STATE_SCHEMA,
  WORK_CATEGORIES_CAPTION,
  WORK_CATEGORIES_FILENAME,
  WORK_CATEGORIES_SCHEMA,
  WORK_DAY_SCHEMA,
  dayCaption,
  dayFilename,
  mergeWorkStates,
  normalizeTask,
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
  const downloads = [];
  let failUpload = false;

  const client = {
    async getDialogs() { return dialogs; },
    async getMessages() { return [...messages]; },
    async downloadMedia(message) {
      downloads.push(message.id);
      return new TextEncoder().encode(message._body);
    },
    async sendFile(_peer, { file, caption }) {
      if (failUpload) throw new Error("Simulated Telegram failure");
      const text = typeof file.text === "function" ? await file.text() : String(file);
      const id = ++nextId;
      const filename = file.name || "work.json";
      const msg = { id, message: caption, media: true, file: { name: filename }, _body: text };
      messages.unshift(msg);
      uploads.push({ id, caption, filename, body: JSON.parse(text) });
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
  return { client, messages, deleted, uploads, downloads, setFailUpload: (v) => { failUpload = v; } };
}

test("saves one separate JSON file per day and removes priority field", async () => {
  const now = Date.now();
  const tg = makeFakeTelegram([]);
  const local = {
    schema: WORK_DAY_SCHEMA,
    updated_at: now,
    tasks: [
      { id: "t-1", title: "Morning run", date: "2026-12-26", priority: "high", category: "Health", status: "pending", updated_at: now },
      { id: "t-2", title: "Client call", date: "2026-12-27", priority: "normal", category: "Office", status: "pending", updated_at: now },
    ],
    categories: ["Health", "Office"],
  };

  const result = await syncWorkWithTelegram(tg.client, local, {
    dirtyDays: ["2026-12-26", "2026-12-27"],
    dirtyCategories: true,
    today: "2026-12-26",
  });

  assert.deepEqual(result.uploadedDays, ["2026-12-26", "2026-12-27"]);
  assert.equal(result.uploadedCategories, true);

  const dayUploads = tg.uploads.filter((u) => u.filename.startsWith("work-"));
  assert.equal(dayUploads.length, 2);
  assert.equal(dayUploads[0].filename, "work-2026-12-26.json");
  assert.equal(dayUploads[0].caption, "Work tasks 2026-12-26");
  assert.equal(dayUploads[0].body.schema, WORK_DAY_SCHEMA);
  assert.equal(dayUploads[0].body.tasks.length, 1);
  assert.equal("priority" in dayUploads[0].body.tasks[0], false);

  assert.equal(dayUploads[1].filename, "work-2026-12-27.json");
  assert.equal(dayUploads[1].caption, "Work tasks 2026-12-27");
  assert.equal(dayUploads[1].body.tasks.length, 1);
  assert.equal("priority" in normalizeTask({ id: "x", title: "Test", priority: "high" }), false);

  const catUpload = tg.uploads.find((u) => u.filename === WORK_CATEGORIES_FILENAME);
  assert.ok(catUpload);
  assert.equal(catUpload.caption, WORK_CATEGORIES_CAPTION);
  assert.deepEqual(catUpload.body.categories, ["Health", "Office"]);
});

test("concurrent edits from two devices on the same day merge without losing tasks", async () => {
  const now = Date.now();
  const day = "2026-12-27";
  const snapA = {
    schema: WORK_DAY_SCHEMA,
    date: day,
    updated_at: now - 2000,
    tasks: [{ id: "t-phone", title: "Buy milk", date: day, category: "Personal", status: "pending", updated_at: now - 2000 }],
  };
  const snapB = {
    schema: WORK_DAY_SCHEMA,
    date: day,
    updated_at: now - 1000,
    tasks: [{ id: "t-ubuntu", title: "Fix server", date: day, category: "Coding", status: "pending", updated_at: now - 1000 }],
  };
  const tg = makeFakeTelegram([
    { id: 102, message: dayCaption(day), media: true, file: { name: dayFilename(day) }, _body: JSON.stringify(snapB) },
    { id: 101, message: dayCaption(day), media: true, file: { name: dayFilename(day) }, _body: JSON.stringify(snapA) },
  ]);

  const local = {
    schema: WORK_DAY_SCHEMA,
    updated_at: now,
    tasks: [{ id: "t-local", title: "Call mom", date: day, category: "Home", status: "pending", updated_at: now }],
    categories: ["Home"],
  };

  const result = await syncWorkWithTelegram(tg.client, local, { dirtyDays: [day], today: day });
  const ids = result.state.tasks.map((t) => t.id).sort();
  assert.deepEqual(ids, ["t-local", "t-phone", "t-ubuntu"]);
  assert.deepEqual(result.state.categories, ["Coding", "Home", "Personal"]);
  assert.deepEqual(result.uploadedDays, [day]);
  assert.deepEqual(tg.deleted.sort((a, b) => a - b), [101, 102]);
});

test("unchanged days are neither downloaded nor re-uploaded during incremental sync", async () => {
  const now = Date.now();
  const oldDay = "2026-12-25";
  const today = "2026-12-27";
  const oldPayload = {
    schema: WORK_DAY_SCHEMA,
    date: oldDay,
    updated_at: now - 50000,
    tasks: [{ id: "t-old", title: "Old done", date: oldDay, status: "completed", updated_at: now - 50000 }],
  };
  const todayPayload = {
    schema: WORK_DAY_SCHEMA,
    date: today,
    updated_at: now - 2000,
    tasks: [{ id: "t-today-1", title: "Task 1", date: today, status: "pending", updated_at: now - 2000 }],
  };
  const tg = makeFakeTelegram([
    { id: 202, message: dayCaption(today), media: true, file: { name: dayFilename(today) }, _body: JSON.stringify(todayPayload) },
    { id: 201, message: dayCaption(oldDay), media: true, file: { name: dayFilename(oldDay) }, _body: JSON.stringify(oldPayload) },
  ]);

  const local = {
    schema: WORK_DAY_SCHEMA,
    updated_at: now,
    tasks: [
      ...oldPayload.tasks,
      ...todayPayload.tasks,
      { id: "t-today-2", title: "Task 2", date: today, status: "pending", updated_at: now },
    ],
    categories: [],
  };

  const result = await syncWorkWithTelegram(tg.client, local, {
    dirtyDays: [today],
    syncedDayIds: { [oldDay]: 201, [today]: 202 },
    today,
  });

  assert.deepEqual(tg.downloads, [202]);
  assert.deepEqual(result.uploadedDays, [today]);
  assert.equal(tg.uploads.length, 1);
  assert.equal(tg.uploads[0].filename, dayFilename(today));
  assert.deepEqual(tg.deleted, [202]);
});

test("moving a task to another date updates both old and new day JSON files cleanly", async () => {
  const now = Date.now();
  const dayA = "2026-12-26";
  const dayB = "2026-12-28";
  const oldDayA = {
    schema: WORK_DAY_SCHEMA,
    date: dayA,
    updated_at: now - 5000,
    tasks: [{ id: "t-move", title: "Submit report", date: dayA, status: "pending", updated_at: now - 5000 }],
  };
  const tg = makeFakeTelegram([
    { id: 301, message: dayCaption(dayA), media: true, file: { name: dayFilename(dayA) }, _body: JSON.stringify(oldDayA) },
  ]);

  const local = {
    schema: WORK_DAY_SCHEMA,
    updated_at: now,
    tasks: [{ id: "t-move", title: "Submit report", date: dayB, status: "pending", updated_at: now }],
    categories: [],
  };

  const result = await syncWorkWithTelegram(tg.client, local, {
    dirtyDays: [dayA, dayB],
    syncedDayIds: { [dayA]: 301 },
    today: "2026-12-27",
  });

  assert.deepEqual(result.uploadedDays, [dayA, dayB]);
  const uploadA = tg.uploads.find((u) => u.filename === dayFilename(dayA));
  const uploadB = tg.uploads.find((u) => u.filename === dayFilename(dayB));
  assert.deepEqual(uploadA.body.tasks, []);
  assert.equal(uploadB.body.tasks.length, 1);
  assert.equal(uploadB.body.tasks[0].id, "t-move");
  assert.equal(uploadB.body.tasks[0].date, dayB);
  assert.deepEqual(tg.deleted, [301]);
});

test("deleted tasks propagate via tombstones across devices and never resurrect", async () => {
  const now = Date.now();
  const remote = {
    schema: WORK_DAY_SCHEMA,
    updated_at: now - 100,
    tasks: [{ id: "t-1", title: "Old task", date: "2026-12-26", status: "pending", updated_at: now - 100, deleted_at: now - 100 }],
    categories: [],
  };
  const localStale = {
    schema: WORK_DAY_SCHEMA,
    updated_at: now - 5000,
    tasks: [{ id: "t-1", title: "Old task", date: "2026-12-26", status: "pending", updated_at: now - 5000, deleted_at: 0 }],
    categories: [],
  };
  const merged = mergeWorkStates(localStale, remote);
  assert.equal(merged.tasks.length, 1);
  assert.ok(merged.tasks[0].deleted_at > 0);
});

test("legacy single-file BeanWorkState migrates seamlessly into per-day JSON files", async () => {
  const now = Date.now();
  const legacyState = {
    schema: LEGACY_WORK_STATE_SCHEMA,
    updated_at: now - 1000,
    tasks: [
      { id: "leg-1", title: "Day 1 task", date: "2026-12-25", status: "pending", updated_at: now - 1000 },
      { id: "leg-2", title: "Day 2 task", date: "2026-12-27", status: "pending", category: "Study", updated_at: now - 1000 },
    ],
    categories: ["Study"],
  };
  const tg = makeFakeTelegram([
    { id: 90, message: LEGACY_WORK_STATE_CAPTION, media: true, file: { name: LEGACY_WORK_STATE_FILENAME }, _body: JSON.stringify(legacyState) },
  ]);

  const result = await syncWorkWithTelegram(tg.client, null, { today: "2026-12-27" });
  assert.deepEqual(result.uploadedDays, ["2026-12-25", "2026-12-27"]);
  assert.equal(result.uploadedCategories, true);
  assert.deepEqual(tg.deleted, [90]);
  assert.equal(result.state.tasks.length, 2);
});

test("failed upload preserves previous Telegram day JSONs without deleting them", async () => {
  const now = Date.now();
  const day = "2026-12-27";
  const snap = { schema: WORK_DAY_SCHEMA, date: day, updated_at: now - 2000, tasks: [{ id: "t-keep", title: "Keep me", date: day, updated_at: now - 2000 }] };
  const tg = makeFakeTelegram([
    { id: 77, message: dayCaption(day), media: true, file: { name: dayFilename(day) }, _body: JSON.stringify(snap) },
  ]);
  tg.setFailUpload(true);

  const local = { schema: WORK_DAY_SCHEMA, updated_at: now, tasks: [{ id: "t-new", title: "New", date: day, updated_at: now }], categories: [] };
  await assert.rejects(() => syncWorkWithTelegram(tg.client, local, { dirtyDays: [day], today: day }), /Simulated Telegram failure/);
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

test("daily repeating tasks roll over cleanly to today and report affected days", () => {
  const rolled = rolloverDailyTasks([
    { id: "d1", title: "Gym", date: "2026-12-25", status: "completed", daily: true, last_completed_date: "2026-12-25", updated_at: 1000, deleted_at: 0 },
  ], "2026-12-27");
  assert.equal(rolled.changed, true);
  assert.equal(rolled.tasks.length, 1);
  assert.equal(rolled.tasks[0].date, "2026-12-27");
  assert.equal(rolled.tasks[0].status, "pending");
  assert.deepEqual(rolled.affectedDays, ["2026-12-25", "2026-12-27"]);
});

test("pending voice notes upload to Telegram Work channel and persist message_id in day JSON", async () => {
  const now = Date.now();
  const day = "2026-12-27";
  const audioBytes = new Uint8Array([1, 2, 3, 4, 5, 6]);
  const voiceBlobs = new Map([["vn-1", new Blob([audioBytes], { type: "audio/webm" })]]);
  let nextId = 700;
  const peer = { id: 999111, title: "Work", broadcast: true, className: "Channel" };
  const messages = [];
  const uploads = [];
  const client = {
    async getDialogs() { return [{ id: "-100999111", title: "Work", isChannel: true, entity: peer, message: { id: 200 } }]; },
    async getMessages(_peer, opts = {}) {
      if (opts.ids) return messages.filter((m) => opts.ids.includes(m.id));
      return [...messages];
    },
    async downloadMedia(message) { return message._raw; },
    async sendFile(_peer, { file, caption }) {
      const id = ++nextId;
      const buf = new Uint8Array(await file.arrayBuffer());
      const msg = { id, message: caption, media: true, file: { name: file.name }, _raw: buf };
      messages.unshift(msg);
      uploads.push({ id, caption, filename: file.name, raw: buf });
      return msg;
    },
    async deleteMessages() {},
    async createChannel() { throw new Error("unexpected"); },
  };

  const local = {
    schema: WORK_DAY_SCHEMA,
    updated_at: now,
    tasks: [{
      id: "t-voice",
      title: "Eat before 11 AM",
      date: day,
      status: "pending",
      voice_notes: [{ id: "vn-1", name: "voice-note.webm", mime_type: "audio/webm", duration: 7, size: 6, message_id: 0, transcript: "Kal subah 11 baje khana hai", created_at: now }],
      updated_at: now,
    }],
    categories: [],
  };

  const result = await syncWorkWithTelegram(client, local, {
    dirtyDays: [day],
    readVoiceBlob: async (id) => voiceBlobs.get(id) || null,
    today: day,
  });

  const voiceUpload = uploads.find((u) => u.filename === "voice-note.webm");
  assert.ok(voiceUpload);
  assert.match(voiceUpload.caption, /^Work voice 2026-12-27/);
  assert.equal(result.state.tasks[0].voice_notes[0].message_id, voiceUpload.id);
  assert.equal(result.state.tasks[0].voice_notes[0].transcript, "Kal subah 11 baje khana hai");

  const dayUpload = uploads.find((u) => u.filename === dayFilename(day));
  assert.ok(dayUpload);
  const parsedDay = JSON.parse(new TextDecoder().decode(dayUpload.raw));
  assert.equal(parsedDay.tasks[0].voice_notes[0].message_id, voiceUpload.id);
  assert.equal(parsedDay.tasks[0].voice_notes[0].transcript, "Kal subah 11 baje khana hai");

  const { downloadWorkVoice } = await import("../src/work-sync.js");
  const downloaded = await downloadWorkVoice(client, voiceUpload.id, { mimeType: "audio/webm" });
  assert.deepEqual(new Uint8Array(await downloaded.arrayBuffer()), audioBytes);
});

test("matchesWorkSearch finds tasks by status (pending, in progress, completed), tags, and combined terms", async () => {
  const { matchesWorkSearch } = await import("../src/work-sync.js");
  const today = "2026-12-27";
  const pendingTask = {
    id: "t1",
    title: "Pay electricity bill",
    notes: "Check BSES app",
    category: "Bills",
    date: "2026-12-26",
    status: "pending",
    daily: false,
    attachments: [{ original_filename: "invoice-dec.pdf" }],
    voice_notes: [],
  };
  const inProgressTask = {
    id: "t2",
    title: "Refactor uploader video queue",
    notes: "Add desktop notifications",
    category: "Coding",
    date: "2026-12-27",
    status: "in_progress",
    daily: false,
    attachments: [],
    voice_notes: [{ transcript: "ubuntu notify send progress bar" }],
  };
  const completedTask = {
    id: "t3",
    title: "Morning workout",
    notes: "Pushups and run",
    category: "Fitness",
    date: "2026-12-27",
    status: "completed",
    daily: true,
    attachments: [],
    voice_notes: [],
  };

  // Status searches
  assert.equal(matchesWorkSearch(pendingTask, "pending", { today }), true);
  assert.equal(matchesWorkSearch(inProgressTask, "pending", { today }), false);
  assert.equal(matchesWorkSearch(completedTask, "pending", { today }), false);

  assert.equal(matchesWorkSearch(inProgressTask, "in progress", { today }), true);
  assert.equal(matchesWorkSearch(inProgressTask, "in_progress", { today }), true);
  assert.equal(matchesWorkSearch(pendingTask, "in progress", { today }), false);
  assert.equal(matchesWorkSearch(completedTask, "in progress", { today }), false);

  assert.equal(matchesWorkSearch(completedTask, "completed", { today }), true);
  assert.equal(matchesWorkSearch(completedTask, "done", { today }), true);
  assert.equal(matchesWorkSearch(pendingTask, "completed", { today }), false);

  // Tag & combined multi-term searches
  assert.equal(matchesWorkSearch(pendingTask, "bills", { today }), true);
  assert.equal(matchesWorkSearch(pendingTask, "#bills", { today }), true);
  assert.equal(matchesWorkSearch(pendingTask, "pending bills", { today }), true);
  assert.equal(matchesWorkSearch(inProgressTask, "in progress coding", { today }), true);
  assert.equal(matchesWorkSearch(inProgressTask, "pending coding", { today }), false);

  // Metadata: overdue, daily, voice transcript, attachment filename, month name
  assert.equal(matchesWorkSearch(pendingTask, "overdue", { today }), true);
  assert.equal(matchesWorkSearch(pendingTask, "invoice-dec.pdf", { today }), true);
  assert.equal(matchesWorkSearch(inProgressTask, "voice ubuntu", { today }), true);
  assert.equal(matchesWorkSearch(completedTask, "daily fitness", { today }), true);
  assert.equal(matchesWorkSearch(completedTask, "december", { today }), true);
});

test("formatVoiceRecordedAt formats same-day recordings as 12-hour time and older ones with date and time", async () => {
  const { formatVoiceRecordedAt } = await import("../src/work-sync.js");
  const noonIst = Date.parse("2026-12-27T06:30:00.000Z"); // 12:00 PM IST
  const eveningIst = Date.parse("2026-12-27T14:15:00.000Z"); // 7:45 PM IST
  const prevDayIst = Date.parse("2026-12-26T06:30:00.000Z"); // 26 Dec, 12:00 PM IST

  assert.equal(formatVoiceRecordedAt(noonIst, { now: eveningIst, timeZone: "Asia/Kolkata" }), "12:00 PM");
  assert.equal(formatVoiceRecordedAt(prevDayIst, { now: eveningIst, timeZone: "Asia/Kolkata" }), "26 Dec, 12:00 PM");
  assert.equal(formatVoiceRecordedAt(0, { now: eveningIst, timeZone: "Asia/Kolkata" }), "");
});
