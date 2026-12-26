import { test } from "node:test";
import assert from "node:assert/strict";

/** Connects a fresh copy of the SDK to a fake host and records the Immich calls it makes. */
async function connectTo(immichVersion: string | null) {
  const calls: { method: string; path: string; query?: unknown; body?: any }[] = [];
  const listeners = new Set<(e: unknown) => void>();
  const channel = new MessageChannel();
  channel.port1.onmessage = (e) => {
    const { id, params } = e.data;
    calls.push(params);
    channel.port1.postMessage({ id, result: { status: 200, contentType: "application/json", body: {} } });
  };
  const context = {
    protocol: 1, app: {}, user: {}, host: { immichVersion }, permissions: { immich: [], network: [] }, settings: {}, route: "/",
    theme: { mode: "light", tokens: {} }, mediaBase: "http://host/media",
  };
  const parent = { postMessage: () => listeners.forEach((cb) => cb({ source: parent, data: { type: "ica:init", context }, ports: [channel.port2] })) };
  Object.assign(globalThis, {
    window: { parent, addEventListener: (_: string, cb: (e: unknown) => void) => listeners.add(cb), removeEventListener: (_: string, cb: (e: unknown) => void) => listeners.delete(cb) },
    document: { documentElement: { dataset: {}, style: { setProperty() {} } } },
  });
  const realInterval = globalThis.setInterval;
  globalThis.setInterval = (() => 0) as unknown as typeof setInterval; // the media token refresh would keep the test alive
  const { connect } = await import(`../src/index.ts?v=${immichVersion}`) as typeof import("../src/index.ts");
  const ctx = await connect();
  globalThis.setInterval = realInterval;
  return { ctx, calls, close: () => channel.port1.close() };
}

test("asset updates use PUT on Immich 3 and PATCH on Immich 4", async () => {
  for (const [version, method] of [["3.4.2", "PUT"], ["4.0.0-rc.0", "PATCH"], [null, "PUT"]] as const) {
    const { ctx, calls, close } = await connectTo(version);
    await ctx.immich.assets.update("a", { description: "hi" });
    await ctx.immich.assets.updateMany(["a", "b"], { latitude: 1, longitude: 2 });
    close();
    assert.deepEqual(calls.map((c) => [c.method, c.path, c.body]), [
      [method, "/assets/a", { description: "hi" }],
      [method, "/assets", { latitude: 1, longitude: 2, ids: ["a", "b"] }],
    ]);
  }
});

test("updateMany splits large lists and skips empty ones; places passes the name", async () => {
  const { ctx, calls, close } = await connectTo("3.0.0");
  await ctx.immich.assets.updateMany([], { rating: 3 });
  assert.equal(calls.length, 0);
  await ctx.immich.assets.updateMany(Array.from({ length: 1201 }, (_, i) => String(i)), { rating: 3 });
  assert.deepEqual(calls.map((c) => c.body.ids.length), [500, 500, 201]);
  await ctx.immich.search.places("São Paulo");
  assert.deepEqual([calls[3]!.method, calls[3]!.path, calls[3]!.query], ["GET", "/search/places", { name: "São Paulo" }]);
  close();
});
