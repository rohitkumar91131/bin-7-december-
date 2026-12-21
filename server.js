import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "./server/app.js";
import { openDataStore } from "./server/data-store.js";
import { TelegramAuthService } from "./server/telegram-auth.js";
import { TelegramGalleryService } from "./server/telegram-gallery.js";
import { TelegramUploadService } from "./server/telegram-upload.js";
import { TelegramLikesService } from "./server/telegram-likes.js";
import { TelegramWorkService } from "./server/telegram-work.js";
import { TelegramFolderService } from "./server/telegram-folders.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 1990);
const host = process.env.HOST || "127.0.0.1";

export async function startServer(options = {}) {
  const store = options.store || openDataStore(options.paths);
  const auth = options.auth || new TelegramAuthService({ sessionFile: path.join(store.dataDir, "telegram-session.json") });
  const gallery = options.gallery || new TelegramGalleryService({ auth, store });
  const upload = options.upload || new TelegramUploadService({ auth, gallery, store });
  const likes = options.likes || new TelegramLikesService({ auth, store });
  const work = options.work || new TelegramWorkService({ auth, store });
  const folders = options.folders || new TelegramFolderService({ auth, store });
  const app = createApp({ store, auth, gallery, upload, likes, work, folders, distDir: options.distDir || path.join(here, "dist") });
  const server = app.listen(options.port ?? port, options.host ?? host, () => {
    console.log(`Mr. bean is ready at http://${options.host ?? host}:${options.port ?? port}`);
  });
  if (!options.auth) auth.initialize().catch(error => console.warn("Telegram session restore failed:", error.message));
  const close = () => new Promise((resolve, reject) => server.close(error => {
    try { store.close(); } catch {}
    if (error) reject(error); else resolve();
  }));
  return { app, server, store, close };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await startServer();
