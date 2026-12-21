import express from "express";
import ejs from "ejs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createReadStream } from "node:fs";
import { pipeline } from "node:stream/promises";

const moduleDir = path.dirname(fileURLToPath(import.meta.url));

function sendAuthResult(res, action) {
  return Promise.resolve().then(action).then(value => res.json(value)).catch(error => {
    const status = error instanceof TypeError || error.code === "PASSWORD_REQUIRED" ? 400 : 502;
    res.status(status).json({ error: error.message, code: error.code || "TELEGRAM_AUTH_ERROR" });
  });
}

export function createApp({ store, auth, gallery, upload, likes, work, folders, distDir, appName = "Mr. bean" }) {
  const app = express();
  app.disable("x-powered-by");
  app.locals.store = store;
  app.use(express.json({ limit: "1mb" }));
  app.use(express.static(distDir, { index: false, setHeaders(res, file) {
    if (file.endsWith(".html")) res.setHeader("Cache-Control", "no-cache");
  } }));

  app.get("/health", (_req, res) => res.json({ ok: true, app: appName, database: "ready" }));
  app.get("/api/v1/health", (_req, res) => res.json({ ok: true, app: appName, database: "ready", files: store.countFiles() }));
  app.get("/api/v1/auth/status", (_req, res) => res.json(auth?.status() || { phase: "unavailable", connected: false }));
  app.post("/api/v1/auth/code", (req, res) => sendAuthResult(res, () => auth ? auth.sendCode(req.body || {}) : Promise.reject(Object.assign(new Error("Telegram auth service is unavailable"), { status: 503 }))));
  app.post("/api/v1/auth/verify", (req, res) => sendAuthResult(res, () => auth ? auth.verifyCode(req.body?.code) : Promise.reject(new Error("Telegram auth service is unavailable"))));
  app.post("/api/v1/auth/password", (req, res) => sendAuthResult(res, () => auth ? auth.submitPassword(req.body?.password) : Promise.reject(new Error("Telegram auth service is unavailable"))));
  app.delete("/api/v1/auth/session", (req, res) => sendAuthResult(res, () => auth ? auth.logout() : Promise.reject(new Error("Telegram auth service is unavailable"))));
  app.get("/api/v1/chats", (req, res) => sendAuthResult(res, () => gallery ? gallery.dialogs() : Promise.reject(new Error("Telegram gallery service is unavailable"))));
  app.get("/api/v1/chats/selection", (_req, res) => res.json(gallery?.selection() || null));
  app.put("/api/v1/chats/selection", (req, res) => sendAuthResult(res, () => gallery ? gallery.setSelection(req.body || {}) : Promise.reject(new Error("Telegram gallery service is unavailable"))));
  app.get("/api/v1/sync", (_req, res) => res.json(gallery?.syncStatus() || { phase: "unavailable" }));
  app.post("/api/v1/sync", (req, res) => sendAuthResult(res, () => gallery ? gallery.startSync(req.body?.mode || "latest") : Promise.reject(new Error("Telegram gallery service is unavailable"))));
  app.get("/api/v1/likes", (_req, res) => res.json({ items: likes?.list() || [] }));
  app.post("/api/v1/likes/sync", (req, res) => sendAuthResult(res, () => likes ? likes.sync() : Promise.reject(new Error("Telegram Likes service is unavailable"))));
  app.post("/api/v1/files/:fileId/like", (req, res) => sendAuthResult(res, () => likes ? likes.setLike(req.params.fileId, req.body?.liked) : Promise.reject(new Error("Telegram Likes service is unavailable"))));
  app.get("/api/v1/work", (req, res) => res.json(work?.list(req.query) || { items: [], categories: [] }));
  app.post("/api/v1/work/sync", (req, res) => sendAuthResult(res, () => work ? work.sync() : Promise.reject(new Error("Telegram Work service is unavailable"))));
  app.post("/api/v1/work/tasks", (req, res) => sendAuthResult(res, () => work ? work.save(req.body || {}) : Promise.reject(new Error("Telegram Work service is unavailable"))));
  app.delete("/api/v1/work/tasks/:taskId", (req, res) => sendAuthResult(res, () => work ? work.remove(req.params.taskId) : Promise.reject(new Error("Telegram Work service is unavailable"))));
  app.get("/api/v1/folders", (_req, res) => res.json(folders?.get() || { folders: [], assignments: {} }));
  app.post("/api/v1/folders/sync", (req, res) => sendAuthResult(res, () => folders ? folders.sync() : Promise.reject(new Error("Telegram folders service is unavailable"))));
  app.post("/api/v1/folders", (req, res) => sendAuthResult(res, () => folders ? folders.create(req.body || {}) : Promise.reject(new Error("Telegram folders service is unavailable"))));
  app.patch("/api/v1/folders/:folderId", (req, res) => sendAuthResult(res, () => folders ? folders.rename(req.params.folderId, req.body?.name) : Promise.reject(new Error("Telegram folders service is unavailable"))));
  app.delete("/api/v1/folders/:folderId", (req, res) => sendAuthResult(res, () => folders ? folders.remove(req.params.folderId) : Promise.reject(new Error("Telegram folders service is unavailable"))));
  app.post("/api/v1/files/:fileId/move", (req, res) => sendAuthResult(res, () => folders ? folders.move(req.params.fileId, req.body || {}) : Promise.reject(new Error("Telegram folders service is unavailable"))));
  app.post("/api/v1/uploads", (req, res) => sendAuthResult(res, () => upload ? upload.createJob(req.body || {}) : Promise.reject(new Error("Telegram upload service is unavailable"))));
  app.get("/api/v1/uploads/:uploadId", (req, res) => {
    const job = upload?.status(req.params.uploadId);
    if (!job) return res.status(404).json({ error: "Upload job not found" });
    res.json(job);
  });
  app.put("/api/v1/uploads/:uploadId/content", async (req, res) => {
    try {
      if (!upload) return res.status(503).json({ error: "Telegram upload service is unavailable" });
      res.json(await upload.receiveAndUpload(req.params.uploadId, req));
    } catch (error) { res.status(error.status || 502).json({ error: error.message }); }
  });
  app.get("/api/v1/files", (req, res) => {
    try { res.json(store.listFiles(req.query)); }
    catch (error) { res.status(400).json({ error: error.message }); }
  });
  app.get("/api/v1/files/:fileId", (req, res) => {
    const file = store.getFile(req.params.fileId);
    if (!file) return res.status(404).json({ error: "File not found" });
    res.json(file);
  });
  app.post("/api/v1/files/:fileId/actions", (req, res) => sendAuthResult(res, () => gallery ? gallery.performAction(req.params.fileId, req.body?.type, req.body || {}) : Promise.reject(new Error("Telegram gallery service is unavailable"))));
  app.get("/api/v1/files/:fileId/:asset", async (req, res, next) => {
    try {
      if (!gallery || !["original", "thumbnail"].includes(req.params.asset)) return res.status(404).json({ error: "Asset not found" });
      const asset = await gallery.downloadAsset(req.params.fileId, req.params.asset);
      res.type(asset.mime);
      res.setHeader("Content-Length", String(asset.size));
      res.setHeader("Cache-Control", "private, max-age=3600");
      if (req.params.asset === "original" && req.query.download === "1") res.attachment(asset.name);
      await pipeline(createReadStream(asset.path), res);
    } catch (error) {
      if (res.headersSent) return res.destroy(error);
      res.status(error.status || 502).json({ error: error.message });
    }
  });

  app.get("/", async (_req, res, next) => {
    try {
      const template = await readFile(path.join(moduleDir, "..", "views", "app.ejs"), "utf8");
      const markup = await readFile(path.join(distDir, "index.html"), "utf8");
      res.type("html").send(ejs.render(template, { markup }));
    } catch (error) { next(error); }
  });
  app.get("/legacy", (_req, res) => res.sendFile(path.join(distDir, "index.html")));

  app.use((error, _req, res, _next) => {
    console.error("Request failed:", error.message);
    res.status(500).json({ error: "Internal server error" });
  });
  return app;
}
