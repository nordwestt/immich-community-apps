import { Hono } from "hono";
import fs from "node:fs";
import path from "node:path";
import { HttpError, ICA_VERSION, HOST_API_VERSION, type Services } from "./services.ts";
import { createSession, destroySession, loginWithImmich, processPendingRevocations, requireSession, type AuthEnv } from "./auth.ts";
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
    try {
      immich = { reachable: true, version: versionString(await svc.immich.version()) };
    } catch (e) {
      immich = { reachable: false, error: (e as Error).message };
    }
    return c.json({
      ica: { version: ICA_VERSION, hostApi: HOST_API_VERSION, devMode: svc.config.devMode },
      immich: { ...immich, publicUrl: svc.config.immichPublicUrl },
    });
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

  mountAppRoutes(app as unknown as Hono<AuthEnv>, svc);

  app.all("/api/*", () => {
    throw new HttpError(404, "not_found", "No such endpoint");
  });

  serveShell(app as unknown as Hono<AuthEnv>, svc);
  return root;
}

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
