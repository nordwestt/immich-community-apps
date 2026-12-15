export class ApiError extends Error {
  code: string;
  status: number;
  details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** Base path the shell is served under (from <base href>), without trailing slash. */
export const basePath = new URL(document.baseURI).pathname.replace(/\/$/, "");

export function url(p: string): string {
  return basePath + p;
}

let onUnauthenticated: (() => void) | null = null;
export function setUnauthenticatedHandler(fn: () => void) {
  onUnauthenticated = fn;
}

export async function api<T = any>(method: string, p: string, body?: unknown, opts: { raw?: BodyInit; contentType?: string } = {}): Promise<T> {
  const headers: Record<string, string> = { "x-ica-request": "1", accept: "application/json" };
  let b: BodyInit | undefined;
  if (opts.raw !== undefined) {
    b = opts.raw;
    headers["content-type"] = opts.contentType ?? "application/octet-stream";
  } else if (body !== undefined) {
    b = JSON.stringify(body);
    headers["content-type"] = "application/json";
  }
  const res = await fetch(url(p), { method, headers, body: b, credentials: "same-origin" });
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { error: { code: "bad_response", message: text.slice(0, 200) } };
  }
  if (!res.ok) {
    if (res.status === 401 && onUnauthenticated && !p.startsWith("/api/auth/login")) onUnauthenticated();
    const e = data?.error ?? {};
    throw new ApiError(res.status, e.code ?? "error", e.message ?? `HTTP ${res.status}`, e.details);
  }
  return data as T;
}

export interface Perm { permission: string; description: string; sensitive: boolean }
export interface SettingDef {
  key: string; type: "string" | "number" | "boolean" | "select"; label: string; description?: string;
  default?: unknown; options?: { value: string; label: string }[]; min?: number; max?: number; scope?: "user" | "global";
}
export interface AppSummary {
  id: string; name: string; description: string | null; author: string | null; version: string; source: "github" | "upload" | "dev";
  repo: string | null; homepage: string | null; iconUrl: string | null; navigation: { label: string; path: string }[];
  settings: SettingDef[]; enabled: boolean; compatible: boolean; compatibilityReasons: string[]; needsConsent: boolean; granted: boolean;
  permissions: Perm[]; network: string[]; recommended: boolean; blocked: { reason: string; severity: string } | null;
  updateAvailable?: string | null; previousVersion?: string | null; lastCheckedAt?: number | null; lastError?: string | null;
  sha256?: string | null; devUrl?: string | null; installedAt?: number; updatedAt?: number;
}
export interface StagedPreview {
  stagingId: string; source: string; repo: string | null;
  release: { tag: string; version: string; url: string | null; publishedAt: string | null; prerelease: boolean } | null;
  manifest: { id: string; name: string; version: string; description?: string; author?: string; repository?: string; permissions: { immich: string[]; network: string[] } };
  warnings: { path: string; message: string }[]; sha256: string; fileCount: number; totalBytes: number;
  compatibility: { compatible: boolean; reasons: string[] };
  existing: { version: string; source: string; repo: string | null } | null;
  addedPermissions: { immich: string[]; network: string[] } | null;
  permissions: Perm[]; recommended: boolean; blocked: { reason: string; severity: string } | null;
}
export interface RegistryApp {
  repo: string; id: string; name: string; description?: string; author?: string; categories: string[]; recommended: boolean;
  license?: string; version?: string; immich?: string; icon?: string; permissions?: string[]; network?: string[];
  stars?: number; downloads?: number; publishedAt?: string; updatedAt?: string;
  installedVersion: string | null; blocked: { reason: string; severity: string } | null; compatible: boolean | null;
}
export interface RegistryResponse { source: string | null; generatedAt: string | null; immichVersion: string | null; apps: RegistryApp[] }
export interface User { id: string; name: string; email: string; isAdmin: boolean }
