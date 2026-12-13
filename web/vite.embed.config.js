import { defineConfig } from "vite";

// One ES module with the map, the lineage view and their dependencies (sigma,
// graphology) bundled, for hosts that embed them. Relate's WASM is not included:
// embedded views read precomputed relationships (see src/embed.js).
export default defineConfig({
  publicDir: false,
  build: {
    outDir: "dist-embed",
    emptyOutDir: false, // atlas export-embed writes the data file here too
    lib: { entry: "src/embed.js", formats: ["es"], fileName: () => "atlas-embed.js" },
    minify: true,
  },
});
