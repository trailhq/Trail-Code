// POST /rooms/:room/close: the creator closes a whole coffeehouse (a shared
// session's, when its person is done with it). Its snapshot goes, everyone
// connected is told, and nobody gets in again.

import assert from "node:assert/strict";
import { test } from "node:test";
import { namespace, opts, post } from "./harness.js";

const worker = (await import("../src/index.js")).default;
const { Room } = await import("../src/index.js");
const { Directory } = await import("../src/directory.js");
const { sha256 } = await import("../src/protocol.js");

const ROOM = "c".repeat(24);
const TOKEN = "t".repeat(43);
const ALICE = "a".repeat(43);
const BOB = "b".repeat(43);
const ctx = { waitUntil() {} };

async function setup() {
  const env = {};
  env.DIRECTORY = namespace(Directory, env);
  env.ROOMS = namespace(Room, env);
  const room = env.ROOMS.getByName(ROOM);
  await room.init(await sha256(TOKEN), await sha256(ALICE), "public", "share");
  return { env, room };
}

function socket(name) {
  return {
    attachment: { name, login: null, githubId: null, room: ROOM, counted: false, connectedAt: 0, activeAt: 0, secretHash: "x" },
    closed: null,
    serializeAttachment(v) {
      this.attachment = structuredClone(v);
    },
    deserializeAttachment() {
      return this.attachment;
    },
    send() {},
    close(code, reason) {
      this.closed = { code, reason };
    },
  };
}

const close = (env, member) => worker.fetch(post(`/rooms/${ROOM}/close`, { member }), env, ctx);
const getSnapshot = (env) => worker.fetch(new Request(`https://relay.test/rooms/${ROOM}/snapshot`), env, ctx);

test("the creator closes the coffeehouse: everyone connected is told, and the snapshot goes", opts, async () => {
  const { env, room } = await setup();
  await worker.fetch(post(`/rooms/${ROOM}/snapshot`, { member: ALICE, data: "sealed" }), env, ctx);
  const bob = socket("Bob");
  room.ctx.acceptWebSocket(bob);
  assert.equal((await close(env, ALICE)).status, 204);
  assert.deepEqual(bob.closed, { code: 4003, reason: "this coffeehouse was closed" });
  const res = await getSnapshot(env);
  assert.equal(res.status, 410);
  assert.equal(res.headers.get("Access-Control-Allow-Origin"), "*");
});

test("once closed, nobody connects, redeems, stores a code or puts a snapshot", opts, async () => {
  const { env, room } = await setup();
  await close(env, ALICE);
  const ws = await room.fetch(new Request(`https://relay.test/rooms/${ROOM}/ws`, { headers: { "X-Coffeehouse-Token": TOKEN, "X-Coffeehouse-Name": "Bob", "X-Coffeehouse-Member-Secret": BOB } }));
  assert.equal(ws.status, 410);
  assert.equal((await room.fetch(post(`/rooms/${ROOM}/redeem`, { member: BOB, name: "Bob", ticket: "x".repeat(43) }))).status, 410);
  assert.equal((await room.fetch(post(`/rooms/${ROOM}/codes`, { token: TOKEN, name: "Alice", member: ALICE, lookup: "l", sealed: "s" }))).status, 410);
  assert.equal((await worker.fetch(post(`/rooms/${ROOM}/snapshot`, { member: ALICE, data: "again" }), env, ctx)).status, 410);
  assert.equal((await close(env, ALICE)).status, 204, "closing again is harmless");
});

test("someone who didn't make the coffeehouse can't close it", opts, async () => {
  const { env, room } = await setup();
  await worker.fetch(post(`/rooms/${ROOM}/snapshot`, { member: ALICE, data: "sealed" }), env, ctx);
  const bob = socket("Bob");
  room.ctx.acceptWebSocket(bob);
  assert.equal((await close(env, BOB)).status, 403);
  assert.equal(bob.closed, null);
  assert.equal((await getSnapshot(env)).status, 200);
});

test("an ordinary coffeehouse can't be closed, even by its creator: only a shared session's", opts, async () => {
  const env = {};
  env.DIRECTORY = namespace(Directory, env);
  env.ROOMS = namespace(Room, env);
  const room = env.ROOMS.getByName(ROOM);
  await room.init(await sha256(TOKEN), await sha256(ALICE), "public");
  const bob = socket("Bob");
  room.ctx.acceptWebSocket(bob);
  assert.equal((await close(env, ALICE)).status, 403);
  assert.equal(bob.closed, null);
});

test("POST /rooms with kind share makes a coffeehouse its creator can close", opts, async () => {
  const env = {};
  env.DIRECTORY = namespace(Directory, env);
  env.ROOMS = namespace(Room, env);
  const made = await (await worker.fetch(post("/rooms", { creator: await sha256(ALICE), visibility: "public", kind: "share" }), env, ctx)).json();
  assert.equal((await worker.fetch(post(`/rooms/${made.room}/close`, { member: ALICE }), env, ctx)).status, 204);
  const plain = await (await worker.fetch(post("/rooms", { creator: await sha256(ALICE), visibility: "public" }), env, ctx)).json();
  assert.equal((await worker.fetch(post(`/rooms/${plain.room}/close`, { member: ALICE }), env, ctx)).status, 403);
});

test("a closed coffeehouse's connection is taken and closed with 4003, which older plugins stop on, not a 410 they retry", opts, async () => {
  const { installSocketRuntime } = await import("./harness.js");
  installSocketRuntime();
  const ends = [];
  const Pair = globalThis.WebSocketPair;
  globalThis.WebSocketPair = function () {
    const p = new Pair();
    for (const end of [p[0], p[1]]) {
      end.accept = () => {};
      end.close = (code, reason) => (end.closed = { code, reason });
      ends.push(end);
    }
    return p;
  };
  const { env, room } = await setup();
  await close(env, ALICE);
  const res = await room.fetch(new Request(`https://relay.test/rooms/${ROOM}/ws`, { headers: { Upgrade: "websocket", "X-Coffeehouse-Token": TOKEN, "X-Coffeehouse-Name": "Bob", "X-Coffeehouse-Member-Secret": BOB } }));
  assert.equal(res.upgraded, true);
  assert.deepEqual(ends.find((e) => e.closed)?.closed, { code: 4003, reason: "this coffeehouse was closed" });
  globalThis.WebSocketPair = Pair;
});

test("closing retires the coffeehouse's codes: the code says it was closed", opts, async () => {
  const { env, room } = await setup();
  room.sql.exec(`INSERT INTO members (name, secret_hash) VALUES (?, ?)`, "alice", await sha256(ALICE));
  assert.equal((await room.fetch(post(`/rooms/${ROOM}/codes`, { token: TOKEN, name: "Alice", member: ALICE, lookup: "L".repeat(43), sealed: "s".repeat(80) }))).status, 200);
  await close(env, ALICE);
  const got = await worker.fetch(new Request(`https://relay.test/codes/${"L".repeat(43)}`), env, ctx);
  assert.equal(got.status, 410);
  assert.equal(await got.text(), "this coffeehouse was closed");
});
