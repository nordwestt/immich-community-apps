import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";

const api = process.env.ICA_DEV_API ?? "http://localhost:2284";
export default defineConfig({
  plugins: [
    svelte(),
    {
      // In production the ICA server injects <base href> (it knows ICA_BASE_PATH). Do the same in dev,
      // otherwise loading e.g. /login directly makes the UI resolve API calls relative to /login/.
      name: "ica-dev-base",
      apply: "serve",
      transformIndexHtml: (html) => html.replace("<head>", '<head><base href="/">'),
    },
  ],
  base: "./",
  build: { outDir: "dist", emptyOutDir: true, target: "es2022" },
  server: {
    port: 5180,
    proxy: { "/api": api, "/app-frame": api, "/app-media": api },
  },
});
