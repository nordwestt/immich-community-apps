import { test } from "node:test";
import assert from "node:assert/strict";
import { setup } from "./helpers.ts";
import { loadConfig } from "../src/config.ts";
import { storedImmichUrl } from "../src/immich-url.ts";

test("normalizes IMMICH_URL and rejects non-http URLs", () => {
  assert.equal(loadConfig({ IMMICH_URL: " http://immich:2283/api/ " }).immichUrl, "http://immich:2283");
  assert.equal(loadConfig({}).immichUrl, null);
  assert.throws(() => loadConfig({ IMMICH_URL: "ftp://immich" }), /http/);
});

test("without IMMICH_URL: first-run setup in the UI, then admin-only changes", async () => {
  const t = await setup({ IMMICH_URL: "" });
  try {
    const anon = t.client();
    let r = await anon.json("GET", "/api/status");
    assert.equal(r.body.immich.configured, false);
    assert.equal(r.body.immich.urlSource, null);
    assert.equal((await anon.json("POST", "/api/auth/login", { email: "admin@example.com", password: "admin" })).status, 502);

    // Must look like Immich, and needs the CSRF header.
    assert.equal((await anon.json("POST", "/api/setup/immich-url", { url: "not a url" })).body.error.code, "bad_url");
    assert.equal((await anon.json("POST", "/api/setup/immich-url", { url: "http://127.0.0.1:1" })).body.error.code, "immich_unreachable");
    assert.equal((await anon.req("POST", "/api/setup/immich-url", { url: t.immichUrl }, { "x-ica-request": "0" })).status, 403);

    r = await anon.json("POST", "/api/setup/immich-url", { url: `${t.immichUrl}/api/` });
    assert.equal(r.status, 200);
    assert.equal(r.body.url, t.immichUrl);
    assert.equal(r.body.version, "3.4.2");
    assert.equal(storedImmichUrl(t.svc.db), t.immichUrl);
    r = await anon.json("GET", "/api/status");
    assert.deepEqual([r.body.immich.configured, r.body.immich.urlSource, r.body.immich.reachable], [true, "ui", true]);

    // Once set, the unauthenticated setup route is closed.
    assert.equal((await anon.json("POST", "/api/setup/immich-url", { url: t.immichUrl })).status, 409);

    // Changing it needs an Immich admin, and signs everyone out.
    const user = await t.client().login("user@example.com");
    assert.equal((await user.json("PUT", "/api/settings/immich-url", { url: t.immichUrl })).status, 403);
    const admin = await t.client().login();
    assert.deepEqual((await admin.json("GET", "/api/settings/immich-url")).body, { url: t.immichUrl, source: "ui" });
    r = await admin.json("PUT", "/api/settings/immich-url", { url: t.immichUrl.replace("127.0.0.1", "localhost") });
    assert.equal(r.status, 200);
    assert.equal(r.body.signedOut, true);
    assert.equal((await admin.json("GET", "/api/auth/me")).status, 401);
    assert.equal((await user.json("GET", "/api/auth/me")).status, 401);
    assert.equal(t.svc.immich.baseUrl, t.immichUrl.replace("127.0.0.1", "localhost"));
  } finally {
    await t.close();
  }
});

test("IMMICH_URL takes precedence and can't be changed in the UI", async () => {
  const t = await setup();
  try {
    const r = await t.client().json("GET", "/api/status");
    assert.equal(r.body.immich.urlSource, "env");
    assert.equal((await t.client().json("POST", "/api/setup/immich-url", { url: t.immichUrl })).status, 409);
    const admin = await t.client().login();
    assert.equal((await admin.json("PUT", "/api/settings/immich-url", { url: t.immichUrl })).body.error.code, "immich_url_from_env");
  } finally {
    await t.close();
  }
});
