import express from "express";
import ejs from "ejs";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 1990);
const host = process.env.HOST || "127.0.0.1";
const app = express();
const template = await readFile(path.join(here, "views", "app.ejs"), "utf8");
const dist = path.join(here, "dist");

app.disable("x-powered-by");
app.use(express.static(dist, { index: false, setHeaders(res, file) {
  if (file.endsWith(".html")) res.setHeader("Cache-Control", "no-cache");
} }));
app.get("/", async (_req, res, next) => {
  try {
    const appHtml = await readFile(path.join(dist, "index.html"), "utf8");
    res.type("html").send(ejs.render(template, { appHtml }));
  } catch (error) { next(error); }
});
app.get("/health", (_req, res) => res.json({ ok: true, app: "Mr. bean", port }));
app.listen(port, host, () => console.log(`Mr. bean is ready at http://${host}:${port}`));
