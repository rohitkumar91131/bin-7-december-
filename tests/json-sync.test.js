import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { catchUpJsonChannel, runResumableHomeRepair } from "../src/json-sync.js";
import { missingHomeManifest } from "../src/manifest-transfer.js";

function makeChannel(totalMessages) {
  // Telegram message IDs 1..totalMessages (newest = totalMessages).
  const all = Array.from({ length: totalMessages }, (_, i) => ({ id: i + 1 }));
  return ({ minId = 0, offsetId = 0, limit = 100, reverse = false } = {}) => {
    if (reverse) {
      return all.filter((m) => m.id > minId).slice(0, limit);
    }
    const filtered = offsetId ? all.filter((m) => m.id < offsetId) : all;
    return filtered.slice(-limit).reverse();
  };
}

test("catchUpJsonChannel paginates past 60 messages and saves cursor after each page", async () => {
  const fetchPage = makeChannel(1260);
  const processed = new Set(Array.from({ length: 1000 }, (_, i) => i + 1));
  let cursor = 1000;
  const savedCursors = [];

  const result = await catchUpJsonChannel({
    fetchPage,
    processPage: async (messages) => {
      let pending = 0;
      let imported = 0;
      for (const m of messages) {
        if (!processed.has(m.id)) {
          pending++;
          processed.add(m.id);
          imported++;
        }
      }
      return { imported, pending };
    },
    getCursor: async () => cursor,
    saveCursor: async (next) => { cursor = next; savedCursors.push(next); },
    pageSize: 100,
    recentWindow: 100,
    maxBackfillPages: 50,
  });

  assert.equal(result.imported, 260);
  assert.equal(cursor, 1260);
  assert.deepEqual(savedCursors, [1100, 1200, 1260]);
  assert.equal(processed.size, 1260);
});

test("catchUpJsonChannel heals a gap left by the old 60-message sync limit and stops at already-processed history", async () => {
  const fetchPage = makeChannel(1000);
  // Messages 1..750 and 941..1000 are processed; 751..940 (190 messages) were skipped when liveCursor jumped to 1000.
  const processed = new Set([
    ...Array.from({ length: 750 }, (_, i) => i + 1),
    ...Array.from({ length: 60 }, (_, i) => 941 + i),
  ]);
  let cursor = 1000;
  let fetchCalls = 0;

  const result = await catchUpJsonChannel({
    fetchPage: (opts) => { fetchCalls++; return fetchPage(opts); },
    processPage: async (messages) => {
      let pending = 0;
      let imported = 0;
      for (const m of messages) {
        if (!processed.has(m.id)) {
          pending++;
          processed.add(m.id);
          imported++;
        }
      }
      return { imported, pending };
    },
    getCursor: async () => cursor,
    saveCursor: async (next) => { cursor = next; },
    pageSize: 100,
    recentWindow: 100,
    maxBackfillPages: 50,
  });

  assert.equal(result.imported, 190);
  assert.equal(processed.size, 1000);
  // 1 forward call + 4 backward pages (901..1000, 801..900, 701..800, 601..700 stops with pending=0).
  assert.equal(fetchCalls, 5);
});

test("catchUpJsonChannel respects partial-page cutoff via lastProcessedId without skipping messages", async () => {
  const fetchPage = makeChannel(150);
  const processed = new Set(Array.from({ length: 100 }, (_, i) => i + 1));
  let cursor = 100;
  let budgetLeft = 15;

  const firstRun = await catchUpJsonChannel({
    fetchPage,
    processPage: async (messages) => {
      let pending = 0;
      let imported = 0;
      let lastProcessedId = 0;
      for (const m of messages) {
        if (budgetLeft <= 0) break;
        budgetLeft--;
        if (!processed.has(m.id)) {
          pending++;
          processed.add(m.id);
          imported++;
        }
        lastProcessedId = Math.max(lastProcessedId, m.id);
      }
      return { imported, pending, lastProcessedId };
    },
    getCursor: async () => cursor,
    saveCursor: async (next) => { cursor = next; },
    pageSize: 100,
    recentWindow: 100,
    maxBackfillPages: 1,
    shouldContinue: () => budgetLeft > 0,
  });

  assert.equal(firstRun.imported, 15);
  assert.equal(cursor, 115);

  budgetLeft = 100;
  const secondRun = await catchUpJsonChannel({
    fetchPage,
    processPage: async (messages) => {
      let pending = 0;
      let imported = 0;
      let lastProcessedId = 0;
      for (const m of messages) {
        if (budgetLeft <= 0) break;
        budgetLeft--;
        if (!processed.has(m.id)) {
          pending++;
          processed.add(m.id);
          imported++;
        }
        lastProcessedId = Math.max(lastProcessedId, m.id);
      }
      return { imported, pending, lastProcessedId };
    },
    getCursor: async () => cursor,
    saveCursor: async (next) => { cursor = next; },
    pageSize: 100,
    recentWindow: 100,
    maxBackfillPages: 1,
    shouldContinue: () => budgetLeft > 0,
  });

  assert.equal(secondRun.imported, 35);
  assert.equal(cursor, 150);
  assert.equal(processed.size, 150);
});

test("runResumableHomeRepair checkpoints per batch and resumes without repeating checked IDs", async () => {
  const homeId = "-100123";
  const files = Array.from({ length: 250 }, (_, i) => ({
    file_id: `file-${i + 1}`,
    parts: [{ part_id: `p-${i + 1}`, manifest_message_id: i + 1, manifest_chat_id: homeId }],
  }));
  // Pretend manifests 50 and 220 were deleted from Telegram Home channel.
  const deletedIds = new Set([50, 220]);
  let cursor = 0;
  let done = false;
  const staleMarked = new Set();
  const lookedUpIds = [];
  let failOnSecondCall = true;
  let callCount = 0;

  const lookupBatch = async (ids) => {
    callCount++;
    if (failOnSecondCall && callCount === 2) {
      failOnSecondCall = false;
      throw new Error("Incomplete Telegram lookup");
    }
    lookedUpIds.push(...ids);
    return ids.map((id) => (deletedIds.has(id) ? null : { id }));
  };

  await assert.rejects(() => runResumableHomeRepair({
    files,
    homeId,
    getCursor: async () => cursor,
    saveCursor: async (next) => { cursor = next; },
    markDone: async () => { done = true; },
    lookupBatch,
    isMissingHomeManifest: missingHomeManifest,
    markStaleFiles: async (stale) => { for (const f of stale) staleMarked.add(f.file_id); },
    batchSize: 100,
  }), /Incomplete Telegram lookup/);

  // Batch 1 (IDs 1..100) was checkpointed and stale file 50 was already saved.
  assert.equal(cursor, 100);
  assert.equal(done, false);
  assert.deepEqual([...staleMarked], ["file-50"]);

  // Resuming only checks IDs 101..250 and never repeats IDs 1..100.
  const resume = await runResumableHomeRepair({
    files,
    homeId,
    getCursor: async () => cursor,
    saveCursor: async (next) => { cursor = next; },
    markDone: async () => { done = true; },
    lookupBatch,
    isMissingHomeManifest: missingHomeManifest,
    markStaleFiles: async (stale) => { for (const f of stale) staleMarked.add(f.file_id); },
    batchSize: 100,
  });

  assert.equal(resume.completed, true);
  assert.equal(done, true);
  assert.equal(cursor, 250);
  assert.deepEqual([...staleMarked].sort(), ["file-220", "file-50"]);
  // Each ID 1..250 was looked up exactly once across both runs.
  assert.equal(lookedUpIds.length, 250);
  assert.equal(new Set(lookedUpIds).size, 250);
});

test("service worker and main app open the same IndexedDB schema version", () => {
  const mainSource = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
  const swSource = readFileSync(new URL("../src/sw.js", import.meta.url), "utf8");
  const mainVersion = mainSource.match(/indexedDB\.open\(DB_NAME,\s*(\d+)\)/)?.[1];
  const swVersion = swSource.match(/indexedDB\.open\(DB_NAME,\s*(\d+)\)/)?.[1];
  assert.ok(mainVersion, "main.js should specify an IndexedDB version");
  assert.equal(swVersion, mainVersion, "sw.js must match main.js IndexedDB version to avoid VersionError");
  assert.match(swSource, /createIndex\("path",\s*"path"/, "sw.js must create the path index on upgrade");
});
