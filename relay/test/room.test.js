// The room's Durable Object, run in Node against a stand-in for Cloudflare's
// runtime: SQLite from node:sqlite, sockets that record what they were sent,
// and a clock the test moves. Covers what only the object does: the sweep
// that drops silent connections, and telling the room who is active.

import assert from "node:assert/strict";
import { register } from "node:module";
import { test } from "node:test";
import { badgeKey } from "../src/badge.js";
import { ACTIVE_MS, SILENT_CLOSE, SILENT_MS, SWEEP_MS } from "../src/presence.js";

// index.js imports the runtime's base class; outside it, a plain one will do.
register(
  "data:text/javascript," +
    encodeURIComponent(`
      const stub = "data:text/javascript," + encodeURIComponent("export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }");
      export async function resolve(specifier, context, next) {
        return specifier === "cloudflare:workers" ? { url: stub, shortCircuit: true } : next(specifier, context);
      }
    `),
);
globalThis.WebSocketRequestResponsePair = class {};

let sqlite = null;
try {
  sqlite = await import("node:sqlite");
} catch {
  // Node before 22.5: these tests are skipped.
}
const { Room } = await import("../src/index.js");

const START = 1_800_000_000_000;

function socket(name, { pinged = true, ...extra } = {}, now = START) {
  return {
    attachment: { name, login: null, githubId: null, room: "r".repeat(24), counted: false, connectedAt: now, activeAt: 0, ...extra },
    lastPing: pinged ? now : null,
    sent: [],
    closed: null,
    serializeAttachment(value) {
      this.attachment = structuredClone(value);
    },
    deserializeAttachment() {
      return this.attachment;
    },
    send(wire) {
      if (this.closed) throw new Error("closed");
      this.sent.push(JSON.parse(wire));
    },
    close(code, reason) {
      this.closed = { code, reason };
    },
    presence() {
      return this.sent.filter((f) => f.type === "presence").at(-1);
    },
  };
}

// A room holding `sockets`. A closed socket stays in getWebSockets(), as one
// whose peer is dead does on Cloudflare.
function roomWith(sockets) {
  const db = new sqlite.DatabaseSync(":memory:");
  const sql = {
    exec(query, ...params) {
      const rows = db.prepare(query).all(...params);
      return { toArray: () => rows, one: () => rows[0] };
    },
  };
  const ctx = {
    alarmAt: null,
    storage: {
      sql,
      getAlarm: async () => ctx.alarmAt,
      setAlarm: async (at) => void (ctx.alarmAt = at),
      deleteAlarm: async () => void (ctx.alarmAt = null),
    },
    setWebSocketAutoResponse() {},
    blockConcurrencyWhile: (fn) => fn(),
    getWebSockets: () => sockets,
    getWebSocketAutoResponseTimestamp: (ws) => (ws.lastPing == null ? null : new Date(ws.lastPing)),
  };
  return { room: new Room(ctx, {}), ctx };
}

const clock = (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: START });
  return {
    // Time passes; the sockets named keep pinging through it.
    pass(ms, ...pinging) {
      t.mock.timers.tick(ms);
      for (const ws of pinging) ws.lastPing = Date.now();
    },
  };
};
const opts = { skip: sqlite ? false : "needs node:sqlite (Node 22.5 or later)" };

test("a socket that stops pinging is dropped and leaves presence", opts, async (t) => {
  const time = clock(t);
  const prats = socket("Prats");
  const asleep = socket("Asleep");
  const { room, ctx } = roomWith([prats, asleep]);
  await room.scheduleSweep();
  assert.equal(ctx.alarmAt, START + SWEEP_MS);
  room.broadcastPresence();
  assert.deepEqual(prats.presence().members, ["Prats", "Asleep"]);

  // Two missed pings are not enough.
  time.pass(SILENT_MS - 1, prats);
  await room.alarm();
  assert.equal(asleep.closed, null);

  // A laptop asleep: the socket never closes, it just stops pinging.
  time.pass(1, prats);
  await room.alarm();
  assert.equal(asleep.closed?.code, SILENT_CLOSE);
  assert.equal(prats.closed, null);
  assert.deepEqual(prats.presence().members, ["Prats"]);
  assert.equal(ctx.alarmAt, Date.now() + SWEEP_MS, "the room still has a connection, so it keeps checking");

  // The dropped socket lingers until its peer answers, and must not return.
  room.broadcastPresence();
  assert.deepEqual(prats.presence().members, ["Prats"]);
  const told = asleep.sent.length;
  await room.webSocketMessage(prats, JSON.stringify({ type: "active" }));
  assert.equal(asleep.sent.length, told, "nothing more is sent to it");

  // The last one goes quiet too: the room is empty and stops its alarm.
  time.pass(SILENT_MS);
  ctx.alarmAt = null; // it fired
  await room.alarm();
  assert.equal(prats.closed?.code, SILENT_CLOSE);
  assert.equal(ctx.alarmAt, null);
});

test("a client that never pings gets a minute from connecting, then is dropped like any other", opts, async (t) => {
  const time = clock(t);
  const pinging = socket("Prats");
  const old = socket("Old", { pinged: false });
  const { room } = roomWith([pinging, old]);
  time.pass(SILENT_MS - 1, pinging);
  await room.alarm();
  assert.equal(old.closed, null);
  time.pass(1, pinging);
  await room.alarm();
  assert.equal(old.closed?.code, SILENT_CLOSE);
  assert.deepEqual(pinging.presence().members, ["Prats"]);
});

test("the alarm stops when the last connection closes", opts, async (t) => {
  clock(t);
  const only = socket("Prats");
  const { room, ctx } = roomWith([only]);
  await room.scheduleSweep();
  await room.webSocketClose(only);
  assert.equal(ctx.alarmAt, null);
});

test("presence says who is active; a turn makes someone active and ten quiet minutes make them idle", opts, async (t) => {
  const time = clock(t);
  const prats = socket("Prats");
  const anay = socket("Anay");
  const { room } = roomWith([prats, anay]);
  room.broadcastPresence();
  assert.deepEqual(anay.presence(), { type: "presence", members: ["Prats", "Anay"], signedIn: {}, requireSignIn: false, active: [] });

  await room.webSocketMessage(prats, JSON.stringify({ type: "active" }));
  assert.deepEqual(anay.presence().active, ["Prats"]);
  assert.deepEqual(prats.presence().active, ["Prats"]);

  // Still active a minute later: nothing changed, so nobody is told again.
  const told = anay.sent.length;
  time.pass(60_000, prats, anay);
  await room.webSocketMessage(prats, JSON.stringify({ type: "active" }));
  await room.alarm();
  assert.equal(anay.sent.length, told);

  // Ten minutes after the last turn, the sweep tells the room they went idle.
  time.pass(ACTIVE_MS - 1, prats, anay);
  await room.alarm();
  assert.equal(anay.sent.length, told);
  time.pass(1, prats, anay);
  await room.alarm();
  assert.deepEqual(anay.presence().active, []);
  assert.deepEqual(anay.presence().members, ["Prats", "Anay"], "idle, but still here");
});

test("one active session is enough, and a turn reported late counts from when it happened", opts, async (t) => {
  const time = clock(t);
  const overnight = socket("Prats");
  const working = socket("Prats");
  const anay = socket("Anay");
  const { room } = roomWith([overnight, working, anay]);
  await room.webSocketMessage(working, JSON.stringify({ type: "active" }));
  assert.deepEqual(anay.presence().active, ["Prats"]);
  assert.deepEqual(anay.presence().members, ["Prats", "Anay"]);

  // Anay reconnected: their last turn was nine minutes ago, so one more
  // minute makes them idle, not ten.
  await room.webSocketMessage(anay, JSON.stringify({ type: "active", ago: ACTIVE_MS - 60_000 }));
  assert.deepEqual(working.presence().active, ["Prats", "Anay"]);
  time.pass(60_000, overnight, working, anay);
  await room.alarm();
  assert.deepEqual(working.presence().active, ["Prats"]);

  // A turn from long ago doesn't make anyone active.
  await room.webSocketMessage(anay, JSON.stringify({ type: "active", ago: 3_600_000 }));
  assert.deepEqual(working.presence().active, ["Prats"]);
});

test("the badge counts active people, not open sessions", opts, async (t) => {
  clock(t);
  const prats = socket("Prats");
  const { room } = roomWith([prats, socket("Prats"), socket("Anay"), socket("Shrish")]);
  await room.init("token-hash");
  const url = new URL(`https://relay.example/rooms/${"r".repeat(24)}/badge/${await badgeKey("token-hash")}.json`);
  assert.equal((await (await room.badge(url)).json()).message, "0 active · 0 members");
  await room.webSocketMessage(prats, JSON.stringify({ type: "active" }));
  assert.equal((await (await room.badge(url)).json()).message, "1 active · 0 members");
});

test("the badge counts everyone who has joined, connected or not", opts, async (t) => {
  clock(t);
  const prats = socket("Prats");
  const { room } = roomWith([prats]);
  await room.init("token-hash");
  for (const name of ["prats", "anay", "shrish"]) room.sql.exec(`INSERT INTO members (name, secret_hash) VALUES (?, ?)`, name, `h-${name}`);
  await room.webSocketMessage(prats, JSON.stringify({ type: "active" }));
  const url = `https://relay.example/rooms/${"r".repeat(24)}/badge/${await badgeKey("token-hash")}`;
  assert.equal((await (await room.badge(new URL(`${url}.json`))).json()).message, "1 active · 3 members");
  assert.match(await (await room.badge(new URL(url))).text(), /1 active · 3 members/);
});

test("a private room's badge shows who's active but not how many members it has", opts, async (t) => {
  clock(t);
  const prats = socket("Prats");
  const { room } = roomWith([prats]);
  await room.init("token-hash", null, "private");
  for (const name of ["prats", "anay"]) room.sql.exec(`INSERT INTO members (name, secret_hash) VALUES (?, ?)`, name, `h-${name}`);
  await room.webSocketMessage(prats, JSON.stringify({ type: "active" }));
  const url = `https://relay.example/rooms/${"r".repeat(24)}/badge/${await badgeKey("token-hash")}`;
  assert.equal((await (await room.badge(new URL(`${url}.json`))).json()).message, "1 active");
  const svg = await (await room.badge(new URL(url))).text();
  assert.match(svg, /coffeehouse: 1 active</);
  assert.doesNotMatch(svg, /member/);
});

test("a badge published while the room was public drops the member count once it goes private", opts, async (t) => {
  clock(t);
  const { room } = roomWith([]);
  await room.init("token-hash", null, "public");
  room.sql.exec(`INSERT INTO members (name, secret_hash) VALUES ('prats', 'h-prats')`);
  const url = new URL(`https://relay.example/rooms/${"r".repeat(24)}/badge/${await badgeKey("token-hash")}.json`);
  assert.equal((await (await room.badge(url)).json()).message, "0 active · 1 member");
  room.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('visibility', 'private')`);
  assert.equal((await (await room.badge(url)).json()).message, "0 active");
});
