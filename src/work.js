import gsap from "gsap";
import {
  WORK_DAY_SCHEMA,
  deleteWorkVoiceMessage,
  downloadWorkVoice,
  mergeWorkStates,
  normalizeWorkState,
  rolloverDailyTasks,
  syncWorkWithTelegram,
  todayKey,
} from "./work-sync.js";
import { openModal, closeModal, animateLikePop } from "./motion.js";
import { createCustomSelect, getBeanDatePicker, closeAllCustomSelects, formatSlashDate } from "./custom-pickers.js";
import { askDeleteConfirm } from "./delete-confirm.js";
import { getHighAccuracyMode, getWhisperLanguage, setWhisperLanguage } from "./whisper-config.js";
import { formatWhisperProgress, transcribeAudioBlob } from "./whisper-client.js";

const $ = (selector) => document.querySelector(selector);

const WORK_ICONS = {
  main: "/work/work-icon.png",
  add: "/work/work-add-icon.png",
  today: "/work/work-today-icon.png",
  upcoming: "/work/work-upcoming-icon.png",
  all: "/work/work-all-icon.png",
  done: "/work/work-done-icon.png",
  daily: "/work/work-daily-icon.png",
  tag: "/work/work-tag-icon.png",
  notes: "/work/work-notes-icon.png",
  voice: "/work/work-voice-icon.png",
  attach: "/work/work-attach-icon.png",
  delete: "/work/work-delete-icon.png",
};

function makeIcon(src, className) {
  const img = document.createElement("img");
  img.src = src;
  img.alt = "";
  img.className = className;
  img.decoding = "async";
  return img;
}

function safePart(value) {
  return String(value || "").normalize("NFKC").replace(/[\\/:*?"<>|]/g, "_").replace(/\s+/g, " ").trim().slice(0, 80) || "task";
}

function emptyState() {
  return { schema: WORK_DAY_SCHEMA, updated_at: 0, tasks: [], categories: [] };
}

function formatDisplayDate(iso) {
  const [y, m, d] = String(iso || "").split("-").map(Number);
  if (!y || !m || !d) return iso || "";
  return new Date(y, m - 1, d).toLocaleDateString("en-GB", { timeZone: "Asia/Kolkata" });
}

function formatShortDate(iso) {
  const [y, m, d] = String(iso || "").split("-").map(Number);
  if (!y || !m || !d) return iso || "";
  return new Date(y, m - 1, d).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
}

function formatDuration(seconds) {
  const total = Math.max(0, Math.round(Number(seconds || 0)));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function pickVoiceMime() {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") return "";
  for (const candidate of ["audio/ogg;codecs=opus", "audio/webm;codecs=opus", "audio/webm", "audio/mp4"]) {
    if (MediaRecorder.isTypeSupported(candidate)) return candidate;
  }
  return "";
}

function extForAudioMime(mime) {
  const lower = String(mime || "").toLowerCase();
  if (lower.includes("ogg")) return "ogg";
  if (lower.includes("mp4") || lower.includes("m4a")) return "m4a";
  if (lower.includes("mpeg") || lower.includes("mp3")) return "mp3";
  return "webm";
}

export function initWork({
  getClient,
  getAccountId,
  isActive,
  getFile,
  openFile,
  uploadToBin,
  saveVoiceBlob,
  readVoiceBlob,
  deleteVoiceBlob,
  toast,
  onStatus,
  onSyncStateChange,
}) {
  const ctx = {
    accountId: "default",
    state: emptyState(),
    dirtyDays: new Set(),
    dirtyCategories: false,
    syncedDayIds: {},
    syncedCategoriesId: 0,
    view: "date",
    categoryFilter: "",
    syncing: false,
    syncPromise: null,
    pushTimer: null,
    currentId: null,
    draftAttachments: [],
    draftVoiceNotes: [],
    resumeAfterPreview: false,
    lastListKey: "",
  };

  function keys() {
    const scope = ctx.accountId || "default";
    return {
      state: `bean-work-state-v2:${scope}`,
      chat: `bean-work-chat-v2:${scope}`,
      meta: `bean-work-day-meta-v1:${scope}`,
    };
  }

  function hasPendingChanges() {
    return ctx.dirtyDays.size > 0 || ctx.dirtyCategories;
  }

  function readLocal() {
    try {
      const k = keys();
      const raw = JSON.parse(localStorage.getItem(k.state) || "null");
      const meta = JSON.parse(localStorage.getItem(k.meta) || "null");
      ctx.dirtyDays = new Set(Array.isArray(meta?.dirtyDays) ? meta.dirtyDays : []);
      ctx.dirtyCategories = Boolean(meta?.dirtyCategories);
      ctx.syncedDayIds = meta?.syncedDayIds && typeof meta.syncedDayIds === "object" ? meta.syncedDayIds : {};
      ctx.syncedCategoriesId = Number(meta?.syncedCategoriesId || 0);
      return raw ? normalizeWorkState(raw) : emptyState();
    } catch {
      ctx.dirtyDays = new Set();
      ctx.dirtyCategories = false;
      ctx.syncedDayIds = {};
      ctx.syncedCategoriesId = 0;
      return emptyState();
    }
  }

  function writeLocal() {
    try {
      const k = keys();
      localStorage.setItem(k.state, JSON.stringify(ctx.state));
      localStorage.setItem(k.meta, JSON.stringify({
        dirtyDays: [...ctx.dirtyDays],
        dirtyCategories: ctx.dirtyCategories,
        syncedDayIds: ctx.syncedDayIds,
        syncedCategoriesId: ctx.syncedCategoriesId,
      }));
    } catch (error) {
      console.warn("Could not save Work tasks locally", error);
    }
  }

  function savedChatId() {
    try { return localStorage.getItem(keys().chat) || ""; } catch { return ""; }
  }

  function saveChatId(id) {
    try { if (id) localStorage.setItem(keys().chat, String(id)); } catch {}
  }

  function selectedDate() {
    return $("#galleryDate")?.value || todayKey();
  }

  function activeQuery() {
    return isActive?.() ? ($("#query")?.value || "").trim().toLowerCase() : "";
  }

  function setSyncBanner(text, kind = "idle") {
    const el = $("#workSyncStatus");
    if (!el) return;
    el.textContent = text;
    el.dataset.state = kind;
  }

  function activeTasks() {
    return ctx.state.tasks.filter((task) => !task.deleted_at);
  }

  function updateBadge() {
    const today = todayKey();
    const pendingToday = activeTasks().filter((task) => task.status !== "completed" && task.date <= today).length;
    const totalPending = activeTasks().filter((task) => task.status !== "completed").length;
    const badge = $("#workCount");
    if (badge) badge.textContent = String(pendingToday || totalPending);
  }

  const STATUS_OPTIONS = [
    { value: "pending", label: "Pending", icon: WORK_ICONS.today },
    { value: "in_progress", label: "In progress", icon: WORK_ICONS.daily },
    { value: "completed", label: "Completed", icon: WORK_ICONS.done },
  ];

  const datePicker = getBeanDatePicker({
    getHighlightDates: () => activeTasks()
      .filter((task) => task.status !== "completed" && task.date)
      .map((task) => task.date),
  });

  function setDetailDate(iso) {
    const clean = /^\d{4}-\d{2}-\d{2}$/.test(String(iso || "")) ? String(iso) : selectedDate();
    const input = $("#workDetailDate");
    const label = $("#workDetailDateValue");
    if (input) input.value = clean;
    if (label) label.textContent = formatSlashDate(clean);
  }

  const filterTagSelect = createCustomSelect({
    trigger: $("#workCategoryBtn"),
    menu: $("#workCategoryMenu"),
    hiddenInput: $("#workCategoryFilter"),
    defaultIcon: WORK_ICONS.tag,
    onSelect(value) {
      ctx.categoryFilter = value;
      render(true);
    },
  });

  const detailStatusSelect = createCustomSelect({
    trigger: $("#workDetailStatusBtn"),
    menu: $("#workDetailStatusMenu"),
    hiddenInput: $("#workDetailStatus"),
    defaultIcon: WORK_ICONS.today,
  });
  detailStatusSelect?.setOptions(STATUS_OPTIONS, "pending");

  const detailTagSelect = createCustomSelect({
    trigger: $("#workDetailCategoryBtn"),
    menu: $("#workDetailCategoryMenu"),
    hiddenInput: $("#workDetailCategory"),
    defaultIcon: WORK_ICONS.tag,
    allowCreate: true,
    createPlaceholder: "New tag name…",
    onCreate(name) {
      return addCategory(name);
    },
  });

  function fillCategorySelects(selectedDetail = null) {
    const categories = ctx.state.categories;
    const allActive = activeTasks();
    const countByTag = new Map();
    for (const task of allActive) {
      if (task.category) countByTag.set(task.category, (countByTag.get(task.category) || 0) + 1);
    }

    const filterOpts = [
      { value: "", label: "All tags", icon: WORK_ICONS.tag, count: allActive.length },
      ...categories.map((cat) => ({
        value: cat,
        label: cat,
        icon: WORK_ICONS.tag,
        count: countByTag.get(cat) || 0,
      })),
    ];
    if (ctx.categoryFilter && !categories.includes(ctx.categoryFilter)) ctx.categoryFilter = "";
    filterTagSelect?.setOptions(filterOpts, ctx.categoryFilter);

    const detailOpts = [
      { value: "", label: "No tag", icon: WORK_ICONS.tag },
      ...categories.map((cat) => ({ value: cat, label: cat, icon: WORK_ICONS.tag })),
    ];
    const nextDetail = selectedDetail !== null
      ? (categories.includes(selectedDetail) ? selectedDetail : "")
      : detailTagSelect?.getValue();
    detailTagSelect?.setOptions(detailOpts, nextDetail);
  }

  function addCategory(name) {
    const clean = String(name || "").trim();
    if (!clean) return "";
    const existing = ctx.state.categories.find((item) => item.toLowerCase() === clean.toLowerCase());
    if (existing) return existing;
    ctx.state = normalizeWorkState({
      ...ctx.state,
      categories: [...ctx.state.categories, clean],
      updated_at: Date.now(),
    });
    ctx.dirtyCategories = true;
    writeLocal();
    fillCategorySelects();
    scheduleSync();
    return clean;
  }

  function matchesSearch(task, query) {
    if (!query) return true;
    return [
      task.title,
      task.notes,
      task.category,
      task.date,
      ...(task.attachments || []).map((a) => a.original_filename || a.name),
      ...(task.voice_notes || []).map((v) => v.transcript || ""),
    ].join(" ").toLowerCase().includes(query);
  }

  function visibleTasks(viewOverride = ctx.view) {
    const today = todayKey();
    const date = selectedDate();
    const query = activeQuery();
    return activeTasks()
      .filter((task) => {
        if (viewOverride === "date") {
          if (date === today) {
            return task.status === "completed" ? task.date === today : task.date <= today;
          }
          return task.date === date;
        }
        if (viewOverride === "upcoming") return task.status !== "completed" && task.date > date;
        if (viewOverride === "done") return task.status === "completed";
        return true;
      })
      .filter((task) => !ctx.categoryFilter || task.category === ctx.categoryFilter)
      .filter((task) => matchesSearch(task, query))
      .sort((a, b) => {
        const aDone = a.status === "completed" ? 1 : 0;
        const bDone = b.status === "completed" ? 1 : 0;
        if (aDone !== bDone) return aDone - bDone;
        if (a.date !== b.date) return a.date.localeCompare(b.date);
        return b.updated_at - a.updated_at;
      });
  }

  function formatRelativeDate(dateStr, today) {
    if (!dateStr) return "";
    if (dateStr === today) return "Today";
    if (dateStr < today) return `Overdue · ${formatDisplayDate(dateStr)}`;
    return formatDisplayDate(dateStr);
  }

  function statusText() {
    const items = visibleTasks();
    const pending = items.filter((task) => task.status !== "completed").length;
    const today = todayKey();
    const date = selectedDate();
    const label = ctx.view === "date"
      ? (date === today ? "Today" : formatDisplayDate(date))
      : ctx.view === "upcoming" ? "Upcoming" : ctx.view === "done" ? "Done" : "All dates";
    return `${items.length.toLocaleString()} Work ${items.length === 1 ? "task" : "tasks"} (${pending} pending) · ${label} · per-day JSON synced via Telegram.`;
  }

  function animateRows(list) {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) return;
    const rows = Array.from(list.querySelectorAll(".work-row")).slice(0, 20);
    if (!rows.length) return;
    gsap.killTweensOf(rows);
    gsap.fromTo(
      rows,
      { opacity: 0, y: 12 },
      { opacity: 1, y: 0, duration: 0.26, stagger: { each: 0.02, amount: 0.16 }, ease: "power3.out", overwrite: "auto", clearProps: "transform,opacity" },
    );
  }

  function createMetaChip(iconSrc, text) {
    const chip = document.createElement("span");
    chip.className = "work-meta-chip";
    if (iconSrc) chip.append(makeIcon(iconSrc, "work-meta-icon"));
    const span = document.createElement("span");
    span.textContent = text;
    chip.append(span);
    return chip;
  }

  function render(animate = false) {
    const rolled = rolloverDailyTasks(ctx.state.tasks);
    if (rolled.changed) {
      ctx.state = normalizeWorkState({ ...ctx.state, tasks: rolled.tasks, updated_at: Date.now() });
      for (const day of rolled.affectedDays) ctx.dirtyDays.add(day);
      writeLocal();
    }
    updateBadge();

    const today = todayKey();
    const date = selectedDate();
    const datePillLabel = document.querySelector('[data-work-view="date"] .work-pill-label');
    if (datePillLabel) datePillLabel.textContent = date === today ? "Today" : formatShortDate(date);

    for (const tab of document.querySelectorAll("[data-work-view]")) {
      const active = tab.dataset.workView === ctx.view;
      tab.classList.toggle("active", active);
      tab.setAttribute("aria-selected", String(active));
    }

    const list = $("#workList");
    if (!list) return;
    if (!isActive?.()) return;

    list.replaceChildren();
    const items = visibleTasks();
    const query = activeQuery();

    if (!items.length) {
      const emptyWrap = document.createElement("div");
      emptyWrap.className = "work-empty";
      const emptyIconSrc = !query && ctx.view === "date" && date === today ? WORK_ICONS.done : WORK_ICONS.main;
      emptyWrap.append(makeIcon(emptyIconSrc, "work-empty-icon"));
      const message = document.createElement("p");
      message.textContent = query
        ? `No tasks match “${query}” in this view.`
        : ctx.view === "date"
          ? (date === today ? "All clear for today. Tap + to add a task!" : `No tasks scheduled for ${formatDisplayDate(date)}.`)
          : ctx.view === "done"
            ? "No completed tasks yet."
            : "No tasks match these filters.";
      emptyWrap.append(message);
      if (ctx.view !== "all" && query) {
        const otherMatches = visibleTasks("all").length;
        if (otherMatches > 0) {
          const showAll = document.createElement("button");
          showAll.type = "button";
          showAll.className = "secondary";
          showAll.append(makeIcon(WORK_ICONS.all, "work-btn-icon"));
          const label = document.createElement("span");
          label.textContent = `Show ${otherMatches} matching task${otherMatches === 1 ? "" : "s"} across all dates`;
          showAll.append(label);
          showAll.addEventListener("click", () => { ctx.view = "all"; render(true); });
          emptyWrap.append(showAll);
        }
      }
      list.append(emptyWrap);
      onStatus?.(statusText());
      return;
    }

    for (const task of items) {
      const done = task.status === "completed";
      const overdue = !done && task.date < today;
      const row = document.createElement("div");
      row.className = `work-row${done ? " is-done" : ""}${overdue ? " is-overdue" : ""}`;
      row.dataset.taskId = task.id;

      const check = document.createElement("button");
      check.type = "button";
      check.className = "work-check";
      check.dataset.workToggle = task.id;
      check.setAttribute("aria-pressed", String(done));
      check.setAttribute("aria-label", done ? `Mark ${task.title} pending` : `Mark ${task.title} done`);
      if (done) check.append(makeIcon(WORK_ICONS.done, "work-check-icon"));

      const body = document.createElement("button");
      body.type = "button";
      body.className = "work-row-body";
      body.dataset.workOpen = task.id;

      const title = document.createElement("span");
      title.className = "work-row-title";
      title.textContent = task.title || "Untitled task";

      const meta = document.createElement("span");
      meta.className = "work-row-meta";
      const dateIcon = task.date === today ? WORK_ICONS.today : WORK_ICONS.upcoming;
      meta.append(createMetaChip(dateIcon, formatRelativeDate(task.date, today)));
      if (task.category) meta.append(createMetaChip(WORK_ICONS.tag, task.category));
      if (task.daily) meta.append(createMetaChip(WORK_ICONS.daily, "Daily"));
      if (task.notes?.trim()) meta.append(createMetaChip(WORK_ICONS.notes, "Notes"));
      if (task.voice_notes?.length) {
        meta.append(createMetaChip(WORK_ICONS.voice, `${task.voice_notes.length} voice${task.voice_notes.length === 1 ? "" : "s"}`));
      }
      if (task.attachments?.length) {
        meta.append(createMetaChip(WORK_ICONS.attach, `${task.attachments.length} file${task.attachments.length === 1 ? "" : "s"}`));
      }

      body.append(title, meta);

      const del = document.createElement("button");
      del.type = "button";
      del.className = "work-row-delete secondary";
      del.dataset.workDelete = task.id;
      del.setAttribute("aria-label", `Delete ${task.title}`);
      del.title = "Delete task";
      del.append(makeIcon(WORK_ICONS.delete, "work-delete-icon"));

      row.append(check, body, del);
      list.append(row);
    }

    const listKey = `${ctx.view}:${date}:${ctx.categoryFilter}:${query}`;
    if (animate || listKey !== ctx.lastListKey) {
      ctx.lastListKey = listKey;
      animateRows(list);
    }
    onStatus?.(statusText());
  }

  function mutateTask(updater, touchedDays = []) {
    const now = Date.now();
    const beforeDates = new Map(ctx.state.tasks.map((task) => [task.id, task.date]));
    const nextTasks = updater(ctx.state.tasks, now);
    ctx.state = normalizeWorkState({
      ...ctx.state,
      tasks: nextTasks,
      updated_at: now,
    });

    // Track every day whose per-day JSON changed (including old date if a task moved dates).
    for (const day of touchedDays) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(day)) ctx.dirtyDays.add(day);
    }
    for (const task of ctx.state.tasks) {
      const prevDate = beforeDates.get(task.id);
      if (prevDate && prevDate !== task.date) {
        ctx.dirtyDays.add(prevDate);
        ctx.dirtyDays.add(task.date);
      } else if (task.updated_at === now || task.deleted_at === now) {
        ctx.dirtyDays.add(task.date);
      }
    }

    writeLocal();
    fillCategorySelects();
    render();
    setSyncBanner("Saved · Syncing…", "syncing");
    scheduleSync();
  }

  function toggleTaskDone(taskId, buttonEl) {
    const today = todayKey();
    let nowDone = false;
    mutateTask((tasks, now) => tasks.map((task) => {
      if (task.id !== taskId) return task;
      nowDone = task.status !== "completed";
      return {
        ...task,
        status: nowDone ? "completed" : "pending",
        last_completed_date: nowDone ? today : "",
        updated_at: now,
      };
    }));
    if (buttonEl) animateLikePop(buttonEl, nowDone);
  }

  async function deleteTask(taskId) {
    const target = ctx.state.tasks.find((item) => item.id === taskId && !item.deleted_at);
    if (!target) return;
    const confirmed = await askDeleteConfirm({
      title: "Are you sure you want to delete?",
      message: `Delete task “${target.title}”? It will be removed across all synced devices.`,
      confirmLabel: "Yes, delete",
    });
    if (!confirmed) return;
    mutateTask((tasks, now) => tasks.map((task) => (
      task.id === taskId ? { ...task, deleted_at: now, updated_at: now } : task
    )));
    if (ctx.currentId === taskId) closeDetailModalClean();
    toast?.("Task deleted and syncing across devices.");
  }

  function setModalMode(mode) {
    const isCreate = mode === "create";
    const heading = $("#workDetailHeading");
    if (heading) {
      const icon = heading.querySelector("img");
      const label = heading.querySelector("span");
      if (icon) icon.src = isCreate ? WORK_ICONS.add : WORK_ICONS.notes;
      if (label) label.textContent = isCreate ? "New task" : "Edit task";
    }
    $("#workDetailDelete")?.classList.toggle("hidden", isCreate);
    document.querySelector(".work-detail-footer")?.classList.toggle("is-create", isCreate);
    const saveSpan = $("#workDetailSave span");
    if (saveSpan) saveSpan.textContent = isCreate ? "Add task" : "Save task";
  }

  function renderAttachments(attachments, task = null) {
    const area = $("#workAttachmentsList");
    if (!area) return;
    area.replaceChildren();
    const list = attachments || [];
    if (!list.length) {
      const hint = document.createElement("p");
      hint.className = "sub work-attach-empty";
      hint.textContent = "No files attached yet.";
      area.append(hint);
      return;
    }
    for (const item of list) {
      const chip = document.createElement("div");
      chip.className = "work-attachment-chip";

      const openBtn = document.createElement("button");
      openBtn.type = "button";
      openBtn.className = "secondary work-attachment-open";
      openBtn.append(makeIcon(WORK_ICONS.attach, "work-meta-icon"));
      const nameSpan = document.createElement("span");
      nameSpan.textContent = item.original_filename || item.name || "File";
      openBtn.append(nameSpan);
      openBtn.addEventListener("click", async () => {
        const mediaFile = item.file_id ? await getFile?.(item.file_id) : null;
        if (!mediaFile) {
          toast?.("Sync Gallery first to open this attached file.", "error");
          return;
        }
        ctx.resumeAfterPreview = true;
        closeModal($("#workDetailModal"), undefined, { immediate: true });
        await openFile?.(mediaFile);
      });

      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "secondary work-attachment-remove";
      removeBtn.setAttribute("aria-label", `Remove ${item.original_filename || item.name}`);
      removeBtn.append(makeIcon(WORK_ICONS.delete, "work-meta-icon"));
      removeBtn.addEventListener("click", async () => {
        const fileName = item.original_filename || item.name || "this attachment";
        const confirmed = await askDeleteConfirm({
          title: "Are you sure you want to delete?",
          message: `Remove attachment “${fileName}” from this task?`,
          confirmLabel: "Yes, delete",
        });
        if (!confirmed) return;
        if (!task) {
          ctx.draftAttachments = ctx.draftAttachments.filter((a) => a !== item && a.file_id !== item.file_id);
          renderAttachments(ctx.draftAttachments, null);
          return;
        }
        mutateTask((tasks, now) => tasks.map((t) => (
          t.id === task.id
            ? { ...t, attachments: (t.attachments || []).filter((a) => a !== item && a.file_id !== item.file_id), updated_at: now }
            : t
        )), [task.date]);
        const fresh = ctx.state.tasks.find((t) => t.id === task.id);
        if (fresh) renderAttachments(fresh.attachments, fresh);
      });

      chip.append(openBtn, removeBtn);
      area.append(chip);
    }
  }

  let activeRecorder = null;
  let activeStream = null;
  let recTimer = null;
  let recStartedAt = 0;
  let recChunks = [];
  let recDiscarded = false;
  let recMode = "voice";
  let transcribingVoiceId = "";

  let playingAudio = null;
  let playingUrl = "";
  let playingVoiceId = "";

  function syncWhisperUi() {
    const lang = getWhisperLanguage();
    document.querySelectorAll(".work-lang-btn").forEach((btn) => {
      const active = btn.dataset.whisperLang === lang;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
    const tag = $("#workWhisperModelTag");
    if (tag) {
      tag.textContent = getHighAccuracyMode() ? "Whisper Base" : "Whisper Tiny";
    }
    refreshOpenVoiceList();
  }

  function showWhisperProgress(event) {
    const box = $("#workWhisperStatus");
    const textEl = $("#workWhisperStatusText");
    const tagEl = $("#workWhisperModelTag");
    const barEl = $("#workWhisperProgress");
    const fillEl = $("#workWhisperProgressFill");
    if (!box || !textEl) return;
    const formatted = formatWhisperProgress(event);
    textEl.textContent = formatted.text;
    if (tagEl) {
      const model = event?.modelLabel || (getHighAccuracyMode() ? "Whisper Base" : "Whisper Tiny");
      const dev = event?.device ? ` · ${event.device === "webgpu" ? "WebGPU" : "WASM"}` : "";
      tagEl.textContent = `${model}${dev}`;
    }
    if (barEl && fillEl) {
      if (typeof formatted.percent === "number") {
        barEl.classList.remove("is-indeterminate");
        fillEl.style.width = `${Math.max(4, Math.min(100, formatted.percent))}%`;
      } else {
        barEl.classList.add("is-indeterminate");
        fillEl.style.width = "";
      }
    }
    box.classList.remove("hidden");
  }

  function hideWhisperProgress() {
    const box = $("#workWhisperStatus");
    const barEl = $("#workWhisperProgress");
    const fillEl = $("#workWhisperProgressFill");
    box?.classList.add("hidden");
    barEl?.classList.remove("is-indeterminate");
    if (fillEl) fillEl.style.width = "0%";
  }

  function appendTextToNotes(text) {
    const clean = String(text || "").trim();
    const field = $("#workDetailNotes");
    if (!clean || !field) return;
    const current = field.value;
    const separator = current.trim() ? (current.endsWith("\n") ? "" : "\n") : "";
    field.value = `${current}${separator}${clean}`;
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  }

  async function loadVoiceBlob(voice) {
    let blob = readVoiceBlob ? await readVoiceBlob(voice.id) : null;
    if (!blob) {
      const client = getClient?.();
      if (!client || !voice.message_id) {
        throw new Error(voice.message_id ? "Connect Telegram to load this voice note." : "Voice audio is missing from this device.");
      }
      blob = await downloadWorkVoice(client, voice.message_id, {
        savedChatId: savedChatId(),
        saveChatId,
        mimeType: voice.mime_type || "audio/webm",
      });
      if (saveVoiceBlob) await saveVoiceBlob(voice.id, blob);
    }
    return blob;
  }

  let activeVoiceProgressText = "";

  function persistVoiceTranscript(voiceId, transcript) {
    const ownerTask = ctx.state.tasks.find((t) => !t.deleted_at && (t.voice_notes || []).some((v) => v.id === voiceId));
    if (ownerTask) {
      mutateTask((tasks, now) => tasks.map((t) => (
        t.id === ownerTask.id
          ? {
            ...t,
            voice_notes: (t.voice_notes || []).map((v) => (
              v.id === voiceId ? { ...v, transcript } : v
            )),
            updated_at: now,
          }
          : t
      )), [ownerTask.date]);
      return ownerTask.id;
    }
    if (ctx.draftVoiceNotes.some((v) => v.id === voiceId)) {
      ctx.draftVoiceNotes = ctx.draftVoiceNotes.map((v) => (
        v.id === voiceId ? { ...v, transcript } : v
      ));
      return null;
    }
    return null;
  }

  function refreshOpenVoiceList() {
    if ($("#workDetailModal")?.classList.contains("hidden")) return;
    if (ctx.currentId) {
      const latest = ctx.state.tasks.find((t) => t.id === ctx.currentId) || null;
      if (latest) renderVoiceNotes(latest.voice_notes, latest);
    } else {
      renderVoiceNotes(ctx.draftVoiceNotes, null);
    }
  }

  async function transcribeVoiceNote(voice, _task, { blobOverride = null, auto = false } = {}) {
    if (transcribingVoiceId) {
      if (!auto) toast?.("Another voice note is already being transcribed…");
      return;
    }
    transcribingVoiceId = voice.id;
    activeVoiceProgressText = "Preparing audio…";
    refreshOpenVoiceList();
    const handleProgress = (event) => {
      showWhisperProgress(event);
      const formatted = formatWhisperProgress(event);
      activeVoiceProgressText = formatted.text;
      const inlineEl = document.querySelector(`.work-voice-item[data-voice-id="${voice.id}"] .work-voice-inline-status`);
      if (inlineEl) inlineEl.textContent = formatted.text;
    };
    try {
      handleProgress({ type: "status", stage: "decoding" });
      const blob = blobOverride || await loadVoiceBlob(voice);
      const result = await transcribeAudioBlob(blob, {
        onProgress: handleProgress,
      });
      const transcript = String(result?.text || "").trim();
      if (!transcript) {
        if (!auto) toast?.("Could not detect clear words in this voice note.", "error");
        return;
      }
      persistVoiceTranscript(voice.id, transcript);
      const backend = result.device === "webgpu" ? "WebGPU" : "WASM";
      toast?.(`Voice note transcribed (${result.modelLabel} · ${backend}).`);
    } catch (error) {
      if (!auto) toast?.(error.message || "Could not transcribe voice note.", "error");
    } finally {
      transcribingVoiceId = "";
      activeVoiceProgressText = "";
      hideWhisperProgress();
      refreshOpenVoiceList();
    }
  }

  function stopVoicePlayback() {
    if (playingAudio) {
      playingAudio.pause();
      playingAudio.src = "";
      playingAudio = null;
    }
    if (playingUrl) {
      URL.revokeObjectURL(playingUrl);
      playingUrl = "";
    }
    playingVoiceId = "";
    document.querySelectorAll(".work-voice-row").forEach((row) => {
      const btn = row.querySelector(".work-voice-play");
      const fill = row.querySelector(".work-voice-fill");
      if (btn) { btn.textContent = "▶"; btn.setAttribute("aria-label", "Play voice note"); }
      if (fill) fill.style.width = "0%";
    });
  }

  function releaseRecorderUi() {
    clearInterval(recTimer);
    recTimer = null;
    if (activeStream) {
      for (const track of activeStream.getTracks()) track.stop();
      activeStream = null;
    }
    activeRecorder = null;
    recMode = "voice";
    $("#workVoiceRecBar")?.classList.add("hidden");
    $("#workVoiceRecordBtn")?.classList.remove("hidden");
    const dictateBtn = $("#workDictateBtn");
    if (dictateBtn) dictateBtn.disabled = false;
    const stopLabel = $("#workVoiceStopBtn span");
    if (stopLabel) stopLabel.textContent = "Save";
  }

  function cancelVoiceRecording() {
    recDiscarded = true;
    if (activeRecorder && activeRecorder.state !== "inactive") {
      try { activeRecorder.stop(); } catch {}
    }
    releaseRecorderUi();
  }

  function stopVoiceRecording() {
    recDiscarded = false;
    if (activeRecorder && activeRecorder.state !== "inactive") {
      try { activeRecorder.stop(); } catch { releaseRecorderUi(); }
    } else {
      releaseRecorderUi();
    }
  }

  function renderVoiceNotes(voiceNotes, task = null) {
    const area = $("#workVoiceList");
    if (!area) return;
    area.replaceChildren();
    const list = voiceNotes || [];
    if (!list.length) {
      const hint = document.createElement("p");
      hint.className = "sub work-attach-empty";
      hint.textContent = "No voice notes yet.";
      area.append(hint);
      return;
    }
    const langTag = getWhisperLanguage().toUpperCase();
    for (const voice of list) {
      const item = document.createElement("div");
      item.className = "work-voice-item";
      item.dataset.voiceId = voice.id;

      const row = document.createElement("div");
      row.className = "work-voice-row";
      row.dataset.voiceId = voice.id;

      const playBtn = document.createElement("button");
      playBtn.type = "button";
      playBtn.className = "work-voice-play";
      playBtn.textContent = playingVoiceId === voice.id ? "❚❚" : "▶";
      playBtn.setAttribute("aria-label", playingVoiceId === voice.id ? "Pause voice note" : "Play voice note");

      const body = document.createElement("div");
      body.className = "work-voice-body";

      const track = document.createElement("div");
      track.className = "work-voice-track";
      const fill = document.createElement("div");
      fill.className = "work-voice-fill";
      track.append(fill);

      const meta = document.createElement("div");
      meta.className = "work-voice-meta";
      const timeSpan = document.createElement("span");
      timeSpan.textContent = formatDuration(voice.duration);
      const badge = document.createElement("span");
      badge.className = `work-voice-badge${voice.message_id ? " is-synced" : ""}`;
      badge.textContent = voice.message_id ? "Telegram ✓" : (getClient?.() ? "Syncing…" : "Saved locally");
      meta.append(timeSpan, badge);
      body.append(track, meta);

      track.addEventListener("click", (event) => {
        if (!playingAudio || playingVoiceId !== voice.id || !Number.isFinite(playingAudio.duration) || playingAudio.duration <= 0) return;
        const rect = track.getBoundingClientRect();
        const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / Math.max(1, rect.width)));
        playingAudio.currentTime = ratio * playingAudio.duration;
      });

      playBtn.addEventListener("click", async () => {
        if (playingVoiceId === voice.id && playingAudio) {
          stopVoicePlayback();
          return;
        }
        stopVoicePlayback();
        playBtn.disabled = true;
        playBtn.textContent = "…";
        try {
          const blob = await loadVoiceBlob(voice);
          const url = URL.createObjectURL(blob);
          const audio = new Audio(url);
          playingAudio = audio;
          playingUrl = url;
          playingVoiceId = voice.id;
          playBtn.disabled = false;
          playBtn.textContent = "❚❚";
          playBtn.setAttribute("aria-label", "Pause voice note");

          audio.addEventListener("timeupdate", () => {
            if (playingAudio !== audio) return;
            const total = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : (voice.duration || 1);
            fill.style.width = `${Math.min(100, (audio.currentTime / total) * 100)}%`;
            timeSpan.textContent = `${formatDuration(audio.currentTime)} / ${formatDuration(total)}`;
          });
          audio.addEventListener("ended", () => {
            if (playingAudio !== audio) return;
            timeSpan.textContent = formatDuration(voice.duration);
            stopVoicePlayback();
          });
          audio.addEventListener("error", () => {
            if (playingAudio !== audio) return;
            stopVoicePlayback();
            toast?.("Could not play this voice note.", "error");
          });
          await audio.play();
        } catch (error) {
          playBtn.disabled = false;
          playBtn.textContent = "▶";
          toast?.(error.message || "Could not play voice note.", "error");
        }
      });

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "secondary work-voice-delete";
      delBtn.setAttribute("aria-label", "Delete voice note");
      delBtn.title = "Delete voice note";
      delBtn.append(makeIcon(WORK_ICONS.delete, "work-meta-icon"));
      delBtn.addEventListener("click", async () => {
        const durLabel = formatDuration(voice.duration);
        const confirmed = await askDeleteConfirm({
          title: "Are you sure you want to delete?",
          message: `Delete this voice note (${durLabel}) from this task and Telegram?`,
          confirmLabel: "Yes, delete",
        });
        if (!confirmed) return;
        if (playingVoiceId === voice.id) stopVoicePlayback();
        void deleteVoiceBlob?.(voice.id);
        if (voice.message_id && getClient?.()) {
          void deleteWorkVoiceMessage(getClient(), voice.message_id, { savedChatId: savedChatId(), saveChatId }).catch(() => {});
        }
        if (!task) {
          ctx.draftVoiceNotes = ctx.draftVoiceNotes.filter((v) => v.id !== voice.id);
          renderVoiceNotes(ctx.draftVoiceNotes, null);
          return;
        }
        mutateTask((tasks, now) => tasks.map((t) => (
          t.id === task.id
            ? { ...t, voice_notes: (t.voice_notes || []).filter((v) => v.id !== voice.id), updated_at: now }
            : t
        )), [task.date]);
        const fresh = ctx.state.tasks.find((t) => t.id === task.id);
        if (fresh) renderVoiceNotes(fresh.voice_notes, fresh);
      });

      row.append(playBtn, body, delBtn);
      item.append(row);

      const isTranscribingThis = transcribingVoiceId === voice.id;
      const footer = document.createElement("div");
      footer.className = "work-voice-transcript";

      if (isTranscribingThis) {
        const statusLine = document.createElement("div");
        statusLine.className = "work-voice-inline-status";
        statusLine.textContent = activeVoiceProgressText || "Transcribing with Whisper…";
        footer.append(statusLine);
      } else if (voice.transcript) {
        const head = document.createElement("div");
        head.className = "work-voice-transcript-head";
        const label = document.createElement("span");
        label.className = "work-voice-transcript-label";
        label.textContent = "Transcript";
        head.append(label);

        const p = document.createElement("p");
        p.className = "work-voice-transcript-text";
        p.textContent = voice.transcript;

        const actions = document.createElement("div");
        actions.className = "work-voice-transcript-actions";

        const copyBtn = document.createElement("button");
        copyBtn.type = "button";
        copyBtn.className = "secondary";
        copyBtn.textContent = "Copy";
        copyBtn.addEventListener("click", async () => {
          try {
            await navigator.clipboard.writeText(voice.transcript);
            toast?.("Transcript copied.");
          } catch {
            toast?.("Could not copy transcript.", "error");
          }
        });

        const addNotesBtn = document.createElement("button");
        addNotesBtn.type = "button";
        addNotesBtn.className = "secondary";
        addNotesBtn.textContent = "+ Add to Notes";
        addNotesBtn.addEventListener("click", () => {
          appendTextToNotes(voice.transcript);
          toast?.("Transcript added to Notes.");
        });

        const redoBtn = document.createElement("button");
        redoBtn.type = "button";
        redoBtn.className = "secondary";
        redoBtn.disabled = Boolean(transcribingVoiceId);
        redoBtn.textContent = `↻ ${langTag}`;
        redoBtn.title = `Re-transcribe in ${langTag === "HI" ? "Hindi / Hinglish" : "English"}`;
        redoBtn.addEventListener("click", () => {
          void transcribeVoiceNote(voice, task);
        });

        actions.append(copyBtn, addNotesBtn, redoBtn);
        footer.append(head, p, actions);
      } else {
        const promptRow = document.createElement("div");
        promptRow.className = "work-voice-transcript-empty";
        const hint = document.createElement("span");
        hint.className = "sub";
        hint.textContent = "No transcript yet";
        const transcribeBtn = document.createElement("button");
        transcribeBtn.type = "button";
        transcribeBtn.className = "secondary work-voice-transcribe";
        transcribeBtn.disabled = Boolean(transcribingVoiceId);
        transcribeBtn.textContent = `Transcribe (${langTag})`;
        transcribeBtn.title = "Transcribe this voice note to text locally with Whisper AI";
        transcribeBtn.addEventListener("click", () => {
          void transcribeVoiceNote(voice, task);
        });
        promptRow.append(hint, transcribeBtn);
        footer.append(promptRow);
      }

      item.append(footer);
      area.append(item);
    }
  }

  async function startVoiceRecording(mode = "voice") {
    if (activeRecorder) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      toast?.("Voice recording is not supported in this browser.", "error");
      return;
    }
    stopVoicePlayback();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      activeStream = stream;
      const mimeType = pickVoiceMime();
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      activeRecorder = recorder;
      recMode = mode === "dictate" ? "dictate" : "voice";
      recChunks = [];
      recDiscarded = false;
      recStartedAt = Date.now();

      const recBar = $("#workVoiceRecBar");
      const recBtn = $("#workVoiceRecordBtn");
      const dictateBtn = $("#workDictateBtn");
      const timerEl = $("#workVoiceRecTimer");
      const stopLabel = $("#workVoiceStopBtn span");
      if (timerEl) timerEl.textContent = "0:00";
      if (stopLabel) stopLabel.textContent = recMode === "dictate" ? "Transcribe" : "Save";
      recBtn?.classList.add("hidden");
      if (dictateBtn) dictateBtn.disabled = true;
      recBar?.classList.remove("hidden");

      recTimer = setInterval(() => {
        if (timerEl) timerEl.textContent = formatDuration((Date.now() - recStartedAt) / 1000);
      }, 250);

      recorder.addEventListener("dataavailable", (event) => {
        if (event.data && event.data.size > 0) recChunks.push(event.data);
      });

      recorder.addEventListener("stop", async () => {
        const modeAtStop = recMode;
        const duration = Math.max(1, Math.round((Date.now() - recStartedAt) / 1000));
        const finalMime = recorder.mimeType || mimeType || "audio/webm";
        const chunks = recChunks.slice();
        const discarded = recDiscarded;
        releaseRecorderUi();
        if (discarded || !chunks.length) return;

        const blob = new Blob(chunks, { type: finalMime });
        if (!blob.size) return;

        if (modeAtStop === "dictate") {
          const dictBtn = $("#workDictateBtn");
          if (dictBtn) dictBtn.disabled = true;
          try {
            const result = await transcribeAudioBlob(blob, {
              onProgress: showWhisperProgress,
            });
            const text = String(result?.text || "").trim();
            if (!text) {
              toast?.("No clear speech detected — try speaking closer to the mic.", "error");
              return;
            }
            appendTextToNotes(text);
            const backend = result.device === "webgpu" ? "WebGPU" : "WASM";
            toast?.(`Added to Notes (${result.modelLabel} · ${backend}).`);
          } catch (error) {
            toast?.(error.message || "Voice dictation failed.", "error");
          } finally {
            hideWhisperProgress();
            if (dictBtn) dictBtn.disabled = false;
          }
          return;
        }

        const voiceId = crypto.randomUUID();
        const ext = extForAudioMime(finalMime);
        const now = Date.now();
        const date = $("#workDetailDate")?.value || selectedDate();
        const voiceMeta = {
          id: voiceId,
          name: `work-voice-${date}-${voiceId.slice(0, 6)}.${ext}`,
          mime_type: finalMime,
          duration,
          size: blob.size,
          message_id: 0,
          created_at: now,
        };
        if (saveVoiceBlob) {
          try { await saveVoiceBlob(voiceId, blob); } catch (error) {
            toast?.(`Could not cache voice note: ${error.message}`, "error");
            return;
          }
        }
        const task = ctx.currentId ? ctx.state.tasks.find((item) => item.id === ctx.currentId) : null;
        if (task) {
          mutateTask((tasks, ts) => tasks.map((t) => (
            t.id === task.id
              ? { ...t, voice_notes: [...(t.voice_notes || []), voiceMeta], updated_at: ts }
              : t
          )), [task.date]);
          const fresh = ctx.state.tasks.find((t) => t.id === task.id);
          if (fresh) renderVoiceNotes(fresh.voice_notes, fresh);
          toast?.("Voice note saved — transcribing & syncing to Telegram.");
          void transcribeVoiceNote(voiceMeta, fresh || task, { blobOverride: blob, auto: true });
        } else {
          ctx.draftVoiceNotes = [...ctx.draftVoiceNotes, voiceMeta];
          renderVoiceNotes(ctx.draftVoiceNotes, null);
          toast?.("Voice note recorded — transcribing locally…");
          void transcribeVoiceNote(voiceMeta, null, { blobOverride: blob, auto: true });
        }
      });

      recorder.start(250);
    } catch (error) {
      releaseRecorderUi();
      const denied = error?.name === "NotAllowedError" || /permission/i.test(String(error?.message || ""));
      toast?.(denied ? "Microphone permission denied — allow mic access to record voice notes." : `Could not start recording: ${error.message}`, "error");
    }
  }

  function closeDetailModalClean() {
    cancelVoiceRecording();
    stopVoicePlayback();
    hideWhisperProgress();
    closeAllCustomSelects(null);
    closeModal($("#workDetailModal"));
  }

  function openCreate(prefill = null) {
    cancelVoiceRecording();
    stopVoicePlayback();
    closeAllCustomSelects();
    ctx.currentId = null;
    ctx.draftAttachments = [];
    ctx.draftVoiceNotes = [];
    setModalMode("create");
    const titleInput = $("#workDetailTitle");
    titleInput.value = String(prefill?.title || "");
    setDetailDate(selectedDate());
    detailStatusSelect?.setValue("pending", false);
    $("#workDetailDaily").checked = false;
    $("#workDetailNotes").value = String(prefill?.notes || "");
    fillCategorySelects(ctx.categoryFilter || "");
    renderVoiceNotes(ctx.draftVoiceNotes, null);
    renderAttachments(ctx.draftAttachments, null);
    openModal($("#workDetailModal"), { onBack: closeDetailModalClean });
    setTimeout(() => titleInput.focus(), 60);
  }

  function openDetail(taskId) {
    cancelVoiceRecording();
    stopVoicePlayback();
    closeAllCustomSelects();
    const task = ctx.state.tasks.find((item) => item.id === taskId && !item.deleted_at);
    if (!task) return;
    ctx.currentId = task.id;
    ctx.draftAttachments = [];
    ctx.draftVoiceNotes = [];
    setModalMode("edit");
    $("#workDetailTitle").value = task.title;
    setDetailDate(task.date || selectedDate());
    detailStatusSelect?.setValue(task.status || "pending", false);
    $("#workDetailDaily").checked = Boolean(task.daily);
    $("#workDetailNotes").value = task.notes || "";
    fillCategorySelects(task.category || "");
    renderVoiceNotes(task.voice_notes, task);
    renderAttachments(task.attachments, task);
    openModal($("#workDetailModal"), { onBack: closeDetailModalClean });
  }

  async function attachLocalFiles(files) {
    if (!files?.length || !uploadToBin) return;
    const task = ctx.currentId ? ctx.state.tasks.find((item) => item.id === ctx.currentId) : null;
    const attachDate = task?.date || $("#workDetailDate")?.value || selectedDate();
    const attachTitle = task?.title || $("#workDetailTitle")?.value.trim() || "task";
    setSyncBanner("Uploading attachment…", "syncing");
    for (const raw of files) {
      try {
        const binName = `${attachDate}_${safePart(attachTitle)}_${raw.name}`;
        const renamed = new File([raw], binName, { type: raw.type || "application/octet-stream", lastModified: raw.lastModified });
        const uploaded = await uploadToBin(renamed);
        if (!uploaded?.file_id) continue;
        const attachment = {
          file_id: uploaded.file_id,
          name: binName,
          original_filename: raw.name,
          type: uploaded.mime_type || raw.type || "application/octet-stream",
          size: uploaded.original_size || raw.size,
          source: "Bin",
        };
        if (task) {
          mutateTask((tasks, now) => tasks.map((t) => (
            t.id === task.id
              ? { ...t, attachments: [...(t.attachments || []).filter((a) => a.file_id !== attachment.file_id), attachment], updated_at: now }
              : t
          )), [task.date]);
          const fresh = ctx.state.tasks.find((t) => t.id === task.id);
          if (fresh) renderAttachments(fresh.attachments, fresh);
        } else {
          ctx.draftAttachments = [...ctx.draftAttachments.filter((a) => a.file_id !== attachment.file_id), attachment];
          renderAttachments(ctx.draftAttachments, null);
        }
      } catch (error) {
        toast?.(`Could not attach ${raw.name}: ${error.message}`, "error");
      }
    }
  }

  function scheduleSync(delayMs = 500) {
    clearTimeout(ctx.pushTimer);
    ctx.pushTimer = setTimeout(() => { void syncNow(false); }, delayMs);
  }

  async function syncNow(force = false) {
    const client = getClient?.();
    if (!client) {
      setSyncBanner(hasPendingChanges() ? "Offline · Saved locally" : "Connect Telegram to sync", "offline");
      return false;
    }
    if (ctx.syncPromise) return ctx.syncPromise;
    ctx.syncing = true;
    setSyncBanner("Syncing…", "syncing");
    const dirtyDaysSnapshot = [...ctx.dirtyDays];
    const dirtyCatsSnapshot = ctx.dirtyCategories;
    ctx.syncPromise = (async () => {
      try {
        const result = await syncWorkWithTelegram(client, ctx.state, {
          savedChatId: savedChatId(),
          saveChatId,
          dirtyDays: dirtyDaysSnapshot,
          dirtyCategories: dirtyCatsSnapshot,
          syncedDayIds: ctx.syncedDayIds,
          syncedCategoriesId: ctx.syncedCategoriesId,
          readVoiceBlob,
          forcePush: force,
        });
        ctx.state = mergeWorkStates(ctx.state, result.state);
        for (const day of dirtyDaysSnapshot) ctx.dirtyDays.delete(day);
        if (dirtyCatsSnapshot) ctx.dirtyCategories = false;
        ctx.syncedDayIds = result.syncedDayIds || ctx.syncedDayIds;
        ctx.syncedCategoriesId = result.syncedCategoriesId || ctx.syncedCategoriesId;
        writeLocal();
        fillCategorySelects();
        render();
        if (ctx.currentId && !$("#workDetailModal")?.classList.contains("hidden")) {
          const fresh = ctx.state.tasks.find((t) => t.id === ctx.currentId);
          if (fresh) renderVoiceNotes(fresh.voice_notes, fresh);
        }
        const openCount = activeTasks().filter((task) => task.status !== "completed").length;
        setSyncBanner(`Synced ✓ · ${openCount} pending`, "synced");
        return true;
      } catch (error) {
        console.warn("Work sync failed", error);
        setSyncBanner(hasPendingChanges() ? `Pending sync · ${error.message}` : `Sync paused · ${error.message}`, "error");
        return false;
      } finally {
        ctx.syncing = false;
        ctx.syncPromise = null;
        // If user edited another day while this sync was in flight, push it promptly.
        if (hasPendingChanges()) scheduleSync(350);
      }
    })();
    return ctx.syncPromise;
  }

  async function syncFromToolbar() {
    onSyncStateChange?.(true);
    onStatus?.("Syncing Work daily JSONs with Telegram…");
    try {
      const ok = await syncNow(true);
      if (isActive?.()) onStatus?.(ok ? statusText() : "Work sync incomplete. Retry when connected.");
      if (ok) toast?.("Work tasks synced with Telegram.");
    } finally {
      onSyncStateChange?.(false);
    }
  }

  function onDateChange() {
    ctx.view = "date";
    render(true);
  }

  function setAccount(accountId) {
    ctx.accountId = String(accountId || "default");
    ctx.state = readLocal();
    fillCategorySelects();
    render();
  }

  $("#workFab")?.addEventListener("click", openCreate);
  $("#workVoiceRecordBtn")?.addEventListener("click", () => { void startVoiceRecording("voice"); });
  $("#workDictateBtn")?.addEventListener("click", () => { void startVoiceRecording("dictate"); });
  $("#workVoiceStopBtn")?.addEventListener("click", stopVoiceRecording);
  $("#workVoiceCancelBtn")?.addEventListener("click", cancelVoiceRecording);
  document.querySelectorAll(".work-lang-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      setWhisperLanguage(btn.dataset.whisperLang);
      syncWhisperUi();
    });
  });
  window.addEventListener("bean-whisper-settings-changed", syncWhisperUi);
  syncWhisperUi();
  $("#workDetailDateBtn")?.addEventListener("click", () => {
    datePicker?.open({
      value: $("#workDetailDate").value || selectedDate(),
      title: "Task date",
      showDots: true,
      onSelect(iso) {
        setDetailDate(iso);
      },
    });
  });

  document.querySelectorAll("[data-work-view]").forEach((button) => {
    button.addEventListener("click", () => {
      closeAllCustomSelects();
      ctx.view = button.dataset.workView;
      render(true);
    });
  });

  $("#workList")?.addEventListener("click", (event) => {
    const toggle = event.target.closest("[data-work-toggle]");
    if (toggle) { toggleTaskDone(toggle.dataset.workToggle, toggle); return; }
    const del = event.target.closest("[data-work-delete]");
    if (del) { deleteTask(del.dataset.workDelete); return; }
    const open = event.target.closest("[data-work-open]");
    if (open) openDetail(open.dataset.workOpen);
  });

  $("#closeWorkDetail")?.addEventListener("click", closeDetailModalClean);
  $("#workDetailModal")?.addEventListener("click", (event) => {
    if (event.target.id === "workDetailModal") closeDetailModalClean();
  });
  $("#workDetailDelete")?.addEventListener("click", () => {
    if (ctx.currentId) deleteTask(ctx.currentId);
  });
  $("#workDetailForm")?.addEventListener("submit", (event) => {
    event.preventDefault();
    const title = $("#workDetailTitle").value.trim();
    if (!title) { $("#workDetailTitle").focus(); return; }
    const date = $("#workDetailDate").value || selectedDate();
    const status = $("#workDetailStatus").value;
    const category = $("#workDetailCategory").value === "__add__" ? "" : $("#workDetailCategory").value;
    const daily = Boolean($("#workDetailDaily").checked);
    const notes = $("#workDetailNotes").value;
    const today = todayKey();
    if (!ctx.currentId) {
      const now = Date.now();
      const created = {
        id: crypto.randomUUID(),
        title,
        notes,
        date,
        category,
        status,
        daily,
        last_completed_date: status === "completed" ? today : "",
        attachments: [...ctx.draftAttachments],
        voice_notes: [...ctx.draftVoiceNotes],
        created_at: now,
        updated_at: now,
        deleted_at: 0,
      };
      ctx.draftAttachments = [];
      ctx.draftVoiceNotes = [];
      if (ctx.view === "done" && status !== "completed") ctx.view = "date";
      mutateTask((tasks) => [...tasks, created], [date]);
      closeDetailModalClean();
      return;
    }
    mutateTask((tasks, now) => tasks.map((task) => (
      task.id === ctx.currentId
        ? {
          ...task,
          title,
          date,
          status,
          category,
          daily,
          notes,
          last_completed_date: status === "completed" ? today : task.last_completed_date,
          updated_at: now,
        }
        : task
    )));
    closeDetailModalClean();
  });

  $("#workDetailNotes")?.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    const field = event.currentTarget;
    const before = field.value.slice(0, field.selectionStart);
    const line = before.split("\n").at(-1);
    const match = line.match(/^(\s*)(\d+)\.\s*(.*)$/);
    if (!match) return;
    event.preventDefault();
    const start = field.selectionStart, end = field.selectionEnd;
    if (!match[3].trim()) {
      field.value = field.value.slice(0, start - line.length) + match[1] + field.value.slice(end);
      const caret = start - line.length + match[1].length;
      field.setSelectionRange(caret, caret);
      return;
    }
    field.setRangeText(`\n${match[1]}${Number(match[2]) + 1}. `, start, end, "end");
  });

  $("#workAttachBtn")?.addEventListener("click", () => $("#workAttachInput").click());
  $("#workAttachInput")?.addEventListener("change", (event) => {
    const files = [...(event.target.files || [])];
    event.target.value = "";
    void attachLocalFiles(files);
  });

  $("#closeModal")?.addEventListener("click", () => {
    if (!ctx.resumeAfterPreview) return;
    ctx.resumeAfterPreview = false;
    if (ctx.currentId) openDetail(ctx.currentId);
  });

  window.addEventListener("online", () => { if (hasPendingChanges() || isActive?.()) void syncNow(false); });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && (hasPendingChanges() || isActive?.())) void syncNow(false);
  });

  setAccount(getAccountId?.() || "default");

  return {
    setAccount,
    render,
    onDateChange,
    openCreate,
    sync: syncNow,
    syncFromToolbar,
    statusText,
  };
}
