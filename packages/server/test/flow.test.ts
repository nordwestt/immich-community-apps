import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import { setup, bundle, manifest } from "./helpers.ts";

let t: Awaited<ReturnType<typeof setup>>;
before(async () => { t = await setup({ ICA_REGISTRY_URL: "https://registry.test/registry.json" }); });
after(async () => { await t.close(); });

test("status reports Immich version", async () => {
  const r = await t.client().json("GET", "/api/status");
  assert.equal(r.body.immich.reachable, true);
  assert.equal(r.body.immich.version, "3.4.2");
});

test("login, me, logout; CSRF header and bad credentials", async () => {
  const c = t.client();
  assert.equal((await c.json("GET", "/api/auth/me")).status, 401);
  assert.equal((await c.json("POST", "/api/auth/login", { email: "admin@example.com", password: "nope" })).status, 401);
  const noCsrf = await c.req("POST", "/api/auth/login", { email: "admin@example.com", password: "admin" }, { "x-ica-request": "0" });
  assert.equal(noCsrf.status, 403);
  await c.login();
  const me = await c.json("GET", "/api/auth/me");
  assert.equal(me.body.user.isAdmin, true);
  assert.equal((await c.json("POST", "/api/auth/logout")).status, 200);
  assert.equal((await c.json("GET", "/api/auth/me")).status, 401);
});

test("login with an API key", async () => {
  const admin = await t.client().login();
  // create a full key via the mock directly
  const k = await t.svc.immich.createApiKey({ type: "bearer", token: [...t.mock.sessions.keys()].at(-1)! }, "cli", ["all"]);
  const c = t.client();
  const r = await c.json("POST", "/api/auth/login", { apiKey: k.secret });
  assert.equal(r.status, 200);
  assert.equal(r.body.user.email, "admin@example.com");
  void admin;
});

test("registry lists discovered apps with stats and Immich compatibility; drops malformed fields", async () => {
  t.setRegistry({
    generatedAt: "2026-12-15T03:23:00Z",
    apps: [
      { repo: "team/reviewed", id: "reviewed", name: "Reviewed", recommended: true, stars: 12, downloads: 340, version: "1.2.0",
        immich: ">=3.0.0 <5.0.0", permissions: ["asset.read"], network: [], icon: "data:image/svg+xml;base64,PHN2Zy8+", publishedAt: "2026-10-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z" },
      { repo: "someone/new", id: "new-app", name: "New", recommended: false, immich: ">=9.0.0", icon: "javascript:alert(1)", stars: -4, downloads: "lots", updatedAt: "yesterday" },
      { repo: "someone/no-range", id: "no-range", name: "No range" },
      { repo: "not a repo", id: "x", name: "X" },
    ],
    blocked: [],
  });
  const r = await (await t.client().login("user@example.com")).json("GET", "/api/registry");
  assert.equal(r.status, 200);
  assert.equal(r.body.generatedAt, "2026-12-15T03:23:00Z");
  assert.equal(r.body.immichVersion, "3.4.2");
  assert.deepEqual(r.body.apps.map((a: any) => [a.id, a.recommended, a.compatible]), [["reviewed", true, true], ["new-app", false, false], ["no-range", false, null]]);
  const [reviewed, fresh] = r.body.apps;
  assert.equal(reviewed.stars, 12);
  assert.equal(reviewed.downloads, 340);
  assert.equal(reviewed.updatedAt, "2026-12-01T00:00:00Z");
  assert.equal(reviewed.icon, "data:image/svg+xml;base64,PHN2Zy8+");
  assert.equal(fresh.icon, undefined);
  assert.equal(fresh.stars, undefined);
  assert.equal(fresh.downloads, undefined);
  assert.equal(fresh.updatedAt, undefined);
});

test("non-admins cannot install", async () => {
  const u = await t.client().login("user@example.com");
  assert.equal((await u.json("POST", "/api/admin/apps/preview", { repo: "jane/album-wizard" })).status, 403);
});

test("full lifecycle: install, consent, proxy, media, storage, settings, update, rollback, uninstall", async () => {
  t.releases.set("jane/album-wizard", [{ tag: "v1.0.0", zip: bundle(manifest(), { "icon.svg": "<svg/>" }, "dist/") }]);
  t.setRegistry({ apps: [{ repo: "jane/album-wizard", id: "album-wizard", name: "Album Wizard", recommended: true }], blocked: [] });
  const admin = await t.client().login();

  // --- preview & install
  const bad = await admin.json("POST", "/api/admin/apps/preview", { repo: "https://github.com/jane/missing" });
  assert.equal(bad.body.error.code, "github_not_found");
  const p = await admin.json("POST", "/api/admin/apps/preview", { repo: "https://github.com/jane/album-wizard" });
  assert.equal(p.status, 200, JSON.stringify(p.body));
  assert.equal(p.body.manifest.id, "album-wizard");
  assert.equal(p.body.recommended, true);
  assert.equal(p.body.compatibility.compatible, true);
  assert.ok(p.body.permissions.some((x: any) => x.permission === "asset.read"));
  const inst = await admin.json("POST", "/api/admin/apps/install", { stagingId: p.body.stagingId });
  assert.equal(inst.status, 200, JSON.stringify(inst.body));
  assert.equal(inst.body.needsConsent, true);

  // --- frame serving: CSP sandbox, CORS for module scripts, traversal blocked
  const f = await admin.req("GET", "/app-frame/album-wizard@1.0.0/index.html");
  assert.equal(f.status, 200);
  const csp = f.headers.get("content-security-policy")!;
  assert.match(csp, /^sandbox allow-scripts allow-forms;/);
  assert.match(csp, /connect-src 'none'/);
  assert.equal(f.headers.get("access-control-allow-origin"), "*");
  assert.equal((await admin.req("GET", "/app-frame/album-wizard@1.0.0/..%2f..%2fica.db")).status, 404);
  assert.equal((await admin.req("GET", "/app-frame/album-wizard@9.9.9/index.html")).status, 404);
  const svg = await admin.req("GET", "/app-frame/album-wizard@1.0.0/icon.svg");
  assert.match(svg.headers.get("content-security-policy")!, /sandbox/); // SVGs can't script the host origin

  // --- launch requires consent
  assert.equal((await admin.json("POST", "/api/apps/album-wizard/launch")).body.error.code, "consent_required");
  assert.equal((await admin.json("POST", "/api/apps/album-wizard/immich/search/smart", { query: "cat" })).status, 403);
  assert.equal((await admin.json("POST", "/api/apps/album-wizard/grant")).status, 200);
  const key = t.mock.keys.find((k) => k.name === "ICA · Album Wizard")!;
  assert.deepEqual(key.permissions, ["asset.read", "asset.view", "album.read", "album.create", "albumAsset.create"]);
  const launch = await admin.json("POST", "/api/apps/album-wizard/launch");
  assert.equal(launch.status, 200);
  assert.equal(launch.body.frameUrl, "/app-frame/album-wizard@1.0.0/index.html");
  assert.equal(launch.body.context.settings.pageSize, 50);

  // --- Immich proxy uses the scoped key; Immich enforces scope; denylist enforced
  const s = await admin.json("POST", "/api/apps/album-wizard/immich/search/smart", { query: "cat in a box", size: 5 });
  assert.equal(s.status, 200);
  assert.ok(s.body.assets.items.length > 0);
  assert.equal(t.mock.log.at(-1)!.auth, "key:ICA · Album Wizard");
  const album = await admin.json("POST", "/api/apps/album-wizard/immich/albums", { albumName: "Cats", assetIds: [s.body.assets.items[0].id] });
  assert.equal(album.status, 201);
  assert.equal((await admin.json("GET", "/api/apps/album-wizard/immich/people")).status, 403); // person.read not granted
  assert.equal((await admin.json("GET", "/api/apps/album-wizard/immich/api-keys")).body.error.code, "forbidden_endpoint");
  assert.ok([400, 403].includes((await admin.json("GET", "/api/apps/album-wizard/immich/assets/%2e%2e/api-keys")).status)); // URL parser folds %2e%2e; either way blocked

  // --- media
  const assetId = s.body.assets.items[0].id;
  const img = await admin.req("GET", `${launch.body.mediaBase}/assets/${assetId}/thumbnail?size=preview`, undefined, { cookie: "" });
  assert.equal(img.status, 200);
  assert.equal(img.headers.get("content-type"), "image/svg+xml");
  const tampered = launch.body.mediaBase.replace(/.$/, (ch: string) => (ch === "A" ? "B" : "A"));
  assert.equal((await admin.req("GET", `${tampered}/assets/${assetId}/thumbnail`)).status, 401);

  // --- storage: isolation by user and app, quotas
  assert.equal((await admin.json("POST", "/api/apps/album-wizard/storage", { op: "set", key: "settings", value: { q: "cats" } })).status, 200);
  assert.deepEqual((await admin.json("POST", "/api/apps/album-wizard/storage", { op: "get", key: "settings" })).body.value, { q: "cats" });
  const user = await t.client().login("user@example.com");
  await user.json("POST", "/api/apps/album-wizard/grant");
  assert.equal((await user.json("POST", "/api/apps/album-wizard/storage", { op: "get", key: "settings" })).body.exists, false);
  const big = "x".repeat(600 * 1024);
  assert.equal((await admin.json("POST", "/api/apps/album-wizard/storage", { op: "set", key: "big", value: big })).body.error.code, "quota_exceeded");
  assert.deepEqual((await admin.json("POST", "/api/apps/album-wizard/storage", { op: "keys" })).body.keys, ["settings"]);

  // --- settings: user vs global
  assert.equal((await user.json("PUT", "/api/apps/album-wizard/settings", { values: { pageSize: 100 } })).body.values.pageSize, 100);
  assert.equal((await user.json("PUT", "/api/apps/album-wizard/settings", { values: { theme: "dark" } })).status, 400);
  assert.equal((await user.json("PUT", "/api/apps/album-wizard/settings", { values: { pageSize: 5 } })).status, 400);
  assert.equal((await admin.json("PUT", "/api/apps/album-wizard/settings", { scope: "global", values: { theme: "dark" } })).status, 200);
  assert.equal((await user.json("GET", "/api/apps/album-wizard/settings")).body.values.theme, "dark");
  assert.equal((await admin.json("GET", "/api/apps/album-wizard/settings")).body.values.pageSize, 50);

  // --- disable blocks proxy and frames
  await admin.json("POST", "/api/admin/apps/album-wizard/disable");
  assert.equal((await user.json("POST", "/api/apps/album-wizard/immich/search/smart", {})).body.error.code, "app_disabled");
  assert.equal((await user.req("GET", "/app-frame/album-wizard@1.0.0/index.html")).status, 404);
  assert.equal((await user.json("GET", "/api/apps")).body.apps.length, 0);
  await admin.json("POST", "/api/admin/apps/album-wizard/enable");

  // --- update adds a permission → re-consent required, old key revoked on re-grant
  t.releases.get("jane/album-wizard")!.unshift({ tag: "v1.1.0", zip: bundle(manifest({ version: "1.1.0", permissions: { immich: ["asset.read", "asset.view", "album.read", "album.create", "albumAsset.create", "person.read"] } })) });
  assert.equal((await admin.json("POST", "/api/admin/apps/album-wizard/check-update")).body.updateAvailable, "1.1.0");
  const up = await admin.json("POST", "/api/admin/apps/album-wizard/update");
  assert.deepEqual(up.body.addedPermissions.immich, ["person.read"]);
  await admin.json("POST", "/api/admin/apps/install", { stagingId: up.body.stagingId });
  const after1 = await admin.json("GET", "/api/apps/album-wizard");
  assert.equal(after1.body.version, "1.1.0");
  assert.equal(after1.body.needsConsent, true);
  assert.equal(after1.body.previousVersion, "1.0.0");
  const oldKeyId = key.id;
  await admin.json("POST", "/api/apps/album-wizard/grant");
  assert.ok(!t.mock.keys.some((k) => k.id === oldKeyId), "old key revoked");
  assert.equal((await admin.json("GET", "/api/apps/album-wizard/immich/people")).status, 200);

  // --- rollback
  assert.equal((await admin.json("POST", "/api/admin/apps/album-wizard/rollback")).body.version, "1.0.0");
  assert.equal((await admin.req("GET", "/app-frame/album-wizard@1.0.0/index.html")).status, 200);

  // --- uninstall revokes all keys (admin's now, user's too since user has a live session) and deletes data
  assert.equal((await admin.json("DELETE", "/api/admin/apps/album-wizard")).status, 200);
  assert.equal(t.mock.keys.filter((k) => k.name.startsWith("ICA ·")).length, 0);
  assert.equal((t.svc.db.prepare("SELECT COUNT(*) n FROM app_storage WHERE app_id = 'album-wizard'").get() as { n: number }).n, 0);
  assert.equal((await admin.req("GET", "/app-frame/album-wizard@1.0.0/index.html")).status, 404);
});

test("install errors: no asset, invalid manifest, version mismatch, zip-slip, critical block", async () => {
  const admin = await t.client().login();
  t.releases.set("x/no-asset", []);
  assert.equal((await admin.json("POST", "/api/admin/apps/preview", { repo: "x/no-asset" })).body.error.code, "no_release_asset");
  t.releases.set("x/bad", [{ tag: "v1.0.0", zip: bundle({ id: "bad" }) }]);
  const bad = await admin.json("POST", "/api/admin/apps/preview", { repo: "x/bad" });
  assert.equal(bad.body.error.code, "invalid_manifest");
  assert.ok(bad.body.error.details.length > 0);
  t.releases.set("x/mismatch", [{ tag: "v2.0.0", zip: bundle(manifest({ id: "mm" })) }]);
  assert.equal((await admin.json("POST", "/api/admin/apps/preview", { repo: "x/mismatch" })).body.error.code, "version_mismatch");
  const { zipSync, strToU8 } = await import("fflate");
  const slip = zipSync({ "ica-app.json": strToU8(JSON.stringify(manifest({ id: "slip" }))), "index.html": strToU8("x"), "../evil.txt": strToU8("x") });
  assert.equal((await admin.json("POST", "/api/admin/apps/upload", slip)).body.error.code, "unsafe_path");
  assert.equal((await admin.json("POST", "/api/admin/apps/preview", { repo: "not a repo" })).body.error.code, "invalid_repo");

  t.releases.set("evil/app", [{ tag: "v1.0.0", zip: bundle(manifest({ id: "evil-app" })) }]);
  t.setRegistry({ apps: [], blocked: [{ repo: "evil/app", reason: "steals tokens", severity: "critical" }] });
  const p = await admin.json("POST", "/api/admin/apps/preview", { repo: "evil/app" });
  assert.equal(p.body.blocked.severity, "critical");
  const i = await admin.json("POST", "/api/admin/apps/install", { stagingId: p.body.stagingId });
  assert.equal(i.body.enabled, false);
  await admin.json("DELETE", "/api/admin/apps/evil-app");
});

test("incompatible apps need force", async () => {
  const admin = await t.client().login();
  const up = await admin.json("POST", "/api/admin/apps/upload", bundle(manifest({ id: "future", engines: { ica: "^1.0.0", immich: ">=9.0.0" } })));
  assert.equal(up.body.compatibility.compatible, false);
  assert.equal((await admin.json("POST", "/api/admin/apps/install", { stagingId: up.body.stagingId })).body.error.code, "incompatible");
  const up2 = await admin.json("POST", "/api/admin/apps/upload", bundle(manifest({ id: "future", engines: { ica: "^1.0.0", immich: ">=9.0.0" } })));
  assert.equal((await admin.json("POST", "/api/admin/apps/install", { stagingId: up2.body.stagingId, force: true })).status, 200);
  assert.equal((await admin.json("GET", "/api/apps/future")).body.compatible, false);
  await admin.json("DELETE", "/api/admin/apps/future");
});

test("uninstall while a user is offline queues key revocation until next sign-in", async () => {
  const admin = await t.client().login();
  const up = await admin.json("POST", "/api/admin/apps/upload", bundle(manifest({ id: "offline" })));
  await admin.json("POST", "/api/admin/apps/install", { stagingId: up.body.stagingId });
  const user = await t.client().login("user@example.com");
  await user.json("POST", "/api/apps/offline/grant");
  await user.json("POST", "/api/auth/logout");
  t.svc.db.prepare("DELETE FROM sessions WHERE user_id = ?").run(t.mock.users[1]!.id);
  await admin.json("DELETE", "/api/admin/apps/offline");
  assert.equal(t.mock.keys.filter((k) => k.userId === t.mock.users[1]!.id && k.name.startsWith("ICA ·")).length, 1);
  await t.client().login("user@example.com");
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(t.mock.keys.filter((k) => k.userId === t.mock.users[1]!.id && k.name.startsWith("ICA ·")).length, 0);
});

test("home photos: random timeline images from the user's own library, served through the session", async () => {
  assert.equal((await t.client().json("GET", "/api/home/photos")).status, 401);
  const c = await t.client().login("user@example.com");
  const r = await c.json("GET", "/api/home/photos");
  assert.equal(r.status, 200);
  assert.equal(r.body.photos.length, 9);
  const img = await c.req("GET", `/api/home/photos/${r.body.photos[0]}`);
  assert.equal(img.status, 200);
  assert.match(img.headers.get("content-type")!, /^image\//);
  assert.match(img.headers.get("content-security-policy")!, /sandbox/);
  assert.equal((await c.json("GET", "/api/home/photos/not-an-id")).status, 400);
  assert.equal((await t.client().req("GET", `/api/home/photos/${r.body.photos[0]}`)).status, 401);
});

test("apps can edit photo metadata with asset.update, but only photos the user owns", async () => {
  const m = manifest({ id: "metadata-app", permissions: { immich: ["asset.read", "asset.update"] } });
  t.releases.set("jane/metadata-app", [{ tag: "v1.0.0", zip: bundle(m) }]);
  const admin = await t.client().login();
  const preview = await admin.json("POST", "/api/admin/apps/preview", { repo: "jane/metadata-app" });
  assert.equal((await admin.json("POST", "/api/admin/apps/install", { stagingId: preview.body.stagingId })).status, 200);
  assert.equal((await admin.json("POST", "/api/apps/metadata-app/grant")).status, 200);
  const immich = "/api/apps/metadata-app/immich";
  const [a, b] = t.mock.assets;

  assert.equal((await admin.req("PUT", `${immich}/assets`, { ids: [a!.id, b!.id], latitude: 41.89, longitude: 12.51 })).status, 204);
  const one = await admin.json("PUT", `${immich}/assets/${a!.id}`, { dateTimeOriginal: "2019-07-04T12:30:00+02:00" });
  assert.equal(one.body.exifInfo.dateTimeOriginal, "2019-07-04T10:30:00.000Z");
  assert.equal(one.body.exifInfo.timeZone, "UTC+2");
  await new Promise((r) => setTimeout(r, 120)); // the metadata job names the place and moves the photo
  const after = await admin.json("GET", `${immich}/assets/${a!.id}`);
  assert.equal(after.body.exifInfo.city, "Rome");
  assert.equal(after.body.localDateTime, "2019-07-04T12:30:00.000Z");
  assert.equal((await admin.json("PUT", `${immich}/assets`, { ids: [a!.id], latitude: null, longitude: null })).status, 400);

  const user = await t.client().login("user@example.com");
  assert.equal((await user.json("POST", "/api/apps/metadata-app/grant")).status, 200);
  assert.equal((await user.json("PUT", `${immich}/assets`, { ids: [a!.id], description: "mine now" })).status, 400);
});
