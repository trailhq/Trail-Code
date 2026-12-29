import assert from "node:assert/strict";
import test from "node:test";
import { allowed, clientKey, tooMany } from "../src/limits.js";

test("with no limiter bound, everything is allowed", async () => {
  assert.equal(await allowed(undefined, "1.2.3.4"), true);
});

test("a limiter's answer decides, per key", async () => {
  const seen = [];
  const limiter = { limit: async ({ key }) => (seen.push(key), { success: key !== "5.6.7.8" }) };
  assert.equal(await allowed(limiter, "1.2.3.4"), true);
  assert.equal(await allowed(limiter, "5.6.7.8"), false);
  assert.deepEqual(seen, ["1.2.3.4", "5.6.7.8"]);
});

test("a limiter that fails lets the request through", async () => {
  const broken = { limit: async () => { throw new Error("limiter down"); } };
  const error = console.error;
  console.error = () => {};
  try {
    assert.equal(await allowed(broken, "1.2.3.4"), true);
  } finally {
    console.error = error;
  }
});

test("a request counts against the address it came from", () => {
  const from = (headers) => clientKey(new Request("https://relay.example/rooms", { headers }));
  assert.equal(from({ "CF-Connecting-IP": "203.0.113.9" }), "203.0.113.9");
  assert.equal(from({}), "local");
});

test("a refusal says to wait, and for how long", async () => {
  const res = tooMany("new rooms");
  assert.equal(res.status, 429);
  assert.equal(res.headers.get("Retry-After"), "60");
  assert.match(await res.text(), /too many new rooms from this address; wait a minute/);
});
