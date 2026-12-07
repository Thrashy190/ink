import { writeFileSync } from "node:fs";
import { join } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

/** A build empties dist/, and `go:embed` needs dist/ to exist even before the first build: put .gitkeep back. */
function keepDist(): Plugin {
  return {
    name: "ink-keep-dist",
    apply: "build",
    closeBundle() {
      writeFileSync(join(import.meta.dirname, "dist", ".gitkeep"), "");
    },
  };
}

export default defineConfig({
  plugins: [tailwindcss(), react(), keepDist()],
  build: { outDir: "dist", emptyOutDir: true, chunkSizeWarningLimit: 1500 },
  // `npm run dev` serves the UI with hot reload; the data still comes from a running ink (`make run`)
  // ws: the live connection to a vault (/api/vaults/:id/live) is a WebSocket
  server: { port: 5173, proxy: { "/api": { target: "http://127.0.0.1:8080", ws: true }, "/auth": "http://127.0.0.1:8080" } },
  test: { environment: "node", include: ["src/**/*.test.ts"] },
});
