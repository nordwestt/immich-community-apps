import { Hono } from "hono";
import fs from "node:fs";
import path from "node:path";
import { HttpError, ICA_VERSION, HOST_API_VERSION, type Services } from "./services.ts";
import { immichUrlSource, setImmichUrl } from "./immich-url.ts";
import { createSession, destroySession, immichAuthOf, loginWithImmich, processPendingRevocations, requireSession, type AuthEnv } from "./auth.ts";
import { versionString } from "./immich.ts";
import { mountAppRoutes } from "./apps/routes.ts";
import { mimeOf } from "./mime.ts";

export function createApp(svc: Services): Hono<AuthEnv> {
  const root = new Hono<AuthEnv>();
  const app = svc.config.basePath ? root.basePath(svc.config.basePath) : root;

  root.onError((err, c) => {
    if (err instanceof HttpError) {
      return c.json({ error: { code: err.code, message: err.message, details: err.details } }, err.status as 400);
    }
    svc.log.error(`${c.req.method} ${c.req.path} failed`, err);
    return c.json({ error: { code: "internal", message: "Internal error" } }, 500);
  });

  // Baseline security headers for everything the shell serves. App frames override CSP.
  root.use("*", async (c, next) => {
    await next();
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "no-referrer");
    if (!c.res.headers.has("Content-Security-Policy")) {
      c.header("X-Frame-Options", "DENY");
      c.header(
        "Content-Security-Policy",
        "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; " +
          // Dev mode: the shell embeds app dev servers and reads their ica-app.json.
          (svc.config.devMode ? "frame-src 'self' http: https:; connect-src 'self' http: https:; " : "frame-src 'self'; ") +
          "frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
      );
    }
  });

  app.get("/api/health", (c) => c.json({ ok: true }));

  app.get("/api/status", async (c) => {
    let immich: { reachable: boolean; version?: string; error?: string };
    const urlSource = immichUrlSource(svc);
    if (!urlSource) immich = { reachable: false, error: "The Immich server URL has not been set up yet" };
    else try {
      immich = { reachable: true, version: versionString(await svc.immich.version()) };
    } catch (e) {
      immich = { reachable: false, error: (e as Error).message };
    }
    return c.json({
      ica: { version: ICA_VERSION, hostApi: HOST_API_VERSION, devMode: svc.config.devMode },
      immich: { ...immich, configured: !!urlSource, urlSource, publicUrl: svc.config.immichPublicUrl },
    });
  });

  // First run without IMMICH_URL: anyone who can open ICA may set the Immich URL, once. After that only an
  // Immich administrator can change it (below), and IMMICH_URL always takes precedence.
  app.post("/api/setup/immich-url", async (c) => {
    if (c.req.header("x-ica-request") !== "1") throw new HttpError(403, "csrf", "Missing X-ICA-Request header");
    const body = (await c.req.json().catch(() => ({}))) as { url?: unknown };
    return c.json(await setImmichUrl(svc, body.url, { firstRun: true }));
  });

  app.get("/api/settings/immich-url", requireSession(svc, { admin: true }), (c) =>
    c.json({ url: svc.immich.baseUrl, source: immichUrlSource(svc) }));

  // Changing the server signs everyone out: their Immich tokens belong to the old URL's server.
  app.put("/api/settings/immich-url", requireSession(svc, { admin: true }), async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { url?: unknown };
    const r = await setImmichUrl(svc, body.url);
    svc.db.prepare("DELETE FROM sessions").run();
    destroySession(svc, c, c.get("session"));
    return c.json({ ...r, signedOut: true });
  });

  app.post("/api/auth/login", async (c) => {
    if (c.req.header("x-ica-request") !== "1") throw new HttpError(403, "csrf", "Missing X-ICA-Request header");
    const body = (await c.req.json().catch(() => ({}))) as { email?: string; password?: string; apiKey?: string };
    const { user, authType, token } = await loginWithImmich(svc, body);
    const s = await createSession(svc, c, user, authType, token);
    void processPendingRevocations(svc, s);
    return c.json({ user: { id: user.id, name: user.name, email: user.email, isAdmin: user.isAdmin } });
  });

  app.post("/api/auth/logout", requireSession(svc), async (c) => {
    const s = c.get("session");
    destroySession(svc, c, s);
    if (s.authType === "password") await svc.immich.logout({ type: "bearer", token: s.immichToken });
    return c.json({ ok: true });
  });

  app.get("/api/auth/me", requireSession(svc), (c) => {
    const s = c.get("session");
    return c.json({ user: { id: s.userId, name: s.userName, email: s.email, isAdmin: s.isAdmin } });
  });

  // A few of the user's own photos for the Home page background, fetched with their own session.
  // Only photos on the main timeline: never archived, hidden or locked-folder ones.
  app.get("/api/home/photos", requireSession(svc), async (c) => {
    try {
      const items = await svc.immich.json<{ id: string }[]>(immichAuthOf(c.get("session")), "POST", "/search/random", {
        size: 9, type: "IMAGE", visibility: "timeline", withDeleted: false,
      });
      return c.json({ photos: (Array.isArray(items) ? items : []).map((a) => a.id).filter((id) => ASSET_ID.test(id)) });
    } catch {
      return c.json({ photos: [] }); // Purely decorative: an empty library or an Immich hiccup just means no photos.
    }
  });

  app.get("/api/home/photos/:assetId", requireSession(svc), async (c) => {
    const assetId = c.req.param("assetId");
    if (!ASSET_ID.test(assetId)) throw new HttpError(400, "bad_request", "Bad asset id");
    const res = await svc.immich.request(immichAuthOf(c.get("session")), "GET", `/assets/${assetId}/thumbnail`, {
      query: new URLSearchParams({ size: "preview" }), headers: { accept: "image/*" },
    });
    if (!res.ok) return c.body(null, res.status as 404);
    const type = res.headers.get("content-type") ?? "";
    if (!/^image\/(jpeg|webp|png|avif|svg\+xml)$/.test(type.split(";")[0]!.trim())) return c.body(null, 415);
    // Locked-down CSP in case the image is opened directly (an SVG could otherwise script the shell's origin).
    return new Response(res.body, {
      headers: { "content-type": type, "cache-control": "private, max-age=86400", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox" },
    });
  });

  // The signed-in user's Immich profile picture, for the dock's account button. 404 when they haven't set one.
  app.get("/api/auth/me/avatar", requireSession(svc), async (c) => {
    const s = c.get("session");
    const res = await svc.immich.request(immichAuthOf(s), "GET", `/users/${encodeURIComponent(s.userId)}/profile-image`, { headers: { accept: "image/*" } });
    if (!res.ok) return c.body(null, 404);
    const type = res.headers.get("content-type") ?? "";
    if (!/^image\/(jpeg|webp|png|avif)$/.test(type.split(";")[0]!.trim())) return c.body(null, 415);
    return new Response(res.body, {
      headers: { "content-type": type, "cache-control": "private, max-age=3600", "content-security-policy": "default-src 'none'; sandbox" },
    });
  });

  mountAppRoutes(app as unknown as Hono<AuthEnv>, svc);

  app.all("/api/*", () => {
    throw new HttpError(404, "not_found", "No such endpoint");
  });

  serveShell(app as unknown as Hono<AuthEnv>, svc);
  return root;
}

const ASSET_ID = /^[0-9a-f-]{36}$/i;

/** Serve the built Svelte shell; unknown paths fall back to index.html (SPA). */
function serveShell(app: Hono<AuthEnv>, svc: Services): void {
  const dir = svc.config.webDir;
  app.get("*", async (c) => {
    const rel = decodeURIComponent(new URL(c.req.url).pathname).slice(svc.config.basePath.length) || "/";
    const file = path.normalize(path.join(dir, rel));
    if (file.startsWith(dir + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) {
      const immutable = rel.startsWith("/assets/");
      return new Response(fs.createReadStream(file) as unknown as ReadableStream, {
        headers: {
          "content-type": mimeOf(file) ?? "application/octet-stream",
          "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
        },
      });
    }
    const index = path.join(dir, "index.html");
    if (!fs.existsSync(index)) return c.text("ICA web UI not built. Run `pnpm --filter @ica/web build`.", 503);
    let html = fs.readFileSync(index, "utf8");
    html = html.replace("<head>", `<head><base href="${svc.config.basePath}/">`);
    return c.html(html, 200, { "cache-control": "no-cache" });
  });
}
