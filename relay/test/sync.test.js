// A sync to a connection that takes in its messages slowly: they are read and
// sent a part at a time, so a long room never has to fit in memory. What the
// connection gets is what it always got: every message once, in order, then
// the read marks.

import assert from "node:assert/strict";
import { test } from "node:test";
import { opts } from "./harness.js";
import { randomRoomId } from "../src/protocol.js";
import { BOB, HOST, START, advance, share } from "./share-kit.js";

const BIG = "\u0001".repeat(65536);
const real = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
// The longest the relay waits between two looks at a slow connection.
const LOOK = 1000;
const got = (ws) => ws.sent.filter((f) => f.type === "msg").map((f) => f.seq);
const upTo = (n) => Array.from({ length: n }, (_, i) => i + 1);

// Time in these moves only when told to, timers with it. Returns how many ran.
// Never wait on real time here instead: the relay looks again later and later,
// so on a busy machine a fixed wait can end before its next look. The test then
// fails, and the look it left waiting keeps the process, and CI, from ending.
function clock(t) {
  const due = new Set();
  globalThis.setTimeout = (run, ms = 0) => {
    const timer = { run, at: Date.now() + ms, unref() {} };
    due.add(timer);
    return timer;
  };
  globalThis.clearTimeout = (timer) => void due.delete(timer);
  t.after(() => Object.assign(globalThis, real));
  return async (ms) => {
    const end = Date.now() + ms;
    for (let ran = 0; ; ran++) {
      const next = [...due].filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0];
      // Never back: one that is overdue runs now.
      t.mock.timers.setTime(Math.max(Date.now(), next?.at ?? end));
      if (!next) return ran;
      due.delete(next);
      next.run();
      await new Promise((done) => setImmediate(done));
    }
  };
}

// From now on this connection takes in only what drain() lets through.
function slow(ws, pass) {
  let waiting = 0;
  const send = ws.send;
  ws.send = function (wire) {
    waiting += Buffer.byteLength(wire);
    this.most = Math.max(this.most ?? 0, waiting);
    send.call(this, wire);
  };
  Object.defineProperty(ws, "bufferedAmount", { get: () => waiting, configurable: true });
  ws.drain = async () => {
    waiting = 0;
    await pass(LOOK);
  };
  ws.drainAll = async () => {
    for (let n = -1; n !== ws.sent.length; ) {
      n = ws.sent.length;
      await ws.drain();
    }
  };
}

// A share with 12 messages of 400 kB as sent, and Priya there, slow.
async function long(t, { rid = null, query = "" } = {}) {
  const s = await share(t);
  const { ws } = await s.upgrade({}, query);
  await s.say(ws, { type: "pass", token: s.made.token, pass: s.pass() });
  if (rid) await s.say(ws, { type: "room_create", rid, meta: "side" });
  for (const seq of upTo(12)) {
    if (rid) s.room.sql.exec(`INSERT INTO room_messages (rid, seq, sender, ts, cid, payload) VALUES (?, ?, 'Anay', ?, ?, ?)`, rid, seq, START, `m${seq}`, BIG);
    else s.room.sql.exec(`INSERT INTO messages (sender, ts, cid, payload) VALUES ('Anay', ?, ?, ?)`, START, `m${seq}`, BIG);
  }
  const pass = clock(t);
  slow(ws, pass);
  ws.sent.length = 0;
  return { ...s, ws, wait: pass, sync: (since = 0) => s.say(ws, { type: "sync", since, ...(rid && { room: rid }) }) };
}

test("a long sync waits for a slow connection, and is whole, in order and ends with the read marks", opts, async (t) => {
  for (const rid of [null, randomRoomId()]) {
    const s = await long(t, { rid, query: rid ? "?rooms=1" : "" });
    s.room.sql.exec(rid ? `INSERT INTO room_reads (rid, name, seq) VALUES ('${rid}', 'Anay', 12)` : `INSERT INTO reads (name, seq) VALUES ('Anay', 12)`);
    // No more than a row of it is read at once.
    const exec = s.room.sql.exec;
    let rows = 0;
    s.room.sql.exec = (query, ...params) => {
      const res = exec(query, ...params);
      if (/payload.*FROM (room_)?messages/s.test(query)) rows = Math.max(rows, res.toArray().length);
      return res;
    };
    await s.sync();
    assert.ok(got(s.ws).length < 6, `${got(s.ws).length} sent at once`);
    await s.wait(LOOK);
    assert.ok(got(s.ws).length < 6, "still waiting");
    assert.equal(s.ws.sent.some((f) => f.type === "read"), false);
    await s.ws.drainAll();
    assert.deepEqual(got(s.ws), upTo(12));
    assert.deepEqual(s.ws.sent.at(-1), { type: "read", ...(rid && { room: rid }), name: "Anay", seq: 12 });
    assert.ok(s.ws.most < 1_500_000, String(s.ws.most));
    assert.equal(rows, 1);
    t.mock.timers.reset();
  }
});

test("what is said meanwhile comes after what was said before it, once, and others hear it at once", opts, async (t) => {
  for (const rid of [null, randomRoomId()]) {
    const s = await long(t, { rid, query: rid ? "?rooms=1" : "" });
    const into = rid ? { room: rid } : {};
    await s.sync();
    const before = got(s.ws).length;
    // Its own, one it sends again, and a mark it sets.
    await s.say(s.ws, { type: "send", id: "new", payload: "hi", ...into });
    await s.say(s.ws, { type: "send", id: "m11", payload: "again", ...into });
    await s.say(s.ws, { type: "read", seq: 13, ...into });
    if (!rid) assert.equal(s.host.sent.at(-1).type, "read");
    if (!rid) assert.ok(s.host.sent.some((f) => f.id === "new"));
    assert.equal(got(s.ws).length, before);
    assert.equal(s.ws.sent.some((f) => f.type === "read"), false);
    await s.ws.drainAll();
    assert.deepEqual(got(s.ws), upTo(13));
    assert.deepEqual(s.ws.sent.filter((f) => f.type === "read").map((f) => f.seq), [13]);
    // Caught up: from here on as any other.
    await s.say(s.ws, { type: "send", id: "later", payload: "hi", ...into });
    await s.say(s.ws, { type: "send", id: "m2", payload: "again", ...into });
    assert.deepEqual(got(s.ws), [...upTo(14), 2]);
    t.mock.timers.reset();
  }
});

test("a second sync while one is on its way starts from the earlier place, and one that is ahead changes nothing", opts, async (t) => {
  const s = await long(t);
  await s.sync(6);
  await s.sync(10);
  await s.ws.drain();
  await s.ws.drainAll();
  assert.deepEqual(got(s.ws), [7, 8, 9, 10, 11, 12]);
  s.ws.sent.length = 0;
  await s.sync(6);
  await s.sync(3);
  await s.ws.drainAll();
  assert.deepEqual(got(s.ws).slice(-9), [4, 5, 6, 7, 8, 9, 10, 11, 12]);
});

test("a sync stops for someone removed, whose pass ended, who hung up, or when the share closes", opts, async (t) => {
  const ways = {
    removed: async (s) => {
      const owner = await s.visit({ sub: "owner-1", name: "Anay Dongre", owner: true });
      await s.say(owner, { type: "owner", id: "o1", action: "remove", name: "Priya" });
    },
    "pass ended": async () => advance(t, 601_000),
    "hung up": async (s) => void (s.ws.readyState = 3),
    closed: (s) => s.room.shut(),
  };
  for (const [how, stop] of Object.entries(ways)) {
    const s = await long(t);
    await s.sync();
    const before = got(s.ws).length;
    await stop(s);
    await s.ws.drainAll();
    assert.equal(got(s.ws).length, before, how);
    assert.ok(before < 6, how);
    t.mock.timers.reset();
  }
});

test("a room's sync stops for someone who left it", opts, async (t) => {
  const rid = randomRoomId();
  const s = await long(t, { rid, query: "?rooms=1" });
  await s.sync();
  const before = got(s.ws).length;
  await s.say(s.ws, { type: "room_leave", room: rid });
  await s.ws.drainAll();
  assert.equal(got(s.ws).length, before);
  assert.ok(before < 6);
});

// ---- Before its first sync ----

// Two members of an ordinary room, connected as the plugin does, who haven't
// asked for anything yet.
async function pair(t) {
  const s = await share(t, { more: { passes: false }, host: false });
  const join = async (name, member) => (await s.upgrade({ "X-Coffeehouse-Token": s.made.token, "X-Coffeehouse-Name": name, "X-Coffeehouse-Member-Secret": member }, "?rooms=1")).ws;
  s.join = join;
  s.anay = await join("Anay", HOST);
  s.bob = await join("Bob", BOB);
  let n = 0;
  s.tell = (rid, ws = s.anay) => s.say(ws, { type: "send", id: `t${++n}`, payload: "hi", ...(rid && { room: rid }) });
  s.sync = (ws, since = 0, rid = null) => s.say(ws, { type: "sync", since, ...(rid && { room: rid }) });
  await s.sync(s.anay);
  return s;
}

test("what is said between connecting and the first sync waits for the sync", opts, async (t) => {
  const s = await pair(t);
  await s.tell();
  await s.tell();
  await s.say(s.anay, { type: "read", seq: 2 });
  assert.deepEqual(s.bob.sent.filter((f) => f.type === "msg" || f.type === "read"), []);
  // The object slept meanwhile: all it knows of a connection is on the socket.
  s.room.syncing = new WeakMap();
  s.room.unasked = new WeakMap();
  await s.tell();
  await s.sync(s.bob);
  assert.deepEqual(got(s.bob), [1, 2, 3]);
  await s.tell();
  assert.deepEqual(got(s.bob), [1, 2, 3, 4]);
  assert.deepEqual(got(s.anay), [1, 2, 3, 4]);
});

test("and so in a room inside, on joining it and on joining it again", opts, async (t) => {
  const s = await pair(t);
  const rid = randomRoomId();
  await s.sync(s.bob);
  await s.say(s.anay, { type: "room_create", rid, meta: "side" });
  await s.sync(s.anay, 0, rid);
  await s.tell(rid);
  await s.say(s.bob, { type: "room_join", room: rid });
  await s.tell(rid);
  assert.deepEqual(got(s.bob), []);
  await s.sync(s.bob, 0, rid);
  await s.tell(rid);
  assert.deepEqual(got(s.bob), [1, 2, 3]);
  await s.say(s.bob, { type: "room_leave", room: rid });
  await s.tell(rid);
  await s.say(s.bob, { type: "room_join", room: rid });
  await s.tell(rid);
  assert.deepEqual(got(s.bob), [1, 2, 3]);
  await s.sync(s.bob, 3, rid);
  assert.deepEqual(got(s.bob), [1, 2, 3, 4, 5]);
});

test("one that never syncs hears it all a little later, then as any other", opts, async (t) => {
  const s = await pair(t);
  const pass = clock(t);
  await s.tell();
  await s.sync(s.bob, 1);
  const eve = await s.join("Eve", "e".repeat(43));
  await s.tell();
  await s.tell(null, eve);
  assert.deepEqual(got(eve), []);
  await pass(16_000);
  assert.deepEqual(got(eve), [1, 2, 3]);
  await s.tell();
  assert.deepEqual(got(eve), [1, 2, 3, 4]);
});

test("a connection from before this was noted, on its socket, hears what is said at once", opts, async (t) => {
  const s = await pair(t);
  const { synced, ...before } = s.bob.attachment;
  assert.deepEqual(synced, []);
  s.bob.attachment = before;
  await s.tell();
  await s.sync(s.bob);
  assert.equal("synced" in s.bob.attachment, false);
  await s.tell();
  assert.deepEqual(got(s.bob), [1, 1, 2]);
});

test("the rooms noted on a socket are no more than there are", opts, async (t) => {
  const s = await pair(t);
  for (let i = 0; i < 4; i++) {
    const rid = randomRoomId();
    s.room.sql.exec(`INSERT INTO rooms (rid, meta, visibility, created_by, created_by_name, created_at) VALUES (?, 'm', 'public', 'x', 'x', 1)`, rid);
    s.room.sql.exec(`INSERT INTO room_members (rid, name, display, added_by, at) VALUES (?, 'anay', 'Anay', 'x', 1)`, rid);
    await s.sync(s.anay, 0, rid);
    s.room.sql.exec(`UPDATE rooms SET archived_at = 1 WHERE rid = ?`, rid);
  }
  assert.equal(s.anay.attachment.synced.length, 2);
});

// ---- Letting a connection go ----

// Its queue is what the test says it is.
const queue = (ws, bytes) => Object.defineProperty(ws, "bufferedAmount", { get: () => (typeof bytes === "function" ? bytes() : bytes), configurable: true });
const MB = 1_000_000;

test("a sync that fails partway drops the connection, which goes on from there on its next", opts, async (t) => {
  const s = await pair(t);
  for (let i = 0; i < 4; i++) await s.tell();
  const { exec } = s.room.sql;
  let reads = 0;
  s.room.sql.exec = (query, ...params) => {
    if (/FROM messages WHERE seq >/.test(query) && ++reads === 3) throw new Error("storage");
    return exec(query, ...params);
  };
  await s.sync(s.bob);
  await s.tell();
  assert.deepEqual(got(s.bob), [1, 2]);
  assert.equal(s.bob.closed?.code, 4002);
  const again = await s.join("Bob", BOB);
  await s.sync(again, 2);
  assert.deepEqual(got(again), [3, 4, 5]);
});

test("a connection that takes in nothing of its sync for a minute is dropped, and looked at seldom until then", opts, async (t) => {
  const s = await pair(t);
  const pass = clock(t);
  for (let i = 0; i < 3; i++) await s.tell();
  queue(s.bob, MB);
  await s.sync(s.bob);
  assert.deepEqual(got(s.bob), []);
  const looks = await pass(59_000);
  assert.equal(s.bob.closed, null);
  assert.ok(looks < 100, `${looks} looks`);
  await pass(3_000);
  assert.equal(s.bob.closed?.code, 4002);
  assert.equal(s.anay.sent.at(-1).members.includes("Bob"), false);
  assert.equal(await pass(60_000), 0);
});

test("one that takes it in slowly is not", opts, async (t) => {
  const s = await pair(t);
  const pass = clock(t);
  for (let i = 0; i < 3; i++) await s.tell();
  // A little less every 50 seconds, ten minutes in all.
  const from = Date.now();
  queue(s.bob, () => MB - 40_000 * Math.floor((Date.now() - from) / 50_000));
  await s.sync(s.bob);
  await pass(600_000);
  assert.equal(s.bob.closed, null);
  assert.deepEqual(got(s.bob), []);
  await pass(60_000);
  assert.deepEqual(got(s.bob), [1, 2, 3]);
});

test("read marks wait for a slow connection too", opts, async (t) => {
  const s = await pair(t);
  const pass = clock(t);
  s.room.sql.exec(`INSERT INTO reads (name, seq) VALUES ('Anay', 1)`);
  let held = MB;
  queue(s.bob, () => held);
  for (let i = 0; i < 5; i++) await s.sync(s.bob, 9);
  assert.equal(s.bob.sent.some((f) => f.type === "read"), false);
  held = 0;
  await pass(1_000);
  assert.equal(s.bob.sent.filter((f) => f.type === "read").length, 1);
});

test("a connection with too much waiting for it is dropped, whatever it is sent next", opts, async (t) => {
  const rid = randomRoomId();
  const ways = {
    "a message": (s) => s.tell(),
    "a message in a room inside": (s) => s.tell(rid),
    "a read mark": (s) => s.say(s.anay, { type: "read", seq: 1 }),
    "its own message, sent again": (s) => s.say(s.bob, { type: "send", id: "t1", payload: "hi" }),
    "an answer": (s) => s.say(s.bob, { type: "rooms" }),
    "who is here": (s) => s.room.broadcastPresence(),
    "the rooms": (s) => s.room.broadcastRooms(),
  };
  for (const [what, happens] of Object.entries(ways)) {
    const s = await pair(t);
    await s.sync(s.bob);
    await s.say(s.anay, { type: "room_create", rid, meta: "side" });
    await s.say(s.bob, { type: "room_join", room: rid });
    for (const ws of [s.anay, s.bob]) await s.sync(ws, 0, rid);
    await s.tell();
    queue(s.bob, 3 * MB);
    await s.tell();
    assert.deepEqual(got(s.bob), [1, 2], what);
    queue(s.bob, 5 * MB);
    const sent = s.bob.sent.length;
    await happens(s);
    await new Promise((done) => setImmediate(done));
    assert.equal(s.bob.closed?.code, 4002, what);
    assert.equal(s.bob.sent.length, sent, what);
    const here = s.anay.sent.filter((f) => f.type === "presence").at(-1);
    assert.deepEqual(here.members, ["Anay"], what);
    t.mock.timers.reset();
  }
});

test("a dropped connection is finished, in the main room and one inside", opts, async (t) => {
  const s = await pair(t);
  const rid = randomRoomId();
  for (const ws of [s.anay, s.bob]) await s.sync(ws);
  await s.say(s.anay, { type: "room_create", rid, meta: "side" });
  await s.say(s.bob, { type: "room_join", room: rid });
  const count = (table) => s.room.sql.exec(`SELECT COUNT(*) AS n FROM ${table}`).one().n;
  let go;
  s.env.LIMIT_SENDS = { limit: () => new Promise((done) => (go = () => done({ success: true }))) };
  const late = [s.tell(null, s.bob)];
  await new Promise((done) => setImmediate(done));
  s.room.closeWhere((a) => a.name === "Bob", 4003, "removed");
  go();
  await Promise.all(late);
  delete s.env.LIMIT_SENDS;
  await s.tell(null, s.bob);
  await s.tell(rid, s.bob);
  await s.say(s.bob, { type: "room_leave", room: rid });
  await s.say(s.bob, { type: "room_create", rid: randomRoomId(), meta: "mine" });
  assert.deepEqual([count("messages"), count("room_messages"), count("rooms"), count("room_members")], [0, 0, 1, 2]);
});
