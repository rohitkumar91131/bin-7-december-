import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const script = readFileSync(new URL("../public/seasonal-theme.js", import.meta.url), "utf8");

function themeAt(instant, choice = null) {
  const window = {};
  const document = {
    readyState: "loading",
    documentElement: { dataset: {} },
    querySelector: () => null,
    addEventListener() {},
  };
  class Clock extends Date {
    constructor() { super(instant); }
    static now() { return Date.parse(instant); }
  }
  runInNewContext(script, {
    window, document, Date: Clock,
    localStorage: { getItem: () => JSON.stringify(choice) },
  });
  return window.beanSeasonalPack;
}

test("Lust Edition runs on June 6 each year in India", () => {
  for (const year of [2027, 2028, 2035]) {
    assert.equal(themeAt(`${year}-06-05T18:29:59Z`), null);
    const pack = themeAt(`${year}-06-05T18:30:00Z`);
    assert.equal(pack.occasion, "lust");
    assert.equal(pack.date, `${year}-06-06`);
    assert.equal(themeAt(`${year}-06-06T18:29:59Z`).folder, "lust");
    assert.equal(themeAt(`${year}-06-06T18:30:00Z`), null);
  }
});

test("July 11 follows India midnight every year", () => {
  for (const year of [2027, 2028, 2035]) {
    assert.equal(themeAt(`${year}-07-10T18:29:59Z`), null);
    const pack = themeAt(`${year}-07-10T18:30:00Z`);
    assert.equal(pack.occasion, "loneliness");
    assert.equal(pack.date, `${year}-07-11`);
    assert.equal(themeAt(`${year}-07-11T18:29:59Z`).folder, "loneliness");
    assert.equal(themeAt(`${year}-07-11T18:30:00Z`), null);
  }
});

test("July extensions use the latest occasion and expire", () => {
  const choice = { date: "2027-07-11", choice: "stay", expiresAt: Date.parse("2027-07-15T00:00Z") };
  assert.equal(themeAt("2027-07-12T00:00Z", choice).occasion, "loneliness");
  assert.equal(themeAt("2027-07-15T00:00Z", choice), null);
  assert.equal(themeAt("2027-10-29T00:00Z").occasion, "diwali");
  assert.equal(themeAt("2028-10-29T00:00Z"), null);
});

test("open tabs switch at IST midnight and restore the everyday theme", () => {
  let instant = Date.parse("2026-12-24T18:29:59Z");
  class Clock extends Date {
    constructor() { super(instant); }
    static now() { return instant; }
  }
  let tick;
  const transitions = [];
  const window = {
    clearTimeout() {},
    setTimeout(callback, delay) { tick = () => { instant += delay; callback(); }; },
    dispatchEvent() { transitions.push(window.beanSeasonalPack?.occasion ?? null); },
  };
  const document = {
    readyState: "loading",
    documentElement: { dataset: {} },
    querySelector: () => null,
    addEventListener() {},
  };
  runInNewContext(script, { window, document, Event, Date: Clock, localStorage: { getItem: () => null } });
  tick();
  assert.equal(document.documentElement.dataset.occasion, "christmas");
  tick();
  assert.equal(document.documentElement.dataset.occasion, undefined);
  assert.deepEqual(transitions, [null, "christmas", null]);
});
