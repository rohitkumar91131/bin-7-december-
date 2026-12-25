import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { visibilityChange, mergeVisibility, transferManifests, splitManifest, copyManifest, uploadTime, galleryHistory } from "../src/manifest-transfer.js";

const file = { path: "photos/a.jpg", display_name: "a.jpg", original_size: 123, mtime_ns: "1234567890123456789", uploaded_at: 500 };
const part = { ...file, part_id: "a", telegram_message_id: 25, manifest_message_id: 1 };
const asset = { ...file, asset_id: "thumb", telegram_message_id: 26, manifest_message_id: 1 };
const manifest = { schema: "ubuntu-linked-backup-v1", parts: [part], assets: [asset] };

test("moves only the chosen version and preserves dates for both halves of a batch", () => {
  const earlier = { ...part, mtime_ns: "1234567890123456788" };
  const { moving, remainder } = splitManifest({ ...manifest, parts: [part, earlier] }, file, 500);
  assert.deepEqual(moving.parts, [part]);
  assert.deepEqual(moving.assets, [asset]);
  assert.deepEqual(remainder.parts, [earlier]);
  assert.equal(uploadTime(remainder, 800), 500);
  assert.equal(uploadTime(splitManifest(moving, file, 900).moving, 1000), 500);
  assert.equal(uploadTime({ ...moving, thumbnail_for: 42 }, 800), 0);
  assert.throws(() => splitManifest(manifest, earlier, 500));
});

test("copy has its own identity and leaves the original manifest and Bin references intact", () => {
  const copy = copyManifest(manifest, file, "new");
  assert.equal(copy.parts[0].path, "browser/copies/new/a.jpg");
  assert.equal(copy.assets[0].path, copy.parts[0].path);
  assert.equal(copy.parts[0].telegram_message_id, 25);
  assert.equal(part.path, "photos/a.jpg");
  assert.equal(copy.original_uploaded_at, 500);
});

test("folder recycle state overrides earlier cached delete or restore notices", () => {
  const history = galleryHistory([{ type: "delete", old_file_id: "file", updated_at: 5 }],
    { recycle_state: { file: { deleted: false, time: 10 } } });
  assert.deepEqual(history.map(item => item.type), ["delete", "restore"]);
});

const app = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
function transport(fail = false) {
  const events = [];
  const state = {
    jsonPeer: { id: "home" }, deletePeer: { id: "trash" }, rootFolderPeers: { one: { id: "folder" } },
    client: {
      getMessages: async () => [{ id: 1, media: {}, file: { name: "one.json" }, date: 10 }],
      downloadMedia: async () => JSON.stringify(manifest),
      sendFile: async (peer, { file }) => {
        const data = JSON.parse(await file.text());
        events.push(["send", peer.id, data.parts.length]);
        return fail ? {} : { id: 8, media: {}, file };
      },
      deleteMessages: async (peer, ids) => events.push(["remove", peer.id, ...ids]),
    },
  };
  const move = runInNewContext(app.slice(app.indexOf("function peerForManifestChat"), app.indexOf("function rootFolderFor")) + "\nrelocateFileManifests", {
    state, File, transferManifests, peerId: peer => peer.id, messageName: message => message.file.name,
    bytesToBlob: bytes => new Blob([bytes]), manifestTimestamp: message => message.date * 1000,
    processJsonMessage: async (_, source) => events.push(["index", source]),
  });
  return { state, events, move: peer => move({ ...file, parts: [part], assets: [asset] }, peer) };
}

test("Delete confirms archive before removal and never indexes it as a new upload", async () => {
  const { state, events, move } = transport();
  await move(state.deletePeer);
  assert.deepEqual(events, [["send", "trash", 1], ["remove", "home", 1]]);
});

test("folder move indexes the destination and aborts removal on missing confirmation", async () => {
  const ok = transport();
  await ok.move(ok.state.rootFolderPeers.one);
  assert.deepEqual(ok.events, [["send", "folder", 1], ["index", "folder"], ["remove", "home", 1]]);
  const fail = transport(true);
  await assert.rejects(fail.move(fail.state.deletePeer), /confirm/);
  assert.deepEqual(fail.events, [["send", "trash", 1]]);
});

test("old Home index skips missing Telegram references only after a complete lookup", async () => {
  const { missingHomeManifest } = await import("../src/manifest-transfer.js");
  const item = { ...file, parts: [part] };
  assert.equal(missingHomeManifest(item, "home", new Map()), false);
  assert.deepEqual(missingHomeManifest(item, "home", new Map([[1, null]])), true);
  const messages = new Map([[1, { message: "Mr. bean remaining file records" }]]);
  assert.deepEqual(missingHomeManifest(item, "home", messages), false);
  assert.equal(missingHomeManifest({ parts: [{ ...part, manifest_chat_id: "folder" }] }, "home", messages), false);
});

test("edited shared batches retire only missing parts and retain their original generation date", async () => {
  const { missingHomeManifest } = await import("../src/manifest-transfer.js");
  const messages = new Map([[1, new Set(["kept"])]]);
  assert.equal(missingHomeManifest({ parts: [part] }, "home", messages), true);
  assert.equal(missingHomeManifest({ parts: [{ ...part, part_id: "kept" }] }, "home", messages), false);
  const generated_at = "2026-12-07T06:13:31.743035+00:00";
  assert.equal(uploadTime({ generated_at }, Date.parse("2026-12-25")), Date.parse(generated_at));
});

test("Hidden manifests use Bin references, restore overrides old history and delete supersedes hide", () => {
  const record = { ...file, file_id: "photo", parts: [part], assets: [asset] };
  const visibility = visibilityChange(record, true);
  assert.equal(mergeVisibility(record, null, { visibility }), true);
  const past = [{ type: "restore", old_file_id: record.file_id, updated_at: 1 }];
  const hidden = galleryHistory(past, null, [record]).at(-1);
  assert.equal(hidden.type, "hide");
  assert.equal(hidden.hidden_file.hidden_storage, "manifest");
  assert.equal(hidden.hidden_file.parts[0].telegram_message_id, 25);
  const folders = { recycle_state: { photo: { deleted: true, time: visibility.updated_at + 5 } } };
  assert.equal(galleryHistory(past, folders, [record]).at(-1).type, "delete");
  const restored = { ...record, visibility: visibilityChange(record, false) };
  assert.equal(mergeVisibility({ ...record }, restored, { visibility }), false);
  assert.equal(galleryHistory([hidden], null, [restored]).at(-1).type, "restore");
  const split = splitManifest({ ...manifest, visibility, parts: [part, { ...part, path: "other" }] }, record, 500);
  assert.equal(split.remainder.visibility, undefined);
});

test("failed Hidden upload keeps the original shared JSON in place", async () => {
  const { state, events, move } = transport(true);
  state.hiddenPeer = { id: "hidden" };
  await assert.rejects(move(state.hiddenPeer), /confirm/);
  assert.deepEqual(events, [["send", "hidden", 1]]);
});

test("stale pre-hide manifest cannot overwrite a hidden file, while newer restore succeeds", () => {
  const hidden = { ...file, file_id: "photo", parts: [part], assets: [asset], visibility: { file_id: "photo", hidden: true, updated_at: 2000 } };
  assert.equal(mergeVisibility({ ...file, file_id: "photo" }, hidden, manifest, 1500), false);
  assert.equal(mergeVisibility({ ...file, file_id: "photo" }, hidden, { ...manifest, thumbnail_for: 25 }, 1500), true);
  assert.equal(mergeVisibility({ ...file, file_id: "photo" }, hidden, manifest, 2500), true);
});

test("transferManifests skips already-at-destination parts regardless of -100 channel prefix", async () => {
  let called = false;
  const moved = await transferManifests(
    { ...file, file_id: "photo", parts: [{ ...part, manifest_chat_id: "-100999" }], assets: [] },
    { id: "999" },
    {
      client: { getMessages: async () => { called = true; return []; } },
      jsonPeer: { id: "999" }, peerId: p => p.id, peerForManifestChat: () => ({ id: "999" }),
      postManifestToPeer: async () => { called = true; }, messageName: () => "a.json", manifestTimestamp: () => 500,
    },
  );
  assert.equal(moved, true);
  assert.equal(called, false);
});
