import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vite";

// Front end only. `npm run dev` builds this into dist/ and serves it through wrangler dev.
// For hot reload, run `wrangler dev` and `npm run dev:web` side by side: Vite proxies the API.
export default defineConfig({
  plugins: [svelte()],
  // The TV mascot chunk (Three.js) is about 570 kB; it loads only on the TV, and only when the mascot is on.
  build: { outDir: "dist", emptyOutDir: true, chunkSizeWarningLimit: 650 },
  server: {
    proxy: {
      "/api": "http://localhost:8787",
      "/ws": { target: "ws://localhost:8787", ws: true },
    },
  },
});
