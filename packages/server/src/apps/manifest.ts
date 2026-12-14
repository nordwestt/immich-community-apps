import semver from "semver";
import { HOST_API_VERSION } from "../services.ts";
import { KNOWN_IMMICH_PERMISSIONS, isDeniedPermission } from "./permissions.ts";

export const MANIFEST_FILE = "ica-app.json";

export type SettingType = "string" | "number" | "boolean" | "select";
export interface SettingDef {
  key: string;
  type: SettingType;
  label: string;
  description?: string;
  default?: string | number | boolean;
  options?: { value: string; label: string }[];
  min?: number;
  max?: number;
  scope?: "user" | "global";
}

export interface AppManifest {
  id: string;
  name: string;
  version: string;
  description?: string;
  author?: string;
  repository?: string;
  homepage?: string;
  license?: string;
  icon?: string;
  entry: string;
  engines: { ica: string; immich?: string };
  permissions: { immich: string[]; network: string[] };
  navigation: { label: string; path: string }[];
  settings: SettingDef[];
}

export interface ValidationResult {
  manifest: AppManifest | null;
  errors: { path: string; message: string }[];
  warnings: { path: string; message: string }[];
}

const ID_RE = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/;
const SETTING_KEY_RE = /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/;
const ORIGIN_RE = /^https:\/\/(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(:\d{1,5})?$/;

export function isSafeRelPath(p: string): boolean {
  if (!p || p.length > 255 || p.startsWith("/") || p.includes("\\") || p.includes("\0")) return false;
  return p.split("/").every((seg) => seg !== "" && seg !== "." && seg !== "..");
}

/**
 * Validate a raw manifest object. `files` (if given) is the set of files in the bundle,
 * used to check that referenced files exist.
 */
export function validateManifest(raw: unknown, files?: Set<string>): ValidationResult {
  const errors: ValidationResult["errors"] = [];
  const warnings: ValidationResult["warnings"] = [];
  const err = (path: string, message: string) => errors.push({ path, message });
  const warn = (path: string, message: string) => warnings.push({ path, message });

  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { manifest: null, errors: [{ path: "", message: "Manifest must be a JSON object" }], warnings };
  }
  const m = raw as Record<string, unknown>;
  const str = (k: string, max: number, required = false): string | undefined => {
    const v = m[k];
    if (v === undefined || v === null) {
      if (required) err(k, "is required");
      return undefined;
    }
    if (typeof v !== "string" || (required && v.trim() === "")) return err(k, "must be a non-empty string"), undefined;
    if (v.length > max) return err(k, `must be at most ${max} characters`), undefined;
    return v;
  };

  const id = str("id", 48, true);
  if (id && !ID_RE.test(id)) err("id", "must be lowercase letters, digits and dashes (e.g. album-wizard)");
  const name = str("name", 60, true);
  const version = str("version", 64, true);
  if (version && !semver.valid(version)) err("version", "must be a valid semver version (e.g. 1.0.0)");
  const description = str("description", 300);
  const author = str("author", 100);
  const repository = str("repository", 300);
  const homepage = str("homepage", 300);
  const license = str("license", 60);
  for (const [k, v] of [["repository", repository], ["homepage", homepage]] as const) {
    if (v && !/^https:\/\//.test(v)) err(k, "must be an https:// URL");
  }
  const icon = str("icon", 255);
  if (icon && !isSafeRelPath(icon)) err("icon", "must be a relative path inside the bundle");
  else if (icon && files && !files.has(icon)) err("icon", `file "${icon}" not found in bundle`);
  const entry = str("entry", 255) ?? "index.html";
  if (!isSafeRelPath(entry) || !entry.endsWith(".html")) err("entry", "must be a relative path to an .html file");
  else if (files && !files.has(entry)) err("entry", `file "${entry}" not found in bundle`);

  // engines
  const engines = m.engines as Record<string, unknown> | undefined;
  let icaRange = "";
  let immichRange: string | undefined;
  if (!engines || typeof engines !== "object") err("engines", "is required, e.g. { \"ica\": \"^1.0.0\" }");
  else {
    if (typeof engines.ica !== "string" || !semver.validRange(engines.ica)) err("engines.ica", "must be a semver range (e.g. ^1.0.0)");
    else icaRange = engines.ica;
    if (engines.immich !== undefined) {
      if (typeof engines.immich !== "string" || !semver.validRange(engines.immich)) err("engines.immich", "must be a semver range (e.g. >=3.0.0 <5.0.0)");
      else immichRange = engines.immich;
    } else warn("engines.immich", "no Immich version range declared; the app will be assumed compatible with any version");
  }

  // permissions
  const perms = (m.permissions ?? {}) as Record<string, unknown>;
  const immichPerms: string[] = [];
  const network: string[] = [];
  if (typeof perms !== "object" || Array.isArray(perms)) err("permissions", "must be an object");
  else {
    const ip = perms.immich ?? [];
    if (!Array.isArray(ip)) err("permissions.immich", "must be an array of Immich permission strings");
    else
      ip.forEach((p, i) => {
        const path = `permissions.immich[${i}]`;
        if (typeof p !== "string") return err(path, "must be a string");
        if (isDeniedPermission(p)) return err(path, `"${p}" cannot be requested by apps`);
        if (!KNOWN_IMMICH_PERMISSIONS.has(p)) {
          if (!/^[a-zA-Z]+(\.[a-zA-Z]+)+$/.test(p)) return err(path, `"${p}" is not an Immich permission`);
          warn(path, `"${p}" is not known to this ICA version; Immich may reject it`);
        }
        if (!immichPerms.includes(p)) immichPerms.push(p);
      });
    const np = perms.network ?? [];
    if (!Array.isArray(np)) err("permissions.network", "must be an array of https origins");
    else
      np.forEach((o, i) => {
        if (typeof o !== "string" || !ORIGIN_RE.test(o)) return err(`permissions.network[${i}]`, "must be an https origin like https://tile.openstreetmap.org (optionally https://*.example.com)");
        network.push(o);
      });
    for (const k of Object.keys(perms)) if (k !== "immich" && k !== "network") warn(`permissions.${k}`, "unknown permission group (ignored)");
  }

  // navigation
  const navigation: AppManifest["navigation"] = [];
  if (m.navigation !== undefined) {
    if (!Array.isArray(m.navigation) || m.navigation.length > 10) err("navigation", "must be an array of at most 10 entries");
    else
      m.navigation.forEach((n, i) => {
        const e = n as Record<string, unknown>;
        if (!e || typeof e.label !== "string" || !e.label || e.label.length > 40) return err(`navigation[${i}].label`, "must be a string (max 40 chars)");
        if (typeof e.path !== "string" || !e.path.startsWith("/") || e.path.length > 200) return err(`navigation[${i}].path`, "must start with /");
        navigation.push({ label: e.label, path: e.path });
      });
  }

  // settings
  const settings: SettingDef[] = [];
  if (m.settings !== undefined) {
    if (!Array.isArray(m.settings) || m.settings.length > 50) err("settings", "must be an array of at most 50 entries");
    else
      m.settings.forEach((s, i) => {
        const p = `settings[${i}]`;
        const e = s as Record<string, unknown>;
        if (!e || typeof e !== "object") return err(p, "must be an object");
        if (typeof e.key !== "string" || !SETTING_KEY_RE.test(e.key)) return err(`${p}.key`, "must be an identifier");
        if (settings.some((x) => x.key === e.key)) return err(`${p}.key`, "is duplicated");
        if (!["string", "number", "boolean", "select"].includes(e.type as string)) return err(`${p}.type`, "must be string|number|boolean|select");
        if (typeof e.label !== "string" || !e.label) return err(`${p}.label`, "is required");
        const def: SettingDef = { key: e.key, type: e.type as SettingType, label: e.label };
        if (typeof e.description === "string") def.description = e.description;
        if (e.scope !== undefined && e.scope !== "user" && e.scope !== "global") return err(`${p}.scope`, "must be user or global");
        def.scope = (e.scope as "user" | "global") ?? "user";
        if (def.type === "select") {
          if (!Array.isArray(e.options) || !e.options.length) return err(`${p}.options`, "select settings need options");
          def.options = (e.options as { value: string; label: string }[]).map((o) => ({ value: String(o.value), label: String(o.label ?? o.value) }));
        }
        if (def.type === "number") {
          if (e.min !== undefined) def.min = Number(e.min);
          if (e.max !== undefined) def.max = Number(e.max);
        }
        if (e.default !== undefined) {
          const check = checkSettingValue(def, e.default);
          if (!check.ok) return err(`${p}.default`, check.message);
          def.default = check.value;
        }
        settings.push(def);
      });
  }

  for (const k of Object.keys(m)) {
    if (!["$schema", "id", "name", "version", "description", "author", "repository", "homepage", "license", "icon", "entry", "engines", "permissions", "navigation", "settings"].includes(k)) {
      warn(k, "unknown field (ignored)");
    }
  }

  if (errors.length) return { manifest: null, errors, warnings };
  const manifest: AppManifest = {
    id: id!, name: name!, version: semver.valid(version!)!, entry,
    engines: { ica: icaRange, ...(immichRange ? { immich: immichRange } : {}) },
    permissions: { immich: immichPerms, network },
    navigation: navigation.length ? navigation : [],
    settings,
    ...(description ? { description } : {}), ...(author ? { author } : {}), ...(repository ? { repository } : {}),
    ...(homepage ? { homepage } : {}), ...(license ? { license } : {}), ...(icon ? { icon } : {}),
  };
  return { manifest, errors, warnings };
}

export function checkSettingValue(def: SettingDef, v: unknown): { ok: true; value: string | number | boolean } | { ok: false; message: string } {
  switch (def.type) {
    case "boolean":
      return typeof v === "boolean" ? { ok: true, value: v } : { ok: false, message: "must be true or false" };
    case "number": {
      if (typeof v !== "number" || !Number.isFinite(v)) return { ok: false, message: "must be a number" };
      if (def.min !== undefined && v < def.min) return { ok: false, message: `must be ≥ ${def.min}` };
      if (def.max !== undefined && v > def.max) return { ok: false, message: `must be ≤ ${def.max}` };
      return { ok: true, value: v };
    }
    case "string":
      return typeof v === "string" && v.length <= 2000 ? { ok: true, value: v } : { ok: false, message: "must be a string (max 2000 chars)" };
    case "select":
      return typeof v === "string" && def.options!.some((o) => o.value === v) ? { ok: true, value: v } : { ok: false, message: "must be one of the options" };
  }
}

export interface Compatibility {
  compatible: boolean;
  reasons: string[];
}

export function checkCompatibility(m: AppManifest, immichVersion: string | null): Compatibility {
  const reasons: string[] = [];
  if (!semver.satisfies(HOST_API_VERSION, m.engines.ica, { includePrerelease: true })) {
    reasons.push(`requires ICA host API ${m.engines.ica}, this host provides ${HOST_API_VERSION}`);
  }
  if (m.engines.immich && immichVersion && !semver.satisfies(immichVersion, m.engines.immich, { includePrerelease: true })) {
    reasons.push(`requires Immich ${m.engines.immich}, connected server is ${immichVersion}`);
  }
  return { compatible: reasons.length === 0, reasons };
}

/** Permissions in `next` that `prev` did not have. */
export function addedPermissions(prev: AppManifest, next: AppManifest): { immich: string[]; network: string[] } {
  return {
    immich: next.permissions.immich.filter((p) => !prev.permissions.immich.includes(p)),
    network: next.permissions.network.filter((p) => !prev.permissions.network.includes(p)),
  };
}
