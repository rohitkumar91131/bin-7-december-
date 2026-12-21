import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Script } from "node:vm";
import { openDataStore } from "../server/data-store.js";
import { createApp } from "../server/app.js";

test("health, paginated files, file detail and EJS app routes work", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "bean-api-test-"));
  const store = openDataStore({ dataDir: path.join(root, "data"), cacheDir: path.join(root, "cache") });
  store.upsertFiles([{ file_id: "api-1", name: "hello.txt", path: "Docs", modified_at: 99 }]);
  const auth = {
    status: () => ({ phase: "connected", connected: true }),
    sendCode: async body => ({ phase: "awaiting_code", phone: body.phone }),
    verifyCode: async code => ({ phase: "connected", code }),
    submitPassword: async password => ({ phase: "connected", hasPassword: Boolean(password) }),
    logout: async () => ({ phase: "disconnected", connected: false }),
  };
  const mediaPath = path.join(root, "media.txt");
  writeFileSync(mediaPath, "media contents");
  const gallery = {
    dialogs: async () => [{ id: "json", title: "JSON" }],
    selection: () => ({ bin: "bin", json: "json" }),
    setSelection: async body => ({ bin: body.binId, json: body.jsonId }),
    syncStatus: () => ({ phase: "idle" }),
    startSync: async mode => ({ phase: "queued", mode }),
    downloadAsset: async (_fileId, asset) => ({ path: mediaPath, size: 14, name: "hello.txt", mime: asset === "thumbnail" ? "image/jpeg" : "text/plain" }),
    performAction: async (fileId, type) => ({ oldFileId: fileId, type }),
  };
  const upload = {
    createJob: async body => ({ id: "upload-1", name: body.name, phase: "created" }),
    status: id => id === "upload-1" ? { id, phase: "complete" } : null,
    receiveAndUpload: async (id, stream) => { let bytes = 0; for await (const chunk of stream) bytes += chunk.length; return { id, phase: "complete", received: bytes }; },
  };
  const likes = { list: () => [], sync: async () => ({ count: 1, scanned: 5 }), setLike: async (fileId, liked) => ({ file_id: fileId, liked }) };
  const work = { list: () => ({ items: [], categories: [] }), sync: async () => ({ tasks: 1, scannedDays: 1 }), save: async task => ({ ...task, id: task.id || "task-1" }), remove: async id => ({ deleted: true, id }) };
  const folders = { get: () => ({ folders: [], assignments: {} }), sync: async () => ({ synced: true }), create: async input => ({ id: "folder-1", name: input.name }), rename: async id => ({ id, name: "Renamed" }), remove: async id => ({ deleted: true, id }), move: async (fileId, input) => ({ fileId, folderId: input.folderId }) };
  const app = createApp({ store, auth, gallery, upload, likes, work, folders, distDir: path.resolve("dist") });
  const server = app.listen(0, "127.0.0.1");
  const base = await new Promise(resolve => server.once("listening", () => resolve(`http://127.0.0.1:${server.address().port}`)));
  try {
    const health = await fetch(`${base}/api/v1/health`);
    assert.equal(health.status, 200);
    assert.equal((await health.json()).files, 1);
    const listing = await fetch(`${base}/api/v1/files?limit=1&q=hello`);
    assert.equal((await listing.json()).items[0].file_id, "api-1");
    assert.equal((await fetch(`${base}/api/v1/files/missing`)).status, 404);
    assert.equal((await fetch(`${base}/api/v1/files?cursor=bad`)).status, 400);
    const html = await fetch(`${base}/`);
    assert.equal(html.status, 200);
    const rootHtml = await html.text();
    assert.match(rootHtml, /Local Node app/);
    assert.match(rootHtml, /Search filename or path/);
    assert.match(rootHtml, /Upload files to Telegram/);
    const browserScript = rootHtml.match(/<script>([\s\S]*?)<\/script>/)?.[1];
    assert.ok(browserScript);
    assert.doesNotThrow(() => new Script(browserScript));
    assert.equal((await fetch(`${base}/legacy`)).status, 200);
    assert.equal((await fetch(`${base}/health`)).status, 200);
    assert.equal((await (await fetch(`${base}/api/v1/auth/status`)).json()).connected, true);
    assert.equal((await (await fetch(`${base}/api/v1/auth/code`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ phone: "+911234567890" }) })).json()).phase, "awaiting_code");
    assert.equal((await (await fetch(`${base}/api/v1/auth/verify`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: "12345" }) })).json()).code, "12345");
    assert.equal((await (await fetch(`${base}/api/v1/auth/password`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "secret" }) })).json()).hasPassword, true);
    assert.equal((await (await fetch(`${base}/api/v1/auth/session`, { method: "DELETE" })).json()).connected, false);
    assert.equal((await (await fetch(`${base}/api/v1/chats`)).json())[0].id, "json");
    assert.equal((await (await fetch(`${base}/api/v1/chats/selection`)).json()).json, "json");
    assert.equal((await (await fetch(`${base}/api/v1/chats/selection`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ binId: "bin", jsonId: "json" }) })).json()).bin, "bin");
    assert.equal((await (await fetch(`${base}/api/v1/sync`)).json()).phase, "idle");
    assert.equal((await (await fetch(`${base}/api/v1/sync`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mode: "latest" }) })).json()).phase, "queued");
    const media = await fetch(`${base}/api/v1/files/api-1/original?download=1`);
    assert.equal(await media.text(), "media contents");
    assert.match(media.headers.get("content-disposition"), /attachment/);
    assert.equal((await (await fetch(`${base}/api/v1/files/api-1/actions`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "hide" }) })).json()).type, "hide");
    assert.equal((await (await fetch(`${base}/api/v1/likes`)).json()).items.length, 0);
    assert.equal((await (await fetch(`${base}/api/v1/likes/sync`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).json()).count, 1);
    assert.equal((await (await fetch(`${base}/api/v1/files/api-1/like`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ liked: true }) })).json()).liked, true);
    assert.equal((await (await fetch(`${base}/api/v1/work`)).json()).items.length, 0);
    assert.equal((await (await fetch(`${base}/api/v1/work/sync`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).json()).tasks, 1);
    assert.equal((await (await fetch(`${base}/api/v1/work/tasks`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: "Test" }) })).json()).id, "task-1");
    assert.equal((await (await fetch(`${base}/api/v1/work/tasks/task-1`, { method: "DELETE" })).json()).deleted, true);
    assert.equal((await (await fetch(`${base}/api/v1/folders`)).json()).folders.length, 0);
    assert.equal((await (await fetch(`${base}/api/v1/folders/sync`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).json()).synced, true);
    assert.equal((await (await fetch(`${base}/api/v1/folders`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Media" }) })).json()).id, "folder-1");
    assert.equal((await (await fetch(`${base}/api/v1/folders/folder-1`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Renamed" }) })).json()).name, "Renamed");
    assert.equal((await (await fetch(`${base}/api/v1/files/api-1/move`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ folderId: "folder-1" }) })).json()).folderId, "folder-1");
    assert.equal((await (await fetch(`${base}/api/v1/folders/folder-1`, { method: "DELETE" })).json()).deleted, true);
    const createdUpload = await fetch(`${base}/api/v1/uploads`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "sample.txt", size: 4 }) });
    assert.equal((await createdUpload.json()).phase, "created");
    assert.equal((await (await fetch(`${base}/api/v1/uploads/upload-1/content`, { method: "PUT", body: "data" })).json()).received, 4);
    assert.equal((await (await fetch(`${base}/api/v1/uploads/upload-1`)).json()).phase, "complete");
  } finally {
    await new Promise(resolve => server.close(resolve));
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
