import type { Context, MiddlewareHandler } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { randomToken, sha256 } from "./crypto.ts";
import { ImmichError, type ImmichAuth, type ImmichUser } from "./immich.ts";
import { HttpError, type Services } from "./services.ts";

export const SESSION_COOKIE = "ica_session";

export interface Session {
  idHash: string;
  userId: string;
  userName: string;
  email: string;
  isAdmin: boolean;
  authType: "password" | "apikey";
  immichToken: string; // decrypted
  expiresAt: number;
}

export function immichAuthOf(s: Session): ImmichAuth {
  return { type: s.authType === "apikey" ? "apikey" : "bearer", token: s.immichToken };
}

interface SessionRow {
  id_hash: string; user_id: string; user_name: string; email: string; is_admin: number;
  auth_type: string; immich_token: string; expires_at: number;
}

export function loadSession(svc: Services, token: string | undefined): Session | null {
  if (!token) return null;
  const idHash = sha256(token);
  const row = svc.db.prepare("SELECT * FROM sessions WHERE id_hash = ?").get(idHash) as SessionRow | undefined;
  if (!row) return null;
  if (row.expires_at < Date.now()) {
    svc.db.prepare("DELETE FROM sessions WHERE id_hash = ?").run(idHash);
    return null;
  }
  let immichToken: string;
  try {
    immichToken = svc.crypto.decrypt(row.immich_token);
  } catch {
    return null; // secret rotated
  }
  return {
    idHash, userId: row.user_id, userName: row.user_name, email: row.email, isAdmin: !!row.is_admin,
    authType: row.auth_type as Session["authType"], immichToken, expiresAt: row.expires_at,
  };
}

export async function createSession(
  svc: Services, c: Context, user: ImmichUser, authType: Session["authType"], immichToken: string,
): Promise<Session> {
  const token = randomToken();
  const idHash = sha256(token);
  const now = Date.now();
  const expiresAt = now + svc.config.sessionDays * 86_400_000;
  svc.db.prepare(
    `INSERT INTO sessions (id_hash, user_id, user_name, email, is_admin, auth_type, immich_token, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(idHash, user.id, user.name, user.email, user.isAdmin ? 1 : 0, authType, svc.crypto.encrypt(immichToken), now, expiresAt);
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "Strict",
    secure: new URL(c.req.url).protocol === "https:" || c.req.header("x-forwarded-proto") === "https",
    path: svc.config.basePath || "/",
    expires: new Date(expiresAt),
  });
  return { idHash, userId: user.id, userName: user.name, email: user.email, isAdmin: user.isAdmin, authType, immichToken, expiresAt };
}

export function destroySession(svc: Services, c: Context, s: Session): void {
  svc.db.prepare("DELETE FROM sessions WHERE id_hash = ?").run(s.idHash);
  deleteCookie(c, SESSION_COOKIE, { path: svc.config.basePath || "/" });
}

export type AuthEnv = { Variables: { session: Session } };

/** Requires a valid session. Also enforces a custom header on state-changing requests (CSRF defence in depth). */
export function requireSession(svc: Services, opts: { admin?: boolean } = {}): MiddlewareHandler<AuthEnv> {
  return async (c, next) => {
    if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method) && c.req.header("x-ica-request") !== "1") {
      throw new HttpError(403, "csrf", "Missing X-ICA-Request header");
    }
    const s = loadSession(svc, getCookie(c, SESSION_COOKIE));
    if (!s) throw new HttpError(401, "unauthenticated", "Please sign in");
    if (opts.admin && !s.isAdmin) throw new HttpError(403, "forbidden", "Only Immich administrators can do this");
    c.set("session", s);
    await next();
  };
}

/** Log in with Immich credentials or an API key. Returns the Immich user. */
export async function loginWithImmich(
  svc: Services, body: { email?: string; password?: string; apiKey?: string },
): Promise<{ user: ImmichUser; authType: Session["authType"]; token: string }> {
  try {
    if (body.apiKey) {
      const user = await svc.immich.me({ type: "apikey", token: body.apiKey });
      return { user, authType: "apikey", token: body.apiKey };
    }
    if (!body.email || !body.password) throw new HttpError(400, "bad_request", "Email and password are required");
    const { accessToken, user } = await svc.immich.login(body.email, body.password);
    return { user, authType: "password", token: accessToken };
  } catch (e) {
    if (e instanceof ImmichError && (e.status === 401 || e.status === 400 || e.status === 403)) {
      throw new HttpError(401, "invalid_credentials", body.apiKey ? "Immich rejected the API key" : "Wrong email or password");
    }
    if (e instanceof HttpError) throw e;
    throw new HttpError(502, "immich_unreachable", `Could not reach Immich at ${svc.immich.baseUrl ?? "(not set up)"}: ${(e as Error).message}`);
  }
}

/** Revoke API keys that were orphaned (uninstall/revoke) while the user had no live session. */
export async function processPendingRevocations(svc: Services, s: Session): Promise<void> {
  const rows = svc.db.prepare("SELECT api_key_id FROM pending_key_revocations WHERE user_id = ?").all(s.userId) as { api_key_id: string }[];
  for (const r of rows) {
    try {
      await svc.immich.deleteApiKey(immichAuthOf(s), r.api_key_id);
      svc.db.prepare("DELETE FROM pending_key_revocations WHERE user_id = ? AND api_key_id = ?").run(s.userId, r.api_key_id);
    } catch (e) {
      svc.log.warn(`Could not revoke API key ${r.api_key_id}`, e);
    }
  }
}

/** Any live session of the user, to act on their behalf (e.g. revoke keys on uninstall). */
export function anySessionForUser(svc: Services, userId: string): Session | null {
  const rows = svc.db.prepare("SELECT id_hash FROM sessions WHERE user_id = ? AND expires_at > ?").all(userId, Date.now()) as { id_hash: string }[];
  for (const r of rows) {
    const row = svc.db.prepare("SELECT * FROM sessions WHERE id_hash = ?").get(r.id_hash) as SessionRow | undefined;
    if (!row) continue;
    try {
      return {
        idHash: row.id_hash, userId: row.user_id, userName: row.user_name, email: row.email, isAdmin: !!row.is_admin,
        authType: row.auth_type as Session["authType"], immichToken: svc.crypto.decrypt(row.immich_token), expiresAt: row.expires_at,
      };
    } catch { /* ignore */ }
  }
  return null;
}
