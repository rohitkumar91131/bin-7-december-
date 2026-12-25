import assert from "node:assert/strict";
import test from "node:test";
import { collection, iconMap, playlist } from "../src/occasion-space.js";

const pack = { occasion: "new-year", folder: "happy new year icons" };

test("match occasion folders without borrowing unrelated collections", () => {
  assert.equal(collection(["Christmas songs"], pack), undefined);
  assert.equal(collection(["Christmas songs"], { occasion: "christmas", folder: "christmas theme icons" }), "Christmas songs");
  assert.equal(collection(["New_Year"], pack), "New_Year");
  assert.equal(collection(["happy new year icons"], pack), pack.folder);
});

test("truncated trees are walked, preserving GIF paths and mapped suffixes", async t => {
  const replies = [
    { default_branch: "live" }, { truncated: true, sha: "root" },
    { tree: [{ type: "tree", path: pack.folder, sha: "child" }] },
    { tree: ["waiting.GIF", "sync-icon(1).webp", "unrelated.svg"].map(path => ({ type: "blob", path })) },
  ];
  t.mock.method(globalThis, "fetch", async () => Response.json(replies.shift()));
  const icons = await iconMap(pack, { "waiting.gif": "waiting.gif", "sync-icon.png": "sync-icon(1).webp", "likes-icon.png": "likes-icon.webp" });
  assert.match(icons.get("/general/waiting.gif"), /live\/happy%20new%20year%20icons\/waiting.GIF$/);
  assert.match(icons.get("/general/sync-icon.png"), /sync-icon\(1\).webp$/);
  assert.equal(icons.size, 2);
});

test("music refresh discovers nested MP3s and retains the last good list on rate limit", async t => {
  const store = new Map();
  globalThis.localStorage = { getItem: key => store.get(key), setItem: (key, value) => store.set(key, value) };
  t.after(() => delete globalThis.localStorage);
  const url = "https://raw.githubusercontent.com/example/music/main/test.MP3";
  const replies = [
    [{ type: "dir", name: "new year" }],
    [{ type: "dir", path: "new year/mix" }],
    [{ type: "file", name: "test.MP3", download_url: url }, { type: "file", name: "skip.txt", download_url: url }],
  ];
  const fetch = t.mock.method(globalThis, "fetch", async () => replies.length ? Response.json(replies.shift()) : new Response(null, { status: 403 }));
  const expected = [{ name: "test.MP3", url }];
  assert.deepEqual(await playlist(pack), expected);
  assert.deepEqual(await playlist(pack), expected);
  assert.equal(fetch.mock.callCount(), 3);
  assert.deepEqual(await playlist(pack, true), expected);
  assert.equal(fetch.mock.callCount(), 4);
  await assert.rejects(playlist({ occasion: "other", folder: "other" }), /403/);
});
