import { tx } from "../db.ts";
import { HttpError, type Services } from "../services.ts";
import { checkSettingValue, type AppManifest } from "@immich-community-apps/manifest";

/** Storage scopes are derived server-side; apps never choose them. */
export const userScope = (userId: string) => `user:${userId}`;
const settingsScope = (userId: string | null) => (userId ? `__settings:user:${userId}` : "__settings:global");

const MAX_KEY = 256;

function checkKey(key: unknown): string {
  if (typeof key !== "string" || key.length === 0 || key.length > MAX_KEY) throw new HttpError(400, "invalid_key", `Keys must be strings of 1-${MAX_KEY} characters`);
  return key;
}

export function storageGet(svc: Services, appId: string, scope: string, key: string): unknown {
  const r = svc.db.prepare("SELECT value FROM app_storage WHERE app_id = ? AND scope = ? AND key = ?").get(appId, scope, checkKey(key)) as { value: string } | undefined;
  return r ? JSON.parse(r.value) : undefined;
}

export function storageUsage(svc: Services, appId: string, scope: string): { bytes: number; keys: number; quotaBytes: number } {
  const r = svc.db.prepare("SELECT COALESCE(SUM(bytes),0) AS bytes, COUNT(*) AS keys FROM app_storage WHERE app_id = ? AND scope = ?").get(appId, scope) as { bytes: number; keys: number };
  return { bytes: Number(r.bytes), keys: Number(r.keys), quotaBytes: svc.config.storageQuotaBytes };
}

export function storageSet(svc: Services, appId: string, scope: string, key: string, value: unknown): void {
  checkKey(key);
  if (value === undefined) throw new HttpError(400, "invalid_value", "Value must be JSON-serialisable (use delete to remove a key)");
  let json: string;
  try {
    json = JSON.stringify(value);
  } catch {
    throw new HttpError(400, "invalid_value", "Value must be JSON-serialisable");
  }
  const bytes = Buffer.byteLength(json) + Buffer.byteLength(key);
  if (bytes > svc.config.storageMaxValueBytes) {
    throw new HttpError(413, "quota_exceeded", `Value too large (${bytes} bytes; max ${svc.config.storageMaxValueBytes})`);
  }
  tx(svc.db, () => {
    const prev = svc.db.prepare("SELECT bytes FROM app_storage WHERE app_id = ? AND scope = ? AND key = ?").get(appId, scope, key) as { bytes: number } | undefined;
    const usage = storageUsage(svc, appId, scope);
    if (!prev && usage.keys >= svc.config.storageMaxKeys) throw new HttpError(413, "quota_exceeded", `Too many keys (max ${svc.config.storageMaxKeys})`);
    if (usage.bytes - (prev?.bytes ?? 0) + bytes > svc.config.storageQuotaBytes) {
      throw new HttpError(413, "quota_exceeded", `Storage quota exceeded (${svc.config.storageQuotaBytes} bytes per app per user)`);
    }
    svc.db.prepare(
      `INSERT INTO app_storage (app_id, scope, key, value, bytes, updated_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(app_id, scope, key) DO UPDATE SET value=excluded.value, bytes=excluded.bytes, updated_at=excluded.updated_at`,
    ).run(appId, scope, key, json, bytes, Date.now());
  });
}

export function storageDelete(svc: Services, appId: string, scope: string, key: string): void {
  svc.db.prepare("DELETE FROM app_storage WHERE app_id = ? AND scope = ? AND key = ?").run(appId, scope, checkKey(key));
}

export function storageKeys(svc: Services, appId: string, scope: string, prefix = ""): string[] {
  const rows = svc.db.prepare("SELECT key FROM app_storage WHERE app_id = ? AND scope = ? AND substr(key, 1, ?) = ? ORDER BY key")
    .all(appId, scope, prefix.length, prefix) as { key: string }[];
  return rows.map((r) => r.key);
}

export function storageClear(svc: Services, appId: string, scope: string): void {
  svc.db.prepare("DELETE FROM app_storage WHERE app_id = ? AND scope = ?").run(appId, scope);
}

export function deleteAllAppData(svc: Services, appId: string): void {
  svc.db.prepare("DELETE FROM app_storage WHERE app_id = ?").run(appId);
}

// ---- settings (declared in the manifest, rendered by the host) ----

export function readSettings(svc: Services, manifest: AppManifest, userId: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const def of manifest.settings) {
    let v = def.default ?? null;
    const g = storageGet(svc, manifest.id, settingsScope(null), def.key);
    if (g !== undefined && checkSettingValue(def, g).ok) v = g as typeof v;
    if (def.scope !== "global") {
      const u = storageGet(svc, manifest.id, settingsScope(userId), def.key);
      if (u !== undefined && checkSettingValue(def, u).ok) v = u as typeof v;
    }
    out[def.key] = v;
  }
  return out;
}

/** `userId` null writes global (admin) values; users can only write user-scoped settings. */
export function writeSettings(svc: Services, manifest: AppManifest, userId: string | null, values: Record<string, unknown>): void {
  const errors: { path: string; message: string }[] = [];
  const writes: [string, unknown][] = [];
  for (const [k, v] of Object.entries(values ?? {})) {
    const def = manifest.settings.find((d) => d.key === k);
    if (!def) { errors.push({ path: k, message: "unknown setting" }); continue; }
    if (userId && def.scope === "global") { errors.push({ path: k, message: "only administrators can change this setting" }); continue; }
    if (v === null) { writes.push([k, null]); continue; }
    const c = checkSettingValue(def, v);
    if (!c.ok) errors.push({ path: k, message: c.message });
    else writes.push([k, c.value]);
  }
  if (errors.length) throw new HttpError(400, "invalid_settings", "Some settings are invalid", errors);
  const scope = settingsScope(userId);
  tx(svc.db, () => {
    for (const [k, v] of writes) {
      if (v === null) svc.db.prepare("DELETE FROM app_storage WHERE app_id = ? AND scope = ? AND key = ?").run(manifest.id, scope, k);
      else svc.db.prepare(
        `INSERT INTO app_storage (app_id, scope, key, value, bytes, updated_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(app_id, scope, key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at`,
      ).run(manifest.id, scope, k, JSON.stringify(v), 0, Date.now());
    }
  });
}
