import test from "node:test";
import assert from "node:assert/strict";
import { openMenu, closeMenu, isOverlayOpen, openModal, closeModal } from "../src/motion.js";

function makeClassList(initial = []) {
  const set = new Set(initial);
  return {
    add: (...names) => names.forEach((n) => set.add(n)),
    remove: (...names) => names.forEach((n) => set.delete(n)),
    contains: (name) => set.has(name),
    toggle: (name, force) => {
      const next = force === undefined ? !set.has(name) : Boolean(force);
      if (next) set.add(name);
      else set.delete(name);
      return next;
    },
  };
}

function makeElement(classes = [], children = []) {
  return {
    nodeType: 1,
    classList: makeClassList(classes),
    dataset: {},
    style: {},
    children,
    closest: () => null,
    querySelector: (selector) => children.find((child) => selector.split(",").some((s) => child.classList.contains(s.trim().replace(/^\./, "")))) || null,
  };
}

test("rapid open/close/reopen menu cycles never hide options or leave stale closing state", async () => {
  const option1 = makeElement([]);
  const option2 = makeElement([]);
  const menu = makeElement(["settings-menu", "hidden"], [option1, option2]);

  assert.equal(isOverlayOpen(menu), false);

  openMenu(menu, { origin: "top left", y: -8 });
  assert.equal(isOverlayOpen(menu), true);
  assert.equal(menu.classList.contains("hidden"), false);

  // Immediately close then re-open before the close tween completes.
  closeMenu(menu, { origin: "top left", y: -6 });
  assert.equal(isOverlayOpen(menu), false);
  openMenu(menu, { origin: "top left", y: -8 });
  assert.equal(isOverlayOpen(menu), true);
  assert.equal(menu.dataset.motionClosing, undefined);
  assert.equal(menu.style.pointerEvents, "");

  // Wait longer than the 140ms close duration to ensure no stale onComplete hides the re-opened menu.
  await new Promise((resolve) => setTimeout(resolve, 260));
  assert.equal(isOverlayOpen(menu), true);
  assert.equal(menu.classList.contains("hidden"), false);

  // Child menu options must never have opacity/visibility/hidden mutated by menu transitions.
  assert.equal(option1.classList.contains("hidden"), false);
  assert.equal(option2.classList.contains("hidden"), false);
  assert.equal(option1.style.opacity, undefined);
  assert.equal(option2.style.opacity, undefined);

  // Clean close finishes with .hidden restored.
  closeMenu(menu, { origin: "top left", y: -6 });
  await new Promise((resolve) => setTimeout(resolve, 260));
  assert.equal(isOverlayOpen(menu), false);
  assert.equal(menu.classList.contains("hidden"), true);
});

test("rapid modal close/reopen cancels stale close callback and preserves open state", async () => {
  const box = makeElement(["modalbox"]);
  const veil = makeElement(["veil", "hidden"], [box]);
  let closedCallbacks = 0;

  openModal(veil);
  assert.equal(isOverlayOpen(veil), true);
  assert.equal(veil.classList.contains("hidden"), false);

  closeModal(veil, () => { closedCallbacks++; });
  assert.equal(isOverlayOpen(veil), false);
  openModal(veil);
  assert.equal(isOverlayOpen(veil), true);

  await new Promise((resolve) => setTimeout(resolve, 280));
  assert.equal(isOverlayOpen(veil), true);
  assert.equal(veil.classList.contains("hidden"), false);
  assert.equal(closedCallbacks, 0);

  closeModal(veil, () => { closedCallbacks++; });
  await new Promise((resolve) => setTimeout(resolve, 280));
  assert.equal(isOverlayOpen(veil), false);
  assert.equal(veil.classList.contains("hidden"), true);
  assert.equal(closedCallbacks, 1);
});
