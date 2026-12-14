/**
 * A tiny fake of the Immich v3 API surface ICA uses. NOT a full implementation.
 * - Users: admin@example.com / admin (admin), user@example.com / user
 * - Session tokens have every permission; API keys only those they were created with (like Immich).
 */
import http from "node:http";
import crypto from "node:crypto";

type User = { id: string; email: string; name: string; isAdmin: boolean; password: string };
type Key = { id: string; secret: string; userId: string; name: string; permissions: string[] };
type Album = { id: string; albumName: string; description: string; ownerId: string; assetIds: string[]; createdAt: string };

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

export const ASSETS = DESCRIPTIONS.map((d, i) => ({
  id: uuid(1000 + i),
  type: "IMAGE",
  originalFileName: `IMG_${2000 + i}.jpg`,
  fileCreatedAt: new Date(Date.UTC(2015 + (i % 10), i % 12, 1 + (i % 27), 12)).toISOString(),
  localDateTime: new Date(Date.UTC(2015 + (i % 10), i % 12, 1 + (i % 27), 12)).toISOString(),
  isFavorite: i % 7 === 0,
  thumbhash: null,
  exifInfo: { city: CITIES[i % CITIES.length], country: i % 2 ? "Denmark" : "Germany", latitude: 55 + (i % 5), longitude: 10 + (i % 7), make: "Fujifilm", model: "X100V", description: "" },
  people: [],
  _desc: d,
}));

export function createMockImmich() {
  const users: User[] = [
    { id: uuid(1), email: "admin@example.com", name: "Admin", isAdmin: true, password: "admin" },
    { id: uuid(2), email: "user@example.com", name: "Regular User", isAdmin: false, password: "user" },
  ];
  const sessions = new Map<string, string>(); // token -> userId
  const keys: Key[] = [];
  const albums: Album[] = [];
  const log: { method: string; path: string; auth: string }[] = [];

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
      const scored = ASSETS.map((a) => ({ a, s: q.filter((w) => a._desc.includes(w) || a._desc.includes(w.replace(/s$/, ""))).length }))
        .filter((x) => x.s > 0 || q.length === 0)
        .sort((x, y) => y.s - x.s);
      const items = scored.slice((page - 1) * size, page * size).map((x) => strip(x.a));
      return send(200, { albums: { items: [], count: 0, total: 0, facets: [], nextPage: null }, assets: { items, count: items.length, total: scored.length, facets: [], nextPage: page * size < scored.length ? String(page + 1) : null, nextCursor: null } });
    }
    if (m("POST", /^\/search\/metadata$/)) {
      if (!need("asset.read")) return;
      const items = ASSETS.filter((a) => (body.isFavorite === undefined || a.isFavorite === body.isFavorite) && (!body.city || a.exifInfo.city === body.city)).map(strip);
      return send(200, { albums: { items: [], count: 0, total: 0, facets: [], nextPage: null }, assets: { items, count: items.length, total: items.length, facets: [], nextPage: null } });
    }

    // --- assets ---
    if ((r = m("GET", /^\/assets\/([^/]+)\/thumbnail$/))) {
      if (!need("asset.view")) return;
      const a = ASSETS.find((a) => a.id === r![1]);
      if (!a) return fail(404, "Asset not found");
      const hue = (ASSETS.indexOf(a) * 47) % 360;
      return send(200, `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240"><rect width="320" height="240" fill="hsl(${hue},55%,55%)"/><text x="160" y="125" font-family="sans-serif" font-size="16" fill="white" text-anchor="middle">${a._desc}</text></svg>`, "image/svg+xml");
    }
    if (m("GET", /^\/assets\/statistics$/)) return need("asset.statistics") && send(200, { images: ASSETS.length, videos: 0, total: ASSETS.length });
    if ((r = m("GET", /^\/assets\/([^/]+)$/))) {
      if (!need("asset.read")) return;
      const a = ASSETS.find((a) => a.id === r![1]);
      return a ? send(200, strip(a)) : fail(404, "Asset not found");
    }

    // --- albums ---
    const albumDto = (a: Album) => ({ id: a.id, albumName: a.albumName, description: a.description, assetCount: a.assetIds.length, albumThumbnailAssetId: a.assetIds[0] ?? null, createdAt: a.createdAt, albumUsers: [] });
    if (m("GET", /^\/albums$/)) return need("album.read") && send(200, albums.filter((a) => a.ownerId === user!.id).map(albumDto));
    if (m("POST", /^\/albums$/)) {
      if (!need("album.create")) return;
      if (!body.albumName) return fail(400, "albumName should not be empty");
      const a: Album = { id: crypto.randomUUID(), albumName: String(body.albumName), description: String(body.description ?? ""), ownerId: user.id, assetIds: [...((body.assetIds as string[]) ?? [])], createdAt: new Date().toISOString() };
      albums.push(a);
      return send(201, albumDto(a));
    }
    if ((r = m("GET", /^\/albums\/([^/]+)$/))) {
      if (!need("album.read")) return;
      const a = albums.find((a) => a.id === r![1] && a.ownerId === user!.id);
      return a ? send(200, albumDto(a)) : fail(404, "Album not found");
    }
    if ((r = m("PUT", /^\/albums\/([^/]+)\/assets$/))) {
      if (!need("albumAsset.create")) return;
      const a = albums.find((a) => a.id === r![1] && a.ownerId === user!.id);
      if (!a) return fail(404, "Album not found");
      const out = ((body.ids as string[]) ?? []).map((id) => {
        if (a.assetIds.includes(id)) return { id, success: false, error: "duplicate" };
        a.assetIds.push(id);
        return { id, success: true };
      });
      return send(200, out);
    }
    if (m("GET", /^\/people$/)) return need("person.read") && send(200, { people: [], total: 0, hidden: 0, hasNextPage: false });

    return fail(404, `Mock does not implement ${req.method} ${path}`);
  });

  return { server, users, keys, albums, sessions, log };
}

function strip(a: (typeof ASSETS)[number]) {
  const { _desc, ...rest } = a;
  return { ...rest, exifInfo: { ...a.exifInfo, description: _desc } };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.PORT ?? 2283);
  createMockImmich().server.listen(port, () => console.log(`Mock Immich on http://localhost:${port} (admin@example.com / admin)`));
}
