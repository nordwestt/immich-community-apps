import { defineConfig } from "vite";

export default defineConfig({
  base: "./", // served from /app-frame/<id>@<version>/ by the host
  build: {
    outDir: "dist",
    target: "es2022",
    modulePreload: { polyfill: false }, // the sandbox blocks fetch(), which the polyfill uses
  },
  server: { port: 5173, cors: true }, // dev mode: ICA reads ica-app.json and embeds this server
});
