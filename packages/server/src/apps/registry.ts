import type { Services } from "../services.ts";
import { HttpError } from "../services.ts";

export interface RegistryEntry {
  repo: string;
  id: string;
  name: string;
  description?: string;
  author?: string;
  categories?: string[];
  recommended?: boolean;
  // Filled in by registry/build.ts; absent in hand-written registries.
  license?: string;
  version?: string;
  immich?: string;
  permissions?: string[];
  network?: string[];
  /** A data: URL (svg, png, webp or jpeg), shown in the store before the app is installed. */
  icon?: string;
  stars?: number;
  downloads?: number;
  publishedAt?: string;
  updatedAt?: string;
}
export interface RegistryBlock {
  repo: string;
  reason: string;
  severity: "critical" | "deprecated";
}
export interface Registry {
  apps: RegistryEntry[];
  blocked: RegistryBlock[];
  fetchedAt: number;
  generatedAt: string | null;
  source: string | null;
}

let cache: Registry | null = null;
const ICON_RE = /^data:image\/(?:svg\+xml|png|webp|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/;
const MAX_ICON_CHARS = 70_000; // about 48 KiB of image as base64
const TTL = 60 * 60 * 1000;

function sanitize(raw: unknown, source: string): Registry {
  const r = (raw ?? {}) as { apps?: unknown[]; blocked?: unknown[]; generatedAt?: unknown };
  const str = (v: unknown, max = 300) => (typeof v === "string" ? v.slice(0, max) : undefined);
  const count = (v: unknown) => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : undefined);
  const date = (v: unknown) => (typeof v === "string" && v.length <= 40 && !Number.isNaN(Date.parse(v)) ? v : undefined);
  const strs = (v: unknown, n: number, max: number) =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length <= max).slice(0, n) : undefined;
  const apps: RegistryEntry[] = [];
  for (const a of Array.isArray(r.apps) ? r.apps : []) {
    const e = a as Record<string, unknown>;
    const repo = str(e.repo, 200);
    const id = str(e.id, 48);
    const name = str(e.name, 60);
    if (!repo || !id || !name || !/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(repo)) continue;
    apps.push({
      repo, id, name, description: str(e.description), author: str(e.author, 100),
      categories: Array.isArray(e.categories) ? e.categories.filter((c): c is string => typeof c === "string").slice(0, 5) : [],
      recommended: e.recommended === true,
      license: str(e.license, 60), version: str(e.version, 60), immich: str(e.immich, 100),
      permissions: strs(e.permissions, 100, 60), network: strs(e.network, 20, 200),
      icon: typeof e.icon === "string" && e.icon.length <= MAX_ICON_CHARS && ICON_RE.test(e.icon) ? e.icon : undefined,
      stars: count(e.stars), downloads: count(e.downloads), publishedAt: date(e.publishedAt), updatedAt: date(e.updatedAt),
    });
  }
  const blocked: RegistryBlock[] = [];
  for (const b of Array.isArray(r.blocked) ? r.blocked : []) {
    const e = b as Record<string, unknown>;
    const repo = str(e.repo, 200);
    if (!repo) continue;
    blocked.push({ repo, reason: str(e.reason) ?? "", severity: e.severity === "critical" ? "critical" : "deprecated" });
  }
  return { apps, blocked, fetchedAt: Date.now(), generatedAt: date(r.generatedAt) ?? null, source };
}

export async function getRegistry(svc: Services, force = false): Promise<Registry> {
  const url = svc.config.registryUrl;
  if (!url) return { apps: [], blocked: [], fetchedAt: Date.now(), generatedAt: null, source: null };
  if (cache && !force && Date.now() - cache.fetchedAt < TTL) return cache;
  try {
    const res = await svc.fetch(url, { headers: { "user-agent": "immich-community-apps" }, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    cache = sanitize(await res.json(), url);
    return cache;
  } catch (e) {
    if (cache) return cache;
    throw new HttpError(502, "registry_unavailable", `Could not load the app registry from ${url}: ${(e as Error).message}`);
  }
}

export function blockFor(reg: Registry | null, repo: string | null): RegistryBlock | null {
  if (!reg || !repo) return null;
  return reg.blocked.find((b) => b.repo.toLowerCase() === repo.toLowerCase()) ?? null;
}

export function isRecommended(reg: Registry | null, repo: string | null): boolean {
  if (!reg || !repo) return false;
  return reg.apps.some((a) => a.recommended && a.repo.toLowerCase() === repo.toLowerCase());
}

export function _resetRegistryCache(): void {
  cache = null;
}
