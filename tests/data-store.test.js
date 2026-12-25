import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { defaultDataPaths, openDataStore } from "../server/data-store.js";

function fixture() {
  const root = mkdtempSync(path.join(os.tmpdir(), "bean-store-test-"));
  const store = openDataStore({ dataDir: path.join(root, "data"), cacheDir: path.join(root, "cache") });
  return { root, store, close() { store.close(); rmSync(root, { recursive: true, force: true }); } };
}

test("defaultDataPaths respects XDG roots and sensible fallbacks", () => {
  assert.deepEqual(defaultDataPaths({ XDG_DATA_HOME: "/d", XDG_CACHE_HOME: "/c" }, "/home/u"), { dataDir: "/d/bean-gallery", cacheDir: "/c/bean-gallery" });
  assert.deepEqual(defaultDataPaths({}, "/home/u"), { dataDir: "/home/u/.local/share/bean-gallery", cacheDir: "/home/u/.cache/bean-gallery" });
});

test("upsert, get, count and delete keep file search index consistent", () => {
  const f = fixture();
  try {
    assert.equal(f.store.upsertFiles([{ file_id: "a", name: "Café Photo.JPG", path: "Trips/Paris", mime: "IMAGE/JPEG", size: 40, modified_at: 30, payload: { source: "test" } }]), 1);
    assert.equal(f.store.countFiles(), 1);
    assert.equal(f.store.getFile("a").payload.source, "test");
    assert.equal(f.store.listFiles({ q: "cafe paris" }).items[0].file_id, "a");
    assert.equal(f.store.upsertFiles([{ file_id: "a", name: "renamed.png", path: "Trips/Paris", mime: "image/png", modified_at: 31 }]), 1);
    assert.equal(f.store.listFiles({ q: "cafe" }).items.length, 0);
    assert.equal(f.store.listFiles({ q: "renamed" }).items.length, 1);
    assert.equal(f.store.deleteFile("a"), true);
    assert.equal(f.store.deleteFile("a"), false);
    assert.equal(f.store.countFiles(), 0);
  } finally { f.close(); }
});

test("list filters, clamps limit and cursor-pages deterministically", () => {
  const f = fixture();
  try {
    f.store.upsertFiles(Array.from({ length: 7 }, (_, i) => ({ file_id: `f${i}`, name: `photo-${i}.jpg`, path: i < 4 ? "A" : "B", mime: "image/jpeg", modified_at: 100 - i })));
    const first = f.store.listFiles({ limit: "3" });
    assert.equal(first.items.length, 3);
    assert.equal(first.hasMore, true);
    const second = f.store.listFiles({ limit: 3, cursor: first.nextCursor });
    assert.equal(second.items.length, 3);
    assert.equal(new Set([...first.items, ...second.items].map(x => x.file_id)).size, 6);
    assert.deepEqual(f.store.listFiles({ folder: "A", type: "photo", limit: 500 }).items.map(x => x.path), ["A", "A", "A", "A"]);
    assert.equal(f.store.listFiles({ sort: "oldest", limit: 1 }).items[0].file_id, "f6");
    assert.throws(() => f.store.listFiles({ cursor: "broken" }), /cursor is invalid/);
  } finally { f.close(); }
});

test("hidden items stay out of normal listing and sync state round trips", () => {
  const f = fixture();
  try {
    f.store.upsertFiles([{ file_id: "visible", name: "yes.txt", path: "yes.txt" }, { file_id: "hidden", name: "no.txt", path: "no.txt", hidden: true }]);
    assert.equal(f.store.countFiles(), 1);
    assert.equal(f.store.listFiles().items.length, 1);
    assert.equal(f.store.getFile("hidden").hidden, true);
    assert.equal(f.store.listFiles({ hidden: "1" }).items[0].file_id, "hidden");
    assert.equal(f.store.listFiles({ hidden: "all" }).items.length, 2);
    assert.equal(f.store.pathExists("yes.txt"), true);
    assert.equal(f.store.pathExists("yes.txt", "visible"), false);
    assert.equal(f.store.setLike("visible", true, 55), true);
    assert.equal(f.store.getFile("visible").liked, true);
    assert.equal(f.store.listFiles({ liked: "1" }).items[0].file_id, "visible");
    assert.equal(f.store.listLikes()[0].updated_at, 55);
    assert.equal(f.store.setLike("missing", true), false);
    assert.equal(f.store.setLike("visible", false, 56), true);
    assert.equal(f.store.listLikes().length, 0);
    f.store.setSyncState("cursor", { id: 12 });
    assert.deepEqual(f.store.getSyncState("cursor"), { id: 12 });
    assert.equal(f.store.getSyncState("missing"), null);
    assert.throws(() => f.store.upsertFiles({}), /files must be an array/);
    assert.throws(() => f.store.upsertFiles([{ name: "missing id" }]), /file_id/);
  } finally { f.close(); }
});

test("folder state round-trips assignments and filters files by folder", () => {
  const f = fixture();
  try {
    f.store.upsertFiles([{ file_id: "folder-file", name: "a.jpg", path: "a.jpg" }, { file_id: "home-file", name: "b.jpg", path: "b.jpg" }]);
    f.store.setFolderState({ revision: 2, folders: [{ id: "f1", name: "Photos", parentId: null }], assignments: { "folder-file": { folderId: "f1", hiddenFromHome: true } }, root_channel_ids: { f1: "-100123" } });
    assert.equal(f.store.getFolderState().folders[0].name, "Photos");
    assert.equal(f.store.listFiles({ folderId: "f1" }).items[0].file_id, "folder-file");
    assert.deepEqual(f.store.listFiles({ folderId: "home" }).items.map(file => file.file_id), ["home-file"]);
    assert.throws(() => f.store.setFolderState({ folders: [{ id: "", name: "" }], assignments: {} }), /folder/);
    assert.equal(f.store.assignFile("home-file", "f1", false), true);
    assert.equal(f.store.listFiles({ folderId: "f1" }).items.length, 2);
    assert.throws(() => f.store.assignFile("home-file", "missing"), /does not exist/);
  } finally { f.close(); }
});

test("likes.sqlite imports legacy likes once and preserves later unlikes", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const root = mkdtempSync(path.join(os.tmpdir(), "bean-migration-"));
  const opts = { dataDir: root, cacheDir: root };
  const legacy = new DatabaseSync(path.join(root, "gallery.sqlite"));
  legacy.exec("CREATE TABLE likes(file_id TEXT PRIMARY KEY, liked INTEGER, updated_at INTEGER); INSERT INTO likes VALUES('a',1,12)");
  legacy.close();
  let store = openDataStore(opts);
  try {
    assert.equal(store.getLike("a").liked, true);
    assert.equal(store.db.prepare("SELECT file FROM pragma_database_list WHERE name='favorites'").get().file, path.join(root, "likes.sqlite"));
    store.upsertFiles([{ file_id: "a", name: "a.jpg" }]);
    store.setLike("a", false, 13);
    store.close();
    store = openDataStore(opts);
    assert.equal(store.getLike("a").liked, false);
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});
