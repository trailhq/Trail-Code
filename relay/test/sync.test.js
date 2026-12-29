// A sync to a connection that takes in its messages slowly: they are read and
// sent a part at a time, so a long room never has to fit in memory. What the
// connection gets is what it always got: every message once, in order, then
// the read marks.

import assert from "node:assert/strict";
import { test } from "node:test";
import { opts } from "./harness.js";
import { randomRoomId } from "../src/protocol.js";
import { START, advance, share } from "./share-kit.js";

const BIG = "\u0001".repeat(65536);
const tick = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const got = (ws) => ws.sent.filter((f) => f.type === "msg").map((f) => f.seq);
const upTo = (n) => Array.from({ length: n }, (_, i) => i + 1);

// From now on this connection takes in only what drain() lets through.
function slow(ws) {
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
    await tick();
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
  slow(ws);
  ws.sent.length = 0;
  return { ...s, ws, sync: (since = 0) => s.say(ws, { type: "sync", since, ...(rid && { room: rid }) }) };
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
    await tick();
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
