import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";

const api = process.env.ICA_DEV_API ?? "http://localhost:2284";
export default defineConfig({
  plugins: [svelte()],
  base: "./",
  build: { outDir: "dist", emptyOutDir: true, target: "es2022" },
  server: {
    port: 5180,
    proxy: { "/api": api, "/app-frame": api, "/app-media": api },
  },
});
