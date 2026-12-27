import assert from "node:assert/strict";
import test from "node:test";
import { collection, iconMap, mergeOccasionManifests, playlist } from "../src/occasion-space.js";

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

test("mergeOccasionManifests combines icon and music occasions.json and serves direct raw URLs", async () => {
  const iconManifest = {
    occasions: [
      {
        id: "fauji", name: "Fauji Movie", folder: "fauji",
        startDate: "2026-04-04", endDate: "2026-04-06", repeatYearly: false,
        theme: { bg: "#1a120b", accent: "#ff8c42", backgroundImage: "background-image.webp" },
        icons: { "favicon.png": "favicon.webp", "waiting.gif": "waiting.gif" },
      },
    ],
  };
  const musicManifest = {
    occasions: [
      {
        id: "fauji", name: "Fauji Movie", folder: "fauji",
        startDate: "2026-04-04", endDate: "2026-04-06", repeatYearly: false,
        tracks: ["fauji-theme.mp3", "readme.txt"],
      },
      {
        id: "music-only", name: "Music Only Day", folder: "music only",
        startDate: "2026-08-15", endDate: "2026-08-15", repeatYearly: true,
        tracks: ["anthem.mp3"],
      },
    ],
  };
  const merged = mergeOccasionManifests(iconManifest, musicManifest);
  assert.equal(merged.length, 2);
  const fauji = merged.find(o => o.occasion === "fauji");
  assert.equal(fauji.repeatYearly, false);
  assert.equal(fauji.endDate, "2026-04-06");
  const icons = await iconMap(fauji, { "favicon.png": "favicon.webp", "waiting.gif": "waiting.gif" });
  assert.match(icons.get("/general/favicon.png"), /25-december-mr-bean-icon-space\/main\/fauji\/favicon\.webp$/);
  assert.match(icons.get("__background__"), /25-december-mr-bean-icon-space\/main\/fauji\/background-image\.webp$/);
  const tracks = await playlist(fauji);
  assert.deepEqual(tracks.map(t => t.name), ["fauji-theme.mp3"]);
  assert.match(tracks[0].url, /25-december-mr\.-bean-music-space\/main\/fauji\/fauji-theme\.mp3$/);
});

test("iconMap resolves /work/* and role:* custom icon paths alongside /general/*", async () => {
  const manifestPack = {
    occasion: "diwali",
    folder: "diwali",
    icons: {
      "favicon.png": "favicon.webp",
      "work-icon.png": "work-icon.webp",
      "work-voice-icon.png": "work-voice-icon.webp",
      "occasion-selector-icon.png": "occasion-selector-icon.webp",
    },
  };
  const roles = {
    "favicon.png": "favicon.webp",
    "work-icon.png": { preferred: "work-icon.webp", src: "/work/work-icon.png" },
    "work-voice-icon.png": { preferred: "work-voice-icon.webp", src: "/work/work-voice-icon.png" },
    "occasion-selector-icon.png": { preferred: "occasion-selector-icon.webp", src: "role:occasion-selector-icon.png" },
  };
  const resolved = await iconMap(manifestPack, roles);
  assert.match(resolved.get("/general/favicon.png"), /diwali\/favicon\.webp$/);
  assert.match(resolved.get("/work/work-icon.png"), /diwali\/work-icon\.webp$/);
  assert.match(resolved.get("/work/work-voice-icon.png"), /diwali\/work-voice-icon\.webp$/);
  assert.match(resolved.get("role:occasion-selector-icon.png"), /diwali\/occasion-selector-icon\.webp$/);
  assert.equal(resolved.size, 4);
});
