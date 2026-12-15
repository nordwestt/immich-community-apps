import test from "node:test";
import assert from "node:assert/strict";
import { strToU8, zipSync } from "fflate";
import { buildRegistry, validateCurated, type Curated } from "../build.ts";

function zip(manifest: Record<string, unknown>, extra: Record<string, string> = {}, prefix = ""): Uint8Array {
  const files: Record<string, Uint8Array> = { [`${prefix}index.html`]: strToU8("<p>hi</p>"), [`${prefix}ica-app.json`]: strToU8(JSON.stringify(manifest)) };
  for (const [k, v] of Object.entries(extra)) files[prefix + k] = strToU8(v);
  return zipSync(files);
}
const manifest = (id: string, version: string, more: Record<string, unknown> = {}) => ({
  id, name: id.replace(/-/g, " "), version, engines: { ica: "^1.0.0", immich: ">=3.0.0 <5.0.0" }, permissions: { immich: ["asset.read"] }, ...more,
});

interface FakeRepo { name: string; stars?: number; inSearch?: boolean; fork?: boolean; releases: { tag: string; zip?: Uint8Array; prerelease?: boolean; date: string; downloads?: number }[] }

function fakeGithub(repos: FakeRepo[]) {
  const calls: string[] = [];
  const ghRepo = (r: FakeRepo) => ({
    full_name: r.name, description: `${r.name} repo`, stargazers_count: r.stars ?? 0, archived: false, fork: !!r.fork, private: false,
    owner: { login: r.name.split("/")[0] }, license: { spdx_id: "MIT" },
  });
  const f: typeof fetch = async (input) => {
    const url = String(input);
    calls.push(url);
    let m;
    if (url.startsWith("https://api.github.com/search/repositories")) {
      assert.match(decodeURIComponent(url), /topic:immich-community-app/);
      return Response.json({ items: repos.filter((r) => r.inSearch !== false).map(ghRepo), incomplete_results: false });
    }
    if ((m = url.match(/^https:\/\/api\.github\.com\/repos\/([^/]+\/[^/]+)\/releases/))) {
      const r = repos.find((x) => x.name === m![1]);
      return r ? Response.json(r.releases.map((rel) => ({
        tag_name: rel.tag, draft: false, prerelease: !!rel.prerelease, published_at: rel.date,
        assets: rel.zip ? [{ name: "ica-app.zip", size: rel.zip.byteLength, download_count: rel.downloads ?? 0, browser_download_url: `https://dl.test/${r.name}/${rel.tag}` }] : [],
      }))) : new Response("{}", { status: 404 });
    }
    if ((m = url.match(/^https:\/\/api\.github\.com\/repos\/([^/]+\/[^/]+)$/))) {
      const r = repos.find((x) => x.name === m![1]);
      return r ? Response.json(ghRepo(r)) : new Response("{}", { status: 404 });
    }
    if ((m = url.match(/^https:\/\/dl\.test\/([^/]+\/[^/]+)\/(.+)$/))) {
      const z = repos.find((x) => x.name === m![1])?.releases.find((rel) => rel.tag === m![2])?.zip;
      return z ? new Response(z as BodyInit) : new Response("", { status: 404 });
    }
    return new Response("unexpected " + url, { status: 500 });
  };
  return { f, calls };
}

test("lists repos with a valid latest release; skips the rest with a reason", async () => {
  const { f } = fakeGithub([
    { name: "jane/wizard", stars: 5, releases: [
      { tag: "v1.1.0", zip: zip(manifest("wizard", "1.1.0")), date: "2026-11-01T00:00:00Z", downloads: 30 },
      { tag: "v2.0.0-beta.1", zip: zip(manifest("wizard", "2.0.0-beta.1")), prerelease: true, date: "2026-12-01T00:00:00Z", downloads: 2 },
      { tag: "v1.0.0", zip: zip(manifest("wizard", "1.0.0")), date: "2026-10-01T00:00:00Z", downloads: 12 },
    ] },
    { name: "bob/folder", stars: 50, releases: [{ tag: "0.2.0", zip: zip(manifest("folder-app", "0.2.0", { icon: "icon.svg" }), { "icon.svg": "<svg/>" }, "dist/"), date: "2026-09-01T00:00:00Z" }] },
    { name: "x/no-release", releases: [] },
    { name: "x/no-asset", releases: [{ tag: "v1.0.0", date: "2026-09-01T00:00:00Z" }] },
    { name: "x/mismatch", releases: [{ tag: "v1.0.1", zip: zip(manifest("mismatch", "1.0.0")), date: "2026-09-01T00:00:00Z" }] },
    { name: "x/greedy", releases: [{ tag: "v1.0.0", zip: zip(manifest("greedy", "1.0.0", { permissions: { immich: ["apiKey.create"] } })), date: "2026-09-01T00:00:00Z" }] },
    { name: "x/missing-icon", releases: [{ tag: "v1.0.0", zip: zip(manifest("missing-icon", "1.0.0", { icon: "nope.png" })), date: "2026-09-01T00:00:00Z" }] },
    { name: "evil/app", releases: [{ tag: "v1.0.0", zip: zip(manifest("evil", "1.0.0")), date: "2026-09-01T00:00:00Z" }] },
  ]);
  const logs: string[] = [];
  const curated: Curated = { recommended: [], blocked: [{ repo: "Evil/App", reason: "steals photos", severity: "critical" }] };
  const reg = await buildRegistry({ curated, fetch: f, log: (m) => logs.push(m) });

  assert.deepEqual(reg.apps.map((a) => a.repo), ["bob/folder", "jane/wizard"]); // by stars
  const w = reg.apps.find((a) => a.id === "wizard")!;
  assert.equal(w.version, "1.1.0"); // prereleases ignored
  assert.equal(w.downloads, 44); // summed over all releases
  assert.equal(w.publishedAt, "2026-10-01T00:00:00Z");
  assert.equal(w.updatedAt, "2026-11-01T00:00:00Z");
  assert.equal(w.immich, ">=3.0.0 <5.0.0");
  assert.deepEqual(w.permissions, ["asset.read"]);
  assert.equal(w.recommended, false);
  assert.equal(w.author, "jane");
  assert.equal(w.license, "MIT");
  assert.equal(w.icon, null); // no icon in its manifest
  const folder = reg.apps.find((a) => a.id === "folder-app")!;
  assert.equal(folder.icon, `data:image/svg+xml;base64,${Buffer.from("<svg/>").toString("base64")}`); // found inside dist/
  assert.deepEqual(reg.blocked, curated.blocked);
  for (const [repo, why] of [["x/no-release", "no stable release"], ["x/no-asset", "no stable release"], ["x/mismatch", "does not match"],
    ["x/greedy", "invalid manifest"], ["x/missing-icon", "invalid manifest"], ["evil/app", "blocked"]]) {
    assert.ok(logs.some((l) => l.startsWith(`skip ${repo}:`) && l.includes(why!)), `${repo} should be skipped for "${why}": ${logs.join("\n")}`);
  }
});

test("icons that are too big or not images are left out", async () => {
  const big = "<svg>" + "x".repeat(60 * 1024) + "</svg>";
  const { f } = fakeGithub([
    { name: "a/big", releases: [{ tag: "v1.0.0", zip: zip(manifest("big", "1.0.0", { icon: "icon.svg" }), { "icon.svg": big }), date: "2026-09-01T00:00:00Z" }] },
    { name: "a/gif", releases: [{ tag: "v1.0.0", zip: zip(manifest("gif", "1.0.0", { icon: "icon.gif" }), { "icon.gif": "GIF89a" }), date: "2026-09-01T00:00:00Z" }] },
  ]);
  const reg = await buildRegistry({ curated: { recommended: [], blocked: [] }, fetch: f, log: () => {} });
  assert.deepEqual(reg.apps.map((a) => [a.id, a.icon]), [["big", null], ["gif", null]]);
});

test("recommended repos are included without the topic and sorted first", async () => {
  const { f, calls } = fakeGithub([
    { name: "big/popular", stars: 999, releases: [{ tag: "v1.0.0", zip: zip(manifest("popular", "1.0.0")), date: "2026-09-01T00:00:00Z" }] },
    { name: "team/reviewed", stars: 1, inSearch: false, releases: [{ tag: "v1.0.0", zip: zip(manifest("reviewed", "1.0.0")), date: "2026-09-01T00:00:00Z" }] },
  ]);
  const reg = await buildRegistry({ curated: { recommended: [{ repo: "team/reviewed", categories: ["albums"] }], blocked: [] }, fetch: f, log: () => {} });
  assert.deepEqual(reg.apps.map((a) => [a.repo, a.recommended, a.categories]), [["team/reviewed", true, ["albums"]], ["big/popular", false, []]]);
  assert.ok(calls.includes("https://api.github.com/repos/team/reviewed"));
});

test("a failing search fails the build instead of publishing an empty index", async () => {
  const f: typeof fetch = async () => new Response("rate limited", { status: 403 });
  await assert.rejects(buildRegistry({ curated: { recommended: [], blocked: [] }, fetch: f, log: () => {} }), /GitHub 403/);
});

test("curated.json validation", () => {
  assert.deepEqual(validateCurated({ recommended: [{ repo: "a/b", categories: ["x"] }], blocked: [{ repo: "c/d", reason: "bad", severity: "critical" }] }).errors, []);
  const { errors } = validateCurated({
    recommended: [{ repo: "not a repo" }, { repo: "a/b" }, { repo: "A/B" }],
    blocked: [{ repo: "c/d", reason: "", severity: "critical" }, { repo: "e/f", reason: "x", severity: "meh" }],
  });
  assert.equal(errors.length, 4, errors.join("\n"));
});
