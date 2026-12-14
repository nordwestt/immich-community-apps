import fs from "node:fs";
import path from "node:path";
import type { Services } from "../services.ts";
import type { AppManifest } from "@immich-community-apps/manifest";

export interface AppRecord {
  id: string;
  source: "github" | "upload" | "dev";
  repo: string | null;
  version: string;
  manifest: AppManifest;
  enabled: boolean;
  sha256: string | null;
  devUrl: string | null;
  previousVersion: string | null;
  availableVersion: string | null;
  availableManifest: AppManifest | null;
  lastCheckedAt: number | null;
  lastError: string | null;
  installedAt: number;
  updatedAt: number;
}

interface Row {
  id: string; source: string; repo: string | null; version: string; manifest: string; enabled: number; sha256: string | null;
  dev_url: string | null; previous_version: string | null; available_version: string | null; available_manifest: string | null;
  last_checked_at: number | null; last_error: string | null; installed_at: number; updated_at: number;
}

function fromRow(r: Row): AppRecord {
  return {
    id: r.id, source: r.source as AppRecord["source"], repo: r.repo, version: r.version, manifest: JSON.parse(r.manifest),
    enabled: !!r.enabled, sha256: r.sha256, devUrl: r.dev_url, previousVersion: r.previous_version,
    availableVersion: r.available_version, availableManifest: r.available_manifest ? JSON.parse(r.available_manifest) : null,
    lastCheckedAt: r.last_checked_at, lastError: r.last_error, installedAt: r.installed_at, updatedAt: r.updated_at,
  };
}

export function listApps(svc: Services): AppRecord[] {
  return (svc.db.prepare("SELECT * FROM apps ORDER BY id").all() as unknown as Row[]).map(fromRow);
}

export function getApp(svc: Services, id: string): AppRecord | null {
  const r = svc.db.prepare("SELECT * FROM apps WHERE id = ?").get(id) as Row | undefined;
  return r ? fromRow(r) : null;
}

export function upsertApp(svc: Services, a: Omit<AppRecord, "installedAt" | "updatedAt"> & { installedAt?: number }): void {
  const now = Date.now();
  svc.db.prepare(
    `INSERT INTO apps (id, source, repo, version, manifest, enabled, sha256, dev_url, previous_version, available_version,
       available_manifest, last_checked_at, last_error, installed_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET source=excluded.source, repo=excluded.repo, version=excluded.version, manifest=excluded.manifest,
       enabled=excluded.enabled, sha256=excluded.sha256, dev_url=excluded.dev_url, previous_version=excluded.previous_version,
       available_version=excluded.available_version, available_manifest=excluded.available_manifest,
       last_checked_at=excluded.last_checked_at, last_error=excluded.last_error, updated_at=excluded.updated_at`,
  ).run(
    a.id, a.source, a.repo, a.version, JSON.stringify(a.manifest), a.enabled ? 1 : 0, a.sha256, a.devUrl, a.previousVersion,
    a.availableVersion, a.availableManifest ? JSON.stringify(a.availableManifest) : null, a.lastCheckedAt, a.lastError,
    a.installedAt ?? now, now,
  );
}

export function patchApp(svc: Services, id: string, patch: Partial<Pick<AppRecord, "enabled" | "availableVersion" | "availableManifest" | "lastCheckedAt" | "lastError">>): void {
  const a = getApp(svc, id);
  if (!a) return;
  upsertApp(svc, { ...a, ...patch });
}

export function deleteAppRow(svc: Services, id: string): void {
  svc.db.prepare("DELETE FROM apps WHERE id = ?").run(id);
}

export function appsRoot(svc: Services): string {
  return path.join(svc.config.dataDir, "apps");
}

export function appDir(svc: Services, id: string, version: string): string {
  return path.join(appsRoot(svc), id, version);
}

/** Remove all versions except the ones listed. */
export function pruneVersions(svc: Services, id: string, keep: (string | null)[]): void {
  const dir = path.join(appsRoot(svc), id);
  if (!fs.existsSync(dir)) return;
  for (const v of fs.readdirSync(dir)) {
    if (!keep.includes(v)) fs.rmSync(path.join(dir, v), { recursive: true, force: true });
  }
}

export function removeAppFiles(svc: Services, id: string): void {
  fs.rmSync(path.join(appsRoot(svc), id), { recursive: true, force: true });
}
