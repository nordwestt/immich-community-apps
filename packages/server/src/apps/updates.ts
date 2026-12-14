import semver from "semver";
import type { Services } from "../services.ts";
import { versionString } from "../immich.ts";
import { listReleases } from "./installer.ts";
import { listApps, patchApp, type AppRecord } from "./store.ts";
import { blockFor, getRegistry } from "./registry.ts";

let immichVersionCache: { v: string | null; at: number } | null = null;

export async function getImmichVersion(svc: Services, force = false): Promise<string | null> {
  if (!force && immichVersionCache && Date.now() - immichVersionCache.at < 5 * 60_000) return immichVersionCache.v;
  try {
    immichVersionCache = { v: versionString(await svc.immich.version()), at: Date.now() };
  } catch {
    immichVersionCache = { v: immichVersionCache?.v ?? null, at: Date.now() };
  }
  return immichVersionCache.v;
}

export function _resetVersionCache(): void {
  immichVersionCache = null;
}

/** Check GitHub for a newer release. Never installs anything. */
export async function checkForUpdate(svc: Services, app: AppRecord): Promise<AppRecord> {
  if (app.source !== "github" || !app.repo) return app;
  try {
    const rels = await listReleases(svc, app.repo);
    const newest = rels[0];
    const avail = newest && semver.gt(newest.version, app.version) ? newest.version : null;
    patchApp(svc, app.id, { availableVersion: avail, availableManifest: null, lastCheckedAt: Date.now(), lastError: null });
  } catch (e) {
    patchApp(svc, app.id, { lastCheckedAt: Date.now(), lastError: (e as Error).message });
  }
  return { ...app, ...listApps(svc).find((a) => a.id === app.id)! };
}

export async function checkAllUpdates(svc: Services): Promise<void> {
  for (const app of listApps(svc)) await checkForUpdate(svc, app);
  // Disable apps the curated registry has flagged as critical (e.g. known malicious).
  try {
    const reg = await getRegistry(svc, true);
    for (const app of listApps(svc)) {
      const b = blockFor(reg, app.repo);
      if (b?.severity === "critical" && app.enabled) {
        patchApp(svc, app.id, { enabled: false, lastError: `Disabled: flagged by the registry as critical: ${b.reason}` });
        svc.log.warn(`Disabled ${app.id}: registry flagged ${app.repo} as critical (${b.reason})`);
      }
    }
  } catch { /* registry optional */ }
}

export function startBackgroundJobs(svc: Services): () => void {
  const hours = svc.config.updateCheckHours;
  if (hours <= 0) return () => {};
  const first = setTimeout(() => void checkAllUpdates(svc).catch((e) => svc.log.warn("Update check failed", e)), 60_000);
  const timer = setInterval(() => void checkAllUpdates(svc).catch((e) => svc.log.warn("Update check failed", e)), hours * 3_600_000);
  first.unref();
  timer.unref();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
