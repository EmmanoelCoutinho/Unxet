import { defineConfig } from "vite";

// Gera dist/_worker.js ao lado do site já pronto.
export default defineConfig({
  publicDir: false,
  build: {
    outDir: "dist",
    emptyOutDir: false,
    target: "es2022",
    lib: {
      entry: "cloudflare/develop-gate/src/gate.ts",
      formats: ["es"],
      fileName: () => "_worker.js",
    },
  },
});
