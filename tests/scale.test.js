import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { openDataStore } from "../server/data-store.js";

test("100,000 indexed records return a bounded, searchable page", { timeout: 120_000 }, () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "bean-scale-test-"));
  const store = openDataStore({ dataDir: path.join(root, "data"), cacheDir: path.join(root, "cache") });
  try {
    const records = Array.from({ length: 100_000 }, (_, i) => ({
      file_id: `scale-${String(i).padStart(6, "0")}`,
      name: i % 1000 === 0 ? `needle-${i}.jpg` : `image-${i}.jpg`,
      path: `folder-${i % 100}`,
      mime: "image/jpeg",
      size: 1000 + i,
      modified_at: 1_700_000_000_000 + i,
    }));
    const insertStart = performance.now();
    assert.equal(store.upsertFiles(records), 100_000);
    const insertMs = performance.now() - insertStart;
    const queryStart = performance.now();
    const page = store.listFiles({ q: "needle", limit: 60 });
    const queryMs = performance.now() - queryStart;
    assert.equal(store.countFiles(), 100_000);
    assert.equal(page.items.length, 60);
    assert.equal(page.hasMore, true);
    assert.ok(page.items.every(item => item.name.includes("needle")));
    assert.ok(queryMs < 2000, `indexed search took ${queryMs.toFixed(1)} ms`);
    console.log(`100k fixture: indexed write ${insertMs.toFixed(0)} ms; search+page ${queryMs.toFixed(1)} ms`);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
