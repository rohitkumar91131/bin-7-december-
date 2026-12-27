import { openMenu, closeMenu, openModal, closeModal, isOverlayOpen } from "./motion.js";

const WEEKDAYS = ["M", "T", "W", "T", "F", "S", "S"];
const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function pad2(n) {
  return String(n).padStart(2, "0");
}

export function todayIso(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now);
}

export function shiftIso(iso, deltaDays) {
  const [y, m, d] = String(iso || todayIso()).split("-").map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + deltaDays));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

export function formatSlashDate(iso) {
  const [y, m, d] = String(iso || "").split("-").map(Number);
  if (!y || !m || !d) return iso || "";
  return `${pad2(d)}/${pad2(m)}/${y}`;
}

export function formatPrettyDate(iso) {
  const [y, m, d] = String(iso || "").split("-").map(Number);
  if (!y || !m || !d) return iso || "";
  return `${d} ${MONTHS[m - 1].slice(0, 3)} ${y}`;
}

// Track all active custom dropdown menus so opening one closes any other open menu cleanly.
const openSelectClosers = new Set();

export function closeAllCustomSelects(except = null) {
  for (const close of [...openSelectClosers]) {
    if (close !== except) close();
  }
}

export function createCustomSelect({
  trigger,
  menu,
  hiddenInput,
  defaultIcon = "",
  checkIcon = "/work/work-done-icon.png",
  allowCreate = false,
  createPlaceholder = "New tag…",
  onSelect,
  onCreate,
}) {
  if (!trigger || !menu) return null;

  let currentValue = hiddenInput?.value || "";
  let currentOptions = [];

  const labelEl = trigger.querySelector(".work-select-label");
  const iconEl = trigger.querySelector(".work-select-icon");

  function close(immediate = false) {
    if (!isOverlayOpen(menu)) return;
    trigger.setAttribute("aria-expanded", "false");
    trigger.classList.remove("is-open");
    const up = menu.classList.contains("open-up");
    const right = menu.classList.contains("align-right");
    const origin = `${up ? "bottom" : "top"} ${right ? "right" : "left"}`;
    closeMenu(menu, { origin, y: up ? 6 : -6, immediate });
    openSelectClosers.delete(close);
  }

  function open() {
    closeAllCustomSelects(close);
    trigger.setAttribute("aria-expanded", "true");
    trigger.classList.add("is-open");
    // Flip upward or right-align so dropdown never overflows modal/viewport horizontally or vertically.
    menu.classList.remove("open-up", "align-right");
    const rect = trigger.getBoundingClientRect();
    const hostBox = menu.closest(".modalbox") || menu.closest("#workPanel");
    const bounds = hostBox
      ? hostBox.getBoundingClientRect()
      : { left: 0, right: window.innerWidth, top: 0, bottom: window.innerHeight };
    const spaceBelow = Math.min(window.innerHeight, bounds.bottom) - rect.bottom;
    const spaceAbove = rect.top - Math.max(0, bounds.top);
    if (spaceBelow < 210 && spaceAbove > spaceBelow) {
      menu.classList.add("open-up");
    }
    const desiredWidth = Math.max(rect.width, 224);
    const spaceRight = bounds.right - 12 - rect.left;
    const spaceLeft = rect.right - (bounds.left + 12);
    if (spaceRight < desiredWidth && spaceLeft > spaceRight) {
      menu.classList.add("align-right");
    }
    const up = menu.classList.contains("open-up");
    const right = menu.classList.contains("align-right");
    const origin = `${up ? "bottom" : "top"} ${right ? "right" : "left"}`;
    const y = up ? 6 : -6;
    openMenu(menu, { origin, y, onBack: () => close() });
    openSelectClosers.add(close);
  }

  function syncTrigger() {
    const found = currentOptions.find((opt) => opt.value === currentValue) || currentOptions[0];
    if (labelEl) labelEl.textContent = found ? found.label : "";
    if (iconEl) {
      const nextIcon = found?.icon ?? defaultIcon;
      if (nextIcon) {
        iconEl.src = nextIcon;
        iconEl.classList.remove("hidden");
      } else {
        iconEl.classList.add("hidden");
      }
    }
  }

  function selectValue(value, notify = true) {
    currentValue = String(value ?? "");
    if (hiddenInput) hiddenInput.value = currentValue;
    syncTrigger();
    renderOptions();
    if (notify) onSelect?.(currentValue);
  }

  function renderOptions() {
    menu.replaceChildren();
    const list = document.createElement("div");
    list.className = "work-select-list";
    list.setAttribute("role", "listbox");

    for (const opt of currentOptions) {
      const active = opt.value === currentValue;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `work-select-option secondary${active ? " is-selected" : ""}`;
      btn.setAttribute("role", "option");
      btn.setAttribute("aria-selected", String(active));

      if (opt.icon) {
        const img = document.createElement("img");
        img.src = opt.icon;
        img.alt = "";
        img.className = "work-select-opt-icon";
        btn.append(img);
      } else if (opt.dotClass) {
        const dot = document.createElement("span");
        dot.className = `work-status-dot ${opt.dotClass}`;
        dot.setAttribute("aria-hidden", "true");
        btn.append(dot);
      }

      const text = document.createElement("span");
      text.className = "work-select-opt-text";
      text.textContent = opt.label;
      btn.append(text);

      if (typeof opt.count === "number") {
        const count = document.createElement("span");
        count.className = "work-select-opt-count";
        count.textContent = String(opt.count);
        btn.append(count);
      }

      if (active && checkIcon) {
        const check = document.createElement("img");
        check.src = checkIcon;
        check.alt = "";
        check.className = "work-select-opt-check";
        btn.append(check);
      }

      btn.addEventListener("click", (event) => {
        event.stopPropagation();
        selectValue(opt.value, true);
        close();
      });
      list.append(btn);
    }

    menu.append(list);

    if (allowCreate && typeof onCreate === "function") {
      const row = document.createElement("div");
      row.className = "work-select-create";
      const input = document.createElement("input");
      input.type = "text";
      input.placeholder = createPlaceholder;
      input.autocomplete = "off";
      input.setAttribute("aria-label", createPlaceholder);

      const addBtn = document.createElement("button");
      addBtn.type = "button";
      addBtn.className = "work-select-create-btn";
      const addIcon = document.createElement("img");
      addIcon.src = "/work/work-add-icon.png";
      addIcon.alt = "";
      addIcon.className = "work-meta-icon";
      addBtn.append(addIcon);
      addBtn.setAttribute("aria-label", "Add new tag");

      const submitCreate = () => {
        const name = input.value.trim();
        if (!name) { input.focus(); return; }
        const created = onCreate(name);
        input.value = "";
        if (created) {
          selectValue(created, true);
          close();
        }
      };

      addBtn.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        submitCreate();
      });
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          event.stopPropagation();
          submitCreate();
        }
      });
      input.addEventListener("click", (event) => event.stopPropagation());

      row.append(input, addBtn);
      menu.append(row);
    }
  }

  trigger.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (isOverlayOpen(menu)) close();
    else open();
  });

  document.addEventListener("click", (event) => {
    if (!isOverlayOpen(menu)) return;
    if (menu.contains(event.target) || trigger.contains(event.target)) return;
    close();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && isOverlayOpen(menu)) {
      close();
      trigger.focus();
    }
  });

  return {
    setOptions(options, nextValue = undefined) {
      currentOptions = Array.isArray(options) ? options : [];
      if (nextValue !== undefined) currentValue = String(nextValue ?? "");
      if (!currentOptions.some((opt) => opt.value === currentValue)) {
        currentValue = currentOptions[0]?.value ?? "";
      }
      if (hiddenInput) hiddenInput.value = currentValue;
      syncTrigger();
      renderOptions();
    },
    setValue(value, notify = false) {
      selectValue(value, notify);
    },
    getValue() {
      return currentValue;
    },
    close,
  };
}

let sharedCalendar = null;

export function getBeanDatePicker({ getHighlightDates } = {}) {
  if (sharedCalendar) {
    if (typeof getHighlightDates === "function") sharedCalendar.setHighlightProvider(getHighlightDates);
    return sharedCalendar;
  }

  const veil = document.querySelector("#beanDateModal");
  const titleEl = document.querySelector("#beanDateHeading");
  const selectedEl = document.querySelector("#beanDateSelected");
  const monthLabelEl = document.querySelector("#beanDateMonthLabel");
  const prevBtn = document.querySelector("#beanDatePrev");
  const nextBtn = document.querySelector("#beanDateNext");
  const weekdaysEl = document.querySelector("#beanDateWeekdays");
  const gridEl = document.querySelector("#beanDateGrid");
  const closeBtn = document.querySelector("#closeBeanDate");
  const quickBar = document.querySelector("#beanDateQuick");

  if (!veil || !gridEl) return null;

  if (weekdaysEl && !weekdaysEl.children.length) {
    for (const day of WEEKDAYS) {
      const span = document.createElement("span");
      span.textContent = day;
      weekdaysEl.append(span);
    }
  }

  let viewYear = 2026;
  let viewMonth = 0;
  let activeValue = todayIso();
  let onPick = null;
  let highlightProvider = typeof getHighlightDates === "function" ? getHighlightDates : null;
  let activeHighlightSet = new Set();

  function close() {
    closeModal(veil);
  }

  function pick(iso) {
    activeValue = iso;
    if (typeof onPick === "function") onPick(iso);
    close();
  }

  function renderGrid() {
    const today = todayIso();
    if (selectedEl) selectedEl.textContent = formatPrettyDate(activeValue);
    if (monthLabelEl) monthLabelEl.textContent = `${MONTHS[viewMonth]} ${viewYear}`;
    gridEl.replaceChildren();

    const firstDay = new Date(Date.UTC(viewYear, viewMonth, 1));
    // Monday-first offset: Sun(0)->6, Mon(1)->0 ... Sat(6)->5
    const leadingBlanks = (firstDay.getUTCDay() + 6) % 7;
    const daysInMonth = new Date(Date.UTC(viewYear, viewMonth + 1, 0)).getUTCDate();

    for (let i = 0; i < leadingBlanks; i++) {
      const spacer = document.createElement("span");
      spacer.className = "bean-cal-blank";
      spacer.setAttribute("aria-hidden", "true");
      gridEl.append(spacer);
    }

    for (let day = 1; day <= daysInMonth; day++) {
      const iso = `${viewYear}-${pad2(viewMonth + 1)}-${pad2(day)}`;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "bean-cal-day secondary";
      if (iso === today) btn.classList.add("is-today");
      if (iso === activeValue) btn.classList.add("is-selected");
      if (activeHighlightSet.has(iso)) btn.classList.add("has-dot");
      btn.dataset.iso = iso;
      btn.setAttribute("aria-label", formatPrettyDate(iso));
      btn.setAttribute("aria-pressed", String(iso === activeValue));
      btn.textContent = String(day);
      btn.addEventListener("click", () => pick(iso));
      gridEl.append(btn);
    }

    if (quickBar) {
      for (const pill of quickBar.querySelectorAll("[data-date-offset]")) {
        const offset = Number(pill.dataset.dateOffset);
        const target = shiftIso(today, offset);
        pill.classList.toggle("active", target === activeValue);
      }
    }
  }

  prevBtn?.addEventListener("click", () => {
    viewMonth -= 1;
    if (viewMonth < 0) { viewMonth = 11; viewYear -= 1; }
    renderGrid();
  });

  nextBtn?.addEventListener("click", () => {
    viewMonth += 1;
    if (viewMonth > 11) { viewMonth = 0; viewYear += 1; }
    renderGrid();
  });

  quickBar?.addEventListener("click", (event) => {
    const pill = event.target.closest("[data-date-offset]");
    if (!pill) return;
    pick(shiftIso(todayIso(), Number(pill.dataset.dateOffset)));
  });

  closeBtn?.addEventListener("click", close);
  veil.addEventListener("click", (event) => {
    if (event.target === veil) close();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && isOverlayOpen(veil)) close();
  });

  sharedCalendar = {
    setHighlightProvider(fn) {
      highlightProvider = fn;
    },
    open({ value, title = "Select date", showDots = false, onSelect }) {
      closeAllCustomSelects();
      activeValue = /^\d{4}-\d{2}-\d{2}$/.test(String(value || "")) ? String(value) : todayIso();
      const [y, m] = activeValue.split("-").map(Number);
      viewYear = y;
      viewMonth = (m || 1) - 1;
      onPick = onSelect;
      activeHighlightSet = showDots && typeof highlightProvider === "function"
        ? new Set(highlightProvider() || [])
        : new Set();
      if (titleEl) titleEl.textContent = title;
      renderGrid();
      openModal(veil, { onBack: close });
    },
    close,
  };

  return sharedCalendar;
}
