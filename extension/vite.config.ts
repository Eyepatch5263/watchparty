import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const extensionDir = fileURLToPath(new URL(".", import.meta.url));

function manifestPlugin(): Plugin {
  return {
    name: "watchparty-manifest",
    closeBundle() {
      const out = resolve(extensionDir, "dist");
      mkdirSync(out, { recursive: true });
      const manifest = JSON.parse(readFileSync(resolve(extensionDir, "manifest.json"), "utf8"));
      const api = process.env.VITE_API_BASE_URL;
      if (api) {
        const origin = new URL(api).origin;
        manifest.host_permissions = Array.from(new Set([...(manifest.host_permissions ?? []), `${origin}/*`]));
      }
      writeFileSync(resolve(out, "manifest.json"), JSON.stringify(manifest, null, 2));
    },
  };
}

export default defineConfig({
  root: extensionDir,
  plugins: [react(), manifestPlugin()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: true,
    rollupOptions: {
      input: {
        background: resolve(extensionDir, "src/background/index.ts"),
        "youtube-bridge": resolve(extensionDir, "src/content/youtube-bridge.ts"),
        popup: resolve(extensionDir, "popup.html"),
      },
      output: {
        entryFileNames: "[name].js",
        chunkFileNames: "chunks/[name]-[hash].js",
        assetFileNames: "assets/[name]-[hash][extname]",
      },
    },
  },
  define: {
    __WATCHPARTY_API_BASE__: JSON.stringify(process.env.VITE_API_BASE_URL ?? "https://watchparty-api-952112171794.asia-south1.run.app"),
    __WATCHPARTY_WEB_BASE__: JSON.stringify(process.env.VITE_WEB_BASE_URL ?? "http://localhost:3000"),
  },
});
