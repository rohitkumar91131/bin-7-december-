import express from "express";
import ejs from "ejs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const moduleDir = path.dirname(fileURLToPath(import.meta.url));

function sendAuthResult(res, action) {
  return Promise.resolve().then(action).then(value => res.json(value)).catch(error => {
    const status = error instanceof TypeError || error.code === "PASSWORD_REQUIRED" ? 400 : 502;
    res.status(status).json({ error: error.message, code: error.code || "TELEGRAM_AUTH_ERROR" });
  });
}

export function createApp({ store, auth, gallery, distDir, appName = "Mr. bean" }) {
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
  app.get("/api/v1/files", (req, res) => {
    try { res.json(store.listFiles(req.query)); }
    catch (error) { res.status(400).json({ error: error.message }); }
  });
  app.get("/api/v1/files/:fileId", (req, res) => {
    const file = store.getFile(req.params.fileId);
    if (!file) return res.status(404).json({ error: "File not found" });
    res.json(file);
  });

  app.get("/", async (_req, res, next) => {
    try {
      const template = await readFile(path.join(moduleDir, "..", "views", "app.ejs"), "utf8");
      res.type("html").send(ejs.render(template, {}));
    } catch (error) { next(error); }
  });
  app.get("/legacy", (_req, res) => res.sendFile(path.join(distDir, "index.html")));

  app.use((error, _req, res, _next) => {
    console.error("Request failed:", error.message);
    res.status(500).json({ error: "Internal server error" });
  });
  return app;
}
