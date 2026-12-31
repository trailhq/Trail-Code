// A shared session's coffeehouse ends by itself: POST /rooms takes how many
// hours it stays open, and at its end it closes as POST /rooms/:room/close
// closes it, saying it expired. One kept for reading after it: kept.test.js.

import assert from "node:assert/strict";
import { test } from "node:test";
import { namespace, opts, post } from "./harness.js";

const worker = (await import("../src/index.js")).default;
const { Room } = await import("../src/index.js");
const { Directory } = await import("../src/directory.js");
const { sha256 } = await import("../src/protocol.js");

const ALICE = "a".repeat(43);
const BOB = "b".repeat(43);
const HOUR = 3_600_000;
const SWEEP_MS = 60_000;
const START = 1_800_000_000_000;
const EXPIRED = "this shared session expired";
const ctx = { waitUntil() {} };

function relay() {
  const env = {};
  env.DIRECTORY = namespace(Directory, env);
  env.ROOMS = namespace(Room, env);
  return env;
}

const make = async (env, more = {}) => worker.fetch(post("/rooms", { creator: await sha256(ALICE), visibility: "public", kind: "share", ...more }), env, ctx);

// A share made for an hour, with a snapshot in it.
async function hourLong(t, more = { hours: 1 }) {
  t.mock.timers.enable({ apis: ["Date"], now: START });
  const env = relay();
  const made = await (await make(env, more)).json();
  const room = env.ROOMS.getByName(made.room);
  assert.equal((await worker.fetch(post(`/rooms/${made.room}/snapshot`, { member: ALICE, data: "sealed" }), env, ctx)).status, 204);
  return { env, made, room, snapshot: () => worker.fetch(new Request(`https://relay.test/rooms/${made.room}/snapshot`), env, ctx) };
}

function socket(room) {
  return {
    attachment: { name: "Bob", login: null, githubId: null, room, counted: false, connectedAt: Date.now(), activeAt: 0, secretHash: "x" },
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

test("a share made for an hour says when it ends, to its maker and with its snapshot", opts, async (t) => {
  const { made, snapshot } = await hourLong(t);
  assert.equal(made.expiresAt, START + HOUR);
  t.mock.timers.setTime(START + 1000);
  assert.deepEqual(await (await snapshot()).json(), { data: "sealed", expiresAt: START + HOUR, now: START + 1000 });
});

test("at its end the alarm closes it: the snapshot goes, sockets are told, its code says so", opts, async (t) => {
  const { env, made, room, snapshot } = await hourLong(t);
  room.sql.exec(`INSERT INTO members (name, secret_hash) VALUES (?, ?)`, "alice", await sha256(ALICE));
  assert.equal((await room.fetch(post(`/rooms/${made.room}/codes`, { token: made.token, name: "Alice", member: ALICE, lookup: "L".repeat(43), sealed: "s".repeat(80) }))).status, 200);
  room.sql.exec(`INSERT INTO messages (sender, ts, cid, payload) VALUES ('Bob', 1, 'c1', 'p')`);
  const bob = socket(made.room);
  room.ctx.acceptWebSocket(bob);
  assert.equal(await room.ctx.storage.getAlarm(), START + HOUR, "set though nobody had connected");
  t.mock.timers.setTime(START + HOUR);
  await room.alarm();
  assert.deepEqual(bob.closed, { code: 4003, reason: EXPIRED });
  assert.deepEqual(room.sql.exec(`SELECT * FROM messages`).toArray(), []);
  const gone = await snapshot();
  assert.equal(gone.status, 410);
  assert.equal(await gone.text(), EXPIRED);
  const code = await worker.fetch(new Request(`https://relay.test/codes/${"L".repeat(43)}`), env, ctx);
  assert.equal(code.status, 410);
  assert.equal(await code.text(), EXPIRED);
});

test("past its end it is closed on the next request, though the alarm never ran", opts, async (t) => {
  const { room, snapshot } = await hourLong(t);
  t.mock.timers.setTime(START + HOUR - 1);
  assert.equal((await snapshot()).status, 200);
  t.mock.timers.setTime(START + HOUR);
  const res = await snapshot();
  assert.equal(res.status, 410);
  assert.equal(await res.text(), EXPIRED);
  assert.deepEqual(room.sql.exec(`SELECT * FROM snapshot`).toArray(), []);
});

test("a message sent past its end isn't kept, though the alarm never ran", opts, async (t) => {
  const { made, room } = await hourLong(t);
  const bob = socket(made.room);
  room.ctx.acceptWebSocket(bob);
  t.mock.timers.setTime(START + HOUR);
  await room.webSocketMessage(bob, JSON.stringify({ type: "send", cid: "c1", payload: "late" }));
  assert.deepEqual(bob.closed, { code: 4003, reason: EXPIRED });
  assert.deepEqual(room.sql.exec(`SELECT * FROM messages`).toArray(), []);
});

test("the last person leaving doesn't cancel the expiry", opts, async (t) => {
  const { made, room } = await hourLong(t);
  const bob = socket(made.room);
  room.ctx.acceptWebSocket(bob);
  await room.scheduleSweep();
  await room.left(bob);
  assert.equal(await room.ctx.storage.getAlarm(), START + HOUR);
});

test("while someone is connected the sweep still runs, and never later than the expiry", opts, async (t) => {
  const { made, room } = await hourLong(t);
  room.ctx.acceptWebSocket(socket(made.room));
  await room.scheduleSweep();
  assert.equal(await room.ctx.storage.getAlarm(), START + SWEEP_MS);
  t.mock.timers.setTime(START + 10_000);
  await room.scheduleSweep();
  assert.equal(await room.ctx.storage.getAlarm(), START + SWEEP_MS, "a later connection doesn't push it back");
  t.mock.timers.setTime(START + HOUR - 5000);
  room.live()[0].attachment.connectedAt = Date.now();
  await room.alarm();
  assert.equal(await room.ctx.storage.getAlarm(), START + HOUR);
});

test("hours that aren't a whole number from 1 to 24 are refused", opts, async () => {
  const env = relay();
  for (const hours of [0, 25, 1.5, "24", null]) assert.equal((await make(env, { hours })).status, 400, String(hours));
  for (const hours of [1, 24]) assert.equal((await make(env, { hours })).status, 200, String(hours));
});

test("an ordinary coffeehouse takes no expiry", opts, async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: START });
  const env = relay();
  const made = await (await make(env, { kind: undefined, hours: 1 })).json();
  assert.equal("expiresAt" in made, false);
  assert.equal(await env.ROOMS.getByName(made.room).ctx.storage.getAlarm(), null);
});

test("a share made without hours, as older plugins make them, never ends by itself", opts, async (t) => {
  const { made, room, snapshot } = await hourLong(t, {});
  assert.equal("expiresAt" in made, false);
  assert.deepEqual(await (await snapshot()).json(), { data: "sealed" });
  const bob = socket(made.room);
  room.ctx.acceptWebSocket(bob);
  await room.scheduleSweep();
  await room.left(bob);
  assert.equal(await room.ctx.storage.getAlarm(), null);
  t.mock.timers.setTime(START + 1000 * HOUR);
  assert.equal((await snapshot()).status, 200);
});

test("one closed by its creator says closed, also past when it would have expired", opts, async (t) => {
  const { env, made, room, snapshot } = await hourLong(t);
  assert.equal((await worker.fetch(post(`/rooms/${made.room}/close`, { member: ALICE }), env, ctx)).status, 204);
  assert.equal(await room.ctx.storage.getAlarm(), null);
  t.mock.timers.setTime(START + 2 * HOUR);
  assert.equal(await (await snapshot()).text(), "this coffeehouse was closed");
});

test("/config says how long a share may stay open", opts, async () => {
  const config = await (await worker.fetch(new Request("https://relay.test/config"), relay(), ctx)).json();
  assert.equal(config.rooms.shareHours, 24);
});

test("a share with no alarm left gets one no later than its end when someone connects", opts, async (t) => {
  const { room } = await hourLong(t);
  await room.ctx.storage.deleteAlarm();
  t.mock.timers.setTime(START + HOUR - 5000);
  await room.scheduleSweep();
  assert.equal(await room.ctx.storage.getAlarm(), START + HOUR);
});
