export const WORK_STATE_SCHEMA = "bean-work-state-v2";
export const WORK_STATE_CAPTION = "BeanWorkState";
export const WORK_STATE_FILENAME = "work-state.json";
export const WORK_CHANNEL_TITLE = "Work";

export function todayKey(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now);
}

export function normalizeTask(raw, fallbackDate = todayKey()) {
  if (!raw || typeof raw !== "object") return null;
  const id = String(raw.id || "").trim();
  if (!id) return null;
  const updatedAt = toEpochMs(raw.updated_at) || toEpochMs(raw.created_at) || Date.now();
  const deletedAt = raw.deleted_at ? toEpochMs(raw.deleted_at) : 0;
  const status = raw.status === "completed" || raw.status === "done" ? "completed"
    : raw.status === "in_progress" ? "in_progress" : "pending";
  const priority = raw.priority === "high" ? "high" : "normal";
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
  return {
    id,
    title: String(raw.title || "").trim(),
    notes: String(raw.notes ?? raw.description ?? ""),
    date: /^\d{4}-\d{2}-\d{2}$/.test(String(raw.date || "")) ? String(raw.date) : fallbackDate,
    category: String(raw.category || "").trim(),
    priority,
    status,
    daily: Boolean(raw.daily),
    last_completed_date: /^\d{4}-\d{2}-\d{2}$/.test(String(raw.last_completed_date || "")) ? String(raw.last_completed_date) : "",
    attachments,
    created_at: toEpochMs(raw.created_at) || updatedAt,
    updated_at: updatedAt,
    deleted_at: deletedAt,
  };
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
    schema: WORK_STATE_SCHEMA,
    updated_at: toEpochMs(raw?.updated_at) || Math.max(0, ...tasks.map((task) => Math.max(task.updated_at, task.deleted_at))),
    tasks,
    categories,
  };
}

// Roll over daily habits cleanly to today without generating duplicate copies across days.
export function rolloverDailyTasks(tasks, today = todayKey()) {
  let changed = false;
  const next = tasks.map((task) => {
    if (!task.daily || task.deleted_at) return task;
    if (task.date >= today) return task;
    changed = true;
    return {
      ...task,
      date: today,
      status: task.last_completed_date === today ? "completed" : "pending",
      updated_at: Math.max(task.updated_at + 1, Date.now()),
    };
  });
  return { tasks: next, changed };
}

// Last-write-wins CRDT merge by task.id using max(updated_at, deleted_at) so deletes propagate reliably.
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
  return { schema: WORK_STATE_SCHEMA, updated_at, tasks, categories };
}

export function statesEqual(a, b) {
  const left = normalizeWorkState(a);
  const right = normalizeWorkState(b);
  if (left.categories.length !== right.categories.length) return false;
  for (let i = 0; i < left.categories.length; i++) if (left.categories[i] !== right.categories[i]) return false;
  if (left.tasks.length !== right.tasks.length) return false;
  const mapA = new Map(left.tasks.map((task) => [task.id, task]));
  for (const taskB of right.tasks) {
    const taskA = mapA.get(taskB.id);
    if (!taskA) return false;
    if (
      taskA.title !== taskB.title
      || taskA.notes !== taskB.notes
      || taskA.date !== taskB.date
      || taskA.category !== taskB.category
      || taskA.priority !== taskB.priority
      || taskA.status !== taskB.status
      || taskA.daily !== taskB.daily
      || taskA.last_completed_date !== taskB.last_completed_date
      || taskA.updated_at !== taskB.updated_at
      || taskA.deleted_at !== taskB.deleted_at
      || JSON.stringify(taskA.attachments) !== JSON.stringify(taskB.attachments)
    ) return false;
  }
  return true;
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
      about: "Private cross-device task sync for Mr. bean",
      megagroup: false,
    });
    chatId = dialogIdOf({ entity: peer });
  }
  if (chatId && typeof saveChatId === "function") await saveChatId(chatId);
  return { peer, chatId };
}

// Append-only sync: reads all BeanWorkState snapshots (+ legacy daily JSONs), CRDT-merges them
// with local state, uploads ONE confirmed snapshot if anything changed, and only THEN prunes old copies.
export async function syncWorkWithTelegram(client, localState, {
  savedChatId = "",
  saveChatId,
  uploadFile,
  today = todayKey(),
  forcePush = false,
} = {}) {
  const { peer, chatId } = await resolveWorkChannel(client, { savedChatId, saveChatId });
  const messages = Array.from(await client.getMessages(peer, { limit: 200 }));

  const v2Messages = [];
  const legacyDayByDate = new Map();
  const legacyCategoryMessages = [];

  for (const message of messages) {
    if (!message?.media) continue;
    const caption = String(message.message || "").trim();
    const filename = messageFilename(message).toLowerCase();
    if (caption === WORK_STATE_CAPTION || filename === WORK_STATE_FILENAME) {
      v2Messages.push(message);
      continue;
    }
    if (caption === "Work categories" || filename === "categories.json") {
      legacyCategoryMessages.push(message);
      continue;
    }
    const dayMatch = caption.match(/^Work tasks (\d{4}-\d{2}-\d{2})$/) || filename.match(/^work-(\d{4}-\d{2}-\d{2})\.json$/);
    if (dayMatch) {
      const list = legacyDayByDate.get(dayMatch[1]) || [];
      list.push(message);
      legacyDayByDate.set(dayMatch[1], list);
    }
  }

  v2Messages.sort((a, b) => Number(b.id) - Number(a.id));
  const remoteStates = [];
  let newestV2State = null;

  // Read ALL recent v2 snapshots (up to 10) so concurrent saves from multiple devices NEVER lose a task.
  for (const message of v2Messages.slice(0, 10)) {
    const parsed = await decodeMessageJson(client, message);
    if (parsed?.schema === WORK_STATE_SCHEMA && Array.isArray(parsed.tasks)) {
      remoteStates.push(parsed);
      if (!newestV2State) newestV2State = parsed;
    }
  }

  // One-time seamless import of any legacy v1 daily JSONs and categories.
  const legacyTasks = [];
  const legacyCategories = [];
  if (legacyCategoryMessages.length) {
    legacyCategoryMessages.sort((a, b) => Number(b.id) - Number(a.id));
    const parsed = await decodeMessageJson(client, legacyCategoryMessages[0]);
    if (parsed?.schema === "bean-work-categories-v1" && Array.isArray(parsed.categories)) {
      legacyCategories.push(...parsed.categories);
    }
  }
  if (!v2Messages.length && legacyDayByDate.size) {
    for (const [day, rows] of legacyDayByDate) {
      rows.sort((a, b) => Number(b.id) - Number(a.id));
      const parsed = await decodeMessageJson(client, rows[0]);
      if (parsed?.schema === "bean-work-day-v1" && Array.isArray(parsed.tasks)) {
        for (const task of parsed.tasks) legacyTasks.push({ ...task, date: task.date || day });
      }
    }
  }
  if (legacyTasks.length || legacyCategories.length) {
    remoteStates.push({ schema: WORK_STATE_SCHEMA, tasks: legacyTasks, categories: legacyCategories });
  }

  let merged = mergeWorkStates(localState, ...remoteStates);
  const rolled = rolloverDailyTasks(merged.tasks, today);
  if (rolled.changed) {
    merged = normalizeWorkState({ ...merged, tasks: rolled.tasks, updated_at: Date.now() });
  }

  // Prune tombstones older than 30 days so the snapshot stays tiny forever.
  const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
  merged = normalizeWorkState({
    ...merged,
    tasks: merged.tasks.filter((task) => !task.deleted_at || task.deleted_at >= cutoff),
  });

  const needsUpload = forcePush
    || !newestV2State
    || v2Messages.length > 1
    || !statesEqual(merged, newestV2State);

  let uploadedMessageId = v2Messages[0] ? Number(v2Messages[0].id) : 0;
  if (needsUpload) {
    const payload = JSON.stringify(merged, null, 2);
    const sent = uploadFile
      ? await uploadFile(peer, payload)
      : await client.sendFile(peer, {
        file: new File([payload], WORK_STATE_FILENAME, { type: "application/json" }),
        caption: WORK_STATE_CAPTION,
        forceDocument: true,
      });
    if (!sent?.id) throw new Error("Telegram did not confirm Work sync upload.");
    uploadedMessageId = Number(sent.id);

    // Delete older superseded v2 snapshots ONLY AFTER the new merged snapshot is confirmed!
    const oldIds = v2Messages.map((message) => Number(message.id)).filter((id) => id && id !== uploadedMessageId);
    if (oldIds.length) {
      await client.deleteMessages(peer, oldIds, { revoke: true }).catch((error) => {
        console.warn("Could not prune superseded Work snapshots", error);
      });
    }
  }

  return { state: merged, chatId, uploaded: needsUpload, messageId: uploadedMessageId };
}
