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

test("remote occasions support one-time multi-day events, yearly repeats, priority and dynamic theme CSS vars", () => {
  const remote = [
    {
      occasion: "fauji", name: "Fauji", folder: "fauji", musicFolder: "fauji",
      startDate: "2026-04-04", endDate: "2026-04-05", repeatYearly: false,
      theme: { bg: "#1c140e", accent: "#f59e0b", pageGradient: "linear-gradient(#1c140e,#000)", brandMark: "🎬" },
    },
    {
      occasion: "winter-fest", name: "Winter Fest", folder: "winter",
      startDate: "2026-12-30", endDate: "2027-01-02", repeatYearly: true,
      theme: { bg: "#091828", accent: "#60a5fa" },
    },
  ];
  function runAt(instant) {
    const props = new Map();
    const window = {};
    const document = {
      readyState: "loading",
      documentElement: {
        dataset: {},
        style: { setProperty: (k, v) => props.set(k, v), removeProperty: k => props.delete(k) },
      },
      querySelector: () => null,
      addEventListener() {},
    };
    class Clock extends Date {
      constructor() { super(instant); }
      static now() { return Date.parse(instant); }
    }
    runInNewContext(script, {
      window, document, Date: Clock,
      localStorage: {
        getItem: key => key === "bean-remote-occasions-v1" ? JSON.stringify(remote) : null,
        setItem() {},
      },
    });
    return { pack: window.beanSeasonalPack, props };
  }
  assert.equal(runAt("2026-04-03T18:29:59Z").pack, null);
  const day1 = runAt("2026-04-03T18:30:00Z");
  assert.equal(day1.pack.occasion, "fauji");
  assert.equal(day1.props.get("--bg"), "#1c140e");
  assert.equal(day1.props.get("--accent"), "#f59e0b");
  assert.equal(day1.props.get("--radius-control"), "10px");
  assert.equal(day1.props.get("--radius-card"), "14px");
  assert.equal(day1.props.get("--radius-dialog"), "16px");
  assert.equal(day1.props.get("--badge-bg"), "#1c140eF0");
  assert.equal(runAt("2026-04-05T18:29:59Z").pack.occasion, "fauji");
  assert.equal(runAt("2026-04-05T18:30:00Z").pack, null);
  assert.equal(runAt("2027-04-04T12:00:00Z").pack, null); // one-time does not repeat in 2027
  // Year-wrapping yearly occasion works in future years too (1-day New Year's Eve wins on Dec 31)
  assert.equal(runAt("2028-12-30T12:00:00Z").pack.occasion, "winter-fest");
  assert.equal(runAt("2028-12-31T12:00:00Z").pack.occasion, "new-years-eve");
  assert.equal(runAt("2029-01-02T12:00:00Z").pack.occasion, "winter-fest");
  assert.equal(runAt("2029-01-03T12:00:00Z").pack, null);
});

test("seasonal.css defines default border-radius, badge tokens, and safe shared button/count/uploader rules on generic html[data-occasion]", () => {
  const css = readFileSync(new URL("../public/seasonal.css", import.meta.url), "utf8");
  const genericBlock = css.match(/html\[data-occasion\]\s*\{[^}]+\}/);
  assert.ok(genericBlock, "expected generic html[data-occasion] default token block");
  assert.match(genericBlock[0], /--radius-control:\s*10px/);
  assert.match(genericBlock[0], /--radius-card:\s*14px/);
  assert.match(genericBlock[0], /--radius-dialog:\s*16px/);
  assert.match(genericBlock[0], /--badge-bg:/);
  assert.match(css, /html\[data-occasion\]\s*button:not\(\.music-player button\)/);
  assert.match(css, /html\[data-occasion\]\s*#likesTab\[aria-selected="true"\]\s*#likesCount[\s\S]*?color:\s*var\(--on-accent\)/);
  assert.match(css, /html\[data-occasion\]\s*body\.uploader-page\s*a\.primary\[href\]:not\(#viewTelegram\)/);
});

test("Endless Waiting is a manual non-seasonal light theme with Cormorant Garamond, Inter and moving fog", () => {
  // Never auto-activates on any date
  for (const instant of ["2026-01-01T12:00:00Z", "2026-07-11T12:00:00Z", "2026-12-30T12:00:00Z"]) {
    assert.notEqual(themeAt(instant)?.occasion, "endless-waiting");
  }
  // Activates cleanly when selected manually
  const storage = new Map();
  const window = {};
  const document = {
    readyState: "loading",
    documentElement: { dataset: {} },
    querySelector: () => null,
    addEventListener() {},
  };
  class Clock extends Date {
    constructor() { super("2026-12-30T12:00:00Z"); }
    static now() { return Date.parse("2026-12-30T12:00:00Z"); }
  }
  runInNewContext(script, {
    window, document, Date: Clock,
    localStorage: {
      getItem: (k) => storage.get(k) ?? null,
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
  });
  window.beanSelectOccasion("endless-waiting");
  assert.equal(window.beanSeasonalPack?.occasion, "endless-waiting");
  assert.equal(window.beanSeasonalPack?.folder, "endless-waiting");
  assert.equal(window.beanSeasonalPack?.color, "#D8E5E6");
  assert.equal(document.documentElement.dataset.occasion, "endless-waiting");
  assert.equal(window.beanOccasionSelection.mode, "manual");

  const css = readFileSync(new URL("../public/seasonal.css", import.meta.url), "utf8");
  assert.match(css, /html\[data-occasion="endless-waiting"\]/);
  assert.match(css, /--bg:\s*#D8E5E6/);
  assert.match(css, /--inset:\s*#BFCED2/);
  assert.match(css, /--accent:\s*#46566F/);
  assert.match(css, /--control-line:\s*#8998A3/);
  assert.match(css, /--text:\s*#303844/);
  assert.match(css, /--emotional-accent:\s*#A79BA8/);
  assert.match(css, /Cormorant Garamond/);
  assert.match(css, /@keyframes endless-waiting-fog/);
});

test("New Year's Eve runs on December 31 (00:00–23:59 IST) every year with palette, glassmorphism, and atmosphere", async () => {
  for (const year of [2026, 2027, 2028, 2035]) {
    assert.equal(themeAt(`${year}-12-30T18:29:59Z`), null);
    const startPack = themeAt(`${year}-12-30T18:30:00Z`);
    assert.equal(startPack?.occasion, "new-years-eve");
    assert.equal(startPack?.name, "New Year's Eve");
    assert.equal(startPack?.folder, "new-years-eve");
    assert.equal(startPack?.color, "#0B1020");
    assert.equal(startPack?.date, `${year}-12-31`);
    assert.equal(startPack?.repeatYearly, true);
    assert.equal(themeAt(`${year}-12-31T18:29:59Z`)?.occasion, "new-years-eve");
  }
  // Transitions cleanly at Jan 1 00:00 IST (into New Year on 2027-01-01, normal theme when no Jan 1 builtin)
  assert.equal(themeAt("2026-12-31T18:30:00Z")?.occasion, "new-year");
  assert.equal(themeAt("2028-12-31T18:30:00Z"), null);

  const css = readFileSync(new URL("../public/seasonal.css", import.meta.url), "utf8");
  assert.match(css, /html\[data-occasion="new-years-eve"\]/);
  assert.match(css, /--bg:\s*#0B1020/);
  assert.match(css, /--sticky-bg:\s*#0B1020/);
  assert.match(css, /--accent:\s*#FFC65C/);
  assert.match(css, /--firework-amber:\s*#FF943D/);
  assert.match(css, /--classic-brown:\s*#654733/);
  assert.match(css, /--text:\s*#F8E6C4/);
  assert.match(css, /backdrop-filter:\s*blur\(12px\)/);
  assert.match(css, /@keyframes nye-golden-particles/);
  assert.match(css, /\.occasion-atmosphere-canvas\s*\{[^}]*z-index:\s*-1/);
  assert.doesNotMatch(css, /html\[data-occasion="new-years-eve"\]\s*body\s*>\s*header/);
  assert.doesNotMatch(css, /html\[data-occasion="new-years-eve"\]\s*:is\([^)]*\.card\b[^)]*\)\s*\{[^}]*backdrop-filter/);
  assert.match(css, /html\[data-occasion="new-years-eve"\]\s*\.modalbar[\s\S]*?background:\s*var\(--panel-solid\)/);
  assert.doesNotMatch(css, /button:not\([^)]*#[a-zA-Z0-9_-]+/);

  const { shouldRunAtmosphere } = await import("../src/occasion-atmosphere.js");
  assert.equal(shouldRunAtmosphere("new-years-eve", false), true);
  assert.equal(shouldRunAtmosphere("new-years-eve", true), false);
  assert.equal(shouldRunAtmosphere("new-year", false), false);
  assert.equal(shouldRunAtmosphere("", false), false);
});
