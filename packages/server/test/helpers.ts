import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { zipSync, strToU8 } from "fflate";
import { createMockImmich } from "../../../dev/mock-immich/server.ts";
import { loadConfig } from "../src/config.ts";
import { openDb } from "../src/db.ts";
import { Crypto } from "../src/crypto.ts";
import { ImmichClient } from "../src/immich.ts";
import { createApp } from "../src/app.ts";
import type { Services } from "../src/services.ts";
import { _resetVersionCache } from "../src/apps/updates.ts";
import { _resetRegistryCache } from "../src/apps/registry.ts";

export interface FakeRelease { tag: string; zip: Uint8Array; prerelease?: boolean }

export async function setup(env: Record<string, string> = {}) {
  const mock = createMockImmich();
  await new Promise<void>((r) => mock.server.listen(0, "127.0.0.1", r));
  const immichUrl = `http://127.0.0.1:${(mock.server.address() as AddressInfo).port}`;
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "ica-test-"));
  const config = loadConfig({ IMMICH_URL: immichUrl, ICA_DATA_DIR: dataDir, ICA_UPDATE_CHECK_HOURS: "0", ICA_REGISTRY_URL: "", ...env });
  const releases = new Map<string, FakeRelease[]>();
  let registry: unknown = null;
  const realFetch = globalThis.fetch;
  const fakeFetch: typeof fetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    let m;
    if ((m = url.match(/^https:\/\/api\.github\.com\/repos\/([^/]+\/[^/]+)\/releases/))) {
      const rels = releases.get(m[1]!.toLowerCase());
      if (!rels) return new Response("{}", { status: 404 });
      return Response.json(rels.map((r) => ({
        tag_name: r.tag, name: r.tag, html_url: `https://github.com/${m![1]}/releases/${r.tag}`, draft: false, prerelease: !!r.prerelease,
        published_at: "2026-12-01T00:00:00Z",
        assets: [{ name: "ica-app.zip", size: r.zip.byteLength, browser_download_url: `https://github.com/${m![1]}/releases/download/${r.tag}/ica-app.zip` }],
      })));
    }
    if ((m = url.match(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/releases\/download\/([^/]+)\/ica-app\.zip$/))) {
      const r = releases.get(m[1]!.toLowerCase())?.find((r) => r.tag === m![2]);
      return r ? new Response(r.zip as BodyInit) : new Response("nope", { status: 404 });
    }
    if (url === "https://registry.test/registry.json") return registry ? Response.json(registry) : new Response("", { status: 500 });
    return realFetch(input, init);
  };
  const svc: Services = {
    config, db: openDb(dataDir), crypto: Crypto.load(dataDir, null), immich: new ImmichClient(config.immichUrl),
    log: { info() {}, warn() {}, error() {} }, fetch: fakeFetch,
  };
  _resetVersionCache();
  _resetRegistryCache();
  const app = createApp(svc);
  return {
    svc, app, mock, releases, dataDir, immichUrl,
    setRegistry(r: unknown) { registry = r; _resetRegistryCache(); },
    client: () => new Client(app.fetch as (r: Request) => Promise<Response>),
    async close() {
      svc.db.close();
      await new Promise((r) => mock.server.close(r));
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

export class Client {
  cookie = "";
  fetchFn: (r: Request) => Promise<Response>;
  constructor(fetchFn: (r: Request) => Promise<Response>) { this.fetchFn = fetchFn; }
  async req(method: string, p: string, body?: unknown, headers: Record<string, string> = {}): Promise<Response> {
    const h: Record<string, string> = { "x-ica-request": "1", ...headers };
    if (this.cookie) h.cookie = this.cookie;
    let b: BodyInit | undefined;
    if (body instanceof Uint8Array) { b = body as BodyInit; h["content-type"] = "application/zip"; }
    else if (body !== undefined) { b = JSON.stringify(body); h["content-type"] = "application/json"; }
    const res = await this.fetchFn(new Request(`http://ica.test${p}`, { method, headers: h, body: b }));
    const sc = res.headers.get("set-cookie");
    if (sc) this.cookie = sc.split(";")[0]!.endsWith("=") ? "" : sc.split(";")[0]!;
    return res;
  }
  async json<T = any>(method: string, p: string, body?: unknown): Promise<{ status: number; body: T }> {
    const res = await this.req(method, p, body);
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  }
  async login(email = "admin@example.com", password = email.split("@")[0]!) {
    const r = await this.json("POST", "/api/auth/login", { email, password });
    if (r.status !== 200) throw new Error(`login failed ${JSON.stringify(r.body)}`);
    return this;
  }
}

export function manifest(over: Record<string, unknown> = {}) {
  return {
    id: "album-wizard", name: "Album Wizard", version: "1.0.0", description: "Test app",
    engines: { ica: "^1.0.0", immich: ">=3.0.0 <5.0.0" },
    permissions: { immich: ["asset.read", "asset.view", "album.read", "album.create", "albumAsset.create"] },
    navigation: [{ label: "Search", path: "/" }],
    settings: [{ key: "pageSize", type: "number", label: "Page size", default: 50, min: 10, max: 500 },
      { key: "theme", type: "select", label: "Theme", default: "auto", options: [{ value: "auto", label: "Auto" }, { value: "dark", label: "Dark" }], scope: "global" }],
    ...over,
  };
}

export function bundle(m: object, extra: Record<string, string> = {}, prefix = ""): Uint8Array {
  const files: Record<string, Uint8Array> = {
    [`${prefix}ica-app.json`]: strToU8(JSON.stringify(m)),
    [`${prefix}index.html`]: strToU8("<!doctype html><script type=module src=./main.js></script>"),
    [`${prefix}main.js`]: strToU8("console.log('hi')"),
  };
  for (const [k, v] of Object.entries(extra)) files[prefix + k] = strToU8(v);
  return zipSync(files);
}
