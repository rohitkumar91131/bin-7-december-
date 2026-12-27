import test from "node:test";
import assert from "node:assert/strict";
import { createBackStack } from "../src/back-stack.js";

function createMockWindow() {
  const entries = [null];
  let index = 0;
  const listeners = new Map();
  const pendingPops = [];

  const win = {
    history: {
      get state() {
        return entries[index];
      },
      get length() {
        return entries.length;
      },
      pushState(state) {
        entries.splice(index + 1);
        entries.push(state);
        index = entries.length - 1;
      },
      go(delta) {
        const next = Math.max(0, Math.min(entries.length - 1, index + delta));
        index = next;
        // Browser history.go fires popstate asynchronously.
        const stateSnapshot = entries[index];
        const fire = () => {
          for (const fn of listeners.get("popstate") || []) fn({ state: stateSnapshot });
        };
        pendingPops.push(fire);
      },
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    /** Simulates the user pressing the mobile/browser Back button. */
    pressBack() {
      assert.ok(index > 0, "Cannot press Back beyond base history entry");
      index -= 1;
      const stateSnapshot = entries[index];
      for (const fn of listeners.get("popstate") || []) fn({ state: stateSnapshot });
    },
    /** Flushes any asynchronous popstate events queued by programmatic history.go(). */
    flushPopStates() {
      while (pendingPops.length) {
        const fn = pendingPops.shift();
        fn();
      }
    },
    historyIndex: () => index,
    pendingPopCount: () => pendingPops.length,
  };
  return win;
}

const nextTick = () => new Promise((resolve) => setTimeout(resolve, 10));

test("mobile Back closes nested overlays in LIFO order (e.g. Task modal -> Delete confirm)", () => {
  const win = createMockWindow();
  const stack = createBackStack(win);
  const closed = [];

  stack.push("workDetailModal", () => {
    closed.push("workDetailModal");
    stack.remove("workDetailModal");
  });
  stack.push("deleteConfirmModal", () => {
    closed.push("deleteConfirmModal");
    stack.remove("deleteConfirmModal");
  });

  assert.equal(win.historyIndex(), 2);
  assert.equal(stack.size(), 2);

  // First Back closes only the topmost overlay (deleteConfirmModal).
  win.pressBack();
  assert.deepEqual(closed, ["deleteConfirmModal"]);
  assert.equal(stack.size(), 1);
  assert.equal(win.historyIndex(), 1);

  // Second Back closes workDetailModal.
  win.pressBack();
  assert.deepEqual(closed, ["deleteConfirmModal", "workDetailModal"]);
  assert.equal(stack.size(), 0);
  assert.equal(win.historyIndex(), 0);

  stack.destroy();
});

test("closing Settings menu and opening a modal in the same click reuses history depth cleanly", async () => {
  const win = createMockWindow();
  const stack = createBackStack(win);
  const closed = [];

  stack.push("settingsMenu", () => closed.push("settingsMenu"));
  assert.equal(win.historyIndex(), 1);

  // User clicks an item in Settings: closes Settings, opens Changes modal synchronously.
  stack.remove("settingsMenu");
  stack.push("changesModal", () => closed.push("changesModal"));

  await nextTick();
  assert.equal(win.pendingPopCount(), 0, "Should not fire unnecessary history.go(-1)");
  assert.equal(win.historyIndex(), 1);

  // Pressing Back now closes changesModal (not settingsMenu).
  win.pressBack();
  assert.deepEqual(closed, ["changesModal"]);
  assert.equal(win.historyIndex(), 0);

  stack.destroy();
});

test("manually closing an overlay cleans up its history entry without closing overlays underneath", async () => {
  const win = createMockWindow();
  const stack = createBackStack(win);
  const closed = [];

  stack.push("workDetailModal", () => closed.push("workDetailModal"));
  stack.push("tagMenu", () => closed.push("tagMenu"));
  assert.equal(win.historyIndex(), 2);

  // User taps an option in tagMenu (manual close, not Back button).
  stack.remove("tagMenu");
  await nextTick();
  assert.equal(win.pendingPopCount(), 1);
  win.flushPopStates();

  assert.deepEqual(closed, [], "Underlying modal must stay open");
  assert.equal(stack.size(), 1);
  assert.equal(win.historyIndex(), 1);

  // Now pressing Back closes workDetailModal cleanly on the first press.
  win.pressBack();
  assert.deepEqual(closed, ["workDetailModal"]);
  assert.equal(win.historyIndex(), 0);

  stack.destroy();
});

test("opening a new modal while a programmatic history shrink is in flight preserves the new modal", async () => {
  const win = createMockWindow();
  const stack = createBackStack(win);
  const closed = [];

  stack.push("workDetailModal", () => closed.push("workDetailModal"));
  stack.remove("workDetailModal");
  await nextTick(); // schedules and triggers history.go(-1), popstate still in flight

  assert.equal(win.pendingPopCount(), 1);

  // Before the async popstate arrives, attachment preview modal opens!
  stack.push("mediaModal", () => closed.push("mediaModal"));

  // Now the in-flight popstate from closing workDetailModal arrives.
  win.flushPopStates();

  assert.deepEqual(closed, [], "In-flight shrink must NOT close the newly opened modal");
  assert.equal(stack.size(), 1);
  assert.equal(win.historyIndex(), 1, "History depth should be restored for mediaModal");

  // Pressing Back now closes mediaModal cleanly.
  win.pressBack();
  assert.deepEqual(closed, ["mediaModal"]);
  assert.equal(win.historyIndex(), 0);

  stack.destroy();
});
