import type { Context, Hono } from "hono";
import semver from "semver";
import { requireSession, type AuthEnv, type Session } from "../auth.ts";
import { HttpError, ICA_VERSION, HOST_API_VERSION, type Services } from "../services.ts";
import { checkCompatibility, validateManifest } from "@immich-community-apps/manifest";
import { describePermission, isDeniedPath } from "@immich-community-apps/manifest";
import { deleteAppRow, getApp, listApps, patchApp, removeAppFiles, upsertApp, type AppRecord } from "./store.ts";
import { getGrant, grantApp, needsConsent, revokeAllGrants, revokeGrant } from "./grants.ts";
import {
  deleteAllAppData, readSettings, storageClear, storageDelete, storageGet, storageKeys, storageSet, storageUsage, userScope, writeSettings,
} from "./storage.ts";
import { frameUrl, serveFrameFile } from "./frame.ts";
import { commitStaged, describeStaged, discardStaged, listReleases, parseRepo, rollback, stageBundle, stageFromGithub } from "./installer.ts";
import { checkForUpdate, getImmichVersion } from "./updates.ts";
import { blockFor, getRegistry, isRecommended, type Registry } from "./registry.ts";

const MAX_PROXY_BODY = 1024 * 1024;
const MEDIA_WINDOW = 12 * 3_600_000;

type C = Context<AuthEnv>;

async function registryOrNull(svc: Services): Promise<Registry | null> {
  try {
    return await getRegistry(svc);
  } catch {
    return null;
  }
}

function summary(svc: Services, a: AppRecord, s: Session, immichVersion: string | null, reg: Registry | null) {
  const compat = checkCompatibility(a.manifest, immichVersion, HOST_API_VERSION);
  const grant = getGrant(svc, a.id, s.userId);
  const block = blockFor(reg, a.repo);
  return {
    id: a.id,
    name: a.manifest.name,
    description: a.manifest.description ?? null,
    author: a.manifest.author ?? null,
    version: a.version,
    source: a.source,
    repo: a.repo,
    homepage: a.manifest.homepage ?? a.manifest.repository ?? (a.repo ? `https://github.com/${a.repo}` : null),
    iconUrl: a.manifest.icon && a.source !== "dev" ? frameUrl(svc, a.id, a.version, a.manifest.icon) : null,
    navigation: a.manifest.navigation,
    settings: a.manifest.settings,
    enabled: a.enabled,
    compatible: compat.compatible,
    compatibilityReasons: compat.reasons,
    needsConsent: needsConsent(a, grant),
    granted: !!grant,
    permissions: a.manifest.permissions.immich.map(describePermission),
    network: a.manifest.permissions.network,
    recommended: isRecommended(reg, a.repo),
    blocked: block,
    ...(s.isAdmin
      ? {
          updateAvailable: a.availableVersion,
          previousVersion: a.previousVersion,
          lastCheckedAt: a.lastCheckedAt,
          lastError: a.lastError,
          sha256: a.sha256,
          devUrl: a.devUrl,
          installedAt: a.installedAt,
          updatedAt: a.updatedAt,
        }
      : {}),
  };
}

function mustGetApp(svc: Services, id: string, s: Session): AppRecord {
  const a = getApp(svc, id);
  if (!a || (!a.enabled && !s.isAdmin)) throw new HttpError(404, "app_not_found", `App "${id}" is not installed`);
  return a;
}

/** App must be enabled and the user must have granted its current permissions. */
function usableApp(svc: Services, id: string, s: Session) {
  const app = getApp(svc, id);
  if (!app) throw new HttpError(404, "app_not_found", `App "${id}" is not installed`);
  if (!app.enabled) throw new HttpError(403, "app_disabled", `App "${id}" is disabled`);
  const grant = getGrant(svc, id, s.userId);
  if (!grant || needsConsent(app, grant)) throw new HttpError(403, "consent_required", "You need to approve this app's permissions first");
  return { app, grant };
}

function mediaToken(svc: Services, appId: string, userId: string): string {
  const e = Math.floor(Date.now() / MEDIA_WINDOW) * MEDIA_WINDOW + 2 * MEDIA_WINDOW;
  return svc.crypto.sign({ a: appId, u: userId, e });
}

async function readJson<T>(c: C): Promise<T> {
  try {
    return (await c.req.json()) as T;
  } catch {
    throw new HttpError(400, "bad_request", "Expected a JSON body");
  }
}

export function mountAppRoutes(app: Hono<AuthEnv>, svc: Services): void {
  const user = requireSession(svc);
  const admin = requireSession(svc, { admin: true });

  // ---------- app frames and media (no session cookie: requests come from opaque origins) ----------
  app.get("/app-frame/*", (c) => serveFrameFile(svc, c));

  app.get("/app-media/:token/assets/:assetId/thumbnail", async (c) => {
    const p = svc.crypto.verify<{ a: string; u: string; e: number }>(c.req.param("token"));
    if (!p || p.e < Date.now()) return c.text("Expired", 401);
    const a = getApp(svc, p.a);
    const g = getGrant(svc, p.a, p.u);
    if (!a || !a.enabled || !g?.apiKey) return c.text("Forbidden", 403);
    const assetId = c.req.param("assetId");
    if (!/^[0-9a-f-]{36}$/i.test(assetId)) return c.text("Bad asset id", 400);
    const size = c.req.query("size");
    const q = new URLSearchParams();
    if (size && ["thumbnail", "preview", "fullsize"].includes(size)) q.set("size", size);
    const res = await svc.immich.request({ type: "apikey", token: g.apiKey }, "GET", `/assets/${assetId}/thumbnail`, { query: q, headers: { accept: "image/*" } });
    if (!res.ok) return c.body(null, res.status as 404);
    return new Response(res.body, {
      headers: {
        "content-type": res.headers.get("content-type") ?? "application/octet-stream",
        "cache-control": "private, max-age=86400",
        "cross-origin-resource-policy": "cross-origin",
        "x-content-type-options": "nosniff",
      },
    });
  });

  // ---------- user-facing ----------
  app.get("/api/apps", user, async (c) => {
    const s = c.get("session");
    const [v, reg] = await Promise.all([getImmichVersion(svc), registryOrNull(svc)]);
    const apps = listApps(svc).filter((a) => a.enabled || s.isAdmin).map((a) => summary(svc, a, s, v, reg));
    return c.json({ apps, immichVersion: v });
  });

  app.get("/api/apps/:id", user, async (c) => {
    const s = c.get("session");
    const a = mustGetApp(svc, c.req.param("id"), s);
    return c.json(summary(svc, a, s, await getImmichVersion(svc), await registryOrNull(svc)));
  });

  app.post("/api/apps/:id/grant", user, async (c) => {
    const s = c.get("session");
    const a = mustGetApp(svc, c.req.param("id"), s);
    if (!a.enabled) throw new HttpError(403, "app_disabled", "App is disabled");
    await grantApp(svc, s, a);
    return c.json({ ok: true });
  });

  app.delete("/api/apps/:id/grant", user, async (c) => {
    const s = c.get("session");
    await revokeGrant(svc, c.req.param("id"), s.userId, s);
    return c.json({ ok: true });
  });

  app.post("/api/apps/:id/launch", user, async (c) => {
    const s = c.get("session");
    const { app: a } = usableApp(svc, c.req.param("id"), s);
    const immichVersion = await getImmichVersion(svc);
    const compat = checkCompatibility(a.manifest, immichVersion, HOST_API_VERSION);
    if (!compat.compatible && !s.isAdmin) throw new HttpError(409, "incompatible", compat.reasons.join("; "), compat.reasons);
    const token = mediaToken(svc, a.id, s.userId);
    return c.json({
      frameUrl: a.source === "dev" ? a.devUrl : frameUrl(svc, a.id, a.version, a.manifest.entry),
      dev: a.source === "dev",
      mediaBase: `${svc.config.basePath}/app-media/${token}`,
      context: {
        protocol: 1,
        app: { id: a.id, name: a.manifest.name, version: a.version },
        user: { id: s.userId, name: s.userName, email: s.email, isAdmin: s.isAdmin },
        host: { icaVersion: ICA_VERSION, hostApi: HOST_API_VERSION, immichVersion, immichPublicUrl: svc.config.immichPublicUrl },
        permissions: a.manifest.permissions,
        settings: readSettings(svc, a.manifest, s.userId),
      },
    });
  });

  app.post("/api/apps/:id/media-token", user, (c) => {
    const s = c.get("session");
    const { app: a } = usableApp(svc, c.req.param("id"), s);
    return c.json({ mediaBase: `${svc.config.basePath}/app-media/${mediaToken(svc, a.id, s.userId)}` });
  });

  // Immich proxy: the app's scoped key is the only credential used.
  app.all("/api/apps/:id/immich/*", user, async (c) => {
    const s = c.get("session");
    const { app: a, grant } = usableApp(svc, c.req.param("id"), s);
    const url = new URL(c.req.url);
    const prefix = `${svc.config.basePath}/api/apps/${a.id}/immich`;
    const rest = url.pathname.slice(prefix.length) || "/";
    if (!rest.startsWith("/") || /%2e|%2f|%5c|\/\.\.?(\/|$)/i.test(rest)) throw new HttpError(400, "bad_path", "Invalid Immich path");
    if (isDeniedPath(rest)) throw new HttpError(403, "forbidden_endpoint", `Apps may not call ${rest}`);
    if (!grant.apiKey) throw new HttpError(403, "permission_denied", "This app has no Immich permissions");
    const method = c.req.method;
    let rawBody: ArrayBuffer | undefined;
    if (!["GET", "HEAD", "DELETE"].includes(method) || c.req.header("content-length")) {
      rawBody = await c.req.arrayBuffer();
      if (rawBody.byteLength > MAX_PROXY_BODY) throw new HttpError(413, "body_too_large", "Request body too large");
      if (rawBody.byteLength === 0) rawBody = undefined;
    }
    let res: Response;
    try {
      res = await svc.immich.request({ type: "apikey", token: grant.apiKey }, method, rest, {
        query: url.searchParams,
        rawBody,
        headers: rawBody ? { "content-type": c.req.header("content-type") ?? "application/json" } : {},
      });
    } catch (e) {
      throw new HttpError(502, "immich_unreachable", `Could not reach Immich: ${(e as Error).message}`);
    }
    return new Response(res.body, {
      status: res.status,
      headers: { "content-type": res.headers.get("content-type") ?? "application/octet-stream", "x-ica-proxied": "1" },
    });
  });

  app.post("/api/apps/:id/storage", user, async (c) => {
    const s = c.get("session");
    const { app: a } = usableApp(svc, c.req.param("id"), s);
    const scope = userScope(s.userId);
    const b = await readJson<{ op: string; key?: string; value?: unknown; prefix?: string }>(c);
    switch (b.op) {
      case "get": return c.json({ value: storageGet(svc, a.id, scope, b.key as string) ?? null, exists: storageGet(svc, a.id, scope, b.key as string) !== undefined });
      case "set": storageSet(svc, a.id, scope, b.key as string, b.value); return c.json({ ok: true });
      case "delete": storageDelete(svc, a.id, scope, b.key as string); return c.json({ ok: true });
      case "keys": return c.json({ keys: storageKeys(svc, a.id, scope, typeof b.prefix === "string" ? b.prefix : "") });
      case "clear": storageClear(svc, a.id, scope); return c.json({ ok: true });
      case "usage": return c.json(storageUsage(svc, a.id, scope));
      default: throw new HttpError(400, "bad_request", `Unknown storage op "${b.op}"`);
    }
  });

  // Users can wipe their own data for an app (from the shell, even without consent).
  app.delete("/api/apps/:id/data", user, (c) => {
    const s = c.get("session");
    storageClear(svc, c.req.param("id"), userScope(s.userId));
    return c.json({ ok: true });
  });

  app.get("/api/apps/:id/settings", user, (c) => {
    const s = c.get("session");
    const a = mustGetApp(svc, c.req.param("id"), s);
    return c.json({ definitions: a.manifest.settings, values: readSettings(svc, a.manifest, s.userId) });
  });

  app.put("/api/apps/:id/settings", user, async (c) => {
    const s = c.get("session");
    const a = mustGetApp(svc, c.req.param("id"), s);
    const b = await readJson<{ scope?: "user" | "global"; values: Record<string, unknown> }>(c);
    if (b.scope === "global" && !s.isAdmin) throw new HttpError(403, "forbidden", "Only administrators can change global settings");
    writeSettings(svc, a.manifest, b.scope === "global" ? null : s.userId, b.values);
    return c.json({ values: readSettings(svc, a.manifest, s.userId) });
  });

  // ---------- registry ----------
  app.get("/api/registry", user, async (c) => {
    const [reg, immichVersion] = await Promise.all([getRegistry(svc, c.req.query("refresh") === "1"), getImmichVersion(svc)]);
    const installed = new Map(listApps(svc).map((a) => [a.repo?.toLowerCase(), a]));
    return c.json({
      source: reg.source,
      generatedAt: reg.generatedAt,
      immichVersion,
      apps: reg.apps.map((e) => ({
        ...e,
        installedVersion: installed.get(e.repo.toLowerCase())?.version ?? null,
        blocked: blockFor(reg, e.repo),
        // null when unknown: the registry has no range, or Immich is unreachable.
        compatible: e.immich && immichVersion && semver.validRange(e.immich) ? semver.satisfies(immichVersion, e.immich, { includePrerelease: true }) : null,
      })),
    });
  });

  // ---------- admin: install & manage ----------
  app.post("/api/admin/apps/preview", admin, async (c) => {
    const b = await readJson<{ repo: string; version?: string }>(c);
    const staged = await stageFromGithub(svc, b.repo ?? "", b.version);
    const reg = await registryOrNull(svc);
    return c.json({
      ...describeStaged(svc, staged, await getImmichVersion(svc, true)),
      permissions: staged.manifest.permissions.immich.map(describePermission),
      recommended: isRecommended(reg, staged.repo),
      blocked: blockFor(reg, staged.repo),
    });
  });

  app.post("/api/admin/apps/upload", admin, async (c) => {
    const buf = new Uint8Array(await c.req.arrayBuffer());
    if (!buf.byteLength) throw new HttpError(400, "bad_request", "Upload the app's .zip as the request body");
    const staged = stageBundle(svc, buf, "upload", null, null);
    return c.json({
      ...describeStaged(svc, staged, await getImmichVersion(svc, true)),
      permissions: staged.manifest.permissions.immich.map(describePermission),
      recommended: false,
      blocked: null,
    });
  });

  app.post("/api/admin/apps/install", admin, async (c) => {
    const b = await readJson<{ stagingId: string; force?: boolean }>(c);
    const reg = await registryOrNull(svc);
    const a = commitStaged(svc, b.stagingId, { force: !!b.force, immichVersion: await getImmichVersion(svc, true) });
    const block = blockFor(reg, a.repo);
    if (block?.severity === "critical") {
      patchApp(svc, a.id, { enabled: false, lastError: `Disabled: flagged by the registry as critical: ${block.reason}` });
    }
    return c.json(summary(svc, getApp(svc, a.id)!, c.get("session"), await getImmichVersion(svc), reg));
  });

  app.delete("/api/admin/staging/:stagingId", admin, (c) => {
    discardStaged(svc, c.req.param("stagingId"));
    return c.json({ ok: true });
  });

  app.post("/api/admin/apps/:id/enable", admin, (c) => setEnabled(c, true));
  app.post("/api/admin/apps/:id/disable", admin, (c) => setEnabled(c, false));
  function setEnabled(c: C, enabled: boolean) {
    const a = getApp(svc, c.req.param("id") ?? "");
    if (!a) throw new HttpError(404, "app_not_found", "Not installed");
    patchApp(svc, a.id, { enabled, ...(enabled ? { lastError: null } : {}) });
    return c.json({ ok: true, enabled });
  }

  app.get("/api/admin/apps/:id/releases", admin, async (c) => {
    const a = getApp(svc, c.req.param("id"));
    if (!a?.repo) throw new HttpError(404, "app_not_found", "Not a GitHub app");
    return c.json({ releases: await listReleases(svc, a.repo, true) });
  });

  app.post("/api/admin/apps/:id/check-update", admin, async (c) => {
    const a = getApp(svc, c.req.param("id"));
    if (!a) throw new HttpError(404, "app_not_found", "Not installed");
    const r = await checkForUpdate(svc, a);
    return c.json({ updateAvailable: r.availableVersion, lastError: r.lastError });
  });

  /** Stage an update (or any specific version) for review; install with /api/admin/apps/install. */
  app.post("/api/admin/apps/:id/update", admin, async (c) => {
    const a = getApp(svc, c.req.param("id"));
    if (!a?.repo) throw new HttpError(404, "app_not_found", "Not a GitHub app");
    const b = (await c.req.json().catch(() => ({}))) as { version?: string };
    const staged = await stageFromGithub(svc, a.repo, b.version ?? a.availableVersion ?? undefined);
    if (staged.manifest.id !== a.id) {
      discardStaged(svc, staged.stagingId);
      throw new HttpError(409, "id_conflict", `The new release declares id "${staged.manifest.id}", expected "${a.id}"`);
    }
    return c.json({ ...describeStaged(svc, staged, await getImmichVersion(svc, true)), permissions: staged.manifest.permissions.immich.map(describePermission) });
  });

  app.post("/api/admin/apps/:id/rollback", admin, (c) => {
    const a = rollback(svc, c.req.param("id"));
    return c.json({ ok: true, version: a.version });
  });

  app.delete("/api/admin/apps/:id", admin, async (c) => {
    const s = c.get("session");
    const a = getApp(svc, c.req.param("id"));
    if (!a) throw new HttpError(404, "app_not_found", "Not installed");
    await revokeAllGrants(svc, a.id, s);
    if (c.req.query("keepData") !== "1") deleteAllAppData(svc, a.id);
    removeAppFiles(svc, a.id);
    deleteAppRow(svc, a.id);
    svc.log.info(`Uninstalled ${a.id}`);
    return c.json({ ok: true });
  });

  // ---------- dev mode ----------
  app.post("/api/admin/dev-apps", admin, async (c) => {
    if (!svc.config.devMode) throw new HttpError(403, "dev_mode_off", "Set ICA_DEV_MODE=true to register dev apps");
    const b = await readJson<{ devUrl: string; manifest: unknown }>(c);
    let devUrl: URL;
    try {
      devUrl = new URL(b.devUrl);
      if (!["http:", "https:"].includes(devUrl.protocol)) throw new Error();
    } catch {
      throw new HttpError(400, "bad_request", "devUrl must be an http(s) URL");
    }
    const v = validateManifest(b.manifest);
    if (!v.manifest) throw new HttpError(422, "invalid_manifest", "The app manifest is invalid", v.errors);
    const existing = getApp(svc, v.manifest.id);
    if (existing && existing.source !== "dev") throw new HttpError(409, "id_conflict", `"${v.manifest.id}" is installed from ${existing.source}; uninstall it first`);
    upsertApp(svc, {
      id: v.manifest.id, source: "dev", repo: null, version: v.manifest.version, manifest: v.manifest, enabled: true, sha256: null,
      devUrl: devUrl.toString().replace(/\/$/, "") + "/" + v.manifest.entry.replace(/^index\.html$/, ""), previousVersion: null,
      availableVersion: null, availableManifest: null, lastCheckedAt: null, lastError: null, installedAt: existing?.installedAt,
    });
    return c.json({ ok: true, id: v.manifest.id, warnings: v.warnings });
  });

  app.post("/api/admin/validate-repo", admin, async (c) => {
    const b = await readJson<{ repo: string }>(c);
    return c.json({ repo: parseRepo(b.repo) });
  });
}
