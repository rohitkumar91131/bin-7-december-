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
  const app = createApp({ store, distDir: path.resolve("dist") });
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
    assert.match(await html.text(), /<html/);
    assert.equal((await fetch(`${base}/health`)).status, 200);
  } finally {
    await new Promise(resolve => server.close(resolve));
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
