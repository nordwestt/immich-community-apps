/** Thin client for the few Immich endpoints the host itself needs. Apps go through `request`. */

export type ImmichAuth = { type: "bearer" | "apikey"; token: string };

export class ImmichError extends Error {
  status: number;
  body: unknown;
  constructor(status: number, body: unknown, message?: string) {
    const msg =
      message ??
      (typeof body === "object" && body && "message" in body ? String((body as { message: unknown }).message) : `Immich returned HTTP ${status}`);
    super(msg);
    this.status = status;
    this.body = body;
  }
}

export interface ImmichUser {
  id: string;
  email: string;
  name: string;
  isAdmin: boolean;
}

export interface ImmichVersion {
  major: number;
  minor: number;
  patch: number;
  prerelease?: string | null;
  featureLevel?: number;
}

export function authHeaders(auth: ImmichAuth): Record<string, string> {
  return auth.type === "apikey" ? { "x-api-key": auth.token } : { authorization: `Bearer ${auth.token}` };
}

export function versionString(v: ImmichVersion): string {
  return `${v.major}.${v.minor}.${v.patch}${v.prerelease ? `-${v.prerelease}` : ""}`;
}

export class ImmichClient {
  /** Null until the Immich URL is set (IMMICH_URL or the setup screen). */
  baseUrl: string | null;
  private timeoutMs: number;

  constructor(baseUrl: string | null, timeoutMs = 30_000) {
    this.baseUrl = baseUrl;
    this.timeoutMs = timeoutMs;
  }

  /** Raw request. `path` is relative to /api and must start with '/'. */
  async request(
    auth: ImmichAuth | null,
    method: string,
    path: string,
    opts: { query?: URLSearchParams | string; body?: unknown; rawBody?: BodyInit; headers?: Record<string, string> } = {},
  ): Promise<Response> {
    if (!this.baseUrl) throw new Error("The Immich server URL has not been set up yet");
    const qs = opts.query ? `?${opts.query.toString()}` : "";
    const headers: Record<string, string> = { accept: "application/json", ...(auth ? authHeaders(auth) : {}), ...opts.headers };
    let body: BodyInit | undefined;
    if (opts.body !== undefined) {
      headers["content-type"] = "application/json";
      body = JSON.stringify(opts.body);
    } else if (opts.rawBody !== undefined) {
      body = opts.rawBody;
    }
    return fetch(`${this.baseUrl}/api${path}${qs}`, {
      method,
      headers,
      body,
      signal: AbortSignal.timeout(this.timeoutMs),
      redirect: "manual",
    });
  }

  async json<T>(auth: ImmichAuth | null, method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.request(auth, method, path, { body });
    const text = await res.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    if (!res.ok) throw new ImmichError(res.status, data);
    return data as T;
  }

  version(): Promise<ImmichVersion> {
    return this.json(null, "GET", "/server/version");
  }

  async login(email: string, password: string): Promise<{ accessToken: string; user: ImmichUser }> {
    const r = await this.json<{ accessToken: string; userId: string; userEmail: string; name: string; isAdmin: boolean }>(
      null, "POST", "/auth/login", { email, password },
    );
    return { accessToken: r.accessToken, user: { id: r.userId, email: r.userEmail, name: r.name, isAdmin: r.isAdmin } };
  }

  async me(auth: ImmichAuth): Promise<ImmichUser> {
    const u = await this.json<ImmichUser>(auth, "GET", "/users/me");
    return { id: u.id, email: u.email, name: u.name, isAdmin: u.isAdmin };
  }

  async logout(auth: ImmichAuth): Promise<void> {
    await this.json(auth, "POST", "/auth/logout").catch(() => undefined);
  }

  async createApiKey(auth: ImmichAuth, name: string, permissions: string[]): Promise<{ id: string; secret: string }> {
    const r = await this.json<{ secret: string; id?: string; apiKey?: { id: string } }>(auth, "POST", "/api-keys", { name, permissions });
    const id = r.apiKey?.id ?? r.id;
    if (!id || !r.secret) throw new Error("Unexpected /api-keys response");
    return { id, secret: r.secret };
  }

  async deleteApiKey(auth: ImmichAuth, id: string): Promise<void> {
    const res = await this.request(auth, "DELETE", `/api-keys/${encodeURIComponent(id)}`);
    if (!res.ok && res.status !== 404) throw new ImmichError(res.status, await res.text());
  }
}
