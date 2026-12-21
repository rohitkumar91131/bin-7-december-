import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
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
  const gallery = {
    dialogs: async () => [{ id: "json", title: "JSON" }],
    selection: () => ({ bin: "bin", json: "json" }),
    setSelection: async body => ({ bin: body.binId, json: body.jsonId }),
    syncStatus: () => ({ phase: "idle" }),
    startSync: async mode => ({ phase: "queued", mode }),
  };
  const app = createApp({ store, auth, gallery, distDir: path.resolve("dist") });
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
  } finally {
    await new Promise(resolve => server.close(resolve));
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
