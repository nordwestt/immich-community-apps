import { test } from "node:test";
import { HOST_API_VERSION } from "../src/services.ts";
import assert from "node:assert/strict";
import { validateManifest, checkCompatibility, addedPermissions } from "@immich-community-apps/manifest";
import { manifest } from "./helpers.ts";

test("valid manifest passes and is normalised", () => {
  const r = validateManifest(manifest(), new Set(["index.html"]));
  assert.deepEqual(r.errors, []);
  assert.equal(r.manifest!.entry, "index.html");
  assert.deepEqual(r.manifest!.permissions.network, []);
});

test("rejects bad ids, versions, denied permissions and missing files", () => {
  const r = validateManifest(manifest({ id: "Bad_ID", version: "one", permissions: { immich: ["all", "apiKey.create", "asset.read", "bogus"] }, icon: "../x.svg" }), new Set(["index.html"]));
  const paths = r.errors.map((e) => e.path);
  assert.ok(paths.includes("id"));
  assert.ok(paths.includes("version"));
  assert.ok(paths.includes("permissions.immich[0]"));
  assert.ok(paths.includes("permissions.immich[1]"));
  assert.ok(paths.includes("permissions.immich[3]"));
  assert.ok(paths.includes("icon"));
  assert.equal(validateManifest(manifest(), new Set()).errors[0]!.path, "entry");
});

test("network origins must be https origins", () => {
  assert.equal(validateManifest(manifest({ permissions: { immich: [], network: ["https://tile.openstreetmap.org", "https://*.example.com"] } })).errors.length, 0);
  assert.equal(validateManifest(manifest({ permissions: { immich: [], network: ["http://evil.com"] } })).errors.length, 1);
  assert.equal(validateManifest(manifest({ permissions: { immich: [], network: ["*"] } })).errors.length, 1);
});

test("settings defaults are type-checked", () => {
  const r = validateManifest(manifest({ settings: [{ key: "n", type: "number", label: "N", default: 1000, max: 10 }] }));
  assert.equal(r.errors[0]!.path, "settings[0].default");
});

test("compatibility checks ica and immich ranges", () => {
  const m = validateManifest(manifest()).manifest!;
  assert.equal(checkCompatibility(m, "3.4.2", HOST_API_VERSION).compatible, true);
  assert.equal(checkCompatibility(m, "5.0.0", HOST_API_VERSION).compatible, false);
  const m2 = validateManifest(manifest({ engines: { ica: "^2.0.0" } })).manifest!;
  assert.match(checkCompatibility(m2, "3.4.2", HOST_API_VERSION).reasons[0]!, /host API/);
});

test("addedPermissions detects escalation on update", () => {
  const a = validateManifest(manifest()).manifest!;
  const b = validateManifest(manifest({ permissions: { immich: ["asset.read", "asset.delete"], network: ["https://x.example.com"] } })).manifest!;
  assert.deepEqual(addedPermissions(a, b), { immich: ["asset.delete"], network: ["https://x.example.com"] });
});
