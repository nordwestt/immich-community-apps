// Builds registry.json, the app index that ICA reads from ICA_REGISTRY_URL.
//
//   node registry/build.ts --out dist/registry.json   search GitHub and write the index
//   node registry/build.ts --check                    only validate curated.json
//
// Discovery: every public, non-fork, non-archived repo with the GitHub topic `immich-community-app`, plus
// every repo in curated.json's `recommended` list. A repo is listed only if its newest stable release
// carries an `ica-app.zip` whose `ica-app.json` passes validation and matches the release tag, which is
// exactly what ICA needs to install it. Repos in curated.json's `blocked` list are never listed.
//
// Set GITHUB_TOKEN: without it GitHub allows 60 API requests an hour.
import fs from "node:fs";
import path from "node:path";
import semver from "semver";
import { unzipSync } from "fflate";
import { MANIFEST_FILE, isSafeRelPath, validateManifest } from "@immich-community-apps/manifest";

export const TOPIC = "immich-community-app";
export const ASSET = "ica-app.zip";
const MAX_ZIP_BYTES = 25 * 1024 * 1024; // same limit as the ICA installer
const MAX_MANIFEST_BYTES = 256 * 1024;
/** Icons are embedded in registry.json as data URLs, so the store needs no extra requests. Larger icons are left out. */
export const MAX_ICON_BYTES = 48 * 1024;
const ICON_TYPES: Record<string, string> = { svg: "image/svg+xml", png: "image/png", webp: "image/webp", jpg: "image/jpeg", jpeg: "image/jpeg" };
const REPO_RE = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;

export interface Curated {
  recommended: { repo: string; categories?: string[] }[];
  blocked: { repo: string; reason: string; severity: "critical" | "deprecated" }[];
}

export interface RegistryApp {
  repo: string;
  id: string;
  name: string;
  description: string | null;
  author: string | null;
  license: string | null;
  categories: string[];
  recommended: boolean;
  version: string;
  /** engines.immich of the latest release, or null if the app does not say. */
  immich: string | null;
  permissions: string[];
  network: string[];
  /** The manifest's icon as a data: URL, or null if it has none (or it is too big or not an image). */
  icon: string | null;
  stars: number;
  /** ica-app.zip downloads summed over all releases (first installs and updates). */
  downloads: number;
  /** When the first installable release was published. */
  publishedAt: string;
  /** When the latest installable release was published. */
  updatedAt: string;
}

export interface RegistryFile {
  schemaVersion: 1;
  generatedAt: string;
  topic: string;
  apps: RegistryApp[];
  blocked: Curated["blocked"];
}

export function validateCurated(raw: unknown): { curated: Curated; errors: string[] } {
  const errors: string[] = [];
  const r = (raw ?? {}) as Record<string, unknown>;
  const seen = new Set<string>();
  const repoOk = (repo: unknown, where: string): repo is string => {
    if (typeof repo !== "string" || !REPO_RE.test(repo)) return errors.push(`${where}: "repo" must look like owner/name`), false;
    if (seen.has(repo.toLowerCase())) return errors.push(`${where}: ${repo} is listed twice`), false;
    seen.add(repo.toLowerCase());
    return true;
  };
  const recommended: Curated["recommended"] = [];
  for (const [i, e] of (Array.isArray(r.recommended) ? r.recommended : []).entries()) {
    const where = `recommended[${i}]`;
    if (!repoOk(e?.repo, where)) continue;
    const cats = e.categories ?? [];
    if (!Array.isArray(cats) || cats.some((c: unknown) => typeof c !== "string" || !c || c.length > 30) || cats.length > 5) {
      errors.push(`${where}: "categories" must be up to 5 short strings`);
      continue;
    }
    recommended.push({ repo: e.repo, categories: cats });
  }
  const blocked: Curated["blocked"] = [];
  for (const [i, e] of (Array.isArray(r.blocked) ? r.blocked : []).entries()) {
    const where = `blocked[${i}]`;
    if (!repoOk(e?.repo, where)) continue;
    if (typeof e.reason !== "string" || !e.reason.trim()) { errors.push(`${where}: "reason" is required`); continue; }
    if (e.severity !== "critical" && e.severity !== "deprecated") { errors.push(`${where}: "severity" must be "critical" or "deprecated"`); continue; }
    blocked.push({ repo: e.repo, reason: e.reason, severity: e.severity });
  }
  if (!Array.isArray(r.recommended)) errors.push(`"recommended" must be an array`);
  if (!Array.isArray(r.blocked)) errors.push(`"blocked" must be an array`);
  return { curated: { recommended, blocked }, errors };
}

interface GhRepo {
  full_name: string;
  description: string | null;
  stargazers_count: number;
  archived: boolean;
  fork: boolean;
  private: boolean;
  owner: { login: string };
  license: { spdx_id: string | null } | null;
}
interface GhRelease {
  tag_name: string;
  draft: boolean;
  prerelease: boolean;
  published_at: string | null;
  assets: { name: string; size: number; download_count: number; browser_download_url: string }[];
}

function extractIcon(zip: Uint8Array, entry: string | null): string | null {
  const type = entry ? ICON_TYPES[entry.split(".").pop()!.toLowerCase()] : undefined;
  if (!entry || !type) return null;
  const out = unzipSync(zip, { filter: (f) => f.name === entry && f.originalSize <= MAX_ICON_BYTES })[entry];
  return out && out.byteLength <= MAX_ICON_BYTES ? `data:${type};base64,${Buffer.from(out).toString("base64")}` : null;
}

export interface BuildOptions {
  curated: Curated;
  fetch?: typeof fetch;
  token?: string | null;
  api?: string;
  log?: (msg: string) => void;
  concurrency?: number;
}

export async function buildRegistry(opts: BuildOptions): Promise<RegistryFile> {
  const f = opts.fetch ?? fetch;
  const api = opts.api ?? "https://api.github.com";
  const log = opts.log ?? ((m: string) => console.log(m));
  const headers: Record<string, string> = { accept: "application/vnd.github+json", "user-agent": "immich-community-apps-registry", "x-github-api-version": "2022-11-28" };
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;

  async function gh<T>(url: string): Promise<T> {
    const res = await f(url, { headers, signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`GitHub ${res.status} for ${url}`);
    return (await res.json()) as T;
  }

  // 1. Discover. GitHub search returns at most 1,000 results.
  const repos = new Map<string, GhRepo>();
  for (let page = 1; page <= 10; page++) {
    const q = encodeURIComponent(`topic:${TOPIC} fork:false archived:false is:public`);
    const r = await gh<{ items: GhRepo[]; incomplete_results: boolean }>(`${api}/search/repositories?q=${q}&sort=stars&order=desc&per_page=100&page=${page}`);
    for (const repo of r.items) repos.set(repo.full_name.toLowerCase(), repo);
    if (r.incomplete_results) log("warning: GitHub reported incomplete search results");
    if (r.items.length < 100) break;
  }
  log(`Found ${repos.size} repo(s) with topic ${TOPIC}`);

  const curatedByRepo = new Map(opts.curated.recommended.map((e) => [e.repo.toLowerCase(), e]));
  for (const e of opts.curated.recommended) {
    if (repos.has(e.repo.toLowerCase())) continue;
    try {
      repos.set(e.repo.toLowerCase(), await gh<GhRepo>(`${api}/repos/${e.repo}`));
    } catch (err) {
      log(`skip ${e.repo} (recommended): ${(err as Error).message}`);
    }
  }
  const blocked = new Set(opts.curated.blocked.map((b) => b.repo.toLowerCase()));

  // 2. Inspect each repo's releases and latest manifest.
  async function inspect(repo: GhRepo): Promise<RegistryApp | null> {
    const key = repo.full_name.toLowerCase();
    if (blocked.has(key)) return skip("blocked in curated.json");
    if (repo.private || repo.archived) return skip("private or archived");
    if (repo.fork && !curatedByRepo.has(key)) return skip("fork");

    const rels = await gh<GhRelease[]>(`${api}/repos/${repo.full_name}/releases?per_page=100`);
    let downloads = 0;
    const installable: { version: string; rel: GhRelease; asset: GhRelease["assets"][number] }[] = [];
    for (const rel of rels) {
      const asset = rel.assets.find((a) => a.name === ASSET);
      if (!asset || rel.draft) continue;
      downloads += asset.download_count;
      const version = semver.valid(rel.tag_name.replace(/^v/i, ""));
      if (!version || rel.prerelease || semver.prerelease(version) || !rel.published_at) continue;
      installable.push({ version, rel, asset });
    }
    if (!installable.length) return skip(`no stable release with ${ASSET}`);
    installable.sort((a, b) => semver.rcompare(a.version, b.version));
    const latest = installable[0]!;
    if (latest.asset.size > MAX_ZIP_BYTES) return skip(`${ASSET} is larger than 25 MB`);

    const res = await f(latest.asset.browser_download_url, { headers: { "user-agent": headers["user-agent"]! }, signal: AbortSignal.timeout(60_000) });
    if (!res.ok) return skip(`downloading ${ASSET} failed: HTTP ${res.status}`);
    const zip = new Uint8Array(await res.arrayBuffer());
    if (zip.byteLength > MAX_ZIP_BYTES) return skip(`${ASSET} is larger than 25 MB`);

    // List every file but only inflate the manifest (guards against zip bombs).
    const names: string[] = [];
    let files: Record<string, Uint8Array>;
    try {
      files = unzipSync(zip, {
        filter: (file) => {
          if (!file.name.endsWith("/")) names.push(file.name);
          return file.name.split("/").pop() === MANIFEST_FILE && file.originalSize <= MAX_MANIFEST_BYTES;
        },
      });
    } catch (err) {
      return skip(`${ASSET} is not a valid zip: ${(err as Error).message}`);
    }
    // Like the installer: ignore a "./" prefix; the bundle may sit inside a single top-level folder.
    const clean = (n: string) => n.replace(/^\.\//, "");
    const rawPath = names.find((n) => clean(n) === MANIFEST_FILE) ?? names.find((n) => /^[^/]+\/ica-app\.json$/.test(clean(n)));
    if (!rawPath || !files[rawPath]) return skip(`${ASSET} has no ${MANIFEST_FILE}`);
    const prefix = clean(rawPath).slice(0, -MANIFEST_FILE.length);
    const rel = names.map(clean).filter((n) => n.startsWith(prefix)).map((n) => n.slice(prefix.length)).filter(isSafeRelPath);
    let raw: unknown;
    try {
      raw = JSON.parse(new TextDecoder().decode(files[rawPath]));
    } catch {
      return skip(`${MANIFEST_FILE} is not valid JSON`);
    }
    const v = validateManifest(raw, new Set(rel));
    if (!v.manifest) return skip(`invalid manifest: ${v.errors.map((e) => `${e.path || "(root)"} ${e.message}`).join("; ")}`);
    const m = v.manifest;
    if (m.version !== latest.version) return skip(`manifest version ${m.version} does not match release ${latest.rel.tag_name}`);

    const icon = m.icon ? extractIcon(zip, names.find((n) => clean(n) === prefix + m.icon) ?? null) : null;
    if (m.icon && !icon) log(`note ${repo.full_name}: icon ${m.icon} not embedded (larger than ${MAX_ICON_BYTES / 1024} KiB or not svg/png/webp/jpeg)`);

    const cur = curatedByRepo.get(key);
    const dates = installable.map((i) => i.rel.published_at!).sort();
    return {
      repo: repo.full_name,
      id: m.id,
      name: m.name,
      description: m.description ?? repo.description ?? null,
      author: m.author ?? repo.owner.login,
      license: m.license ?? (repo.license?.spdx_id && repo.license.spdx_id !== "NOASSERTION" ? repo.license.spdx_id : null),
      categories: cur?.categories ?? [],
      recommended: !!cur,
      version: m.version,
      immich: m.engines.immich ?? null,
      permissions: m.permissions.immich,
      network: m.permissions.network,
      icon,
      stars: repo.stargazers_count,
      downloads,
      publishedAt: dates[0]!,
      updatedAt: latest.rel.published_at!,
    };

    function skip(reason: string): null {
      log(`skip ${repo.full_name}: ${reason}`);
      return null;
    }
  }

  const queue = [...repos.values()];
  const apps: RegistryApp[] = [];
  await Promise.all(Array.from({ length: opts.concurrency ?? 4 }, async () => {
    for (let repo = queue.shift(); repo; repo = queue.shift()) {
      try {
        const a = await inspect(repo);
        if (a) apps.push(a);
      } catch (err) {
        log(`skip ${repo.full_name}: ${(err as Error).message}`);
      }
    }
  }));
  apps.sort((a, b) => Number(b.recommended) - Number(a.recommended) || b.stars - a.stars || a.repo.localeCompare(b.repo));
  log(`Listed ${apps.length} app(s), ${apps.filter((a) => a.recommended).length} recommended`);
  return { schemaVersion: 1, generatedAt: new Date().toISOString(), topic: TOPIC, apps, blocked: opts.curated.blocked };
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const curatedPath = path.join(import.meta.dirname, "curated.json");
  const { curated, errors } = validateCurated(JSON.parse(fs.readFileSync(curatedPath, "utf8")));
  if (errors.length) {
    for (const e of errors) console.error(`curated.json: ${e}`);
    process.exit(1);
  }
  if (argv.includes("--check")) {
    console.log(`✔ curated.json is valid (${curated.recommended.length} recommended, ${curated.blocked.length} blocked)`);
  } else {
    const outIdx = argv.indexOf("--out");
    const out = path.resolve(outIdx >= 0 && argv[outIdx + 1] ? argv[outIdx + 1]! : "dist/registry.json");
    const reg = await buildRegistry({ curated, token: process.env.GITHUB_TOKEN || null });
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, JSON.stringify(reg, null, 1) + "\n");
    console.log(`✔ Wrote ${out}`);
  }
}
