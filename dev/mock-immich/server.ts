/**
 * A tiny fake of the Immich v3 API surface ICA uses. NOT a full implementation.
 * - Users: admin@example.com / admin (admin), user@example.com / user
 * - Session tokens have every permission; API keys only those they were created with (like Immich).
 * - Smart search behaves like CLIP: it never comes back empty, it ranks every photo (keyword matches first).
 *   Pass `{ smartSearch: "keyword" }` (or MOCK_SMART_SEARCH=keyword) to return only keyword matches, so an
 *   app's "no results" state can be tested.
 * - Assets can be edited (PUT /assets, PUT /assets/:id). Like Immich, `exifInfo` changes at once, while the place
 *   name, `fileCreatedAt` and `localDateTime` follow a moment later, from a background job.
 * - Pass `{ assets }` to replace the built-in library.
 * - Albums support rename/description/cover, removing photos, and sharing roles. To share one in a test,
 *   push to `album.albumUsers` (`{ userId, role: "editor" | "viewer" }`).
 */
import http from "node:http";
import crypto from "node:crypto";

type User = { id: string; email: string; name: string; isAdmin: boolean; password: string };
type Key = { id: string; secret: string; userId: string; name: string; permissions: string[] };
type AlbumUser = { userId: string; role: "editor" | "viewer" };
type Album = {
  id: string; albumName: string; description: string; ownerId: string; assetIds: string[]; createdAt: string;
  updatedAt?: string; thumbnailAssetId?: string | null; albumUsers?: AlbumUser[];
};
export type MockExif = {
  city?: string | null; state?: string | null; country?: string | null; latitude?: number | null; longitude?: number | null;
  make?: string | null; model?: string | null; description?: string | null; dateTimeOriginal?: string | null; timeZone?: string | null;
  rating?: number | null;
};
export type MockAsset = {
  id: string; type: string; originalFileName: string; fileCreatedAt: string; localDateTime: string; isFavorite: boolean;
  thumbhash: string | null; exifInfo: MockExif; people: { id: string; name: string }[];
  /** Defaults to the first user (admin). */
  ownerId?: string;
  fileModifiedAt?: string; originalPath?: string; libraryId?: string | null; visibility?: string;
  /** What the picture shows: used for smart search and drawn on the thumbnail. */
  _desc: string;
};
export type MockImmichOptions = {
  smartSearch?: "ranked" | "keyword";
  assets?: MockAsset[];
  /** How long the fake metadata job takes after an edit. */
  metadataJobMs?: number;
};

const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

const DESCRIPTIONS = [
  "cat sitting in a cardboard box", "orange cat in a box on the floor", "messy kitchen with dirty dishes", "clean kitchen counter",
  "people sleeping on a sofa", "dog sleeping on the sofa", "family dinner at the table", "birthday cake with candles",
  "dog running on the beach", "sunset over the mountains", "snowy mountain peak", "city street at night", "cat on a windowsill",
  "kids playing in the garden", "red bicycle against a wall", "coffee cup on a wooden table", "kitten in a shoe box",
  "crowded beach in summer", "lake with a wooden pier", "christmas tree with lights", "man sleeping on the couch", "messy desk with laptop",
  "green forest trail", "old car in a barn", "fireworks over the river", "plate of pasta", "baby sleeping in a crib", "cat in a laundry basket",
  "rainy window", "hot air balloons",
];
const CITIES = ["Copenhagen", "Aarhus", "Berlin", "Paris", "Oslo", "Rome"];

/** A few rows of Immich's place database, for GET /search/places and naming edited locations. */
export const PLACES = [
  { name: "Copenhagen", admin1name: "Capital Region", country: "Denmark", latitude: 55.6761, longitude: 12.5683 },
  { name: "Aarhus", admin1name: "Central Jutland", country: "Denmark", latitude: 56.1567, longitude: 10.2108 },
  { name: "Skagen", admin1name: "North Denmark", country: "Denmark", latitude: 57.7209, longitude: 10.5839 },
  { name: "Berlin", admin1name: "Berlin", country: "Germany", latitude: 52.5244, longitude: 13.4105 },
  { name: "Paris", admin1name: "Île-de-France", country: "France", latitude: 48.8534, longitude: 2.3488 },
  { name: "Oslo", admin1name: "Oslo", country: "Norway", latitude: 59.9127, longitude: 10.7461 },
  { name: "Rome", admin1name: "Lazio", country: "Italy", latitude: 41.8919, longitude: 12.5113 },
  { name: "Florence", admin1name: "Tuscany", country: "Italy", latitude: 43.7792, longitude: 11.2463 },
];

export const ASSETS: MockAsset[] = DESCRIPTIONS.map((d, i) => ({
  id: uuid(1000 + i),
  type: "IMAGE",
  originalFileName: `IMG_${2000 + i}.jpg`,
  fileCreatedAt: new Date(Date.UTC(2015 + (i % 10), i % 12, 1 + (i % 27), 12)).toISOString(),
  localDateTime: new Date(Date.UTC(2015 + (i % 10), i % 12, 1 + (i % 27), 12)).toISOString(),
  isFavorite: i % 7 === 0,
  thumbhash: null,
  exifInfo: { city: CITIES[i % CITIES.length], country: i % 2 ? "Denmark" : "Germany", latitude: 55 + (i % 5), longitude: 10 + (i % 7), make: "Fujifilm", model: "X100V", description: d },
  people: [],
  _desc: d,
}));

export function createMockImmich(opts: MockImmichOptions = {}) {
  const smartSearch = opts.smartSearch ?? (process.env.MOCK_SMART_SEARCH === "keyword" ? "keyword" : "ranked");
  // Every instance edits its own copy.
  const assets: MockAsset[] = structuredClone(opts.assets ?? ASSETS);
  const users: User[] = [
    { id: uuid(1), email: "admin@example.com", name: "Admin", isAdmin: true, password: "admin" },
    { id: uuid(2), email: "user@example.com", name: "Regular User", isAdmin: false, password: "user" },
  ];
  const sessions = new Map<string, string>(); // token -> userId
  const keys: Key[] = [];
  const albums: Album[] = [];
  const log: { method: string; path: string; auth: string }[] = [];

  const view = ({ _desc, ...a }: MockAsset) => ({
    ownerId: users[0]!.id, visibility: "timeline", libraryId: null, originalPath: `upload/library/${a.originalFileName}`, fileModifiedAt: a.fileCreatedAt,
    ...a, exifInfo: { dateTimeOriginal: a.fileCreatedAt, timeZone: null, ...a.exifInfo },
  });
  const ownerOf = (a: MockAsset) => a.ownerId ?? users[0]!.id;
  /** What Immich's metadata job does after an edit: name the place and move the photo on the timeline. */
  const metadataJob = (edited: MockAsset[]) => void setTimeout(() => {
    for (const a of edited) {
      const e = a.exifInfo;
      if (e.latitude != null && e.longitude != null) {
        const near = PLACES.find((p) => Math.abs(p.latitude - e.latitude!) < 0.5 && Math.abs(p.longitude - e.longitude!) < 0.8);
        e.city = near?.name ?? null; e.state = near?.admin1name ?? null; e.country = near?.country ?? null;
      }
      if (e.dateTimeOriginal) {
        const t = Date.parse(e.dateTimeOriginal);
        const offset = /^UTC([+-]\d+)(?::(\d+))?$/.exec(e.timeZone ?? "");
        const minutes = offset ? Number(offset[1]) * 60 + Math.sign(Number(offset[1])) * Number(offset[2] ?? 0) : 0;
        a.fileCreatedAt = new Date(t).toISOString();
        a.localDateTime = new Date(t + minutes * 60_000).toISOString();
      }
    }
  }, opts.metadataJobMs ?? 50).unref();

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://mock");
    const path = url.pathname.replace(/^\/api/, "");
    const send = (status: number, body: unknown, type = "application/json") => {
      res.writeHead(status, { "content-type": type });
      res.end(type === "application/json" ? JSON.stringify(body) : (body as string));
    };
    const fail = (status: number, message: string) => send(status, { message, statusCode: status });
    let raw = "";
    for await (const c of req) raw += c;
    let body: Record<string, unknown> = {};
    try { body = raw ? JSON.parse(raw) : {}; } catch { return fail(400, "bad json"); }

    // --- auth resolution ---
    let user: User | undefined;
    let perms: string[] | "all" = "all";
    let authKind = "none";
    const apiKey = req.headers["x-api-key"] as string | undefined;
    const bearer = (req.headers.authorization ?? "").replace(/^Bearer /, "");
    if (apiKey) {
      const k = keys.find((k) => k.secret === apiKey);
      if (!k) return fail(401, "Invalid API key");
      user = users.find((u) => u.id === k.userId);
      perms = k.permissions.includes("all") ? "all" : k.permissions;
      authKind = `key:${k.name}`;
    } else if (bearer) {
      const uid = sessions.get(bearer);
      if (!uid) return fail(401, "Invalid user token");
      user = users.find((u) => u.id === uid);
      authKind = "session";
    }
    log.push({ method: req.method!, path, auth: authKind });
    const need = (p: string) => {
      if (!user) { fail(401, "Authentication required"); return false; }
      if (perms !== "all" && !perms.includes(p)) { fail(403, `Missing required permission: ${p}`); return false; }
      return true;
    };
    const m = (method: string, re: RegExp) => req.method === method && re.exec(path);

    // --- album access, as in Immich: owners do everything, editors add/remove photos, viewers only read ---
    const role = (a: Album) => (a.ownerId === user?.id ? "owner" : (a.albumUsers ?? []).find((u) => u.userId === user?.id)?.role ?? null);
    const readable = (id: string) => albums.find((a) => a.id === id && role(a) !== null);
    const editable = (id: string) => albums.find((a) => a.id === id && (role(a) === "owner" || role(a) === "editor"));
    const touch = (a: Album) => { a.updatedAt = new Date().toISOString(); };
    const publicUser = (id: string) => {
      const u = users.find((u) => u.id === id)!;
      return { id: u.id, email: u.email, name: u.name };
    };
    const albumDto = (a: Album) => {
      const dates = assets.filter((x) => a.assetIds.includes(x.id)).map((x) => x.fileCreatedAt).sort();
      const albumUsers = (a.albumUsers ?? []).map((u) => ({ user: publicUser(u.userId), role: u.role }));
      return {
        id: a.id, albumName: a.albumName, description: a.description, assetCount: a.assetIds.length,
        albumThumbnailAssetId: a.thumbnailAssetId && a.assetIds.includes(a.thumbnailAssetId) ? a.thumbnailAssetId : (a.assetIds[0] ?? null),
        createdAt: a.createdAt, updatedAt: a.updatedAt ?? a.createdAt, ownerId: a.ownerId, owner: publicUser(a.ownerId),
        albumUsers, shared: albumUsers.length > 0, hasSharedLink: false, isActivityEnabled: true, order: "desc",
        ...(dates.length ? { startDate: dates[0], endDate: dates.at(-1) } : {}),
      };
    };

    // --- public ---
    if (m("GET", /^\/server\/version$/)) return send(200, { major: 3, minor: 4, patch: 2, prerelease: null, featureLevel: 12 });
    if (m("GET", /^\/server\/ping$/)) return send(200, { res: "pong" });
    if (m("POST", /^\/auth\/login$/)) {
      const u = users.find((u) => u.email === body.email && u.password === body.password);
      if (!u) return fail(401, "Incorrect email or password");
      const t = crypto.randomBytes(16).toString("hex");
      sessions.set(t, u.id);
      return send(201, { accessToken: t, userId: u.id, userEmail: u.email, name: u.name, isAdmin: u.isAdmin, isOnboarded: true, profileImagePath: "", shouldChangePassword: false });
    }
    if (m("POST", /^\/auth\/logout$/)) { if (bearer) sessions.delete(bearer); return send(200, { successful: true }); }
    if (!user) return fail(401, "Authentication required");

    if (m("GET", /^\/users\/me$/)) return need("user.read") && send(200, { id: user.id, email: user.email, name: user.name, isAdmin: user.isAdmin });

    // --- api keys ---
    if (m("POST", /^\/api-keys$/)) {
      if (!need("apiKey.create")) return;
      const requested = (body.permissions as string[]) ?? [];
      if (perms !== "all" && requested.some((p) => !(perms as string[]).includes(p))) return fail(400, "Cannot grant permissions you do not have");
      const k: Key = { id: crypto.randomUUID(), secret: crypto.randomBytes(24).toString("base64url"), userId: user.id, name: String(body.name ?? "API Key"), permissions: requested };
      keys.push(k);
      return send(201, { secret: k.secret, apiKey: { id: k.id, name: k.name, permissions: k.permissions } });
    }
    if (m("GET", /^\/api-keys$/)) return need("apiKey.read") && send(200, keys.filter((k) => k.userId === user!.id).map(({ secret: _s, ...k }) => k));
    let r;
    if ((r = m("DELETE", /^\/api-keys\/([^/]+)$/))) {
      if (!need("apiKey.delete")) return;
      const i = keys.findIndex((k) => k.id === r![1] && k.userId === user!.id);
      if (i < 0) return fail(404, "Not found");
      keys.splice(i, 1);
      return send(204, "", "text/plain");
    }

    // --- search ---
    if (m("POST", /^\/search\/smart$/)) {
      if (!need("asset.read")) return;
      const q = String(body.query ?? "").toLowerCase().split(/\W+/).filter((w) => w.length > 2);
      const size = Math.min(Number(body.size ?? 100), 1000);
      const page = Math.max(Number(body.page ?? 1), 1);
      // Keyword hits first. In "ranked" mode (like real CLIP search) every other photo follows in a stable
      // pseudo-random order seeded by the query; in "keyword" mode they are dropped.
      const seed = [...String(body.query ?? "")].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) | 0, 7);
      const scored = assets.map((a, i) => ({ a, hits: q.filter((w) => a._desc.includes(w) || a._desc.includes(w.replace(/s$/, ""))).length, tie: (((i * 2654435761) ^ seed) >>> 0) / 2 ** 32 }))
        .filter((x) => smartSearch === "ranked" || x.hits > 0 || q.length === 0)
        .sort((x, y) => y.hits - x.hits || y.tie - x.tie);
      const items = scored.slice((page - 1) * size, page * size).map((x) => view(x.a));
      return send(200, { albums: { items: [], count: 0, total: 0, facets: [], nextPage: null }, assets: { items, count: items.length, total: scored.length, facets: [], nextPage: page * size < scored.length ? String(page + 1) : null, nextCursor: null } });
    }
    if (m("POST", /^\/search\/random$/)) {
      if (!need("asset.read")) return;
      const size = Math.min(Number(body.size ?? 250), 1000);
      const pool = assets.filter((a) => !body.type || a.type === body.type);
      const items = [...pool].sort(() => Math.random() - 0.5).slice(0, size).map(view);
      return send(200, items);
    }
    if (m("POST", /^\/search\/metadata$/)) {
      if (!need("asset.read")) return;
      const nullable = (k: "city" | "state" | "country") => body[k] === undefined || body[k] === "" ? () => true : (a: MockAsset) => (a.exifInfo[k] ?? null) === body[k];
      const [city, state, country] = [nullable("city"), nullable("state"), nullable("country")];
      let found = assets.filter((a) => (body.isFavorite === undefined || a.isFavorite === body.isFavorite) && city(a) && state(a) && country(a)
        && (!body.type || a.type === body.type) && (!body.visibility || (a.visibility ?? "timeline") === body.visibility)
        && (!body.takenBefore || Date.parse(a.fileCreatedAt) <= Date.parse(String(body.takenBefore)))
        && (!body.takenAfter || Date.parse(a.fileCreatedAt) >= Date.parse(String(body.takenAfter))));
      if (Array.isArray(body.albumIds)) {
        // Like Immich: a photo must be in every listed album, and the user must be able to read each one.
        const sets = (body.albumIds as string[]).map((id) => readable(id)?.assetIds);
        if (sets.some((ids) => !ids)) return fail(400, "Not found or no album.read access");
        found = found.filter((a) => sets.every((ids) => ids!.includes(a.id)));
      }
      found = [...found].sort((x, y) => (body.order === "asc" ? 1 : -1) * (x.fileCreatedAt.localeCompare(y.fileCreatedAt) || x.id.localeCompare(y.id)));
      const size = Math.min(Number(body.size ?? 250), 1000);
      const page = Math.max(Number(body.page ?? 1), 1);
      const items = found.slice((page - 1) * size, page * size).map(view);
      return send(200, { albums: { items: [], count: 0, total: 0, facets: [], nextPage: null }, assets: { items, count: items.length, total: found.length, facets: [], nextPage: page * size < found.length ? String(page + 1) : null } });
    }

    if (m("GET", /^\/search\/places$/)) {
      if (!need("asset.read")) return;
      const name = (url.searchParams.get("name") ?? "").toLowerCase();
      if (!name) return fail(400, "name should not be empty");
      return send(200, PLACES.filter((p) => `${p.name} ${p.admin1name}`.toLowerCase().includes(name)).map(({ country: _c, ...p }) => p));
    }

    // --- assets ---
    if ((r = m("PUT", /^\/assets(?:\/([^/]+))?$/))) {
      if (!need("asset.update")) return;
      const single = r[1];
      const ids = single ? [single] : ((body.ids as string[]) ?? []);
      if ((body.latitude === undefined) !== (body.longitude === undefined)) return fail(400, "Latitude and longitude must be provided together");
      if (body.latitude === null || body.longitude === null) return fail(400, "Invalid input: expected number, received null");
      if (body.dateTimeOriginal !== undefined && body.dateTimeRelative !== undefined) return fail(400, "dateTimeRelative cannot be combined with dateTimeOriginal");
      const edited = ids.map((id) => assets.find((a) => a.id === id && ownerOf(a) === user!.id));
      if (edited.some((a) => !a)) return fail(400, "Not found or no asset.update access");
      for (const a of edited as MockAsset[]) {
        const e = a.exifInfo;
        for (const k of ["latitude", "longitude", "description", "rating", "timeZone"] as const) if (body[k] !== undefined) Object.assign(e, { [k]: body[k] });
        if (typeof body.dateTimeOriginal === "string") {
          const zone = /([+-])(\d\d):?(\d\d)$/.exec(body.dateTimeOriginal);
          e.dateTimeOriginal = new Date(body.dateTimeOriginal).toISOString();
          if (zone) e.timeZone = `UTC${zone[1]}${Number(zone[2])}${zone[3] === "00" ? "" : `:${zone[3]}`}`;
        }
        if (typeof body.dateTimeRelative === "number") e.dateTimeOriginal = new Date(Date.parse(e.dateTimeOriginal ?? a.fileCreatedAt) + body.dateTimeRelative * 60_000).toISOString();
        if (typeof body.isFavorite === "boolean") a.isFavorite = body.isFavorite;
        if (typeof body.visibility === "string") a.visibility = body.visibility;
      }
      metadataJob(edited as MockAsset[]);
      return single ? send(200, view(edited[0]!)) : send(204, "", "text/plain");
    }
    if ((r = m("GET", /^\/assets\/([^/]+)\/thumbnail$/))) {
      if (!need("asset.view")) return;
      const a = assets.find((a) => a.id === r![1]);
      if (!a) return fail(404, "Asset not found");
      const hue = (assets.indexOf(a) * 47) % 360;
      return send(200, `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240"><rect width="320" height="240" fill="hsl(${hue},55%,55%)"/><text x="160" y="125" font-family="sans-serif" font-size="16" fill="white" text-anchor="middle">${a._desc}</text></svg>`, "image/svg+xml");
    }
    if (m("GET", /^\/assets\/statistics$/)) return need("asset.statistics") && send(200, { images: assets.length, videos: 0, total: assets.length });
    if ((r = m("GET", /^\/assets\/([^/]+)$/))) {
      if (!need("asset.read")) return;
      const a = assets.find((a) => a.id === r![1]);
      return a ? send(200, view(a)) : fail(404, "Asset not found");
    }

    // --- albums ---
    if ((r = m("GET", /^\/albums$/))) {
      if (!need("album.read")) return;
      // Like Immich: no `shared` → owned and shared-with-me; true → shared ones only; false → owned and not shared.
      const shared = url.searchParams.get("shared");
      const list = albums.filter((a) => {
        const mine = a.ownerId === user!.id;
        const isShared = (a.albumUsers ?? []).length > 0;
        if (shared === "true") return isShared && (mine || role(a) !== null);
        if (shared === "false") return mine && !isShared;
        return mine || role(a) !== null;
      });
      return send(200, list.map(albumDto));
    }
    if (m("POST", /^\/albums$/)) {
      if (!need("album.create")) return;
      if (!body.albumName) return fail(400, "albumName should not be empty");
      const now = new Date().toISOString();
      const a: Album = { id: crypto.randomUUID(), albumName: String(body.albumName), description: String(body.description ?? ""), ownerId: user.id, assetIds: [...((body.assetIds as string[]) ?? [])], createdAt: now, updatedAt: now, albumUsers: [] };
      albums.push(a);
      return send(201, albumDto(a));
    }
    if ((r = m("GET", /^\/albums\/([^/]+)$/))) {
      if (!need("album.read")) return;
      const a = readable(r[1]!);
      return a ? send(200, albumDto(a)) : fail(400, "Not found or no album.read access");
    }
    if ((r = m("PATCH", /^\/albums\/([^/]+)$/))) {
      if (!need("album.update")) return;
      const a = albums.find((a) => a.id === r![1] && a.ownerId === user!.id); // only the owner may edit album details
      if (!a) return fail(400, "Not found or no album.update access");
      if (body.albumThumbnailAssetId !== undefined && !a.assetIds.includes(String(body.albumThumbnailAssetId))) return fail(400, "Invalid album thumbnail");
      if (typeof body.albumName === "string") a.albumName = body.albumName;
      if (typeof body.description === "string") a.description = body.description;
      if (typeof body.albumThumbnailAssetId === "string") a.thumbnailAssetId = body.albumThumbnailAssetId;
      touch(a);
      return send(200, albumDto(a));
    }
    if ((r = m("PUT", /^\/albums\/([^/]+)\/assets$/))) {
      if (!need("albumAsset.create")) return;
      const a = editable(r[1]!);
      if (!a) return fail(400, "Not found or no albumAsset.create access");
      const out = ((body.ids as string[]) ?? []).map((id) => {
        if (a.assetIds.includes(id)) return { id, success: false, error: "duplicate" };
        a.assetIds.push(id);
        return { id, success: true };
      });
      touch(a);
      return send(200, out);
    }
    if ((r = m("DELETE", /^\/albums\/([^/]+)\/assets$/))) {
      if (!need("albumAsset.delete")) return;
      const a = editable(r[1]!);
      if (!a) return fail(400, "Not found or no albumAsset.delete access");
      const out = ((body.ids as string[]) ?? []).map((id) => {
        const i = a.assetIds.indexOf(id);
        if (i < 0) return { id, success: false, error: "not_found" };
        a.assetIds.splice(i, 1);
        if (a.thumbnailAssetId === id) a.thumbnailAssetId = null;
        return { id, success: true };
      });
      touch(a);
      return send(200, out);
    }
    if (m("GET", /^\/people$/)) return need("person.read") && send(200, { people: [], total: 0, hidden: 0, hasNextPage: false });

    return fail(404, `Mock does not implement ${req.method} ${path}`);
  });

  return { server, users, keys, albums, sessions, log, assets };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.PORT ?? 2283);
  createMockImmich().server.listen(port, () => console.log(`Mock Immich on http://localhost:${port} (admin@example.com / admin)`));
}
