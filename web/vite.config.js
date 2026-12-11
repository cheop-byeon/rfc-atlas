import { defineConfig } from "vite";

export default defineConfig({
  // Relative base so the built site works from any path (GitHub Pages, a subfolder, a file server).
  base: "./",
  worker: { format: "es" },
  // Keep the WASM package out of pre-bundling so its relate_bg.wasm URL resolves.
  optimizeDeps: { exclude: ["@relate/relate-wasm"] },
});
