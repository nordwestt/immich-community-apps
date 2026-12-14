import fs from "node:fs";
import path from "node:path";
import type { Context } from "hono";
import { mimeOf } from "../mime.ts";
import type { Services } from "../services.ts";
import { appDir, getApp } from "./store.ts";
import type { AppManifest } from "@immich-community-apps/manifest";

/**
 * CSP for every file served from an app bundle. `sandbox` (header-only directive) forces an opaque
 * origin even if the URL is opened directly in a tab; `connect-src 'none'` removes direct network access.
 * See docs/research/sandbox.md.
 */
export function appCsp(m: AppManifest): string {
  const net = m.permissions.network.join(" ");
  const extra = net ? ` ${net}` : "";
  return [
    "sandbox allow-scripts allow-forms",
    "default-src 'none'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' blob: data:${extra}`,
    "font-src 'self' data:",
    `media-src 'self' blob:${extra}`,
    `connect-src ${net || "'none'"}`,
    "worker-src 'self' blob:",
    "frame-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    "webrtc 'block'",
  ].join("; ");
}

export function frameUrl(svc: Services, id: string, version: string, entry: string): string {
  return `${svc.config.basePath}/app-frame/${id}@${version}/${entry}`;
}

/** GET /app-frame/:id@:version/* */
export function serveFrameFile(svc: Services, c: Context): Response {
  const url = new URL(c.req.url);
  const rest = decodeURIComponent(url.pathname.slice(svc.config.basePath.length + "/app-frame/".length));
  const slash = rest.indexOf("/");
  const [id, version] = (slash < 0 ? rest : rest.slice(0, slash)).split("@");
  const rel = slash < 0 ? "" : rest.slice(slash + 1);
  const app = id ? getApp(svc, id) : null;
  if (!app || !app.enabled || !version || (version !== app.version && version !== app.previousVersion) || app.source === "dev") {
    return new Response("Not found", { status: 404 });
  }
  const base = appDir(svc, app.id, version);
  const file = path.normalize(path.join(base, rel || app.manifest.entry));
  const type = mimeOf(file);
  if (!file.startsWith(base + path.sep) || !type || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    return new Response("Not found", { status: 404, headers: { "content-security-policy": appCsp(app.manifest) } });
  }
  return new Response(fs.createReadStream(file) as unknown as ReadableStream, {
    headers: {
      "content-type": type,
      "content-security-policy": appCsp(app.manifest),
      "access-control-allow-origin": "*",
      "cross-origin-resource-policy": "cross-origin",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "cache-control": type.startsWith("text/html") ? "no-cache" : "public, max-age=31536000, immutable",
    },
  });
}
