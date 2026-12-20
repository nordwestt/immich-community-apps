import { normalizeImmichUrl } from "./config.ts";
import type { DB } from "./db.ts";
import { ImmichClient, versionString } from "./immich.ts";
import { HttpError, type Services } from "./services.ts";
import { _resetVersionCache } from "./apps/updates.ts";

/**
 * The Immich URL comes from IMMICH_URL when it is set ("env"). Otherwise it is set in the UI and kept in
 * kv_settings ("ui"): on first run by whoever opens ICA, and after that only by an Immich administrator.
 */
export type ImmichUrlSource = "env" | "ui" | null;

const KEY = "immich_url";

export function storedImmichUrl(db: DB): string | null {
  const row = db.prepare("SELECT value FROM kv_settings WHERE key = ?").get(KEY) as { value: string } | undefined;
  return row?.value || null;
}

export function immichUrlSource(svc: Services): ImmichUrlSource {
  if (svc.config.immichUrl) return "env";
  return svc.immich.baseUrl ? "ui" : null;
}

/** Check that `raw` points at an Immich server, then store it and switch to it. Returns the Immich version. */
export async function setImmichUrl(svc: Services, raw: unknown, opts: { firstRun?: boolean } = {}): Promise<{ url: string; version: string }> {
  const assertFirstRun = () => {
    if (opts.firstRun && svc.immich.baseUrl) throw new HttpError(409, "already_set_up", "The Immich URL is already set. An Immich administrator can change it in Settings.");
  };
  assertFirstRun();
  if (svc.config.immichUrl) {
    throw new HttpError(409, "immich_url_from_env", "The Immich URL is set with the IMMICH_URL environment variable. Change it there.");
  }
  if (typeof raw !== "string" || !raw.trim()) throw new HttpError(400, "bad_request", "Enter the URL of your Immich server");
  let url: string;
  try {
    url = normalizeImmichUrl(raw);
  } catch (e) {
    throw new HttpError(400, "bad_url", (e as Error).message);
  }
  let version: string;
  try {
    const v = await new ImmichClient(url, 10_000).version();
    if (typeof v?.major !== "number") throw new Error("it doesn't look like an Immich server");
    version = versionString(v);
  } catch (e) {
    throw new HttpError(400, "immich_unreachable", `Could not reach Immich at ${url}: ${(e as Error).message}`);
  }
  assertFirstRun(); // again: another request may have finished setup while we were checking
  svc.db.prepare("INSERT INTO kv_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(KEY, url);
  svc.immich.baseUrl = url;
  _resetVersionCache();
  svc.log.info(`Immich URL set to ${url} (Immich ${version})`);
  return { url, version };
}
