// A share kept after its end: POST /rooms takes keep_days with passes and
// hours. At its end it closes to everyone and takes nothing more, and can
// still be read with a pass for that many days. Then it is deleted.

import assert from "node:assert/strict";
import { test } from "node:test";
import { opts } from "./harness.js";
import { BOB, FILE, HOST, NEEDED, START, app, ask, assertNoneMade, make, reads, relay, send, sha256, share, worker } from "./share-kit.js";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const END = START + HOUR;
const KEPT_UNTIL = END + 30 * DAY;
const EXPIRED = "this shared session expired";
const CLOSED = "this coffeehouse was closed";
const over = { code: 4003, reason: EXPIRED };
const OWNER = { sub: "owner-1", name: "Anay Dongre", owner: true };
const SAM = { sub: "sam-1", name: "Sam" };
const LOOKUP = "L".repeat(43);
const KEEP = { hours: 1, keep_days: 30 };
const with_ = (pass) => ({ "X-Coffeehouse-Pass-Token": pass });
const at = (t, ms) => t.mock.timers.setTime(ms);
const rows = (s, table) => s.room.sql.exec(`SELECT * FROM ${table}`).toArray();
const all = (s) => [...reads(s), `${s.at}/messages`];
const read = (s, path, more = {}) => ask(s.env, `${s.at}/${path}`, with_(s.pass(more)));
const code = (s) => ask(s.env, `/codes/${LOOKUP}`);

// A share kept for 30 days, Priya in it, with two messages said and a code.
async function kept(t, more = {}) {
  const s = await share(t, { more: { ...KEEP, ...more } });
  s.priya = await s.visit({ rev: 1, can: "full" });
  await s.say(s.priya, { type: "send", id: "m1", payload: "one" });
  await s.say(s.host, { type: "send", id: "m2", payload: "two" });
  assert.equal((await send(s.env, `${s.at}/codes`, { token: s.made.token, member: HOST, lookup: LOOKUP, sealed: "s".repeat(80) })).status, 200);
  return s;
}

// The same, a minute past its end, which the alarm kept.
async function ended(t, more) {
  const s = await kept(t, more);
  at(t, END);
  await s.room.alarm();
  at(t, END + 60_000);
  return s;
}

// Priya's page stays open to just before the end, on passes good past it.
async function stay(t, s) {
  for (let minute = 8; minute < 60; minute += 8) {
    at(t, START + minute * 60_000);
    await s.say(s.priya, { type: "pass", pass: s.pass({ rev: 1, can: "full" }) });
  }
  assert.equal(s.priya.closed, null);
}

// A request whose body is still coming in: end() sends the rest.
function slow(s, path, headers, body) {
  const all = new TextEncoder().encode(body);
  let finish;
  const stream = new ReadableStream({ start: (c) => (c.enqueue(all.slice(0, 1)), (finish = () => (c.enqueue(all.slice(1)), c.close()))) });
  const answer = worker.fetch(new Request(`https://relay.test${s.at}/${path}`, { method: "POST", headers, body: stream, duplex: "half" }), s.env, { waitUntil() {} });
  return { answer, end: () => finish() };
}

// The directory as the room reaches it. during: runs once, when a code was
// stored and the room hasn't heard back. down: nothing is retired.
function directory(s) {
  const real = s.env.DIRECTORY.getByName.bind(s.env.DIRECTORY);
  const hook = { during: null, down: false, tried: 0 };
  s.env.DIRECTORY.getByName = (name) => {
    const entry = real(name);
    return {
      get: () => entry.get(),
      async put(row) {
        const done = await entry.put(row);
        const { during } = hook;
        hook.during = null;
        await during?.();
        return done;
      },
      async retire(reason) {
        hook.tried++;
        if (hook.down) throw new Error("directory down");
        return entry.retire(reason);
      },
    };
  };
  return hook;
}

const putCode = (s, more = {}) => send(s.env, `${s.at}/codes`, { token: s.made.token, member: HOST, name: "Anay", lookup: LOOKUP, sealed: "s".repeat(80), ...more });
const TICKET = "t".repeat(43);
const invite = async (s) => putCode(s, { ticketHash: await sha256(TICKET) });

// ---- Making one ----

test("a share says how long it is kept, and one that isn't doesn't mention it", opts, async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: START });
  const env = relay();
  for (const keep_days of [1, 30]) {
    const made = await (await make(env, { hours: 1, keep_days })).json();
    assert.deepEqual([made.keepDays, made.expiresAt], [keep_days, END]);
  }
  assert.equal("keepDays" in (await (await make(env, { hours: 1 })).json()), false);
  assert.equal((await (await ask(env, "/config")).json()).rooms.keepDays, 30);
});

test("keep_days that isn't a whole number from 1 to 30, or without passes and hours, is refused and nothing is made", opts, async () => {
  const env = relay();
  for (const keep_days of [0, 31, 1.5, -1, "30", true, null]) assert.equal((await make(env, { hours: 1, keep_days })).status, 400, String(keep_days));
  for (const more of [{ passes: undefined }, { passes: false }, { hours: undefined }, { kind: undefined }, { passes: undefined, ownerKey: app.kid }]) {
    assert.equal((await make(env, { ...KEEP, ...more })).status, 400, JSON.stringify(more));
  }
  assertNoneMade(env);
});

// ---- At its end ----

test("at its end everyone is told and out, whoever made it too, and nobody connects again", opts, async (t) => {
  const s = await kept(t);
  assert.equal(await s.room.ctx.storage.getAlarm() <= END, true);
  at(t, END);
  await s.room.alarm();
  assert.deepEqual([s.priya.closed, s.host.closed], [over, over]);
  assert.equal(await s.room.ctx.storage.getAlarm(), KEPT_UNTIL);
  const sockets = s.sockets.length;
  for (const headers of [{}, { "X-Coffeehouse-Token": s.made.token, "X-Coffeehouse-Name": "Anay", "X-Coffeehouse-Member-Secret": HOST }]) {
    const { res } = await s.upgrade(headers);
    assert.equal(res.upgraded, true);
  }
  assert.equal(s.sockets.length, sockets, "none is kept open");
  assert.equal(await s.room.ctx.storage.getAlarm(), KEPT_UNTIL);
});

test("a connection to an ended share is closed as the ones it had were", opts, async (t) => {
  const s = await ended(t);
  const Pair = globalThis.WebSocketPair;
  let pair;
  globalThis.WebSocketPair = function () {
    return (pair = new Pair());
  };
  t.after(() => (globalThis.WebSocketPair = Pair));
  await s.upgrade();
  assert.deepEqual(pair[1].closed, over);
  assert.deepEqual(pair[1].sent, []);
});

test("the page, what was published and the messages can still be read with a pass, and nothing is cached", opts, async (t) => {
  const s = await kept(t);
  const live = await (await read(s, "snapshot", { rev: 1, can: "full" })).json();
  assert.deepEqual(live, { data: "sealed", expiresAt: END, now: START });
  const heard = s.priya.sent.filter((f) => f.type === "msg");
  assert.equal(heard.length, 2);
  at(t, END + DAY);
  const page = await read(s, "snapshot", { rev: 1, can: "suggest" });
  assert.deepEqual(await page.json(), { data: "sealed", expiresAt: END, now: END + DAY, ended: true, keptUntil: KEPT_UNTIL });
  assert.deepEqual(await (await read(s, "artifacts", { rev: 1 })).json(), { data: "list" });
  assert.equal(await (await read(s, `artifacts/pieces/${FILE}/0`, { rev: 1 })).text(), "bytes");
  // As a connection got them: who may do what included.
  const messages = await (await read(s, "messages", { rev: 1 })).json();
  assert.deepEqual(messages, { messages: heard });
  assert.deepEqual([messages.messages[0].can, messages.messages[0].rev, messages.messages[0].from], ["full", 1, "Priya"]);
  for (const path of all(s)) {
    const res = await ask(s.env, path, with_(s.pass({ rev: 1 })));
    assert.equal(res.headers.get("Cache-Control"), "no-store", path);
    assert.equal(res.headers.get("Access-Control-Allow-Origin"), "*", path);
  }
});

test("an owner's pass reads it too, and a share where nothing was said has no messages", opts, async (t) => {
  const s = await share(t, { more: KEEP });
  at(t, END);
  assert.deepEqual(await (await read(s, "messages", OWNER)).json(), { messages: [] });
  assert.equal((await read(s, "snapshot", OWNER)).status, 200);
});

test("many messages come whole and in order", opts, async (t) => {
  const s = await kept(t);
  for (let i = 0; i < 450; i++) s.room.sql.exec(`INSERT INTO messages (sender, ts, cid, payload) VALUES ('Priya', ?, ?, ?)`, START + i, `x${i}`, `p${i}`);
  at(t, END);
  const { messages } = await (await read(s, "messages", { rev: 1 })).json();
  assert.deepEqual(messages.map((m) => m.seq), Array.from({ length: 452 }, (_, i) => i + 1));
});

test("big messages are read a megabyte or so at a time, however much they grow as JSON", opts, async (t) => {
  // Sent as six bytes, two and three.
  for (const character of ["\u0001", "\u00e9", "\u20ac"]) {
    const s = await share(t, { more: KEEP });
    for (let i = 0; i < 20; i++) s.room.sql.exec(`INSERT INTO messages (sender, ts, cid, payload) VALUES ('Priya', ?, ?, ?)`, START, `x${i}`, character.repeat(65536));
    at(t, END);
    const chunks = [];
    for await (const chunk of (await read(s, "messages")).body) chunks.push(chunk);
    assert.ok(Math.max(...chunks.map((c) => c.length)) < 1_500_000);
    const { messages } = JSON.parse(Buffer.concat(chunks).toString());
    assert.deepEqual(messages.map((m) => [m.seq, m.payload === character.repeat(65536)]), Array.from({ length: 20 }, (_, i) => [i + 1, true]));
    t.mock.timers.reset();
  }
});

test("without a good pass nothing of it is read: none, one that ended, another room's, or the maker's member secret", opts, async (t) => {
  const s = await kept(t);
  const old = s.pass({ rev: 1 });
  at(t, END + 60_000);
  for (const path of all(s)) {
    for (const headers of [{}, with_(old), with_("x"), with_(s.pass({ rev: 1, room: "f".repeat(24) })), { "X-Coffeehouse-Member-Secret": HOST }]) {
      const res = await ask(s.env, path, headers);
      assert.deepEqual([res.status, await res.text()], [401, NEEDED], path);
    }
  }
});

test("a page may ask to send the header for the messages too", opts, async (t) => {
  const s = await ended(t);
  const res = await ask(s.env, `${s.at}/messages`, {}, "OPTIONS");
  assert.deepEqual([res.status, res.headers.get("Access-Control-Allow-Headers")], [204, "X-Coffeehouse-Pass-Token"]);
});

test("the messages aren't read this way before the end, and never from a share that isn't kept", opts, async (t) => {
  const s = await kept(t);
  assert.equal((await ask(s.env, `${s.at}/messages`)).status, 401);
  const res = await read(s, "messages", { rev: 1, can: "full" });
  assert.deepEqual([res.status, await res.text()], [409, "this shared session is still open; connect to it for its messages"]);
  t.mock.timers.reset();
  const plain = await share(t, { more: { hours: 1 } });
  assert.equal((await read(plain, "messages")).status, 404);
  at(t, END);
  assert.equal((await read(plain, "messages")).status, 410);
});

// ---- Nothing is written to it ----

test("every write is refused, whoever asks and whatever their pass says, and changes nothing", opts, async (t) => {
  const s = await ended(t);
  const before = ["snapshot", "artifact_list", "artifact_pieces", "messages", "members", "codes"].map((table) => rows(s, table));
  for (const table of before) assert.equal(table.length > 0, true);
  const full = with_(s.pass({ rev: 1, can: "full" }));
  const bodies = {
    snapshot: { member: HOST, data: "new" },
    artifacts: { member: HOST, data: "new", keep: [] },
    [`artifacts/pieces/${FILE}/0`]: {},
    codes: { token: s.made.token, member: HOST, lookup: "M".repeat(43), sealed: "s".repeat(80) },
    redeem: { member: HOST, name: "Anay", ticket: "t".repeat(43) },
    leave: { token: s.made.token, name: "Anay", member: HOST },
    "sign-in": { token: s.made.token, name: "Anay", member: HOST, githubToken: "g".repeat(40) },
  };
  for (const [path, body] of Object.entries(bodies)) {
    const res = await worker.fetch(new Request(`https://relay.test${s.at}/${path}`, { method: "POST", headers: { ...full, "X-Coffeehouse-Member-Secret": HOST }, body: JSON.stringify(body) }), s.env, { waitUntil() {} });
    assert.deepEqual([res.status, await res.text()], [410, EXPIRED], path);
  }
  assert.deepEqual(["snapshot", "artifact_list", "artifact_pieces", "messages", "members", "codes"].map((table) => rows(s, table)), before);
});

test("what comes in on a connection past the end does nothing but close it, though the alarm never ran", opts, async (t) => {
  for (const who of ["priya", "host"]) {
    const s = await kept(t);
    // A pass that is still good then: it is the share that ended.
    await stay(t, s);
    at(t, END);
    const heard = s.priya.sent.length;
    await s.say(s[who], { type: "send", id: "late", payload: "x" });
    assert.deepEqual([s.priya.closed, s.host.closed], [over, over]);
    // Frames still on their way from a connection that was closed.
    for (const frame of [{ type: "send", id: "later", payload: "x" }, { type: "sync", since: 0 }, { type: "look", look: "l".repeat(20) }, { type: "rotate", tokenHash: "h".repeat(43) }, { type: "pass", pass: s.pass({ rev: 1 }) }, { type: "owner", id: "o", action: "close" }]) await s.say(s[who], frame);
    assert.equal(s.priya.sent.length, heard);
    assert.deepEqual(rows(s, "messages").map((m) => m.cid), ["m1", "m2"]);
    assert.equal((await read(s, "snapshot", { rev: 1 })).status, 200);
    t.mock.timers.reset();
  }
});

test("a write still coming in at the end isn't kept", opts, async (t) => {
  const json = { "Content-Type": "application/json" };
  const writes = [
    ["snapshot", json, JSON.stringify({ member: HOST, data: "late" })],
    ["artifacts", json, JSON.stringify({ member: HOST, data: "late", keep: [] })],
    [`artifacts/pieces/${FILE}/0`, { "X-Coffeehouse-Member-Secret": HOST }, "late bytes"],
  ];
  // Whether the alarm ran meanwhile or not.
  for (const alarm of [true, false]) {
    for (const [path, headers, body] of writes) {
      const s = await kept(t);
      const write = slow(s, path, headers, body);
      await new Promise((r) => setTimeout(r, 20));
      at(t, END);
      if (alarm) await s.room.alarm();
      write.end();
      const res = await write.answer;
      assert.deepEqual([res.status, await res.text()], [410, EXPIRED], path);
      assert.deepEqual([rows(s, "snapshot")[0].data, rows(s, "artifact_list")[0].data, rows(s, "artifact_pieces")[0].size], ["sealed", "list", 5]);
      t.mock.timers.reset();
    }
  }
});

test("a snapshot still coming in when a share is deleted isn't kept", opts, async (t) => {
  const s = await kept(t);
  const write = slow(s, "snapshot", { "Content-Type": "application/json" }, JSON.stringify({ member: HOST, data: "late" }));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal((await send(s.env, `${s.at}/close`, { member: HOST })).status, 204);
  write.end();
  assert.equal((await write.answer).status, 410);
  assert.deepEqual(rows(s, "snapshot"), []);
});

test("a message still being taken in at the end goes nowhere, whether or not the alarm ran", opts, async (t) => {
  for (const alarm of [true, false]) {
    const s = await kept(t);
    let open;
    const held = new Promise((r) => (open = r));
    s.env.LIMIT_SENDS = { limit: async () => (await held, { success: true }) };
    const sending = s.say(s.host, { type: "send", id: "slow", payload: "x" });
    await new Promise((r) => setImmediate(r));
    at(t, END);
    if (alarm) await s.room.alarm();
    open();
    await sending;
    assert.deepEqual(rows(s, "messages").map((m) => m.cid), ["m1", "m2"]);
    t.mock.timers.reset();
  }
});

test("a pass being checked as the share ends lets nobody in", opts, async (t) => {
  const s = await kept(t);
  at(t, END - 1000);
  const { ws } = await s.upgrade();
  const entering = s.say(ws, { type: "pass", token: s.made.token, pass: s.pass({ ...SAM, rev: 1 }) });
  at(t, END);
  await entering;
  assert.deepEqual(ws.closed, over);
  assert.deepEqual(ws.sent, []);
  assert.deepEqual(rows(s, "members").map((m) => m.name).sort(), ["anay", "prlya"]);
});

test("someone leaving past the end, before the alarm ran, doesn't put it off", opts, async (t) => {
  const s = await share(t, { more: KEEP });
  at(t, END + 1000);
  await s.room.webSocketClose(s.host);
  assert.equal(await s.room.ctx.storage.getAlarm(), END);
});

test("what was said in a room inside it goes at the end: nothing reads it after", opts, async (t) => {
  const s = await kept(t);
  s.room.sql.exec(`INSERT INTO room_messages (rid, seq, sender, ts, cid, payload) VALUES ('r', 1, 'Priya', 1, 'c', 'p')`);
  at(t, END);
  await s.room.alarm();
  assert.deepEqual(rows(s, "room_messages"), []);
  assert.equal(rows(s, "messages").length, 2);
});

test("a file a newer version took the place of isn't kept past the end", opts, async (t) => {
  const s = await kept(t);
  assert.equal((await send(s.env, `${s.at}/artifacts`, { member: HOST, data: "newer", keep: [] })).status, 204);
  at(t, END);
  assert.equal((await read(s, `artifacts/pieces/${FILE}/0`, { rev: 1 })).status, 404);
  assert.deepEqual(rows(s, "artifact_pieces"), []);
});

test("a code stored again just as the share ends still opens it; one that was new doesn't stay", opts, async (t) => {
  for (const alarm of [true, false]) {
    for (const held of [true, false]) {
      const s = await share(t, { more: KEEP });
      const dir = directory(s);
      if (held) assert.equal((await putCode(s)).status, 200);
      dir.during = async () => {
        at(t, END);
        if (alarm) await s.room.alarm();
      };
      assert.equal((await putCode(s)).status, 410);
      assert.equal((await code(s)).status, held ? 200 : 410);
      assert.equal(rows(s, "codes").length, held ? 1 : 0);
      // Still retired when the share is deleted.
      await s.room.shut();
      assert.deepEqual([(await code(s)).status, rows(s, "codes").length], [410, 0]);
      t.mock.timers.reset();
    }
  }
});

test("a code stored just as a share is deleted, or past its last day, is retired, one it had too", opts, async (t) => {
  for (const more of [KEEP, { hours: 1 }]) {
    for (const held of [true, false]) {
      for (const how of ["closed", "past"]) {
        const s = await share(t, { more });
        const dir = directory(s);
        if (held) await putCode(s);
        dir.during = async () => (how === "closed" ? s.room.shut() : at(t, KEPT_UNTIL));
        assert.equal((await putCode(s)).status, 410);
        assert.deepEqual([(await code(s)).status, rows(s, "codes").length, s.room.ctx.alarmAt], [410, 0, null]);
        t.mock.timers.reset();
      }
    }
  }
});

// ---- Who may still read it ----

test("once a newer pass read an ended share, the older ones are refused", opts, async (t) => {
  const s = await ended(t);
  assert.equal((await read(s, "snapshot", { rev: 1 })).status, 200);
  assert.equal((await read(s, "snapshot", { ...OWNER, rev: 2 })).status, 200);
  for (const more of [{ rev: 1, can: "full" }, {}, { ...OWNER, rev: 1 }]) {
    for (const path of all(s)) assert.equal((await ask(s.env, path, with_(s.pass(more)))).status, 401);
  }
  assert.equal((await read(s, "messages", { rev: 2 })).status, 200);
});

test("someone removed before the end stays out after it", opts, async (t) => {
  const s = await kept(t);
  const owner = await s.visit({ ...OWNER, rev: 1 });
  await s.say(owner, { type: "owner", id: "o1", action: "remove", name: "Priya" });
  at(t, END);
  for (const path of all(s)) assert.equal((await ask(s.env, path, with_(s.pass({ rev: 1 })))).status, 401);
  assert.equal((await read(s, "snapshot", { ...SAM, rev: 1 })).status, 200);
});

// ---- When it is deleted ----

// Nothing anyone wrote, published or was called is left.
function assertGone(s) {
  for (const table of ["snapshot", "artifact_list", "artifact_pieces", "messages", "room_messages", "rooms", "members", "reads", "codes", "retiring", "devices", "member_installs", "member_keys"]) assert.deepEqual(rows(s, table), [], table);
  assert.doesNotMatch(JSON.stringify(rows(s, "meta")), /pr[il]ya|anay/i);
}

async function assertRefused(s, reason) {
  for (const path of all(s)) {
    const res = await ask(s.env, path, with_(s.pass({ rev: 1 })));
    assert.deepEqual([res.status, await res.text()], [410, reason], path);
  }
  const res = await code(s);
  assert.deepEqual([res.status, await res.text()], [410, reason]);
}

test("its code works until it is deleted, by the alarm on its last day", opts, async (t) => {
  const s = await ended(t);
  assert.equal((await code(s)).status, 200);
  at(t, KEPT_UNTIL - 1);
  await s.room.alarm();
  assert.equal((await read(s, "snapshot", { rev: 1 })).status, 200);
  assert.equal((await code(s)).status, 200);
  assert.equal(await s.room.ctx.storage.getAlarm(), KEPT_UNTIL);
  at(t, KEPT_UNTIL);
  await s.room.alarm();
  assert.equal(await s.room.ctx.storage.getAlarm(), null);
  assertGone(s);
  await assertRefused(s, EXPIRED);
});

test("past its last day nothing is read or opened, though no alarm ever ran", opts, async (t) => {
  const s = await kept(t);
  at(t, KEPT_UNTIL + 1);
  assert.equal((await code(s)).status, 410);
  assert.equal((await read(s, "snapshot", { rev: 1 })).status, 410);
  assertGone(s);
  await assertRefused(s, EXPIRED);
});

test("an alarm that ran late at the end adds no time to what is kept", opts, async (t) => {
  const s = await kept(t, { keep_days: 1 });
  at(t, END + 5 * HOUR);
  await s.room.alarm();
  assert.equal(await s.room.ctx.storage.getAlarm(), END + DAY);
  assert.equal((await (await read(s, "snapshot", { rev: 1 })).json()).keptUntil, END + DAY);
});

test("whoever made it deletes it, and so does its owner's pass, open or ended", opts, async (t) => {
  const ways = [(s) => send(s.env, `${s.at}/close`, { member: HOST }), (s) => ask(s.env, `${s.at}/close`, with_(s.pass({ ...OWNER, rev: 1 })), "POST")];
  for (const make of [kept, ended]) {
    for (const close of ways) {
      const s = await make(t);
      for (const pass of [s.pass({ rev: 1, can: "full" }), s.pass({ ...OWNER })]) assert.equal((await ask(s.env, `${s.at}/close`, with_(pass), "POST")).status, 401);
      assert.equal((await send(s.env, `${s.at}/close`, { member: BOB })).status, 403);
      assert.equal((await read(s, "snapshot", { rev: 1, can: "full" })).status, 200);
      assert.equal((await close(s)).status, 204);
      assert.deepEqual(s.priya.closed, make === kept ? { code: 4003, reason: CLOSED } : over);
      assert.equal(await s.room.ctx.storage.getAlarm(), null);
      await s.room.webSocketClose(s.priya);
      assertGone(s);
      await assertRefused(s, CLOSED);
      assert.equal((await close(s)).status, 204, "again");
      t.mock.timers.reset();
    }
  }
});

test("the messages being read as a share is deleted break off, rather than look whole", opts, async (t) => {
  const s = await ended(t);
  for (let i = 0; i < 80; i++) s.room.sql.exec(`INSERT INTO messages (sender, ts, cid, payload) VALUES ('Priya', ?, ?, ?)`, START, `x${i}`, "p".repeat(60_000));
  const res = await read(s, "messages", { rev: 1 });
  const reader = res.body.getReader();
  await reader.read();
  await s.room.shut();
  await assert.rejects(async () => {
    while (!(await reader.read()).done);
  });
});

test("nothing about anyone is written once it is deleted: an install, an invite, or who used one", opts, async (t) => {
  const priv = { ...KEEP, visibility: "private" };
  const s = await share(t, { more: KEEP });
  const tagOf = s.room.tagOf.bind(s.room);
  s.room.tagOf = async (id) => {
    const tag = await tagOf(id);
    await s.room.shut();
    return tag;
  };
  await s.room.noteInstall("anay", "install-1");
  assertGone(s);
  t.mock.timers.reset();

  const invited = await share(t, { more: priv });
  directory(invited).during = () => invited.room.shut();
  assert.equal((await invite(invited)).status, 410);
  assert.equal((await code(invited)).status, 410);
  assertGone(invited);
  t.mock.timers.reset();

  const used = await share(t, { more: priv });
  assert.equal((await invite(used)).status, 200);
  const real = used.env.DIRECTORY.getByName(`code:${LOOKUP}`);
  const retire = real.retire.bind(real);
  let once = true;
  real.retire = async (reason) => {
    await retire(reason);
    if (once) {
      once = false;
      await used.room.shut();
    }
  };
  assert.equal((await send(used.env, `${used.at}/redeem`, { member: HOST, name: "Anay", ticket: TICKET })).status, 410);
  for (const table of ["admitted", "tickets"]) assert.deepEqual(rows(used, table), [], table);
});

test("an invite nobody used stops when the share is deleted", opts, async (t) => {
  const s = await share(t, { more: { ...KEEP, visibility: "private" } });
  assert.equal((await invite(s)).status, 200);
  await s.room.shut();
  assert.equal((await code(s)).status, 410);
  assertGone(s);
});

test("a code that can't be retired when the share is deleted is tried again until it is, and holds nothing of the share", opts, async (t) => {
  for (const more of [KEEP, { hours: 1 }]) {
    const s = await share(t, { more });
    const dir = directory(s);
    assert.equal((await putCode(s)).status, 200);
    dir.down = true;
    assert.equal((await send(s.env, `${s.at}/close`, { member: HOST })).status, 204);
    assert.equal((await code(s)).status, 200, "still answering");
    assert.deepEqual([rows(s, "codes"), Object.keys(rows(s, "retiring")[0])], [[], ["lookup", "reason"]]);
    for (const table of ["snapshot", "messages", "artifact_list", "artifact_pieces"]) assert.deepEqual(rows(s, table), [], table);
    const first = s.room.ctx.alarmAt;
    assert.equal(first, START + 60_000);
    // A frame still on its way, and closing again, don't lose it or put it off.
    await s.say(s.host, { type: "send", id: "late", payload: "x" });
    await s.room.webSocketClose(s.host);
    assert.equal((await send(s.env, `${s.at}/close`, { member: HOST })).status, 204);
    assert.equal(s.room.ctx.alarmAt, first);
    at(t, first);
    await s.room.alarm();
    assert.ok(s.room.ctx.alarmAt > first + 60_000);
    assert.equal((await ask(s.env, reads(s)[0], with_(s.pass()))).status, 410);
    dir.down = false;
    at(t, s.room.ctx.alarmAt);
    await s.room.alarm();
    const res = await code(s);
    assert.deepEqual([res.status, await res.text()], [410, CLOSED]);
    assert.deepEqual([rows(s, "retiring"), s.room.ctx.alarmAt], [[], null]);
    t.mock.timers.reset();
  }
});

test("a code that can never be retired is given up on in the end", opts, async (t) => {
  const s = await share(t, { more: KEEP });
  const dir = directory(s);
  await putCode(s);
  dir.down = true;
  await s.room.shut();
  let alarms = 0;
  while (s.room.ctx.alarmAt !== null) {
    assert.ok(++alarms < 100);
    at(t, s.room.ctx.alarmAt);
    await s.room.alarm();
  }
  const days = (Date.now() - START) / DAY;
  assert.ok(days > 7 && days < 30, String(days));
  assert.deepEqual(rows(s, "retiring"), []);
});

test("a code stored as the share is deleted, that can't be retired then, is tried again too", opts, async (t) => {
  const s = await share(t, { more: { hours: 1 } });
  const dir = directory(s);
  dir.during = async () => {
    await s.room.shut();
    dir.down = true;
  };
  assert.equal((await putCode(s)).status, 410);
  assert.equal(s.room.ctx.alarmAt, START + 60_000);
  dir.down = false;
  at(t, START + 60_000);
  await s.room.alarm();
  assert.deepEqual([(await code(s)).status, s.room.ctx.alarmAt], [410, null]);
});

// ---- A share that isn't kept ----

test("a message still being taken in as an open share closes isn't stored", opts, async (t) => {
  const s = await share(t, { more: { hours: 1, passes: undefined } });
  s.env.LIMIT_SENDS = { limit: async () => (await s.room.shut(), { success: true }) };
  await s.say(s.host, { type: "send", id: "m1", payload: "late" });
  assert.deepEqual(rows(s, "messages"), []);
});

test("a share made without keep_days is deleted at its end, passes or not", opts, async (t) => {
  for (const more of [{ hours: 1 }, { hours: 1, passes: undefined }]) {
    const s = await share(t, { more });
    await s.say(s.host, { type: "send", id: "m1", payload: "one" });
    at(t, END);
    for (const path of reads(s)) assert.equal((await ask(s.env, path, with_(s.pass()))).status, 410);
    assert.deepEqual(s.host.closed, over);
    for (const table of ["snapshot", "artifact_list", "artifact_pieces", "messages"]) assert.deepEqual(rows(s, table), [], table);
    assert.equal(await s.room.ctx.storage.getAlarm(), null);
    t.mock.timers.reset();
  }
});
