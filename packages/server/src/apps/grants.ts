import { anySessionForUser, immichAuthOf, type Session } from "../auth.ts";
import { ImmichError } from "../immich.ts";
import { HttpError, type Services } from "../services.ts";
import type { AppRecord } from "./store.ts";

export interface Grant {
  appId: string;
  userId: string;
  permissions: string[];
  apiKeyId: string | null;
  apiKey: string | null; // decrypted
  grantedAt: number;
}

interface Row { app_id: string; user_id: string; permissions: string; api_key_id: string | null; api_key: string | null; granted_at: number }

export function getGrant(svc: Services, appId: string, userId: string): Grant | null {
  const r = svc.db.prepare("SELECT * FROM app_grants WHERE app_id = ? AND user_id = ?").get(appId, userId) as Row | undefined;
  if (!r) return null;
  let apiKey: string | null = null;
  if (r.api_key) {
    try {
      apiKey = svc.crypto.decrypt(r.api_key);
    } catch {
      return null;
    }
  }
  return { appId: r.app_id, userId: r.user_id, permissions: JSON.parse(r.permissions), apiKeyId: r.api_key_id, apiKey, grantedAt: r.granted_at };
}

/** True if the user must (re-)approve the app's permissions, e.g. after an update that added some. */
export function needsConsent(app: AppRecord, grant: Grant | null): boolean {
  if (!grant) return true;
  return app.manifest.permissions.immich.some((p) => !grant.permissions.includes(p))
    || app.manifest.permissions.network.some((p) => !grant.permissions.includes(`network:${p}`));
}

async function revokeKey(svc: Services, userId: string, keyId: string, session: Session | null): Promise<void> {
  const s = session ?? anySessionForUser(svc, userId);
  if (s) {
    try {
      await svc.immich.deleteApiKey(immichAuthOf(s), keyId);
      return;
    } catch (e) {
      svc.log.warn(`Could not delete Immich API key ${keyId} now; will retry at next sign-in`, e);
    }
  }
  svc.db.prepare("INSERT OR IGNORE INTO pending_key_revocations (user_id, api_key_id) VALUES (?, ?)").run(userId, keyId);
}

/** Create a scoped Immich API key for (user, app) with exactly the manifest permissions. */
export async function grantApp(svc: Services, session: Session, app: AppRecord): Promise<Grant> {
  const perms = app.manifest.permissions.immich;
  const previous = getGrant(svc, app.id, session.userId);
  let key: { id: string; secret: string } | null = null;
  if (perms.length) {
    try {
      key = await svc.immich.createApiKey(immichAuthOf(session), `ICA · ${app.manifest.name}`, perms);
    } catch (e) {
      if (e instanceof ImmichError) {
        const hint = session.authType === "apikey"
          ? " You signed in with an API key: it needs the apiKey.create permission and every permission this app requests."
          : "";
        throw new HttpError(502, "grant_failed", `Immich refused to create a key for this app: ${e.message}.${hint}`);
      }
      throw new HttpError(502, "immich_unreachable", `Could not reach Immich: ${(e as Error).message}`);
    }
  }
  const granted = [...perms, ...app.manifest.permissions.network.map((n) => `network:${n}`)];
  svc.db.prepare(
    `INSERT INTO app_grants (app_id, user_id, permissions, api_key_id, api_key, granted_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(app_id, user_id) DO UPDATE SET permissions=excluded.permissions, api_key_id=excluded.api_key_id, api_key=excluded.api_key, granted_at=excluded.granted_at`,
  ).run(app.id, session.userId, JSON.stringify(granted), key?.id ?? null, key ? svc.crypto.encrypt(key.secret) : null, Date.now());
  if (previous?.apiKeyId) await revokeKey(svc, session.userId, previous.apiKeyId, session);
  return getGrant(svc, app.id, session.userId)!;
}

export async function revokeGrant(svc: Services, appId: string, userId: string, session: Session | null): Promise<void> {
  const g = getGrant(svc, appId, userId);
  svc.db.prepare("DELETE FROM app_grants WHERE app_id = ? AND user_id = ?").run(appId, userId);
  if (g?.apiKeyId) await revokeKey(svc, userId, g.apiKeyId, session);
}

export async function revokeAllGrants(svc: Services, appId: string, actingSession: Session): Promise<void> {
  const rows = svc.db.prepare("SELECT user_id FROM app_grants WHERE app_id = ?").all(appId) as { user_id: string }[];
  for (const r of rows) {
    await revokeGrant(svc, appId, r.user_id, r.user_id === actingSession.userId ? actingSession : null);
  }
}
