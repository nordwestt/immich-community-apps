import fs from "node:fs";
import path from "node:path";
import { unzipSync } from "fflate";
import semver from "semver";
import { randomToken, sha256 } from "../crypto.ts";
import { HttpError, HOST_API_VERSION, type Services } from "../services.ts";
import { MANIFEST_FILE, addedPermissions, checkCompatibility, isSafeRelPath, validateManifest, type AppManifest, type ValidationResult } from "@immich-community-apps/manifest";
import { appDir, appsRoot, getApp, pruneVersions, upsertApp, type AppRecord } from "./store.ts";

export const RELEASE_ASSET = "ica-app.zip";
const MAX_ZIP_BYTES = 25 * 1024 * 1024;
const MAX_FILES = 2000;
const MAX_UNPACKED_BYTES = 100 * 1024 * 1024;
const STAGING_TTL_MS = 30 * 60 * 1000;

export interface ReleaseInfo {
  tag: string;
  version: string;
  name: string | null;
  url: string | null;
  publishedAt: string | null;
  prerelease: boolean;
  assetUrl: string;
  assetSize: number;
}

export interface Staged {
  stagingId: string;
  source: "github" | "upload";
  repo: string | null;
  release: ReleaseInfo | null;
  manifest: AppManifest;
  warnings: ValidationResult["warnings"];
  sha256: string;
  fileCount: number;
  totalBytes: number;
  expiresAt: number;
}

const staged = new Map<string, Staged>();

export function parseRepo(input: string): string {
  const s = input.trim().replace(/\.git$/, "").replace(/\/+$/, "");
  const m = s.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)(?:\/.*)?$/) ?? s.match(/^([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)$/);
  if (!m) throw new HttpError(400, "invalid_repo", "Enter a GitHub repository URL like https://github.com/owner/repo");
  return `${m[1]}/${m[2]}`;
}

function ghHeaders(svc: Services): Record<string, string> {
  const h: Record<string, string> = { accept: "application/vnd.github+json", "user-agent": "immich-community-apps", "x-github-api-version": "2022-11-28" };
  if (svc.config.githubToken) h.authorization = `Bearer ${svc.config.githubToken}`;
  return h;
}

async function ghJson<T>(svc: Services, url: string): Promise<T> {
  let res: Response;
  try {
    res = await svc.fetch(url, { headers: ghHeaders(svc), signal: AbortSignal.timeout(20_000) });
  } catch (e) {
    throw new HttpError(502, "github_unreachable", `Could not reach GitHub: ${(e as Error).message}`);
  }
  if (res.status === 404) throw new HttpError(404, "github_not_found", "Repository not found (or it is private)");
  if (res.status === 403 || res.status === 429) {
    const reset = res.headers.get("x-ratelimit-reset");
    throw new HttpError(429, "github_rate_limited",
      `GitHub rate limit reached${reset ? `, resets at ${new Date(Number(reset) * 1000).toISOString()}` : ""}. Set GITHUB_TOKEN to raise the limit.`);
  }
  if (!res.ok) throw new HttpError(502, "github_error", `GitHub returned HTTP ${res.status}`);
  return (await res.json()) as T;
}

interface GhRelease {
  tag_name: string; name: string | null; html_url: string; draft: boolean; prerelease: boolean; published_at: string | null;
  assets: { name: string; browser_download_url: string; size: number }[];
}

export function tagToVersion(tag: string): string | null {
  return semver.valid(tag.replace(/^v/i, ""));
}

/** List installable releases (newest first). */
export async function listReleases(svc: Services, repo: string, includePrerelease = svc.config.allowPrerelease): Promise<ReleaseInfo[]> {
  const rels = await ghJson<GhRelease[]>(svc, `${svc.config.githubApi}/repos/${repo}/releases?per_page=30`);
  const out: ReleaseInfo[] = [];
  for (const r of rels) {
    if (r.draft || (r.prerelease && !includePrerelease)) continue;
    const version = tagToVersion(r.tag_name);
    const asset = r.assets.find((a) => a.name === RELEASE_ASSET);
    if (!version || !asset) continue;
    out.push({ tag: r.tag_name, version, name: r.name, url: r.html_url, publishedAt: r.published_at, prerelease: r.prerelease, assetUrl: asset.browser_download_url, assetSize: asset.size });
  }
  return out.sort((a, b) => semver.rcompare(a.version, b.version));
}

export async function resolveRelease(svc: Services, repo: string, version?: string): Promise<ReleaseInfo> {
  const rels = await listReleases(svc, repo, svc.config.allowPrerelease || !!version);
  const rel = version ? rels.find((r) => r.version === semver.valid(version)) : rels[0];
  if (!rel) {
    throw new HttpError(404, "no_release_asset",
      version ? `Release ${version} with an ${RELEASE_ASSET} asset was not found in ${repo}`
        : `${repo} has no GitHub release with an "${RELEASE_ASSET}" asset. App authors: publish a release with the built bundle attached (see the template's release workflow).`);
  }
  return rel;
}

async function download(svc: Services, url: string): Promise<Uint8Array> {
  let res: Response;
  try {
    res = await svc.fetch(url, { headers: { "user-agent": "immich-community-apps", accept: "application/octet-stream" }, redirect: "follow", signal: AbortSignal.timeout(60_000) });
  } catch (e) {
    throw new HttpError(502, "download_failed", `Download failed: ${(e as Error).message}`);
  }
  if (!res.ok || !res.body) throw new HttpError(502, "download_failed", `Download failed with HTTP ${res.status}`);
  const len = Number(res.headers.get("content-length") ?? 0);
  if (len > MAX_ZIP_BYTES) throw new HttpError(413, "bundle_too_large", `Bundle exceeds ${MAX_ZIP_BYTES / 1024 / 1024} MB`);
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    total += chunk.byteLength;
    if (total > MAX_ZIP_BYTES) throw new HttpError(413, "bundle_too_large", `Bundle exceeds ${MAX_ZIP_BYTES / 1024 / 1024} MB`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** Unzip with limits. Strips a single top-level folder if the manifest lives inside it. */
export function unpack(zip: Uint8Array): Map<string, Uint8Array> {
  if (zip.byteLength > MAX_ZIP_BYTES) throw new HttpError(413, "bundle_too_large", "Bundle too large");
  let count = 0;
  let declared = 0;
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(zip, {
      filter: (f) => {
        if (f.name.endsWith("/")) return false;
        count++;
        declared += f.originalSize;
        if (count > MAX_FILES) throw new HttpError(413, "bundle_too_many_files", `Bundle has more than ${MAX_FILES} files`);
        if (declared > MAX_UNPACKED_BYTES) throw new HttpError(413, "bundle_too_large", "Bundle unpacks to more than 100 MB");
        return true;
      },
    });
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(400, "invalid_zip", `Not a valid zip archive: ${(e as Error).message}`);
  }
  let files = new Map<string, Uint8Array>();
  let actual = 0;
  for (const [name, data] of Object.entries(entries)) {
    const clean = name.replace(/^\.\//, "");
    if (clean.startsWith("__MACOSX/") || clean.endsWith(".DS_Store")) continue;
    if (!isSafeRelPath(clean)) throw new HttpError(400, "unsafe_path", `Bundle contains an unsafe path: ${name}`);
    actual += data.byteLength;
    if (actual > MAX_UNPACKED_BYTES) throw new HttpError(413, "bundle_too_large", "Bundle unpacks to more than 100 MB");
    files.set(clean, data);
  }
  if (!files.has(MANIFEST_FILE)) {
    const tops = new Set([...files.keys()].map((k) => k.split("/")[0]));
    const [only] = tops;
    if (tops.size === 1 && files.has(`${only}/${MANIFEST_FILE}`)) {
      const stripped = new Map<string, Uint8Array>();
      for (const [k, v] of files) stripped.set(k.slice(only!.length + 1), v);
      files = stripped;
    }
  }
  if (!files.has(MANIFEST_FILE)) throw new HttpError(400, "invalid_manifest", `Bundle has no ${MANIFEST_FILE} at its root`);
  return files;
}

export function parseBundleManifest(files: Map<string, Uint8Array>): ValidationResult {
  let raw: unknown;
  try {
    raw = JSON.parse(Buffer.from(files.get(MANIFEST_FILE)!).toString("utf8"));
  } catch (e) {
    return { manifest: null, errors: [{ path: "", message: `${MANIFEST_FILE} is not valid JSON: ${(e as Error).message}` }], warnings: [] };
  }
  return validateManifest(raw, new Set(files.keys()));
}

function stagingDir(svc: Services, stagingId: string): string {
  return path.join(svc.config.dataDir, "staging", stagingId);
}

function cleanupStaging(svc: Services): void {
  const now = Date.now();
  for (const [id, s] of staged) {
    if (s.expiresAt < now) {
      staged.delete(id);
      fs.rmSync(stagingDir(svc, id), { recursive: true, force: true });
    }
  }
}

/** Validate a bundle and put it in staging. Nothing is installed until `commitStaged`. */
export function stageBundle(svc: Services, zip: Uint8Array, source: Staged["source"], repo: string | null, release: ReleaseInfo | null): Staged {
  cleanupStaging(svc);
  const files = unpack(zip);
  const v = parseBundleManifest(files);
  if (!v.manifest) throw new HttpError(422, "invalid_manifest", "The app manifest is invalid", v.errors);
  if (release && v.manifest.version !== release.version) {
    throw new HttpError(422, "version_mismatch", `Manifest version ${v.manifest.version} does not match release tag ${release.tag}`);
  }
  const stagingId = randomToken(16);
  const dir = stagingDir(svc, stagingId);
  let total = 0;
  for (const [rel, data] of files) {
    const out = path.join(dir, rel);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, data);
    total += data.byteLength;
  }
  const s: Staged = {
    stagingId, source, repo, release, manifest: v.manifest, warnings: v.warnings, sha256: sha256(zip),
    fileCount: files.size, totalBytes: total, expiresAt: Date.now() + STAGING_TTL_MS,
  };
  staged.set(stagingId, s);
  return s;
}

export async function stageFromGithub(svc: Services, repoInput: string, version?: string): Promise<Staged> {
  const repo = parseRepo(repoInput);
  const release = await resolveRelease(svc, repo, version);
  if (release.assetSize > MAX_ZIP_BYTES) throw new HttpError(413, "bundle_too_large", `Bundle exceeds ${MAX_ZIP_BYTES / 1024 / 1024} MB`);
  const zip = await download(svc, release.assetUrl);
  return stageBundle(svc, zip, "github", repo, release);
}

export function getStaged(stagingId: string): Staged | null {
  return staged.get(stagingId) ?? null;
}

export function discardStaged(svc: Services, stagingId: string): void {
  staged.delete(stagingId);
  fs.rmSync(stagingDir(svc, stagingId), { recursive: true, force: true });
}

/** A preview for the consent screen, including what changes relative to an installed version. */
export function describeStaged(svc: Services, s: Staged, immichVersion: string | null) {
  const existing = getApp(svc, s.manifest.id);
  return {
    stagingId: s.stagingId,
    source: s.source,
    repo: s.repo,
    release: s.release,
    manifest: s.manifest,
    warnings: s.warnings,
    sha256: s.sha256,
    fileCount: s.fileCount,
    totalBytes: s.totalBytes,
    compatibility: checkCompatibility(s.manifest, immichVersion, HOST_API_VERSION),
    existing: existing ? { version: existing.version, source: existing.source, repo: existing.repo } : null,
    addedPermissions: existing ? addedPermissions(existing.manifest, s.manifest) : null,
  };
}

export function commitStaged(svc: Services, stagingId: string, opts: { force?: boolean; immichVersion: string | null }): AppRecord {
  const s = staged.get(stagingId);
  if (!s) throw new HttpError(404, "staging_expired", "This install preview expired. Start the install again.");
  const compat = checkCompatibility(s.manifest, opts.immichVersion, HOST_API_VERSION);
  if (!compat.compatible && !opts.force) throw new HttpError(409, "incompatible", `Incompatible: ${compat.reasons.join("; ")}`, compat.reasons);
  const existing = getApp(svc, s.manifest.id);
  if (existing && existing.source === "github" && s.source === "github" && existing.repo && s.repo && existing.repo.toLowerCase() !== s.repo.toLowerCase()) {
    throw new HttpError(409, "id_conflict", `An app with id "${s.manifest.id}" is already installed from ${existing.repo}. Uninstall it first.`);
  }
  const target = appDir(svc, s.manifest.id, s.manifest.version);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.rmSync(target, { recursive: true, force: true });
  fs.renameSync(stagingDir(svc, stagingId), target);
  staged.delete(stagingId);

  const previousVersion = existing && existing.version !== s.manifest.version ? existing.version : existing?.previousVersion ?? null;
  upsertApp(svc, {
    id: s.manifest.id,
    source: s.source,
    repo: s.repo,
    version: s.manifest.version,
    manifest: s.manifest,
    enabled: existing ? existing.enabled : true,
    sha256: s.sha256,
    devUrl: null,
    previousVersion,
    availableVersion: null,
    availableManifest: null,
    lastCheckedAt: Date.now(),
    lastError: null,
    installedAt: existing?.installedAt,
  });
  pruneVersions(svc, s.manifest.id, [s.manifest.version, previousVersion]);
  svc.log.info(`Installed ${s.manifest.id}@${s.manifest.version} from ${s.repo ?? s.source}`);
  return getApp(svc, s.manifest.id)!;
}

/** Re-activate the previously installed version (kept on disk). */
export function rollback(svc: Services, id: string): AppRecord {
  const a = getApp(svc, id);
  if (!a || !a.previousVersion) throw new HttpError(409, "no_previous_version", "No previous version to roll back to");
  const dir = appDir(svc, id, a.previousVersion);
  const raw = JSON.parse(fs.readFileSync(path.join(dir, MANIFEST_FILE), "utf8"));
  const v = validateManifest(raw);
  if (!v.manifest) throw new HttpError(500, "invalid_manifest", "Previous version manifest is invalid");
  upsertApp(svc, { ...a, version: a.previousVersion, manifest: v.manifest, previousVersion: a.version, availableVersion: null, availableManifest: null });
  return getApp(svc, id)!;
}

export function ensureAppsRoot(svc: Services): void {
  fs.mkdirSync(appsRoot(svc), { recursive: true });
}
