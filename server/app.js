import express from "express";
import ejs from "ejs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const moduleDir = path.dirname(fileURLToPath(import.meta.url));

export function createApp({ store, distDir, appName = "Mr. bean" }) {
  const app = express();
  app.disable("x-powered-by");
  app.locals.store = store;
  app.use(express.json({ limit: "1mb" }));
  app.use(express.static(distDir, { index: false, setHeaders(res, file) {
    if (file.endsWith(".html")) res.setHeader("Cache-Control", "no-cache");
  } }));

  app.get("/health", (_req, res) => res.json({ ok: true, app: appName, database: "ready" }));
  app.get("/api/v1/health", (_req, res) => res.json({ ok: true, app: appName, database: "ready", files: store.countFiles() }));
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
      const [template, appHtml] = await Promise.all([
        readFile(path.join(moduleDir, "..", "views", "app.ejs"), "utf8"),
        readFile(path.join(distDir, "index.html"), "utf8"),
      ]);
      res.type("html").send(ejs.render(template, { appHtml }));
    } catch (error) { next(error); }
  });

  app.use((error, _req, res, _next) => {
    console.error("Request failed:", error.message);
    res.status(500).json({ error: "Internal server error" });
  });
  return app;
}
