import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));

// The bundled app and the update endpoint must identify the same build.
const frontendVersion = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
const release = JSON.stringify({ version: frontendVersion });

export default defineConfig({
  plugins: [{
    name: "frontend-release",
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "frontend-release.json", source: release });
    },
    configureServer(server) {
      server.middlewares.use("/frontend-release.json", (_req, res) => {
        res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(release);
      });
    },
  }],
  define: {
    __FRONTEND_VERSION__: JSON.stringify(frontendVersion),
    __UPLOADER_RELEASE__: readFileSync(resolve(root, "public/uploader-release.json"), "utf8"),
  },
  build: {
    rollupOptions: {
      input: {
        main: resolve(root, "index.html"),
        uploader: resolve(root, "download-uploader.html"),
        sw: resolve(root, "src/sw.js"),
      },
      output: {
        entryFileNames: (chunk) => chunk.name === "sw" ? "sw.js" : "assets/[name]-[hash].js",
        chunkFileNames: "assets/[name]-[hash].js",
      },
    },
  },
});
