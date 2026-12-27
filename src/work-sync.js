export const WORK_DAY_SCHEMA = "bean-work-day-v1";
export const WORK_CATEGORIES_SCHEMA = "bean-work-categories-v1";
export const WORK_CATEGORIES_CAPTION = "Work categories";
export const WORK_CATEGORIES_FILENAME = "categories.json";
export const LEGACY_WORK_STATE_SCHEMA = "bean-work-state-v2";
export const LEGACY_WORK_STATE_CAPTION = "BeanWorkState";
export const LEGACY_WORK_STATE_FILENAME = "work-state.json";
export const WORK_CHANNEL_TITLE = "Work";

export function dayCaption(date) {
  return `Work tasks ${date}`;
}

export function dayFilename(date) {
  return `work-${date}.json`;
}

export function todayKey(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now);
}

export function toEpochMs(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value > 0 && value < 1e12 ? value * 1000 : Math.trunc(value);
  if (typeof value === "string" && value.trim()) {
    const numeric = Number(value);
    if (Number.isFinite(numeric) && numeric > 0) return numeric < 1e12 ? numeric * 1000 : Math.trunc(numeric);
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return 0;
}

export function normalizeTask(raw, fallbackDate = todayKey()) {
  if (!raw || typeof raw !== "object") return null;
  const id = String(raw.id || "").trim();
  if (!id) return null;
  const updatedAt = toEpochMs(raw.updated_at) || toEpochMs(raw.created_at) || Date.now();
  const deletedAt = raw.deleted_at ? toEpochMs(raw.deleted_at) : 0;
  const status = raw.status === "completed" || raw.status === "done" ? "completed"
    : raw.status === "in_progress" ? "in_progress" : "pending";
  const attachments = Array.isArray(raw.attachments)
    ? raw.attachments.filter((item) => item && (item.file_id || item.name || item.original_filename)).map((item) => ({
      file_id: item.file_id ? String(item.file_id) : "",
      name: String(item.name || item.original_filename || "Attachment"),
      original_filename: String(item.original_filename || item.name || "Attachment"),
      type: String(item.type || "application/octet-stream"),
      size: Number(item.size || 0),
      source: String(item.source || "Bin"),
    }))
    : [];
  const voice_notes = Array.isArray(raw.voice_notes)
    ? raw.voice_notes.filter((item) => item && (item.id || item.message_id || item.name)).map((item) => ({
      id: String(item.id || `voice-${item.message_id || Date.now()}`),
      name: String(item.name || "voice-note.webm"),
      mime_type: String(item.mime_type || "audio/webm"),
      duration: Math.max(0, Math.round(Number(item.duration || 0))),
      size: Math.max(0, Number(item.size || 0)),
      message_id: Number(item.message_id || 0),
      created_at: toEpochMs(item.created_at) || updatedAt,
      ...(item.transcript ? { transcript: String(item.transcript).trim() } : {}),
    }))
    : [];
  return {
    id,
    title: String(raw.title || "").trim(),
    notes: String(raw.notes ?? raw.description ?? ""),
    date: /^\d{4}-\d{2}-\d{2}$/.test(String(raw.date || "")) ? String(raw.date) : fallbackDate,
    category: String(raw.category || "").trim(),
    status,
    daily: Boolean(raw.daily),
    last_completed_date: /^\d{4}-\d{2}-\d{2}$/.test(String(raw.last_completed_date || "")) ? String(raw.last_completed_date) : "",
    attachments,
    voice_notes,
    created_at: toEpochMs(raw.created_at) || updatedAt,
    updated_at: updatedAt,
    deleted_at: deletedAt,
  };
}

export function normalizeWorkState(raw) {
  const tasks = [];
  for (const item of Array.isArray(raw?.tasks) ? raw.tasks : []) {
    const normalized = normalizeTask(item);
    if (normalized) tasks.push(normalized);
  }
  const categories = [...new Set([
    ...(Array.isArray(raw?.categories) ? raw.categories : []),
    ...tasks.filter((task) => !task.deleted_at && task.category).map((task) => task.category),
  ].map((value) => String(value || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  return {
    schema: WORK_DAY_SCHEMA,
    updated_at: toEpochMs(raw?.updated_at) || Math.max(0, ...tasks.map((task) => Math.max(task.updated_at, task.deleted_at))),
    tasks,
    categories,
  };
}

// Roll over daily tasks cleanly to today and report every day whose JSON file changed.
export function rolloverDailyTasks(tasks, today = todayKey()) {
  let changed = false;
  const affectedDays = new Set();
  const next = tasks.map((task) => {
    if (!task.daily || task.deleted_at) return task;
    if (task.date >= today) return task;
    changed = true;
    affectedDays.add(task.date);
    affectedDays.add(today);
    return {
      ...task,
      date: today,
      status: task.last_completed_date === today ? "completed" : "pending",
      updated_at: Math.max(task.updated_at + 1, Date.now()),
    };
  });
  return { tasks: next, changed, affectedDays: [...affectedDays].sort() };
}

// Last-write-wins CRDT merge by task.id using max(updated_at, deleted_at) so deletes and date moves propagate reliably.
export function mergeWorkStates(...states) {
  const byId = new Map();
  const categorySet = new Set();
  for (const raw of states) {
    if (!raw) continue;
    const state = normalizeWorkState(raw);
    for (const category of state.categories) categorySet.add(category);
    for (const task of state.tasks) {
      const existing = byId.get(task.id);
      if (!existing) {
        byId.set(task.id, task);
        continue;
      }
      const existingClock = Math.max(existing.updated_at, existing.deleted_at);
      const incomingClock = Math.max(task.updated_at, task.deleted_at);
      if (incomingClock > existingClock) {
        byId.set(task.id, task);
      } else if (incomingClock === existingClock && task.deleted_at > existing.deleted_at) {
        byId.set(task.id, task);
      }
    }
  }
  const tasks = [...byId.values()];
  for (const task of tasks) {
    if (!task.deleted_at && task.category) categorySet.add(task.category);
  }
  const categories = [...categorySet].sort((a, b) => a.localeCompare(b));
  const updated_at = Math.max(0, ...tasks.map((task) => Math.max(task.updated_at, task.deleted_at)));
  return { schema: WORK_DAY_SCHEMA, updated_at, tasks, categories };
}

export function tasksEqual(listA, listB) {
  const normA = (Array.isArray(listA) ? listA : []).map((task) => normalizeTask(task)).filter(Boolean);
  const normB = (Array.isArray(listB) ? listB : []).map((task) => normalizeTask(task)).filter(Boolean);
  if (normA.length !== normB.length) return false;
  const mapA = new Map(normA.map((task) => [task.id, task]));
  for (const taskB of normB) {
    const taskA = mapA.get(taskB.id);
    if (!taskA) return false;
    if (
      taskA.title !== taskB.title
      || taskA.notes !== taskB.notes
      || taskA.date !== taskB.date
      || taskA.category !== taskB.category
      || taskA.status !== taskB.status
      || taskA.daily !== taskB.daily
      || taskA.last_completed_date !== taskB.last_completed_date
      || taskA.updated_at !== taskB.updated_at
      || taskA.deleted_at !== taskB.deleted_at
      || JSON.stringify(taskA.attachments) !== JSON.stringify(taskB.attachments)
      || JSON.stringify(taskA.voice_notes) !== JSON.stringify(taskB.voice_notes)
    ) return false;
  }
  return true;
}

export function categoriesEqual(a, b) {
  const left = [...new Set((Array.isArray(a) ? a : []).map((v) => String(v || "").trim()).filter(Boolean))].sort((x, y) => x.localeCompare(y));
  const right = [...new Set((Array.isArray(b) ? b : []).map((v) => String(v || "").trim()).filter(Boolean))].sort((x, y) => x.localeCompare(y));
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return false;
  return true;
}

export function groupTasksByDay(tasks) {
  const byDay = new Map();
  for (const raw of Array.isArray(tasks) ? tasks : []) {
    const task = normalizeTask(raw);
    if (!task) continue;
    const list = byDay.get(task.date) || [];
    list.push(task);
    byDay.set(task.date, list);
  }
  for (const list of byDay.values()) {
    list.sort((a, b) => (a.created_at - b.created_at) || a.id.localeCompare(b.id));
  }
  return byDay;
}

export function buildDayPayload(date, tasks) {
  const clean = (Array.isArray(tasks) ? tasks : [])
    .map((task) => normalizeTask({ ...task, date }, date))
    .filter(Boolean)
    .sort((a, b) => (a.created_at - b.created_at) || a.id.localeCompare(b.id));
  return {
    schema: WORK_DAY_SCHEMA,
    date,
    updated_at: Math.max(Date.now(), ...clean.map((task) => Math.max(task.updated_at, task.deleted_at))),
    tasks: clean,
  };
}

export function dialogIdOf(dialog) {
  const value = dialog?.id ?? dialog?.entity?.id ?? dialog?.entity?.channelId ?? dialog?.entity?.chatId;
  return value === undefined || value === null ? "" : String(value);
}

export function normalizeChannelId(id) {
  return String(id || "").replace(/^-100/, "");
}

export function isPrivateWorkChannel(dialog) {
  const title = String(dialog?.title || dialog?.entity?.title || "").trim().toLowerCase();
  if (title !== WORK_CHANNEL_TITLE.toLowerCase()) return false;
  if (dialog?.entity?.username) return false;
  return Boolean(dialog?.isChannel || dialog?.entity?.broadcast || dialog?.entity?.className === "Channel");
}

export function pickWorkDialog(dialogs, savedChatId = "") {
  const list = Array.from(dialogs || []);
  if (savedChatId) {
    const wanted = normalizeChannelId(savedChatId);
    const saved = list.find((dialog) => normalizeChannelId(dialogIdOf(dialog)) === wanted);
    if (saved) return saved;
  }
  const privateMatches = list.filter(isPrivateWorkChannel);
  if (privateMatches.length === 1) return privateMatches[0];
  if (privateMatches.length > 1) {
    // Prefer the channel with the most recent message activity so duplicate empty channels are ignored.
    return privateMatches.slice().sort((a, b) => Number(b.message?.id || b.date || 0) - Number(a.message?.id || a.date || 0))[0];
  }
  return list.find((dialog) => String(dialog?.title || dialog?.entity?.title || "").trim().toLowerCase() === WORK_CHANNEL_TITLE.toLowerCase()) || null;
}

async function decodeMessageJson(client, message) {
  const raw = await client.downloadMedia(message, {});
  if (!raw) return null;
  let text;
  if (typeof raw === "string") text = raw;
  else if (raw instanceof Uint8Array) text = new TextDecoder().decode(raw);
  else if (typeof raw.text === "function") text = await raw.text();
  else if (typeof raw.arrayBuffer === "function") text = new TextDecoder().decode(new Uint8Array(await raw.arrayBuffer()));
  else if (raw instanceof ArrayBuffer) text = new TextDecoder().decode(new Uint8Array(raw));
  else return null;
  try { return JSON.parse(text.replace(/^\uFEFF/, "")); } catch { return null; }
}

function messageFilename(message) {
  return message?.file?.name || message?.media?.document?.attributes?.find((attr) => attr.fileName)?.fileName || "";
}

export async function resolveWorkChannel(client, { savedChatId = "", saveChatId } = {}) {
  const dialogs = Array.from(await client.getDialogs({ limit: 1000 }));
  let dialog = pickWorkDialog(dialogs, savedChatId);
  if (!dialog && typeof client.iterDialogs === "function") {
    const extra = [];
    for await (const item of client.iterDialogs({})) {
      extra.push(item);
      if (isPrivateWorkChannel(item)) break;
    }
    dialog = pickWorkDialog(extra, savedChatId);
  }
  let peer = dialog?.entity || dialog;
  let chatId = dialog ? dialogIdOf(dialog) : "";
  if (!peer) {
    peer = await client.createChannel({
      title: WORK_CHANNEL_TITLE,
      about: "Private cross-device daily task sync for Mr. bean",
      megagroup: false,
    });
    chatId = dialogIdOf({ entity: peer });
  }
  if (chatId && typeof saveChatId === "function") await saveChatId(chatId);
  return { peer, chatId };
}

export async function uploadWorkVoice(client, peer, voiceMeta, blob, { date = todayKey(), title = "" } = {}) {
  const mime = voiceMeta?.mime_type || blob?.type || "audio/webm";
  const filename = voiceMeta?.name || `voice-${date}.webm`;
  const captionTitle = String(title || "").trim().slice(0, 60);
  const caption = captionTitle ? `Work voice ${date} · ${captionTitle}` : `Work voice ${date}`;
  const file = new File([blob], filename, { type: mime });
  const sent = await client.sendFile(peer, {
    file,
    caption,
    voiceNote: mime.includes("ogg") || mime.includes("opus"),
  });
  if (!sent?.id) throw new Error("Telegram did not confirm voice note upload.");
  return Number(sent.id);
}

export async function downloadWorkVoice(client, messageId, { savedChatId = "", saveChatId, mimeType = "audio/webm" } = {}) {
  const id = Number(messageId || 0);
  if (!id) throw new Error("Voice note is not uploaded to Telegram yet.");
  const { peer } = await resolveWorkChannel(client, { savedChatId, saveChatId });
  const list = Array.from(await client.getMessages(peer, { ids: [id] }));
  const message = list[0];
  if (!message) throw new Error("Voice note message was not found in Telegram Work channel.");
  const raw = await client.downloadMedia(message, {});
  if (!raw) throw new Error("Voice note has no downloadable audio.");
  if (raw instanceof Blob) return raw.type ? raw : new Blob([raw], { type: mimeType });
  if (raw instanceof Uint8Array || raw instanceof ArrayBuffer) return new Blob([raw], { type: mimeType });
  if (typeof raw.arrayBuffer === "function") return new Blob([await raw.arrayBuffer()], { type: mimeType });
  throw new Error("Unsupported voice note media payload.");
}

export async function deleteWorkVoiceMessage(client, messageId, { savedChatId = "", saveChatId } = {}) {
  const id = Number(messageId || 0);
  if (!id || !client) return;
  const { peer } = await resolveWorkChannel(client, { savedChatId, saveChatId });
  await client.deleteMessages(peer, [id], { revoke: true });
}

// Per-day append-only sync: stores one JSON file per day (work-YYYY-MM-DD.json) + categories.json.
// Reads all duplicate messages for any changed/dirty day, CRDT-merges with local tasks, uploads ONE
// confirmed JSON per changed day via sendFile, and ONLY AFTER confirmation deletes older duplicates for that day.
export async function syncWorkWithTelegram(client, localState, {
  savedChatId = "",
  saveChatId,
  dirtyDays = [],
  dirtyCategories = false,
  syncedDayIds = {},
  syncedCategoriesId = 0,
  readVoiceBlob,
  today = todayKey(),
  forcePush = false,
} = {}) {
  const { peer, chatId } = await resolveWorkChannel(client, { savedChatId, saveChatId });
  const messages = Array.from(await client.getMessages(peer, { limit: 400 }));

  const dayMessagesByDate = new Map();
  const categoryMessages = [];
  const legacyV2Messages = [];

  for (const message of messages) {
    if (!message?.media) continue;
    const caption = String(message.message || "").trim();
    const filename = messageFilename(message).toLowerCase();
    if (caption === WORK_CATEGORIES_CAPTION || filename === WORK_CATEGORIES_FILENAME) {
      categoryMessages.push(message);
      continue;
    }
    if (caption === LEGACY_WORK_STATE_CAPTION || filename === LEGACY_WORK_STATE_FILENAME) {
      legacyV2Messages.push(message);
      continue;
    }
    const dayMatch = caption.match(/^Work tasks (\d{4}-\d{2}-\d{2})$/) || filename.match(/^work-(\d{4}-\d{2}-\d{2})\.json$/);
    if (dayMatch) {
      const list = dayMessagesByDate.get(dayMatch[1]) || [];
      list.push(message);
      dayMessagesByDate.set(dayMatch[1], list);
    }
  }

  for (const rows of dayMessagesByDate.values()) rows.sort((a, b) => Number(b.id) - Number(a.id));
  categoryMessages.sort((a, b) => Number(b.id) - Number(a.id));
  legacyV2Messages.sort((a, b) => Number(b.id) - Number(a.id));

  const dirtySet = new Set(Array.from(dirtyDays || []).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)));
  const remoteStates = [];
  const newestRemoteTasksByDay = new Map();
  const nextSyncedDayIds = { ...(syncedDayIds || {}) };
  const downloadedDays = new Set();

  // Download every day whose newest Telegram message changed, has duplicate messages to merge, is dirty, or on forcePush.
  for (const [day, rows] of dayMessagesByDate) {
    const newestId = Number(rows[0].id);
    const unchanged = !forcePush && rows.length === 1 && !dirtySet.has(day) && Number(syncedDayIds?.[day] || 0) === newestId;
    if (unchanged) {
      nextSyncedDayIds[day] = newestId;
      continue;
    }
    downloadedDays.add(day);
    let newestTasks = null;
    for (const message of rows.slice(0, 10)) {
      const parsed = await decodeMessageJson(client, message);
      if (parsed?.schema === WORK_DAY_SCHEMA && Array.isArray(parsed.tasks)) {
        const dayTasks = parsed.tasks.map((task) => ({ ...task, date: task.date || day }));
        remoteStates.push({ schema: WORK_DAY_SCHEMA, tasks: dayTasks, categories: [] });
        if (newestTasks === null) newestTasks = dayTasks;
      }
    }
    if (newestTasks !== null) newestRemoteTasksByDay.set(day, newestTasks);
    nextSyncedDayIds[day] = newestId;
  }

  // Seamless migration from any legacy single-file BeanWorkState snapshots into per-day JSON files.
  const migratedDays = new Set();
  if (legacyV2Messages.length) {
    for (const message of legacyV2Messages.slice(0, 10)) {
      const parsed = await decodeMessageJson(client, message);
      if (parsed?.schema === LEGACY_WORK_STATE_SCHEMA && Array.isArray(parsed.tasks)) {
        remoteStates.push(parsed);
        for (const task of parsed.tasks) {
          if (task?.date && /^\d{4}-\d{2}-\d{2}$/.test(task.date)) migratedDays.add(task.date);
        }
      }
    }
  }

  // Download categories.json if changed, duplicated, dirty, or on forcePush.
  let newestRemoteCategories = null;
  let nextSyncedCategoriesId = Number(syncedCategoriesId || 0);
  if (categoryMessages.length) {
    const newestCatId = Number(categoryMessages[0].id);
    const catsUnchanged = !forcePush && categoryMessages.length === 1 && !dirtyCategories && nextSyncedCategoriesId === newestCatId;
    if (!catsUnchanged) {
      for (const message of categoryMessages.slice(0, 5)) {
        const parsed = await decodeMessageJson(client, message);
        if (parsed?.schema === WORK_CATEGORIES_SCHEMA && Array.isArray(parsed.categories)) {
          remoteStates.push({ schema: WORK_DAY_SCHEMA, tasks: [], categories: parsed.categories });
          if (newestRemoteCategories === null) newestRemoteCategories = parsed.categories;
        }
      }
    }
    nextSyncedCategoriesId = newestCatId;
  }

  let merged = mergeWorkStates(localState, ...remoteStates);
  const rolled = rolloverDailyTasks(merged.tasks, today);
  if (rolled.changed) {
    merged = normalizeWorkState({ ...merged, tasks: rolled.tasks, updated_at: Date.now() });
    for (const day of rolled.affectedDays) dirtySet.add(day);
  }

  // Upload any locally recorded voice notes that do not have a Telegram message_id yet.
  if (typeof readVoiceBlob === "function") {
    let voiceUpdated = false;
    const nextTasks = [];
    for (const task of merged.tasks) {
      if (task.deleted_at || !task.voice_notes?.some((v) => !v.message_id)) {
        nextTasks.push(task);
        continue;
      }
      let taskChanged = false;
      const nextVoices = [];
      for (const voice of task.voice_notes) {
        if (voice.message_id) {
          nextVoices.push(voice);
          continue;
        }
        const blob = await readVoiceBlob(voice.id).catch(() => null);
        if (!blob) {
          nextVoices.push(voice);
          continue;
        }
        const messageId = await uploadWorkVoice(client, peer, voice, blob, { date: task.date, title: task.title });
        nextVoices.push({ ...voice, message_id: messageId, size: voice.size || blob.size || 0 });
        taskChanged = true;
        voiceUpdated = true;
      }
      if (taskChanged) {
        dirtySet.add(task.date);
        nextTasks.push({ ...task, voice_notes: nextVoices, updated_at: Math.max(task.updated_at + 1, Date.now()) });
      } else {
        nextTasks.push(task);
      }
    }
    if (voiceUpdated) {
      merged = normalizeWorkState({ ...merged, tasks: nextTasks, updated_at: Date.now() });
    }
  }

  // Prune tombstones older than 30 days so per-day JSONs stay lean forever.
  const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
  merged = normalizeWorkState({
    ...merged,
    tasks: merged.tasks.filter((task) => !task.deleted_at || task.deleted_at >= cutoff),
  });

  const mergedByDay = groupTasksByDay(merged.tasks);

  // Determine which days need a fresh per-day JSON upload.
  const candidateDays = new Set([
    ...mergedByDay.keys(),
    ...dirtySet,
    ...migratedDays,
    ...downloadedDays,
  ]);
  const daysToUpload = [];
  for (const day of [...candidateDays].sort()) {
    const mergedTasks = mergedByDay.get(day) || [];
    const existingMessages = dayMessagesByDate.get(day) || [];
    if (!existingMessages.length && !mergedTasks.length) continue;

    // If this day wasn't downloaded yet because it wasn't dirty/changed, check if local has tasks that aren't uploaded.
    if (!existingMessages.length && mergedTasks.length) {
      daysToUpload.push(day);
      continue;
    }
    if (existingMessages.length > 1) {
      daysToUpload.push(day);
      continue;
    }
    if (downloadedDays.has(day)) {
      const newestRemote = newestRemoteTasksByDay.get(day);
      if (newestRemote === undefined || !tasksEqual(mergedTasks, newestRemote)) {
        daysToUpload.push(day);
      }
      continue;
    }
    if (dirtySet.has(day) || migratedDays.has(day) || forcePush) {
      daysToUpload.push(day);
    }
  }

  const uploadedDays = [];
  for (const day of daysToUpload) {
    const dayTasks = mergedByDay.get(day) || [];
    const payload = JSON.stringify(buildDayPayload(day, dayTasks), null, 2);
    const sent = await client.sendFile(peer, {
      file: new File([payload], dayFilename(day), { type: "application/json" }),
      caption: dayCaption(day),
      forceDocument: true,
    });
    if (!sent?.id) throw new Error(`Telegram did not confirm Work sync upload for ${day}.`);
    const uploadedId = Number(sent.id);
    nextSyncedDayIds[day] = uploadedId;
    uploadedDays.push(day);

    // Delete older superseded JSON files for THIS day ONLY AFTER the new file is confirmed!
    const oldIds = (dayMessagesByDate.get(day) || [])
      .map((message) => Number(message.id))
      .filter((id) => id && id !== uploadedId);
    if (oldIds.length) {
      await client.deleteMessages(peer, oldIds, { revoke: true }).catch((error) => {
        console.warn(`Could not prune superseded Work JSON for ${day}`, error);
      });
    }
  }

  // Sync categories.json when changed, duplicated, or newly created.
  let uploadedCategories = false;
  const needsCategoriesUpload = (
    categoryMessages.length > 1
    || (merged.categories.length > 0 && !categoryMessages.length)
    || (newestRemoteCategories !== null && !categoriesEqual(merged.categories, newestRemoteCategories))
    || (dirtyCategories && merged.categories.length > 0)
  );
  if (needsCategoriesUpload) {
    const payload = JSON.stringify({
      schema: WORK_CATEGORIES_SCHEMA,
      updated_at: Date.now(),
      categories: merged.categories,
    }, null, 2);
    const sent = await client.sendFile(peer, {
      file: new File([payload], WORK_CATEGORIES_FILENAME, { type: "application/json" }),
      caption: WORK_CATEGORIES_CAPTION,
      forceDocument: true,
    });
    if (!sent?.id) throw new Error("Telegram did not confirm Work categories upload.");
    const uploadedCatId = Number(sent.id);
    nextSyncedCategoriesId = uploadedCatId;
    uploadedCategories = true;

    const oldCatIds = categoryMessages
      .map((message) => Number(message.id))
      .filter((id) => id && id !== uploadedCatId);
    if (oldCatIds.length) {
      await client.deleteMessages(peer, oldCatIds, { revoke: true }).catch((error) => {
        console.warn("Could not prune superseded Work categories JSON", error);
      });
    }
  }

  // Prune legacy BeanWorkState snapshots ONLY AFTER all per-day JSONs are safely uploaded.
  if (legacyV2Messages.length) {
    const legacyIds = legacyV2Messages.map((message) => Number(message.id)).filter(Boolean);
    if (legacyIds.length) {
      await client.deleteMessages(peer, legacyIds, { revoke: true }).catch((error) => {
        console.warn("Could not prune migrated legacy Work snapshot", error);
      });
    }
  }

  return {
    state: merged,
    chatId,
    uploaded: uploadedDays.length > 0 || uploadedCategories,
    uploadedDays,
    uploadedCategories,
    syncedDayIds: nextSyncedDayIds,
    syncedCategoriesId: nextSyncedCategoriesId,
  };
}

const MONTH_SHORT = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH_LONG = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

function formatSearchDateWords(dateStr) {
  const m = String(dateStr || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return "";
  const year = m[1];
  const monthIdx = Number(m[2]) - 1;
  const day = String(Number(m[3]));
  const shortMonth = MONTH_SHORT[monthIdx] || "";
  const longMonth = MONTH_LONG[monthIdx] || "";
  return `${dateStr} ${m[3]}/${m[2]}/${year} ${day} ${shortMonth} ${longMonth} ${year}`;
}

function tokenizeWorkQuery(rawQuery) {
  let remaining = String(rawQuery || "").trim().toLowerCase();
  if (!remaining) return [];
  const tokens = [];
  // Extract known multi-word status phrases first so "in progress" stays one unit.
  const phrases = [
    { re: /\bin[\s_-]+progress\b/g, token: "in_progress" },
    { re: /\bto[\s-]+do\b/g, token: "pending" },
  ];
  for (const { re, token } of phrases) {
    if (re.test(remaining)) {
      tokens.push(token);
      remaining = remaining.replace(re, " ");
    }
  }
  for (const piece of remaining.split(/\s+/)) {
    const cleaned = piece.replace(/^[#@]+/, "").replace(/^tag:/, "").trim();
    if (cleaned) tokens.push(cleaned);
  }
  return tokens;
}

const STATUS_ALIASES = {
  pending: ["pending", "todo", "open", "incomplete"],
  in_progress: ["in_progress", "inprogress", "progress", "ongoing", "working"],
  completed: ["completed", "complete", "done", "finished"],
};

function statusAliasTarget(token) {
  for (const [status, aliases] of Object.entries(STATUS_ALIASES)) {
    if (aliases.includes(token)) return status;
  }
  return null;
}

export function matchesWorkSearch(task, rawQuery, { today = todayKey() } = {}) {
  const tokens = tokenizeWorkQuery(rawQuery);
  if (!tokens.length) return true;

  const status = String(task?.status || "pending");
  const dateStr = String(task?.date || "");
  const attachments = Array.isArray(task?.attachments) ? task.attachments : [];
  const voiceNotes = Array.isArray(task?.voice_notes) ? task.voice_notes : [];

  const statusWords = status === "in_progress"
    ? "in progress in_progress in-progress inprogress ongoing working"
    : status === "completed"
      ? "completed complete done finished"
      : "pending todo open incomplete";

  const relativeWords = [];
  if (dateStr && today) {
    if (dateStr === today) relativeWords.push("today");
    if (status !== "completed" && dateStr < today) relativeWords.push("overdue");
    if (status !== "completed" && dateStr > today) relativeWords.push("upcoming");
  }
  if (task?.daily) relativeWords.push("daily repeat recurring");
  if (attachments.length) relativeWords.push("attachment attachments file files");
  if (voiceNotes.length) relativeWords.push("voice audio recording transcript");

  const contentHaystack = [
    task?.title || "",
    task?.notes || "",
    task?.category || "",
    formatSearchDateWords(dateStr),
    ...relativeWords,
    ...attachments.map((a) => `${a?.original_filename || ""} ${a?.name || ""}`),
    ...voiceNotes.map((v) => `${v?.transcript || ""} ${v?.name || ""}`),
  ].join(" ").toLowerCase();

  const fullHaystack = `${contentHaystack} ${statusWords}`;

  return tokens.every((token) => {
    const targetStatus = statusAliasTarget(token);
    if (targetStatus) {
      if (status === targetStatus) return true;
      // Still allow literal match in title/notes/tag (e.g. a task titled "Review open PRs").
      const phrase = token === "in_progress" ? "in progress" : token;
      return contentHaystack.includes(phrase) || contentHaystack.includes(token);
    }
    return fullHaystack.includes(token);
  });
}

export function formatVoiceRecordedAt(timestamp, { now = Date.now(), timeZone } = {}) {
  const ms = Number(timestamp || 0);
  if (!Number.isFinite(ms) || ms <= 0) return "";
  const recorded = new Date(ms);
  if (Number.isNaN(recorded.getTime())) return "";
  const ref = new Date(Number(now) || Date.now());
  const dateOpts = { year: "numeric", month: "2-digit", day: "2-digit", ...(timeZone ? { timeZone } : {}) };
  const timeOpts = { hour: "numeric", minute: "2-digit", hour12: true, ...(timeZone ? { timeZone } : {}) };
  const dayOpts = { day: "numeric", month: "short", ...(timeZone ? { timeZone } : {}) };
  const sameDay = recorded.toLocaleDateString("en-CA", dateOpts) === ref.toLocaleDateString("en-CA", dateOpts);
  const timeText = recorded.toLocaleTimeString("en-US", timeOpts);
  if (sameDay) return timeText;
  return `${recorded.toLocaleDateString("en-GB", dayOpts)}, ${timeText}`;
}
