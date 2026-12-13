import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const extensionDir = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  root: extensionDir,
  plugins: [react()],
  build: {
    outDir: "dist",
    emptyOutDir: false,
    sourcemap: true,
    rollupOptions: {
      input: resolve(extensionDir, "src/content/index.tsx"),
      output: {
        format: "iife",
        entryFileNames: "content.js",
        inlineDynamicImports: true,
      },
    },
  },
  define: {
    __WATCHPARTY_API_BASE__: JSON.stringify(process.env.VITE_API_BASE_URL ?? "https://watchparty-api-952112171794.asia-south1.run.app"),
    __WATCHPARTY_WEB_BASE__: JSON.stringify(process.env.VITE_WEB_BASE_URL ?? "http://localhost:3000"),
  },
});
