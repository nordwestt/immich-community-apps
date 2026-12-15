import path from "node:path";

export interface Config {
  port: number;
  dataDir: string;
  immichUrl: string;
  immichPublicUrl: string | null;
  secret: string | null;
  basePath: string;
  registryUrl: string | null;
  githubToken: string | null;
  updateCheckHours: number;
  storageQuotaBytes: number;
  storageMaxValueBytes: number;
  storageMaxKeys: number;
  devMode: boolean;
  allowPrerelease: boolean;
  sessionDays: number;
  webDir: string;
  githubApi: string;
}

/** Published nightly by .github/workflows/registry.yml. Set ICA_REGISTRY_URL to "" to turn the registry off. */
export const DEFAULT_REGISTRY_URL = "https://nordwestt.github.io/immich-community-apps/registry.json";

function bool(v: string | undefined, d = false): boolean {
  if (v === undefined || v === "") return d;
  return ["1", "true", "yes", "on"].includes(v.toLowerCase());
}

function num(v: string | undefined, d: number): number {
  const n = v === undefined || v === "" ? NaN : Number(v);
  return Number.isFinite(n) ? n : d;
}

function trimSlash(s: string): string {
  return s.replace(/\/+$/, "");
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const immichUrl = env.IMMICH_URL;
  if (!immichUrl) throw new Error("IMMICH_URL is required (e.g. http://immich-server:2283)");
  let basePath = trimSlash(env.ICA_BASE_PATH ?? "");
  if (basePath && !basePath.startsWith("/")) basePath = "/" + basePath;
  return {
    port: num(env.PORT, 2284),
    dataDir: path.resolve(env.ICA_DATA_DIR ?? "./data"),
    immichUrl: trimSlash(immichUrl).replace(/\/api$/, ""),
    immichPublicUrl: env.IMMICH_PUBLIC_URL ? trimSlash(env.IMMICH_PUBLIC_URL) : null,
    secret: env.ICA_SECRET || null,
    basePath,
    registryUrl: env.ICA_REGISTRY_URL === undefined ? DEFAULT_REGISTRY_URL : env.ICA_REGISTRY_URL || null,
    githubToken: env.GITHUB_TOKEN || null,
    updateCheckHours: num(env.ICA_UPDATE_CHECK_HOURS, 6),
    storageQuotaBytes: num(env.ICA_STORAGE_QUOTA_MB, 5) * 1024 * 1024,
    storageMaxValueBytes: num(env.ICA_STORAGE_MAX_VALUE_KB, 512) * 1024,
    storageMaxKeys: num(env.ICA_STORAGE_MAX_KEYS, 10_000),
    devMode: bool(env.ICA_DEV_MODE),
    allowPrerelease: bool(env.ICA_ALLOW_PRERELEASE),
    sessionDays: num(env.ICA_SESSION_DAYS, 30),
    webDir: path.resolve(env.ICA_WEB_DIR ?? new URL("../../web/dist", import.meta.url).pathname),
    githubApi: trimSlash(env.ICA_GITHUB_API ?? "https://api.github.com"),
  };
}
