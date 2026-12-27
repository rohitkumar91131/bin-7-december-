import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const seasonalScript = readFileSync(new URL("../public/seasonal-theme.js", import.meta.url), "utf8");

function runSeasonalInSandbox({ isoNow, storageMap = new Map() }) {
  const events = [];
  const dataset = {};
  const styleProps = new Map();
  const metaColor = { content: "#111318", setAttribute(k, v) { if (k === "content") this.content = v; } };

  class FakeDate extends Date {
    constructor(...args) {
      super(...(args.length ? args : [Date.parse(isoNow)]));
    }
    static now() {
      return Date.parse(isoNow);
    }
  }

  const sandbox = {
    Date: FakeDate,
    Intl,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Map,
    Object,
    Math,
    Event: class Event { constructor(type) { this.type = type; } },
    localStorage: {
      getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
      setItem: (k, v) => storageMap.set(k, String(v)),
      removeItem: (k) => storageMap.delete(k),
    },
    document: {
      readyState: "loading",
      hidden: false,
      documentElement: {
        dataset,
        style: {
          setProperty: (k, v) => styleProps.set(k, v),
          removeProperty: (k) => styleProps.delete(k),
        },
      },
      querySelector: (sel) => (sel === 'meta[name="theme-color"]' ? metaColor : null),
      addEventListener: () => {},
      body: { append: () => {} },
    },
    window: {
      setTimeout: () => 1,
      clearTimeout: () => {},
      dispatchEvent: (ev) => events.push(ev.type),
    },
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(seasonalScript, sandbox);
  return { sandbox, dataset, styleProps, events, storageMap, metaColor };
}

test("Occasion Selector lists GitHub occasions, persists manual selection, and auto-switches when an occasion arrives", () => {
  const storage = new Map();
  // Day 1: Normal day (Dec 27, 2026) — no scheduled occasion active
  const day1 = runSeasonalInSandbox({ isoNow: "2026-12-27T12:00:00+05:30", storageMap: storage });
  day1.sandbox.window.beanApplyRemoteOccasions([
    {
      occasion: "fauzi",
      name: "Fauzi",
      folder: "fauzi",
      startDate: "2027-04-14",
      endDate: "2027-04-14",
      repeatYearly: false,
      theme: { bg: "#1c130c", accent: "#ff9b42", themeColor: "#1c130c", brandMark: "★" },
    },
  ]);

  assert.ok(day1.sandbox.window.beanOccasionCatalog.some((o) => o.occasion === "fauzi"));
  assert.equal(day1.sandbox.window.beanOccasionSelection.mode, "auto");
  assert.equal(day1.sandbox.window.beanSeasonalPack, null);

  // User manually selects Fauzi from Settings -> Occasion Selector
  day1.sandbox.window.beanSelectOccasion("fauzi");
  assert.equal(day1.sandbox.window.beanOccasionSelection.mode, "manual");
  assert.equal(day1.sandbox.window.beanSeasonalPack.occasion, "fauzi");
  assert.equal(day1.dataset.occasion, "fauzi");
  assert.equal(day1.styleProps.get("--accent"), "#ff9b42");

  // Day 2: Still a normal day (Dec 29, 2026) -> manual Fauzi selection persists!
  const day2 = runSeasonalInSandbox({ isoNow: "2026-12-29T10:00:00+05:30", storageMap: storage });
  assert.equal(day2.sandbox.window.beanOccasionSelection.mode, "manual");
  assert.equal(day2.sandbox.window.beanSeasonalPack.occasion, "fauzi");
  assert.equal(day2.dataset.occasion, "fauzi");

  // Day 3: New Year arrives (Jan 1, 2027) -> AUTO-SWITCHES from manual Fauzi to New Year!
  const newYear = runSeasonalInSandbox({ isoNow: "2027-01-01T00:05:00+05:30", storageMap: storage });
  assert.equal(newYear.sandbox.window.beanOccasionSelection.mode, "auto");
  assert.equal(newYear.sandbox.window.beanSeasonalPack.occasion, "new-year");
  assert.equal(newYear.dataset.occasion, "new-year");

  // User can switch back to Auto at any time after manual pick
  newYear.sandbox.window.beanSelectOccasion("fauzi");
  assert.equal(newYear.sandbox.window.beanSeasonalPack.occasion, "fauzi");
  assert.equal(newYear.sandbox.window.beanOccasionSelection.mode, "manual");

  newYear.sandbox.window.beanSelectOccasion(null);
  assert.equal(newYear.sandbox.window.beanOccasionSelection.mode, "auto");
  assert.equal(newYear.sandbox.window.beanSeasonalPack.occasion, "new-year");
});
