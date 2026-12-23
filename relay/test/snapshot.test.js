// /rooms/:room/snapshot: a shared session's sealed snapshot, kept by the
// coffeehouse it was shared in. Only the coffeehouse's creator may put one;
// anyone may read it (it is ciphertext, and the key is in the link's #).

import assert from "node:assert/strict";
import { test } from "node:test";
import { namespace, opts, post } from "./harness.js";

const worker = (await import("../src/index.js")).default;
const { Room } = await import("../src/index.js");
const { Directory } = await import("../src/directory.js");
const { sha256 } = await import("../src/protocol.js");

const ROOM = "f".repeat(24);
const TOKEN = "t".repeat(43);
const ALICE = "a".repeat(43);
const BOB = "b".repeat(43);
// A Durable Object keeps at most 2 MB in a row; the snapshot is one row.
const MAX = 1_900_000;

async function setup() {
  const env = {};
  env.DIRECTORY = namespace(Directory, env);
  env.ROOMS = namespace(Room, env);
  await env.ROOMS.getByName(ROOM).init(await sha256(TOKEN), await sha256(ALICE), "public", "share");
  return env;
}

const put = (env, body) => worker.fetch(post(`/rooms/${ROOM}/snapshot`, body), env, { waitUntil() {} });
const get = (env) => worker.fetch(new Request(`https://relay.test/rooms/${ROOM}/snapshot`), env, { waitUntil() {} });

test("the creator puts a snapshot and anyone reads it back, from any page", opts, async () => {
  const env = await setup();
  assert.equal((await put(env, { member: ALICE, data: "sealed-1" })).status, 204);
  const res = await get(env);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Access-Control-Allow-Origin"), "*");
  assert.deepEqual(await res.json(), { data: "sealed-1" });
});

test("a second put replaces the first", opts, async () => {
  const env = await setup();
  await put(env, { member: ALICE, data: "sealed-1" });
  await put(env, { member: ALICE, data: "sealed-2" });
  assert.deepEqual(await (await get(env)).json(), { data: "sealed-2" });
});

test("someone who didn't make the coffeehouse can't put one", opts, async () => {
  const env = await setup();
  assert.equal((await put(env, { member: BOB, data: "theirs" })).status, 403);
  assert.equal((await get(env)).status, 404);
});

test("a snapshot over what a row holds is refused", opts, async () => {
  const env = await setup();
  assert.equal((await put(env, { member: ALICE, data: "x".repeat(MAX + 1) })).status, 413);
  assert.equal((await put(env, { member: ALICE, data: "x".repeat(MAX) })).status, 204);
});

test("before any snapshot, and for a room that doesn't exist, there is none", opts, async () => {
  const env = await setup();
  assert.equal((await get(env)).status, 404);
  const other = await worker.fetch(new Request(`https://relay.test/rooms/${"9".repeat(24)}/snapshot`), env, { waitUntil() {} });
  assert.equal(other.status, 404);
});

test("an ordinary coffeehouse keeps no snapshot", opts, async () => {
  const env = {};
  env.DIRECTORY = namespace(Directory, env);
  env.ROOMS = namespace(Room, env);
  await env.ROOMS.getByName(ROOM).init(await sha256(TOKEN), await sha256(ALICE), "public");
  assert.equal((await put(env, { member: ALICE, data: "sealed" })).status, 403);
});
