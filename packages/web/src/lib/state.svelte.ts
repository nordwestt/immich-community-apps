import { api, basePath, type AppSummary, type User } from "./api.ts";

// ---------------------------------------------------------------- routing
function currentPath(): string {
  const p = location.pathname.slice(basePath.length) || "/";
  return p + location.search;
}

export const route = $state({ path: currentPath() });

export function navigate(path: string, opts: { replace?: boolean } = {}) {
  if (path === route.path) return;
  history[opts.replace ? "replaceState" : "pushState"]({}, "", basePath + path);
  route.path = path;
}

window.addEventListener("popstate", () => (route.path = currentPath()));

/** Intercept same-origin <a href="/..."> clicks for SPA navigation. */
export function link(node: HTMLAnchorElement) {
  const onClick = (e: MouseEvent) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || node.target) return;
    const href = node.getAttribute("href");
    if (!href || !href.startsWith("/")) return;
    e.preventDefault();
    navigate(href);
  };
  node.addEventListener("click", onClick);
  return { destroy: () => node.removeEventListener("click", onClick) };
}

// ---------------------------------------------------------------- session & apps
export const session = $state<{ user: User | null; loaded: boolean }>({ user: null, loaded: false });
export const status = $state<{ ica?: { version: string; hostApi: string; devMode: boolean }; immich?: { reachable: boolean; version?: string; error?: string; configured: boolean; urlSource: "env" | "ui" | null; publicUrl: string | null } }>({});
export const apps = $state<{ list: AppSummary[]; loaded: boolean; immichVersion: string | null }>({ list: [], loaded: false, immichVersion: null });

export async function loadStatus() {
  Object.assign(status, await api("GET", "/api/status"));
}

export async function loadSession() {
  try {
    session.user = (await api<{ user: User }>("GET", "/api/auth/me")).user;
  } catch {
    session.user = null;
  }
  session.loaded = true;
}

export async function loadApps() {
  const r = await api<{ apps: AppSummary[]; immichVersion: string | null }>("GET", "/api/apps");
  apps.list = r.apps;
  apps.immichVersion = r.immichVersion;
  apps.loaded = true;
}

// ---------------------------------------------------------------- theme
export type Mode = "light" | "dark";
const stored = localStorage.getItem("ica-theme") as Mode | "auto" | null;
export const theme = $state<{ pref: Mode | "auto"; mode: Mode }>({ pref: stored ?? "auto", mode: "light" });
const mq = matchMedia("(prefers-color-scheme: dark)");
function applyTheme() {
  theme.mode = theme.pref === "auto" ? (mq.matches ? "dark" : "light") : theme.pref;
  document.documentElement.dataset.theme = theme.mode;
}
mq.addEventListener("change", applyTheme);
applyTheme();
export function setTheme(pref: Mode | "auto") {
  theme.pref = pref;
  localStorage.setItem("ica-theme", pref);
  applyTheme();
}

// ---------------------------------------------------------------- layout (dock, full screen)
export const layout = $state<{ dockAutoHide: boolean; fullscreen: boolean; canFullscreen: boolean }>({
  dockAutoHide: localStorage.getItem("ica-dock") === "autohide",
  fullscreen: !!document.fullscreenElement,
  canFullscreen: !!document.fullscreenEnabled,
});
/** When on, the dock slides away and comes back when the pointer reaches the bottom edge, giving apps the full window. */
export function setDockAutoHide(on: boolean) {
  layout.dockAutoHide = on;
  if (on) localStorage.setItem("ica-dock", "autohide");
  else localStorage.removeItem("ica-dock");
}
/** A few of the user's own photos, softly scattered behind the Home page. On unless they turn it off. */
export const home = $state({ photos: localStorage.getItem("ica-home-photos") !== "off" });
export function setHomePhotos(on: boolean) {
  home.photos = on;
  if (on) localStorage.removeItem("ica-home-photos");
  else localStorage.setItem("ica-home-photos", "off");
}
document.addEventListener("fullscreenchange", () => (layout.fullscreen = !!document.fullscreenElement));
/** Puts the whole shell (not just the app frame) in full screen, so toasts and dialogs stay visible. */
export async function toggleFullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch (e) {
    toast(`Full screen isn't available: ${errorMessage(e)}`, "error");
  }
}

/** Tokens pushed into app frames so they match the shell. Keep in sync with app.css. */
export function themeTokens(mode: Mode): Record<string, string> {
  return mode === "dark"
    ? { "--ica-primary": "#adcbfa", "--ica-primary-fg": "#0b1020", "--ica-bg": "#12141a", "--ica-surface": "#1c1f27", "--ica-fg": "#e7e9f0", "--ica-muted": "#9aa1b5", "--ica-border": "#2c303c" }
    : { "--ica-primary": "#4250af", "--ica-primary-fg": "#ffffff", "--ica-bg": "#ffffff", "--ica-surface": "#f4f5fb", "--ica-fg": "#1f2330", "--ica-muted": "#646b82", "--ica-border": "#dfe2ee" };
}

// ---------------------------------------------------------------- toasts & dialogs
export interface Toast { id: number; message: string; type: "info" | "success" | "error"; source?: string }
export const toasts = $state<Toast[]>([]);
let toastSeq = 0;
export function toast(message: string, type: Toast["type"] = "info", opts: { durationMs?: number; source?: string } = {}) {
  const id = ++toastSeq;
  toasts.push({ id, message: String(message).slice(0, 500), type, source: opts.source });
  if (toasts.length > 5) toasts.shift();
  setTimeout(() => {
    const i = toasts.findIndex((t) => t.id === id);
    if (i >= 0) toasts.splice(i, 1);
  }, Math.min(Math.max(opts.durationMs ?? 4000, 1500), 15000));
}

export interface Dialog {
  id: number; title: string; message?: string; confirmText: string; cancelText: string; danger: boolean; source?: string;
  resolve: (ok: boolean) => void;
}
export const dialogs = $state<Dialog[]>([]);
let dialogSeq = 0;
export function confirmDialog(o: { title: string; message?: string; confirmText?: string; cancelText?: string; danger?: boolean; source?: string }): Promise<boolean> {
  return new Promise((resolve) => {
    dialogs.push({
      id: ++dialogSeq, title: String(o.title).slice(0, 200), message: o.message ? String(o.message).slice(0, 2000) : undefined,
      confirmText: String(o.confirmText ?? "OK").slice(0, 40), cancelText: String(o.cancelText ?? "Cancel").slice(0, 40),
      danger: !!o.danger, source: o.source, resolve,
    });
  });
}
export function closeDialog(id: number, ok: boolean) {
  const i = dialogs.findIndex((d) => d.id === id);
  if (i < 0) return;
  const [d] = dialogs.splice(i, 1);
  d!.resolve(ok);
}

export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
