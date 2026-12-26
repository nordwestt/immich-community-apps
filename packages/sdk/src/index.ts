import { PROTOCOL_VERSION, type Events, type InitContext, type Methods, type RpcEvent, type RpcResponse, type ThemeInfo, type ImmichResponse, type StorageOp } from "./protocol.ts";
import type { Album, Asset, BulkIdResult, MetadataSearchParams, Person, Place, SearchResult, ServerVersion, SmartSearchParams, ThumbnailSize, UpdateAlbumParams, UpdateAssetParams, UpdateManyAssetsParams, User } from "./immich-types.ts";

export type * from "./immich-types.ts";
export type { ThemeInfo, InitContext } from "./protocol.ts";

/**
 * The current user's role in an album: "owner", "editor" or "viewer", or null if the album isn't shared with them.
 * Owners can do everything; editors can add and remove photos but not rename, describe or change the cover;
 * viewers can only look. Pass `ctx.user.id`.
 */
export function albumRole(album: Pick<Album, "ownerId" | "albumUsers">, userId: string): "owner" | "editor" | "viewer" | null {
  if (album.ownerId === userId) return "owner";
  return album.albumUsers?.find((u) => u.user.id === userId)?.role ?? null;
}

/** Error thrown by every SDK call. `code` is stable; `status` is the HTTP status when it came from Immich or the host. */
export class IcaError extends Error {
  code: string;
  status?: number;
  details?: unknown;
  constructor(code: string, message: string, status?: number, details?: unknown) {
    super(message);
    this.name = "IcaError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

type Unsubscribe = () => void;
type Cleanup = void | (() => void);

export interface AppContext {
  /** Information about this app, as installed. */
  app: InitContext["app"];
  /** The signed-in Immich user. */
  user: InitContext["user"];
  host: InitContext["host"];
  /** The permissions the user granted (from your manifest). */
  permissions: InitContext["permissions"];
  immich: ImmichApi;
  storage: StorageApi;
  settings: SettingsApi;
  ui: UiApi;
  router: RouterApi;
  theme: ThemeApi;
}

export interface ImmichApi {
  /**
   * Call any Immich API endpoint (path relative to /api, e.g. "/search/smart").
   * Your app's scoped Immich API key is used; calls outside the granted permissions fail with code "permission_denied".
   */
  request<T = unknown>(method: string, path: string, opts?: { query?: Record<string, string | number | boolean | undefined | null | string[]>; body?: unknown }): Promise<T>;
  search: {
    /** CLIP / natural-language search. Requires `asset.read`. */
    smart(params: SmartSearchParams): Promise<SearchResult>;
    /** Metadata search. Requires `asset.read`. */
    metadata(params: MetadataSearchParams): Promise<SearchResult>;
    /** Look up places by name in Immich's built-in place database (up to 20). Requires `asset.read`. */
    places(name: string): Promise<Place[]>;
  };
  assets: {
    get(id: string): Promise<Asset>;
    /** URL usable in <img src>. Requires `asset.view`. Synchronous, cache-friendly. */
    thumbnailUrl(id: string, size?: ThumbnailSize): string;
    /** Change one photo's date, location, description, rating… Requires `asset.update`, and only the photo's owner may do it. */
    update(id: string, params: UpdateAssetParams): Promise<Asset>;
    /**
     * Give many photos the same values, or shift their dates with `dateTimeRelative`. Requires `asset.update`.
     * Immich refuses the whole call if the user doesn't own every photo.
     */
    updateMany(ids: string[], params: UpdateManyAssetsParams): Promise<void>;
  };
  albums: {
    list(opts?: { shared?: boolean }): Promise<Album[]>;
    get(id: string): Promise<Album>;
    create(params: { albumName: string; description?: string; assetIds?: string[] }): Promise<Album>;
    /** Requires `albumAsset.create`. */
    addAssets(albumId: string, assetIds: string[]): Promise<BulkIdResult[]>;
    /** Remove photos from an album; the photos stay in the library. Requires `albumAsset.delete`. */
    removeAssets(albumId: string, assetIds: string[]): Promise<BulkIdResult[]>;
    /** Rename, change the description or set the cover. Requires `album.update`, and only the album's owner may do it. */
    update(albumId: string, params: UpdateAlbumParams): Promise<Album>;
    /** One page of an album's photos (via metadata search, so it scales to large albums). Requires `asset.read`. */
    assets(albumId: string, opts?: { page?: number; size?: number; order?: "asc" | "desc"; withExif?: boolean }): Promise<SearchResult>;
  };
  people: { list(opts?: { withHidden?: boolean; page?: number; size?: number }): Promise<{ people: Person[]; total: number }> };
  users: { me(): Promise<User> };
  server: { version(): Promise<ServerVersion> };
}

export interface StorageApi {
  get<T = unknown>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
  keys(prefix?: string): Promise<string[]>;
  clear(): Promise<void>;
  usage(): Promise<{ bytes: number; keys: number; quotaBytes: number }>;
}

export interface SettingsApi {
  /** Current values of the settings declared in your manifest (defaults applied). */
  get<T extends Record<string, unknown> = Record<string, unknown>>(): T;
  refresh(): Promise<Record<string, unknown>>;
  onChange(cb: (values: Record<string, unknown>) => void): Unsubscribe;
}

export interface UiApi {
  toast(message: string, opts?: { type?: "info" | "success" | "error"; durationMs?: number }): void;
  /** Host-drawn confirmation dialog (outside your frame, so it can't be spoofed). */
  confirm(opts: { title: string; message?: string; confirmText?: string; cancelText?: string; danger?: boolean }): Promise<boolean>;
  setTitle(title: string | null): void;
  /** Ask the host to open an external https URL in a new tab (the user is asked first). */
  openExternal(url: string): Promise<boolean>;
  /** Open an asset/album/person in the Immich web UI (requires IMMICH_PUBLIC_URL on the host). */
  openInImmich(kind: "asset" | "album" | "person", id: string): Promise<boolean>;
}

export interface RouterApi {
  /** Current in-app path, e.g. "/" or "/history". Mirrored in the host URL for deep links. */
  readonly path: string;
  navigate(path: string, opts?: { replace?: boolean }): void;
  onChange(cb: (path: string) => void): Unsubscribe;
}

export interface ThemeApi {
  readonly mode: "light" | "dark";
  readonly tokens: Record<string, string>;
  onChange(cb: (theme: ThemeInfo) => void): Unsubscribe;
}

// ---------------------------------------------------------------- transport

class Bridge {
  private port: MessagePort;
  private seq = 0;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: unknown) => void }>();
  private listeners = new Map<string, Set<(d: unknown) => void>>();

  constructor(port: MessagePort) {
    this.port = port;
    port.onmessage = (e: MessageEvent) => {
      const msg = e.data as RpcResponse | RpcEvent;
      if ("event" in msg) {
        this.listeners.get(msg.event)?.forEach((cb) => cb(msg.data));
        return;
      }
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.error) p.reject(new IcaError(msg.error.code, msg.error.message, msg.error.status, msg.error.details));
      else p.resolve(msg.result);
    };
  }

  call<M extends keyof Methods>(method: M, params: Methods[M][0]): Promise<Methods[M][1]> {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.port.postMessage({ id, method, params });
    });
  }

  on<E extends keyof Events>(event: E, cb: (d: Events[E]) => void): Unsubscribe {
    let set = this.listeners.get(event);
    if (!set) this.listeners.set(event, (set = new Set()));
    set.add(cb as (d: unknown) => void);
    return () => set!.delete(cb as (d: unknown) => void);
  }
}

let connecting: Promise<AppContext> | null = null;

/**
 * Connect to the ICA host. Resolves once the host has sent the app context.
 * Safe to call multiple times (returns the same context).
 */
export function connect(opts: { timeoutMs?: number } = {}): Promise<AppContext> {
  if (connecting) return connecting;
  connecting = new Promise<AppContext>((resolve, reject) => {
    if (typeof window === "undefined" || window.parent === window) {
      reject(new IcaError("not_in_host", "This is an Immich Community App. Open it from Immich Community Apps, not directly."));
      return;
    }
    const timer = setTimeout(() => {
      window.removeEventListener("message", onMessage);
      reject(new IcaError("timeout", "The ICA host did not respond. Is this app running inside Immich Community Apps?"));
    }, opts.timeoutMs ?? 10_000);
    function onMessage(e: MessageEvent) {
      if (e.source !== window.parent || !e.data || e.data.type !== "ica:init" || !e.ports[0]) return;
      window.removeEventListener("message", onMessage);
      clearTimeout(timer);
      resolve(createContext(new Bridge(e.ports[0]), e.data.context as InitContext));
    }
    window.addEventListener("message", onMessage);
    window.parent.postMessage({ type: "ica:ready", protocol: PROTOCOL_VERSION }, "*");
  });
  return connecting;
}

function toQuery(q?: Record<string, unknown>): Record<string, string | string[]> | undefined {
  if (!q) return undefined;
  const out: Record<string, string | string[]> = {};
  for (const [k, v] of Object.entries(q)) {
    if (v === undefined || v === null) continue;
    out[k] = Array.isArray(v) ? v.map(String) : String(v);
  }
  return out;
}

function createContext(bridge: Bridge, init: InitContext): AppContext {
  let mediaBase = init.mediaBase;
  let settings = { ...init.settings };
  let path = init.route || "/";
  let theme: ThemeInfo = init.theme;
  applyTheme(theme);

  // Refresh the signed media token well before it expires.
  setInterval(() => {
    bridge.call("media.token", undefined).then((r) => (mediaBase = r.mediaBase)).catch(() => undefined);
  }, 6 * 3_600_000);

  const routeListeners = new Set<(p: string) => void>();
  bridge.on("nav.change", ({ path: p }) => {
    path = p;
    routeListeners.forEach((cb) => cb(p));
  });
  const themeListeners = new Set<(t: ThemeInfo) => void>();
  bridge.on("theme.change", (t) => {
    theme = t;
    applyTheme(t);
    themeListeners.forEach((cb) => cb(t));
  });
  const settingsListeners = new Set<(s: Record<string, unknown>) => void>();
  bridge.on("settings.change", (s) => {
    settings = { ...s };
    settingsListeners.forEach((cb) => cb(settings));
  });

  const request = async <T>(method: string, p: string, opts: { query?: Record<string, unknown>; body?: unknown } = {}): Promise<T> => {
    const res: ImmichResponse = await bridge.call("immich.request", { method: method.toUpperCase(), path: p, query: toQuery(opts.query), body: opts.body });
    if (res.status >= 400) {
      const msg = (res.body as { message?: unknown } | null)?.message;
      const text = Array.isArray(msg) ? msg.join(", ") : typeof msg === "string" ? msg : `Immich returned HTTP ${res.status}`;
      const code = res.status === 403 ? "permission_denied" : res.status === 404 ? "not_found" : res.status === 401 ? "unauthorized" : "immich_error";
      throw new IcaError(code, text, res.status, res.body);
    }
    return res.body as T;
  };

  const searchResult = (r: { assets: SearchResult }): SearchResult => ({
    items: r.assets.items, count: r.assets.count, total: r.assets.total, nextPage: r.assets.nextPage,
  });

  // Immich 4 replaced PUT /assets and PUT /assets/:id with PATCH; Immich 3 only knows PUT.
  const assetUpdateMethod = Number.parseInt(init.host.immichVersion ?? "", 10) >= 4 ? "PATCH" : "PUT";

  const immich: ImmichApi = {
    request,
    search: {
      smart: async (params) => searchResult(await request("POST", "/search/smart", { body: params })),
      metadata: async (params) => searchResult(await request("POST", "/search/metadata", { body: params })),
      places: (name) => request("GET", "/search/places", { query: { name } }),
    },
    assets: {
      get: (id) => request("GET", `/assets/${encodeURIComponent(id)}`),
      thumbnailUrl: (id, size = "thumbnail") => `${mediaBase}/assets/${encodeURIComponent(id)}/thumbnail?size=${size}`,
      update: (id, params) => request(assetUpdateMethod, `/assets/${encodeURIComponent(id)}`, { body: params }),
      updateMany: async (ids, params) => {
        // Batches keep each call well under the host's 30 s limit.
        for (let i = 0; i < ids.length; i += 500) await request(assetUpdateMethod, "/assets", { body: { ...params, ids: ids.slice(i, i + 500) } });
      },
    },
    albums: {
      list: (o = {}) => request("GET", "/albums", { query: o.shared === undefined ? {} : { shared: o.shared } }),
      get: (id) => request("GET", `/albums/${encodeURIComponent(id)}`),
      create: (params) => request("POST", "/albums", { body: params }),
      addAssets: (albumId, ids) => request("PUT", `/albums/${encodeURIComponent(albumId)}/assets`, { body: { ids } }),
      removeAssets: (albumId, ids) => request("DELETE", `/albums/${encodeURIComponent(albumId)}/assets`, { body: { ids } }),
      update: (albumId, params) => request("PATCH", `/albums/${encodeURIComponent(albumId)}`, { body: params }),
      assets: async (albumId, o = {}) => searchResult(await request("POST", "/search/metadata", { body: { ...o, albumIds: [albumId] } })),
    },
    people: { list: (o = {}) => request("GET", "/people", { query: o }) },
    users: { me: () => request("GET", "/users/me") },
    server: { version: () => request("GET", "/server/version") },
  };

  const st = <T>(op: StorageOp) => bridge.call("storage", op) as Promise<T>;
  const storage: StorageApi = {
    get: async <T>(key: string) => {
      const r = await st<{ value: T; exists: boolean }>({ op: "get", key });
      return r.exists ? r.value : undefined;
    },
    set: async (key, value) => void (await st({ op: "set", key, value })),
    delete: async (key) => void (await st({ op: "delete", key })),
    keys: async (prefix) => (await st<{ keys: string[] }>({ op: "keys", prefix })).keys,
    clear: async () => void (await st({ op: "clear" })),
    usage: () => st({ op: "usage" }),
  };

  return {
    app: init.app,
    user: init.user,
    host: init.host,
    permissions: init.permissions,
    immich,
    storage,
    settings: {
      get: <T extends Record<string, unknown>>() => ({ ...settings }) as T,
      refresh: async () => (settings = await bridge.call("settings.get", undefined)),
      onChange: (cb) => (settingsListeners.add(cb), () => settingsListeners.delete(cb)),
    },
    ui: {
      toast: (message, o = {}) => void bridge.call("ui.toast", { message, ...o }),
      confirm: (o) => bridge.call("ui.confirm", o),
      setTitle: (title) => void bridge.call("ui.setTitle", { title }),
      openExternal: (url) => bridge.call("ui.openExternal", { url }),
      openInImmich: (kind, id) => bridge.call("ui.openInImmich", { kind, id }),
    },
    router: {
      get path() { return path; },
      navigate(p, o = {}) {
        if (!p.startsWith("/")) p = "/" + p;
        if (p === path) return;
        path = p;
        void bridge.call("nav.set", { path: p, replace: o.replace });
        routeListeners.forEach((cb) => cb(p));
      },
      onChange: (cb) => (routeListeners.add(cb), () => routeListeners.delete(cb)),
    },
    theme: {
      get mode() { return theme.mode; },
      get tokens() { return theme.tokens; },
      onChange: (cb) => (themeListeners.add(cb), () => themeListeners.delete(cb)),
    },
  };
}

function applyTheme(t: ThemeInfo): void {
  const root = document.documentElement;
  root.dataset.icaTheme = t.mode;
  root.style.colorScheme = t.mode;
  for (const [k, v] of Object.entries(t.tokens)) root.style.setProperty(k, v);
}

// ---------------------------------------------------------------- defineApp

export type RouteHandler = (el: HTMLElement, ctx: AppContext, params: Record<string, string>) => Cleanup | Promise<Cleanup>;

export interface AppDefinition {
  /** Map of in-app paths to render functions. Supports ":param" segments and "*" as fallback. */
  routes?: Record<string, RouteHandler>;
  /** Alternative to routes: called once; you handle routing yourself via ctx.router. */
  mount?: (el: HTMLElement, ctx: AppContext) => Cleanup | Promise<Cleanup>;
  /** Element to render into. Default: #app, or <body>. */
  target?: HTMLElement | string;
  /** Called if connecting or rendering fails. Default renders the error. */
  onError?: (err: unknown, el: HTMLElement) => void;
}

export function matchRoute(pattern: string, path: string): Record<string, string> | null {
  if (pattern === "*") return {};
  const ps = pattern.split("/").filter(Boolean);
  const xs = path.split("?")[0]!.split("/").filter(Boolean);
  if (ps.length !== xs.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < ps.length; i++) {
    if (ps[i]!.startsWith(":")) params[ps[i]!.slice(1)] = decodeURIComponent(xs[i]!);
    else if (ps[i] !== xs[i]) return null;
  }
  return params;
}

/**
 * Define and start an app. Connects to the host and renders the route matching the current path.
 * Returns a promise for the AppContext.
 */
export function defineApp(def: AppDefinition): Promise<AppContext> {
  const el = typeof def.target === "string" ? (document.querySelector(def.target) as HTMLElement)
    : def.target ?? document.getElementById("app") ?? document.body;
  const onError = def.onError ?? ((err: unknown, target: HTMLElement) => {
    target.innerHTML = "";
    const box = document.createElement("div");
    box.className = "ica-error";
    box.textContent = err instanceof Error ? err.message : String(err);
    target.append(box);
  });
  const started = connect().then(async (ctx) => {
    if (def.mount) {
      await def.mount(el, ctx);
      return ctx;
    }
    let cleanup: Cleanup;
    let renderSeq = 0;
    const render = async (p: string) => {
      const seq = ++renderSeq;
      if (typeof cleanup === "function") cleanup();
      cleanup = undefined;
      el.innerHTML = "";
      const entries = Object.entries(def.routes ?? {});
      const exact = entries.filter(([k]) => k !== "*");
      let hit: [RouteHandler, Record<string, string>] | null = null;
      for (const [k, h] of exact) {
        const params = matchRoute(k, p);
        if (params) { hit = [h, params]; break; }
      }
      const fallback = (def.routes ?? {})["*"];
      if (!hit && fallback) hit = [fallback, {}];
      if (!hit) {
        el.innerHTML = '<div class="ica-empty">Page not found</div>';
        return;
      }
      try {
        const c = await hit[0](el, ctx, hit[1]);
        if (seq === renderSeq) cleanup = c;
        else if (typeof c === "function") c();
      } catch (e) {
        onError(e, el);
      }
    };
    ctx.router.onChange((p) => void render(p));
    await render(ctx.router.path);
    return ctx;
  });
  started.catch((e) => onError(e, el));
  return started;
}
