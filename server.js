import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "./server/app.js";
import { openDataStore } from "./server/data-store.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 1990);
const host = process.env.HOST || "127.0.0.1";

export function startServer(options = {}) {
  const store = options.store || openDataStore(options.paths);
  const app = createApp({ store, distDir: options.distDir || path.join(here, "dist") });
  const server = app.listen(options.port ?? port, options.host ?? host, () => {
    console.log(`Mr. bean is ready at http://${options.host ?? host}:${options.port ?? port}`);
  });
  const close = () => new Promise((resolve, reject) => server.close(error => {
    try { store.close(); } catch {}
    if (error) reject(error); else resolve();
  }));
  return { app, server, store, close };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) startServer();
