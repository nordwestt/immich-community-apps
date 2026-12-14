import { defineConfig } from "vite";

export default defineConfig({
  // Relative URLs: the bundle is served from /app-frame/<id>@<version>/ by the host.
  base: "./",
  build: {
    outDir: "dist",
    target: "es2022",
    // The app sandbox forbids fetch(); the modulepreload polyfill would try to use it.
    modulePreload: { polyfill: false },
  },
  // Dev mode: the ICA shell embeds this server in a sandboxed (origin "null") iframe and reads ica-app.json.
  server: { port: 5173, cors: true },
});
