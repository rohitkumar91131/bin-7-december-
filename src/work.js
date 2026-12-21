import workGif from "../work.gif?url";
const $ = (selector) => document.querySelector(selector);
const localKey = "bean-work-cache-v1";
let workSyncPromise = null;
const dayKey = (date = new Date()) => `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}`;
function dateOffsetKey(offset, from = new Date()) { const date = new Date(from.getFullYear(), from.getMonth(), from.getDate()); date.setDate(date.getDate() + offset); return dayKey(date); }
const state = { client: null, peer: null, tasks: [], categories: [], range: "today", status: "all", current: null, dayMessages: {}, categoriesMessageId: null, originalDate: null, dirty: false, getFile: null, getPreview: null, openFile: null, previewUrls: new Set(), createHomeCard: null, mountHomeCard: null, resumeDetailAfterPreview: false, resumeWorkAfterPicker: false, resumeDetailAfterPicker: false, syncTimer: null, toggleLike: null, onMediaAction: null, downloadFile: null };
function readLocal() { try { const value = JSON.parse(localStorage.getItem(localKey) || "[]"); return Array.isArray(value) ? value : []; } catch { return []; } }
function persistLocal() { localStorage.setItem(localKey, JSON.stringify(state.tasks)); }
function releaseWorkPreviews() {
  const revoke = globalThis.URL?.revokeObjectURL;
  if (typeof revoke === "function") for (const url of state.previewUrls) revoke.call(globalThis.URL, url);
  state.previewUrls.clear();
}
async function ensurePeer() {
  if (state.peer) return state.peer;
  if (!state.client) throw new Error("Connect Telegram to use Work.");
  const dialogs = Array.from(await state.client.getDialogs({ limit: 1000 }));
  let dialog = dialogs.find((item) => String(item.title || item.entity?.title || "").trim().toLowerCase() === "work");
  if (!dialog && typeof state.client.iterDialogs === "function") {
    for await (const item of state.client.iterDialogs({})) {
      if (String(item.title || item.entity?.title || "").trim().toLowerCase() === "work") { dialog = item; break; }
    }
  }
  state.peer = dialog?.entity || await state.client.createChannel({ title: "Work", about: "Private daily task JSON files and task media for Mr. bean", megagroup: false });
  return state.peer;
}
async function uploadDay(day) {
  const peer = await ensurePeer();
  const tasks = state.tasks.filter((task) => task.date === day);
  const data = { schema: "bean-work-day-v1", date: day, updated_at: new Date().toISOString(), tasks };
  const file = new File([JSON.stringify(data, null, 2)], `work-${day}.json`, { type: "application/json" });
  const messageId = state.dayMessages[day];
  if (messageId) {
    const edited = await state.client.editMessage(peer, { message: messageId, file, text: `Work tasks ${day}`, forceDocument: true });
    if (!edited?.id) throw new Error(`Telegram could not update work-${day}.json.`);
    state.dayMessages[day] = Number(edited.id);
  } else {
    const sent = await state.client.sendFile(peer, { file, caption: `Work tasks ${day}` });
    if (!sent?.id) throw new Error(`Telegram did not confirm work-${day}.json.`);
    state.dayMessages[day] = Number(sent.id);
  }
}
async function uploadCategories() {
  const peer = await ensurePeer();
  const data = { schema: "bean-work-categories-v1", updated_at: new Date().toISOString(), categories: state.categories };
  const file = new File([JSON.stringify(data, null, 2)], "categories.json", { type: "application/json" });
  if (state.categoriesMessageId) {
    const edited = await state.client.editMessage(peer, { message: state.categoriesMessageId, file, text: "Work categories", forceDocument: true });
    if (!edited?.id) throw new Error("Telegram could not update categories.json.");
    state.categoriesMessageId = Number(edited.id);
  } else {
    const sent = await state.client.sendFile(peer, { file, caption: "Work categories" });
    if (!sent?.id) throw new Error("Telegram did not confirm categories.json.");
    state.categoriesMessageId = Number(sent.id);
  }
}
async function loadRemote() {
  const peer = await ensurePeer();
  const messages = Array.from(await state.client.getMessages(peer, { limit: 1000 }));
  const byDay = new Map(); const categoryMessages = [];
  for (const message of messages) {
    if (String(message.message || "") === "Work categories") { categoryMessages.push(message); continue; }
    const match = String(message.message || "").match(/^Work tasks (\d{4}-\d{2}-\d{2})$/);
    if (!match) continue;
    const rows = byDay.get(match[1]) || [];
    rows.push(message); byDay.set(match[1], rows);
  }
  const latest = new Map(); const remoteCategories = new Set(); state.dayMessages = {};
  categoryMessages.sort((a, b) => Number(b.id) - Number(a.id));
  if (categoryMessages.length) {
    state.categoriesMessageId = Number(categoryMessages[0].id);
    if (categoryMessages.length > 1) await state.client.deleteMessages(peer, categoryMessages.slice(1).map((message) => Number(message.id)), { revoke: true });
    try { const bytes = await state.client.downloadMedia(categoryMessages[0], {}); const text = typeof bytes === "string" ? bytes : new TextDecoder().decode(bytes instanceof Uint8Array ? bytes : new Uint8Array(await bytes.arrayBuffer())); const parsed = JSON.parse(text); if (parsed.schema === "bean-work-categories-v1" && Array.isArray(parsed.categories)) for (const category of parsed.categories) if (category) remoteCategories.add(category); } catch (error) { console.warn("Could not read Work categories.json", error); }
  } else state.categoriesMessageId = null;
  for (const [day, rows] of byDay) {
    rows.sort((a, b) => Number(b.id) - Number(a.id));
    const newest = rows[0]; state.dayMessages[day] = Number(newest.id);
    if (rows.length > 1) await state.client.deleteMessages(peer, rows.slice(1).map((message) => Number(message.id)), { revoke: true });
    try {
      const doc = await state.client.downloadMedia(newest, {});
      const text = typeof doc === "string" ? doc : new TextDecoder().decode(doc instanceof Uint8Array ? doc : new Uint8Array(await doc.arrayBuffer()));
      const parsed = JSON.parse(text);
      if (parsed.schema === "bean-work-day-v1" && parsed.date === day && Array.isArray(parsed.tasks)) { latest.set(day, parsed.tasks); for (const category of parsed.categories || []) if (category) remoteCategories.add(category); }
    } catch (error) { console.warn(`Could not read Work JSON for ${day}`, error); }
  }
  const map = new Map(readLocal().map((task) => [task.id, task]));
  for (const tasks of latest.values()) for (const task of tasks) {
    const previous = map.get(task.id);
    if (!previous || String(task.updated_at || "") >= String(previous.updated_at || "")) map.set(task.id, task);
  }
  state.tasks = [...map.values()].map((task) => ({ ...task, attachments: Array.isArray(task.attachments) ? task.attachments : [], status: task.status || "pending" }));
  state.categories = [...new Set([...state.categories, ...remoteCategories, ...state.tasks.map((task) => task.category).filter(Boolean)])].sort((a, b) => a.localeCompare(b));
  try { localStorage.setItem("bean-work-categories-v1", JSON.stringify(state.categories)); } catch {}
  persistLocal();
  if (!state.categoriesMessageId && state.categories.length) await uploadCategories();
}
export async function syncWorkTasks(client = state.client) {
  if (client) state.client = client;
  if (!state.client) throw new Error("Connect Telegram to sync Work.");
  if (workSyncPromise) return workSyncPromise;
  workSyncPromise = (async () => {
    await loadRemote();
    if (!$("#workModal").classList.contains("hidden")) {
      $("#workSyncStatus").textContent = state.tasks.length
        ? `Synced ${state.tasks.length.toLocaleString()} tasks from Telegram.`
        : "No task records were found in the Work Telegram channel.";
      render();
    }
    return state.tasks.length;
  })().finally(() => { workSyncPromise = null; });
  return workSyncPromise;
}
function filtered() {
  const targetDate = state.range === "yesterday" ? dateOffsetKey(-1) : state.range === "tomorrow" ? dateOffsetKey(1) : dayKey();
  const query = $("#workSearch").value.trim().toLocaleLowerCase();
  return state.tasks.filter((task) => {
    const matchesDate = state.range === "all" || task.date === targetDate;
    const matchesStatus = state.status === "all" || task.status === state.status;
    const searchable = [task.title, task.category, task.description, ...(task.attachments || []).flatMap((item) => [item.name, item.original_filename])].join(" ").toLocaleLowerCase();
    return matchesDate && matchesStatus && (!query || searchable.includes(query));
  }).sort((a,b) => b.date.localeCompare(a.date) || b.updated_at.localeCompare(a.updated_at));
}
function loadCategories() {
  let saved = [];
  try { saved = JSON.parse(localStorage.getItem("bean-work-categories-v1") || "[]"); } catch {}
  state.categories = [...new Set([...saved, ...state.tasks.map((task) => task.category).filter(Boolean)])].sort((a, b) => a.localeCompare(b));
  try { localStorage.setItem("bean-work-categories-v1", JSON.stringify(state.categories)); } catch {}
}
function fillCategoryOptions(selected = "") {
  const select = $("#workCategory"); select.replaceChildren();
  const placeholder = document.createElement("option"); placeholder.value = ""; placeholder.textContent = "Choose category"; select.append(placeholder);
  for (const category of state.categories) { const option = document.createElement("option"); option.value = category; option.textContent = category; select.append(option); }
  const add = document.createElement("option"); add.value = "__add__"; add.textContent = "＋ Add new category…"; select.append(add);
  select.value = selected;
}
function render() {
  const list = $("#workList"); list.replaceChildren();
  for (const task of filtered()) {
    const card = document.createElement("button"); card.type = "button"; card.className = "work-task-card";
    const title = document.createElement("strong"); title.className = "work-task-title"; title.textContent = task.title || "Untitled task";
    const meta = document.createElement("span"); meta.className = "work-task-meta"; meta.textContent = `${task.category || "Uncategorized"} · ${task.date} · ${(task.attachments || []).length} files`;
    const status = document.createElement("span"); status.className = `work-task-status status-${task.status || "pending"}`; status.textContent = (task.status || "pending").replace("_", " ");
    card.append(title, meta, status); card.addEventListener("click", () => openTask(task)); list.append(card);
  }
  if (!list.children.length) { const empty = document.createElement("p"); empty.className = "empty"; empty.textContent = "No tasks match these filters."; list.append(empty); }
}
async function migrateLegacyAttachments(task) {
  if (!state.client || !state.uploadToBin) return;
  let changed = false;
  for (const attachment of task.attachments || []) {
    if (attachment.file_id || !attachment.message_id) continue;
    const peer = await ensurePeer();
    const [message] = await state.client.getMessages(peer, { ids: [Number(attachment.message_id)] });
    if (!message) continue;
    const bytes = await state.client.downloadMedia(message, {});
    const blob = bytes instanceof Blob ? bytes : new Blob([bytes], { type: attachment.type || "application/octet-stream" });
    const originalName = attachment.original_filename || attachment.name || "work-media";
    const binName = `${task.date}_${safeFilePart(task.title)}_${originalName}`;
    const upload = new File([blob], binName, { type: attachment.type || blob.type || "application/octet-stream" });
    const file = await state.uploadToBin(upload);
    attachment.file_id = file.file_id; attachment.name = binName; attachment.original_filename = originalName; attachment.source = "Bin"; attachment.type = file.mime_type || attachment.type; attachment.size = file.original_size; delete attachment.message_id;
    changed = true;
  }
  if (changed) { task.updated_at = new Date().toISOString(); persistLocal(); await uploadDay(task.date); }
}
function renderAttachments(task) {
  releaseWorkPreviews();
  const area = $("#workMediaList"); area.replaceChildren();
  area.onclick = async (event) => {
    const menuToggle = event.target.closest("[data-media-menu]");
    if (menuToggle) { const menu = menuToggle.parentElement.querySelector(".media-menu"); menu.classList.toggle("hidden"); menuToggle.setAttribute("aria-expanded", String(!menu.classList.contains("hidden"))); return; }
    const mediaAction = event.target.closest("[data-media-action]");
    if (mediaAction) { event.stopPropagation(); const file = await state.getFile?.(mediaAction.dataset.fileId); if (file) await state.onMediaAction?.(mediaAction.dataset.mediaAction, file); return; }
    const like = event.target.closest("[data-like-file]");
    if (like) { event.stopPropagation(); const file = await state.getFile?.(like.dataset.likeFile); if (file) { await state.toggleLike?.(file); const liked = likedFile(file.file_id); like.textContent = liked ? "♥" : "♡"; like.setAttribute("aria-pressed", String(liked)); } return; }
    const download = event.target.closest("[data-download-file]");
    if (download) { event.stopPropagation(); const file = await state.getFile?.(download.dataset.downloadFile); if (file) await state.downloadFile?.(file, download); return; }
    const preview = event.target.closest("[data-open-file]");
    if (preview) { const file = await state.getFile?.(preview.dataset.openFile); if (file) { state.resumeDetailAfterPreview = true; $("#workDetailModal").classList.add("hidden"); $("#workModal").classList.add("hidden"); await state.openFile?.(file); } }
  };
  for (const attachment of task.attachments || []) {
    Promise.resolve(attachment.file_id && state.getFile ? state.getFile(attachment.file_id) : null).then((mediaFile) => {
      if (!area.isConnected) return;
      if (mediaFile && state.createHomeCard) {
        const card = state.createHomeCard(mediaFile);
        card.dataset.workAttachment = "true";
        area.append(card);
        state.mountHomeCard?.(card, mediaFile);
        return;
      }
      const fallback = document.createElement("div"); fallback.className = "card work-media-card";
      const preview = document.createElement("div"); preview.className = "work-media-placeholder"; preview.textContent = "SYNC MEDIA";
      const info = document.createElement("div"); info.className = "info"; const name = document.createElement("div"); name.className = "name"; name.textContent = attachment.name || attachment.original_filename || "Attachment"; const meta = document.createElement("div"); meta.className = "meta"; meta.textContent = "Sync Gallery to load this media card"; info.append(name, meta); fallback.append(preview, info); area.append(fallback);
    }).catch((error) => console.warn("Could not load Work media card", error));
  }
}
async function openTask(task) {
  state.current = task; state.originalDate = task.date || dayKey(); $("#workTaskDate").value = state.originalDate; $("#workTitle").value = task.title; fillCategoryOptions(task.category || ""); $("#workDaily").checked = Boolean(task.daily || task.daily_series_id); $("#workTaskStatus").value = task.status; $("#workDescription").value = task.description || ""; $("#workDetailModal").classList.remove("hidden");
  try { await migrateLegacyAttachments(task); } catch (error) { console.warn("Could not migrate legacy Work attachment", error); }
  renderAttachments(task);
}
function safeFilePart(value) { return String(value || "").normalize("NFKC").replace(/[\\/:*?"<>|]/g, "_").replace(/\s+/g, " ").trim().slice(0, 100) || "task"; }
async function linkTaskMedia(task, mediaFile, originalFilename) {
  const name = `${task.date}_${safeFilePart(task.title)}_${originalFilename}`;
  task.attachments ||= [];
  if (!task.attachments.some((item) => item.file_id === mediaFile.file_id)) {
    task.attachments.push({ file_id: mediaFile.file_id, name, original_filename: originalFilename, type: mediaFile.mime_type || mediaFile.type || "application/octet-stream", size: mediaFile.original_size || mediaFile.size, source: "Bin" });
  }
  task.updated_at = new Date().toISOString();
  if (!state.tasks.some((item) => item.id === task.id)) state.tasks.push(task);
  persistLocal(); await uploadDay(task.date);
}
async function attachFiles(files) {
  if (!files?.length || !state.current) return;
  try {
    state.current.title = $("#workTitle").value.trim() || state.current.title || "Untitled task";
    state.current.category = $("#workCategory").value === "__add__" ? state.current.category : $("#workCategory").value;
    state.current.date = $("#workTaskDate").value || state.current.date || dayKey();
    state.current.status = $("#workTaskStatus").value;
    state.current.description = $("#workDescription").value;
    for (const file of files) {
      const originalName = file.name;
      const binName = `${state.current.date}_${safeFilePart(state.current.title)}_${originalName}`;
      const renamed = new File([file], binName, { type: file.type || "application/octet-stream", lastModified: file.lastModified || Date.now() });
      const mediaFile = await state.uploadToBin(renamed);
      await linkTaskMedia(state.current, mediaFile, originalName);
    }
    renderAttachments(state.current);
  }
  catch (error) { alert(`Could not attach files: ${error.message}`); }
}
function closeWorkPicker() {
  $("#workPickerModal").classList.add("hidden");
  if (state.resumeWorkAfterPicker) $("#workModal").classList.remove("hidden");
  if (state.resumeDetailAfterPicker) $("#workDetailModal").classList.remove("hidden");
  state.resumeWorkAfterPicker = false; state.resumeDetailAfterPicker = false;
}
export async function openWorkPicker(fileOrFiles, getClient) {
  const files = Array.isArray(fileOrFiles) ? fileOrFiles : [fileOrFiles];
  state.client = getClient();
  if (!state.client) throw new Error("Connect Telegram to add media to Work.");
  state.resumeWorkAfterPicker = !$("#workModal").classList.contains("hidden");
  state.resumeDetailAfterPicker = !$("#workDetailModal").classList.contains("hidden");
  $("#workModal").classList.add("hidden"); $("#workDetailModal").classList.add("hidden");
  $("#workPickerModal").classList.remove("hidden"); $("#workPickerLoading").classList.remove("hidden"); $("#workPickerList").replaceChildren();
  try { await loadRemote(); } catch (error) { console.warn("Could not refresh Work tasks", error); }
  $("#workPickerLoading").classList.add("hidden");
  const list = $("#workPickerList"); list.replaceChildren();
  const tasks = [...state.tasks].sort((a, b) => b.date.localeCompare(a.date) || b.updated_at.localeCompare(a.updated_at));
  for (const task of tasks) {
    const button = document.createElement("button"); button.type = "button"; button.className = "work-task-card";
    const title = document.createElement("strong"); title.textContent = task.title;
    const meta = document.createElement("span"); meta.className = "sub"; meta.textContent = `${task.date} · ${task.category || "Uncategorized"} · ${task.status.replace("_", " ")}`;
    button.append(title, meta); button.addEventListener("click", async () => {
      button.disabled = true;
      task.attachments ||= [];
      for (const file of files) {
        const originalName = file.display_name || "media";
        const name = `${task.date}_${safeFilePart(task.title)}_${originalName}`;
        if (!task.attachments.some((item) => item.file_id === file.file_id)) task.attachments.push({ file_id: file.file_id, name, original_filename: originalName, type: file.mime_type || "application/octet-stream", size: file.original_size, source: "Bin" });
      }
      task.updated_at = new Date().toISOString();
      if (!state.tasks.some((item) => item.id === task.id)) state.tasks.push(task);
      persistLocal();
      try { await uploadDay(task.date); closeWorkPicker(); alert(`Added ${files.length} media reference(s) to ${task.title}. Originals stay in Bin.`); }
      catch (error) { alert(`Could not update the task JSON: ${error.message}`); }
      finally { button.disabled = false; }
    });
    list.append(button);
  }
  if (!tasks.length) { const empty = document.createElement("p"); empty.className = "empty"; empty.textContent = "No tasks yet. Create a task in Work first."; list.append(empty); }
}
async function createDailyWeek(template, startDate, renew = false) {
  const seriesId = template.daily_series_id || crypto.randomUUID();
  const created = [];
  for (let offset = 0; offset < 7; offset++) {
    const date = dateOffsetKey(offset, new Date(`${startDate}T12:00:00`));
    const existing = state.tasks.find((task) => task.daily_series_id === seriesId && task.date === date);
    if (existing && existing.id !== template.id) continue;
    const occurrence = offset === 0 ? template : { ...template, id: crypto.randomUUID(), date, status: "pending", description: "", attachments: [...(template.attachments || [])], created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
    occurrence.daily = true; occurrence.daily_series_id = seriesId; occurrence.daily_until = dateOffsetKey(6, new Date(`${startDate}T12:00:00`)); occurrence.daily_paused = false;
    if (!state.tasks.some((task) => task.id === occurrence.id)) state.tasks.push(occurrence);
    created.push(occurrence);
  }
  persistLocal();
  for (const date of [...new Set(created.map((task) => task.date))]) await uploadDay(date);
  return created;
}
async function checkDailyRenewals() {
  const today = dayKey(); const groups = new Map();
  for (const task of state.tasks) if (task.daily_series_id) {
    const current = groups.get(task.daily_series_id);
    if (!current || task.date > current.date) groups.set(task.daily_series_id, task);
  }
  for (const task of groups.values()) {
    if (!task.daily || task.daily_paused || !task.daily_until || today <= task.daily_until) continue;
    if (!window.confirm(`“${task.title}” daily run ended. Continue for another week?`)) {
      task.daily_paused = true; task.updated_at = new Date().toISOString(); persistLocal(); await uploadDay(task.date); continue;
    }
    await createDailyWeek({ ...task, id: crypto.randomUUID(), date: today, status: "pending", description: "", attachments: [...(task.attachments || [])], updated_at: new Date().toISOString() }, today, true);
  }
}
export function initWork(getClient, onOpen, getFile, getPreview, openFile, uploadToBin, onMediaAction, toggleLike, isLiked, downloadFile, createHomeCard, mountHomeCard) {
  state.getFile = getFile; state.getPreview = getPreview; state.openFile = openFile; state.uploadToBin = uploadToBin; state.onMediaAction = onMediaAction; state.toggleLike = toggleLike; state.isLiked = isLiked; state.downloadFile = downloadFile; state.createHomeCard = createHomeCard; state.mountHomeCard = mountHomeCard; $("#workLoading").src = workGif; $("#workPickerLoading").src = workGif;
  state.client = getClient(); state.tasks = readLocal(); loadCategories(); render();
  function applyLikesWorkSwap(swapped) {
    const tabs = document.querySelector("#toolbar .view-tabs");
    const work = $("#openWork"), likes = $("#likesTab");
    tabs.append(work, likes);
    work.className = "view-tab"; work.querySelector("img").className = "tab-icon";
    work.removeAttribute("aria-expanded");
    likes.className = "view-tab"; likes.querySelector("img").className = "tab-icon";
    likes.setAttribute("role", "tab"); likes.setAttribute("aria-selected", String(state.activeTab === "likes"));
    $("#swapLikesWork").closest(".settings-action").classList.add("hidden");
  }
  let swappedLikesWork = false;
  try { swappedLikesWork = localStorage.getItem("bean-swap-likes-work") === "true"; } catch {}
  applyLikesWorkSwap(swappedLikesWork);
  $("#swapLikesWork").addEventListener("click", () => {
    swappedLikesWork = !swappedLikesWork;
    try { localStorage.setItem("bean-swap-likes-work", String(swappedLikesWork)); } catch {}
    applyLikesWorkSwap(swappedLikesWork);
  });
  $("#openWork").addEventListener("click", async () => {
    document.querySelector("#settingsMenu").classList.add("hidden"); state.client = getClient();
    $("#workModal").classList.remove("hidden"); $("#workLoading").classList.remove("hidden");
    $("#workSyncStatus").textContent = "Syncing tasks from Telegram…";
    let phase = "channel sync";
    try {
      await syncWorkTasks(state.client);
      phase = "daily task check";
      await checkDailyRenewals();
      $("#workSyncStatus").textContent = state.tasks.length ? `Synced ${state.tasks.length.toLocaleString()} tasks from Telegram.` : "No task records were found in the Work Telegram channel.";
    } catch (error) {
      console.warn("Work channel sync failed", error);
      $("#workSyncStatus").textContent = `Could not complete Work ${phase}: ${error.message}`;
    } finally { $("#workLoading").classList.add("hidden"); }
    render(); onOpen?.();
    if (!state.syncTimer) state.syncTimer = setInterval(async () => {
      if (!$("#workModal").classList.contains("hidden")) {
        $("#workSyncStatus").textContent = "Refreshing Work tasks…";
        try { await loadRemote(); $("#workSyncStatus").textContent = `Synced ${state.tasks.length.toLocaleString()} tasks from Telegram.`; render(); }
        catch (error) { console.warn("Work refresh failed", error); $("#workSyncStatus").textContent = `Could not sync Work from Telegram: ${error.message}`; }
      }
    }, 5 * 60 * 1000);
  });
  $("#closeWorkModal").addEventListener("click", () => $("#workModal").classList.add("hidden"));
  $("#workModal").addEventListener("click", (event) => { if (event.target.id === "workModal") $("#workModal").classList.add("hidden"); });
  $("#newWorkTask").addEventListener("click", () => openTask({ id: crypto.randomUUID(), date: dayKey(), title: "", category: "", description: "", status: "pending", attachments: [], created_at: new Date().toISOString(), updated_at: new Date().toISOString() }));
  $("#workSearch").addEventListener("input", render);
  $("#workDateFilter").addEventListener("change", (event) => { state.range = event.currentTarget.value; render(); });
  $("#workStatusFilter").addEventListener("change", (event) => { state.status = event.currentTarget.value; render(); });
  $("#workCategory").addEventListener("change", (event) => {
    if (event.currentTarget.value !== "__add__") return;
    const category = window.prompt("New category name:")?.trim();
    if (category && !state.categories.some((item) => item.toLowerCase() === category.toLowerCase())) { state.categories.push(category); state.categories.sort((a, b) => a.localeCompare(b)); try { localStorage.setItem("bean-work-categories-v1", JSON.stringify(state.categories)); } catch {} uploadCategories().catch((error) => console.warn("Could not sync categories.json to Telegram", error)); }
    fillCategoryOptions(category && state.categories.includes(category) ? category : (state.current?.category || ""));
  });
  $("#closeWorkPicker").addEventListener("click", closeWorkPicker);
  $("#workPickerModal").addEventListener("click", (event) => { if (event.target.id === "workPickerModal") closeWorkPicker(); });
  $("#closeModal").addEventListener("click", () => { if (state.resumeDetailAfterPreview) { state.resumeDetailAfterPreview = false; $("#workModal").classList.remove("hidden"); $("#workDetailModal").classList.remove("hidden"); } });
  $("#closeWorkDetail").addEventListener("click", () => $("#workDetailModal").classList.add("hidden"));
  $("#workDescription").addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    const field = event.currentTarget, before = field.value.slice(0, field.selectionStart), line = before.split("\n").at(-1);
    const match = line.match(/^(\s*)(\d+)\.\s*(.*)$/);
    if (!match) return;
    event.preventDefault();
    const start = field.selectionStart, end = field.selectionEnd;
    if (!match[3].trim()) { const updated = field.value.slice(0, start - line.length) + match[1] + field.value.slice(end); field.value = updated; const caret = start - line.length + match[1].length; field.setSelectionRange(caret, caret); return; }
    const insertion = `\n${match[1]}${Number(match[2]) + 1}. `;
    field.setRangeText(insertion, start, end, "end");
  });
  $("#workChooseFiles").addEventListener("click", () => $("#workFiles").click());
  $("#workFiles").addEventListener("change", (event) => attachFiles([...event.target.files]));
  const drop = $("#workDrop"); drop.addEventListener("dragover", (event) => { event.preventDefault(); drop.classList.add("dragging"); }); drop.addEventListener("dragleave", () => drop.classList.remove("dragging")); drop.addEventListener("drop", (event) => { event.preventDefault(); drop.classList.remove("dragging"); attachFiles([...event.dataTransfer.files]); });
  $("#saveWorkTask").addEventListener("click", async () => {
    const task = state.current; task.date = $("#workTaskDate").value || dayKey(); task.title = $("#workTitle").value.trim(); task.category = $("#workCategory").value.trim();
    if (!task.title) { $("#workTitle").focus(); return; }
    task.status = $("#workTaskStatus").value; task.description = $("#workDescription").value; task.updated_at = new Date().toISOString();
    if (!state.tasks.some((item) => item.id === task.id)) state.tasks.push(task);
    persistLocal();
    try {
      if (state.originalDate && state.originalDate !== task.date) await uploadDay(state.originalDate);
      if ($("#workDaily").checked && !task.daily_series_id) await createDailyWeek(task, task.date);
      else if (task.daily_series_id && !$("#workDaily").checked) {
        const removed = state.tasks.filter((item) => item.daily_series_id === task.daily_series_id && item.date > task.date);
        task.daily = false; task.daily_paused = true;
        state.tasks = state.tasks.filter((item) => !removed.includes(item));
        persistLocal();
        for (const date of new Set([task.date, ...removed.map((item) => item.date)])) await uploadDay(date);
      } else { task.daily = Boolean(task.daily_series_id); await uploadDay(task.date); }
    } catch (error) { console.warn("Work JSON upload failed", error); alert(`Task saved in this browser, but Telegram JSON upload failed: ${error.message}`); }
    $("#workDetailModal").classList.add("hidden"); render();
  });
}
