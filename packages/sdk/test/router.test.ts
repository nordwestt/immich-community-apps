import { test } from "node:test";
import assert from "node:assert/strict";
import { matchRoute } from "../src/index.ts";

test("matchRoute handles static, params, query and fallback", () => {
  assert.deepEqual(matchRoute("/", "/"), {});
  assert.deepEqual(matchRoute("/history", "/history?x=1"), {});
  assert.equal(matchRoute("/history", "/"), null);
  assert.deepEqual(matchRoute("/album/:id", "/album/abc%20d"), { id: "abc d" });
  assert.equal(matchRoute("/album/:id", "/album"), null);
  assert.deepEqual(matchRoute("*", "/anything/here"), {});
});
