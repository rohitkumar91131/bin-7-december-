import gsap from "gsap";
import {
  WORK_STATE_SCHEMA,
  mergeWorkStates,
  normalizeWorkState,
  rolloverDailyTasks,
  syncWorkWithTelegram,
  todayKey,
} from "./work-sync.js";
import { openModal, closeModal, animateLikePop } from "./motion.js";

const $ = (selector) => document.querySelector(selector);

function safePart(value) {
  return String(value || "").normalize("NFKC").replace(/[\\/:*?"<>|]/g, "_").replace(/\s+/g, " ").trim().slice(0, 80) || "task";
}

function emptyState() {
  return { schema: WORK_STATE_SCHEMA, updated_at: 0, tasks: [], categories: [] };
}

function formatDisplayDate(iso) {
  const [y, m, d] = String(iso || "").split("-").map(Number);
  if (!y || !m || !d) return iso || "";
  return new Date(y, m - 1, d).toLocaleDateString("en-GB", { timeZone: "Asia/Kolkata" });
}

export function initWork({
  getClient,
  getAccountId,
  isActive,
  getFile,
  openFile,
  uploadToBin,
  toast,
  onStatus,
}) {
  const ctx = {
    accountId: "default",
    state: emptyState(),
    dirty: false,
    view: "date",
    categoryFilter: "",
    syncing: false,
    syncPromise: null,
    pushTimer: null,
    pollTimer: null,
    currentId: null,
    resumeAfterPreview: false,
    lastListKey: "",
  };

  function keys() {
    const scope = ctx.accountId || "default";
    return {
      state: `bean-work-state-v2:${scope}`,
      chat: `bean-work-chat-v2:${scope}`,
      dirty: `bean-work-dirty-v2:${scope}`,
    };
  }

  function readLocal() {
    try {
      const k = keys();
      const raw = JSON.parse(localStorage.getItem(k.state) || "null");
      ctx.dirty = localStorage.getItem(k.dirty) === "1";
      return raw ? normalizeWorkState(raw) : emptyState();
    } catch {
      return emptyState();
    }
  }

  function writeLocal() {
    try {
      const k = keys();
      localStorage.setItem(k.state, JSON.stringify(ctx.state));
      localStorage.setItem(k.dirty, ctx.dirty ? "1" : "0");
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

  function fillCategorySelects(selectedDetail = null) {
    const categories = ctx.state.categories;
    for (const [id, includeAll, includeAdd] of [
      ["#workCategoryFilter", true, false],
      ["#workQuickCategory", false, true],
      ["#workDetailCategory", false, true],
    ]) {
      const select = $(id);
      if (!select) continue;
      const previous = id === "#workDetailCategory" && selectedDetail !== null ? selectedDetail : select.value;
      select.replaceChildren();
      const first = document.createElement("option");
      first.value = "";
      first.textContent = includeAll ? "All tags" : "No tag";
      select.append(first);
      for (const category of categories) {
        const option = document.createElement("option");
        option.value = category;
        option.textContent = category;
        select.append(option);
      }
      if (includeAdd) {
        const add = document.createElement("option");
        add.value = "__add__";
        add.textContent = "+ New tag…";
        select.append(add);
      }
      select.value = categories.includes(previous) ? previous : "";
    }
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
    ctx.dirty = true;
    writeLocal();
    fillCategorySelects();
    scheduleSync();
    return clean;
  }

  function matchesSearch(task, query) {
    if (!query) return true;
    return [task.title, task.notes, task.category, task.date, ...(task.attachments || []).map((a) => a.original_filename || a.name)]
      .join(" ").toLowerCase().includes(query);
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
        const aHigh = a.priority === "high" ? 0 : 1;
        const bHigh = b.priority === "high" ? 0 : 1;
        if (aHigh !== bHigh) return aHigh - bHigh;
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
    return `${items.length.toLocaleString()} Work ${items.length === 1 ? "task" : "tasks"} (${pending} pending) · ${label} · synced via Telegram Work channel.`;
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

  function render(animate = false) {
    const rolled = rolloverDailyTasks(ctx.state.tasks);
    if (rolled.changed) {
      ctx.state = normalizeWorkState({ ...ctx.state, tasks: rolled.tasks, updated_at: Date.now() });
      ctx.dirty = true;
      writeLocal();
    }
    updateBadge();

    const today = todayKey();
    const date = selectedDate();
    const datePill = document.querySelector('[data-work-view="date"]');
    if (datePill) datePill.textContent = date === today ? "Today" : formatDisplayDate(date);
    const quickInput = $("#workQuickTitle");
    if (quickInput) {
      quickInput.placeholder = date === today ? "Add a task for today…" : `Add a task for ${formatDisplayDate(date)}…`;
    }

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
      const message = document.createElement("p");
      message.textContent = query
        ? `No tasks match “${query}” in this view.`
        : ctx.view === "date"
          ? (date === today ? "All clear for today. Add a task above!" : `No tasks scheduled for ${formatDisplayDate(date)}.`)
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
          showAll.textContent = `Show ${otherMatches} matching task${otherMatches === 1 ? "" : "s"} across all dates`;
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
      row.className = `work-row${done ? " is-done" : ""}${task.priority === "high" ? " is-high" : ""}${overdue ? " is-overdue" : ""}`;
      row.dataset.taskId = task.id;

      const check = document.createElement("button");
      check.type = "button";
      check.className = "work-check";
      check.dataset.workToggle = task.id;
      check.setAttribute("aria-pressed", String(done));
      check.setAttribute("aria-label", done ? `Mark ${task.title} pending` : `Mark ${task.title} done`);
      check.textContent = done ? "✓" : "";

      const body = document.createElement("button");
      body.type = "button";
      body.className = "work-row-body";
      body.dataset.workOpen = task.id;

      const title = document.createElement("span");
      title.className = "work-row-title";
      title.textContent = task.title || "Untitled task";

      const meta = document.createElement("span");
      meta.className = "work-row-meta";
      const parts = [formatRelativeDate(task.date, today)];
      if (task.category) parts.push(task.category);
      if (task.daily) parts.push("Daily");
      if (task.priority === "high") parts.push("High");
      if (task.notes?.trim()) parts.push("Notes");
      if (task.attachments?.length) parts.push(`${task.attachments.length} file${task.attachments.length === 1 ? "" : "s"}`);
      meta.textContent = parts.filter(Boolean).join(" · ");

      body.append(title, meta);

      const del = document.createElement("button");
      del.type = "button";
      del.className = "work-row-delete secondary";
      del.dataset.workDelete = task.id;
      del.setAttribute("aria-label", `Delete ${task.title}`);
      del.title = "Delete task";
      del.textContent = "×";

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

  function mutateTask(updater) {
    const now = Date.now();
    ctx.state = normalizeWorkState({
      ...ctx.state,
      tasks: updater(ctx.state.tasks, now),
      updated_at: now,
    });
    ctx.dirty = true;
    writeLocal();
    fillCategorySelects();
    render();
    setSyncBanner("Saved · Syncing…", "syncing");
    scheduleSync();
  }

  function addQuickTask() {
    const input = $("#workQuickTitle");
    const title = input.value.trim();
    if (!title) { input.focus(); return; }
    const date = selectedDate();
    const priority = $("#workQuickPriority").value === "high" ? "high" : "normal";
    const category = $("#workQuickCategory").value === "__add__" ? "" : $("#workQuickCategory").value;
    const daily = Boolean($("#workQuickDaily").checked);
    const now = Date.now();
    const task = {
      id: crypto.randomUUID(),
      title,
      notes: "",
      date,
      category,
      priority,
      status: "pending",
      daily,
      last_completed_date: "",
      attachments: [],
      created_at: now,
      updated_at: now,
      deleted_at: 0,
    };
    input.value = "";
    $("#workQuickDaily").checked = false;
    $("#workQuickPriority").value = "normal";
    if (ctx.view === "done") ctx.view = "date";
    mutateTask((tasks) => [...tasks, task]);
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

  function deleteTask(taskId) {
    mutateTask((tasks, now) => tasks.map((task) => (
      task.id === taskId ? { ...task, deleted_at: now, updated_at: now } : task
    )));
    if (ctx.currentId === taskId) closeModal($("#workDetailModal"));
    toast?.("Task deleted and syncing across devices.");
  }

  function renderAttachments(task) {
    const area = $("#workAttachmentsList");
    if (!area) return;
    area.replaceChildren();
    const list = task.attachments || [];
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
      openBtn.textContent = item.original_filename || item.name || "File";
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
      removeBtn.textContent = "×";
      removeBtn.addEventListener("click", () => {
        mutateTask((tasks, now) => tasks.map((t) => (
          t.id === task.id
            ? { ...t, attachments: (t.attachments || []).filter((a) => a !== item && a.file_id !== item.file_id), updated_at: now }
            : t
        )));
        const fresh = ctx.state.tasks.find((t) => t.id === task.id);
        if (fresh) renderAttachments(fresh);
      });

      chip.append(openBtn, removeBtn);
      area.append(chip);
    }
  }

  function openDetail(taskId) {
    const task = ctx.state.tasks.find((item) => item.id === taskId && !item.deleted_at);
    if (!task) return;
    ctx.currentId = task.id;
    $("#workDetailTitle").value = task.title;
    $("#workDetailDate").value = task.date || selectedDate();
    $("#workDetailPriority").value = task.priority || "normal";
    $("#workDetailStatus").value = task.status || "pending";
    $("#workDetailDaily").checked = Boolean(task.daily);
    $("#workDetailNotes").value = task.notes || "";
    fillCategorySelects(task.category || "");
    renderAttachments(task);
    openModal($("#workDetailModal"));
  }

  async function attachLocalFiles(files) {
    if (!files?.length || !ctx.currentId) return;
    const task = ctx.state.tasks.find((item) => item.id === ctx.currentId);
    if (!task || !uploadToBin) return;
    setSyncBanner("Uploading attachment…", "syncing");
    for (const raw of files) {
      try {
        const binName = `${task.date}_${safePart(task.title)}_${raw.name}`;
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
        mutateTask((tasks, now) => tasks.map((t) => (
          t.id === task.id
            ? { ...t, attachments: [...(t.attachments || []).filter((a) => a.file_id !== attachment.file_id), attachment], updated_at: now }
            : t
        )));
        const fresh = ctx.state.tasks.find((t) => t.id === task.id);
        if (fresh) renderAttachments(fresh);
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
      setSyncBanner(ctx.dirty ? "Offline · Saved locally" : "Connect Telegram to sync", "offline");
      return false;
    }
    if (ctx.syncPromise) return ctx.syncPromise;
    ctx.syncing = true;
    setSyncBanner("Syncing…", "syncing");
    ctx.syncPromise = (async () => {
      try {
        const result = await syncWorkWithTelegram(client, ctx.state, {
          savedChatId: savedChatId(),
          saveChatId,
          forcePush: force || ctx.dirty,
        });
        ctx.state = mergeWorkStates(ctx.state, result.state);
        ctx.dirty = false;
        writeLocal();
        fillCategorySelects();
        render();
        const openCount = activeTasks().filter((task) => task.status !== "completed").length;
        setSyncBanner(`Synced ✓ · ${openCount} pending`, "synced");
        return true;
      } catch (error) {
        console.warn("Work sync failed", error);
        setSyncBanner(ctx.dirty ? `Pending sync · ${error.message}` : `Sync paused · ${error.message}`, "error");
        return false;
      } finally {
        ctx.syncing = false;
        ctx.syncPromise = null;
      }
    })();
    return ctx.syncPromise;
  }

  async function syncFromToolbar() {
    const syncBtn = $("#sync");
    const syncIcon = $("#syncIcon");
    if (syncBtn) syncBtn.disabled = true;
    if (syncIcon) syncIcon.src = "/general/mr-bean-sync-v2.gif";
    onStatus?.("Syncing Work tasks with Telegram…");
    try {
      const ok = await syncNow(true);
      if (isActive?.()) onStatus?.(ok ? statusText() : "Work sync incomplete. Retry when connected.");
      if (ok) toast?.("Work tasks synced with Telegram.");
    } finally {
      if (syncBtn) syncBtn.disabled = false;
      if (syncIcon) syncIcon.src = "/general/sync-icon.png";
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

  $("#workQuickForm")?.addEventListener("submit", (event) => {
    event.preventDefault();
    addQuickTask();
  });
  $("#workCategoryFilter")?.addEventListener("change", (event) => {
    ctx.categoryFilter = event.currentTarget.value;
    render(true);
  });

  for (const selectId of ["#workQuickCategory", "#workDetailCategory"]) {
    $(selectId)?.addEventListener("change", (event) => {
      if (event.currentTarget.value !== "__add__") return;
      const created = addCategory(window.prompt("New tag name:"));
      event.currentTarget.value = created || "";
    });
  }

  document.querySelectorAll("[data-work-view]").forEach((button) => {
    button.addEventListener("click", () => {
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

  $("#closeWorkDetail")?.addEventListener("click", () => closeModal($("#workDetailModal")));
  $("#workDetailModal")?.addEventListener("click", (event) => {
    if (event.target.id === "workDetailModal") closeModal($("#workDetailModal"));
  });
  $("#workDetailDelete")?.addEventListener("click", () => {
    if (ctx.currentId) deleteTask(ctx.currentId);
  });
  $("#workDetailForm")?.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!ctx.currentId) return;
    const title = $("#workDetailTitle").value.trim();
    if (!title) { $("#workDetailTitle").focus(); return; }
    const date = $("#workDetailDate").value || selectedDate();
    const priority = $("#workDetailPriority").value === "high" ? "high" : "normal";
    const status = $("#workDetailStatus").value;
    const category = $("#workDetailCategory").value === "__add__" ? "" : $("#workDetailCategory").value;
    const daily = Boolean($("#workDetailDaily").checked);
    const notes = $("#workDetailNotes").value;
    const today = todayKey();
    mutateTask((tasks, now) => tasks.map((task) => (
      task.id === ctx.currentId
        ? {
          ...task,
          title,
          date,
          priority,
          status,
          category,
          daily,
          notes,
          last_completed_date: status === "completed" ? today : task.last_completed_date,
          updated_at: now,
        }
        : task
    )));
    closeModal($("#workDetailModal"));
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

  window.addEventListener("online", () => { if (ctx.dirty || isActive?.()) void syncNow(false); });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && (ctx.dirty || isActive?.())) void syncNow(false);
  });

  setAccount(getAccountId?.() || "default");

  return {
    setAccount,
    render,
    onDateChange,
    sync: syncNow,
    syncFromToolbar,
    statusText,
  };
}
