import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  define: { __UPLOADER_RELEASE__: readFileSync(resolve(root, "public/uploader-release.json"), "utf8") },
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
