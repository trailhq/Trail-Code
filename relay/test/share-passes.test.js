// A share that needs passes: nobody reads it or connects to it without a
// pass signed by a key the relay trusts, except whoever made it.

import assert from "node:assert/strict";
import { test } from "node:test";
import { opts } from "./harness.js";
import { issuer } from "./pass-kit.js";
import { BOB, FILE, HOST, NEEDED, Room, START, advance, app, ask, assertNoneMade, kinds, make, reads, relay, send, sha256, share } from "./share-kit.js";

// ---- Making one ----

test("a share asked to need passes says so, and an unmarked one doesn't mention them", opts, async () => {
  const env = relay();
  const made = await make(env);
  assert.equal(made.status, 200);
  assert.equal((await made.json()).passes, true);
  assert.deepEqual(Object.keys(await (await make(env, { passes: undefined })).json()).sort(), ["room", "token"]);
});

test("with no keys, a share asking for passes is refused and nothing is made", opts, async () => {
  const env = relay({ SHARE_PASS_KEYS: undefined });
  assert.equal((await make(env)).status, 400);
  assertNoneMade(env);
  assert.equal((await (await ask(env, "/config")).json()).rooms.passes, undefined);
});

test("asking in a way the relay can't keep is refused, never made open", opts, async () => {
  const env = relay();
  for (const more of [{ passes: "yes" }, { passes: 1 }, { kind: undefined }, { creator: undefined }]) assert.equal((await make(env, more)).status, 400, JSON.stringify(more));
  assertNoneMade(env);
});

test("/config lists passes and how long one may last", opts, async () => {
  assert.deepEqual((await (await ask(relay(), "/config")).json()).rooms.passes, { maxSeconds: 900, can: true });
});

// ---- Reading ----

test("every read without a good pass gets the same refusal, readable by any page", opts, async (t) => {
  const s = await share(t);
  const empty = await share2(s.env);
  for (const path of [...reads(s), ...reads(empty)]) {
    for (const pass of [undefined, "junk", s.pass({ room: "e".repeat(24) }), s.pass({ iat: 1, exp: 2 })]) {
      const res = await ask(s.env, path, pass ? { "X-Coffeehouse-Pass-Token": pass } : {});
      assert.equal(res.status, 401, path);
      assert.equal(await res.text(), NEEDED);
      assert.equal(res.headers.get("Access-Control-Allow-Origin"), "*");
    }
  }
});

// Another marked share, with nothing in it.
async function share2(env) {
  const made = await (await make(env)).json();
  return { at: `/rooms/${made.room}` };
}

test("a pass, or the maker's member secret, reads everything, and nothing is cached", opts, async (t) => {
  const s = await share(t);
  for (const headers of [{ "X-Coffeehouse-Pass-Token": s.pass() }, { "X-Coffeehouse-Member-Secret": HOST }]) {
    for (const path of reads(s)) {
      const res = await ask(s.env, path, headers);
      assert.equal(res.status, 200, path);
      assert.equal(res.headers.get("Cache-Control"), "no-store");
    }
  }
  assert.equal((await ask(s.env, reads(s)[0], { "X-Coffeehouse-Member-Secret": BOB })).status, 401);
});

test("a pass or a member secret in the address is never taken", opts, async (t) => {
  const s = await share(t);
  assert.equal((await ask(s.env, `${reads(s)[0]}?pass=${s.pass()}&member=${HOST}&X-Coffeehouse-Pass-Token=${s.pass()}`)).status, 401);
});

test("a page may ask to send the header, for the three reads only", opts, async (t) => {
  const s = await share(t);
  for (const path of reads(s)) {
    const res = await ask(s.env, path, { "Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": "x-coffeehouse-pass-token" }, "OPTIONS");
    assert.equal(res.status, 204);
    assert.equal(res.headers.get("Access-Control-Allow-Origin"), "*");
    assert.equal(res.headers.get("Access-Control-Allow-Headers"), "X-Coffeehouse-Pass-Token");
    assert.equal(res.headers.get("Access-Control-Allow-Methods"), "GET");
  }
  assert.equal((await ask(s.env, `${s.at}/codes`, {}, "OPTIONS")).status, 404);
});

// ---- Connecting ----

test("a page hears nothing until its pass is checked, then is in under the pass's name", opts, async (t) => {
  const s = await share(t);
  const { res, ws } = await s.upgrade({}, "?name=Anay&rooms=1&count=0");
  assert.equal(res.upgraded, true);
  await s.say(s.host, { type: "send", id: "m1", payload: "sealed words" });
  s.room.broadcastPresence();
  await s.room.broadcastRoom();
  assert.deepEqual(ws.sent, []);
  await s.say(ws, { type: "pass", token: s.made.token, pass: s.pass(), name: "Anay" });
  assert.deepEqual(kinds(ws).slice(0, 3), ["pass", "room", "rooms"]);
  assert.equal(ws.sent[0].expiresAt, START + 600_000);
  assert.equal(ws.sent[1].creator, false);
  assert.deepEqual(s.host.sent.at(-1).members.sort(), ["Anay", "Priya"]);
  await s.say(ws, { type: "sync", since: 0 });
  assert.equal(ws.sent.find((f) => f.type === "msg").payload, "sealed words");
  await s.say(ws, { type: "send", id: "m2", payload: "hello" });
  assert.equal(s.host.sent.find((f) => f.id === "m2").from, "Priya");
});

test("anything but a good pass first closes the connection, telling nothing", opts, async (t) => {
  const s = await share(t);
  const now = START / 1000;
  const bad = {
    sync: { type: "sync", since: 0 },
    words: "not json",
    none: { type: "pass", token: s.made.token },
    expired: { type: "pass", token: s.made.token, pass: s.pass({ iat: now - 700, exp: now - 100 }) },
    future: { type: "pass", token: s.made.token, pass: s.pass({ iat: now + 100, exp: now + 200 }) },
    "wrong room": { type: "pass", token: s.made.token, pass: s.pass({ room: "e".repeat(24) }) },
    "wrong key": { type: "pass", token: s.made.token, pass: s.pass({}, issuer()) },
    "unknown key": { type: "pass", token: s.made.token, pass: s.pass({}, issuer("k9")) },
    "too long": { type: "pass", token: s.made.token, pass: s.pass({ exp: now + 901 }) },
    algorithm: { type: "pass", token: s.made.token, pass: s.pass({}, app, { alg: "none" }) },
  };
  for (const [what, frame] of Object.entries(bad)) {
    const { ws } = await s.upgrade();
    await s.say(ws, frame);
    assert.deepEqual(ws.sent, [], what);
    assert.deepEqual(ws.closed, { code: 4401, reason: NEEDED }, what);
    // Closed is closed: a good pass on it later does nothing.
    await s.say(ws, { type: "pass", token: s.made.token, pass: s.pass() });
    assert.deepEqual(ws.sent, [], what);
  }
});

test("a pass doesn't replace the room's token", opts, async (t) => {
  const s = await share(t);
  const ws = await s.visit({}, { token: "wrong" });
  assert.deepEqual(ws.closed, { code: 4403, reason: "wrong room token" });
  assert.deepEqual(ws.sent, []);
});

test("frames sent right behind the first pass wait for it", opts, async (t) => {
  const s = await share(t);
  const { ws } = await s.upgrade();
  await Promise.all([s.say(ws, { type: "pass", token: s.made.token, pass: s.pass() }), s.say(ws, { type: "send", id: "quick", payload: "x" }), s.say(ws, { type: "sync", since: 0 })]);
  assert.equal(ws.closed, null);
  assert.ok(ws.sent.some((f) => f.id === "quick"));
});

test("a connection that never sends a pass is closed after ten seconds", opts, async (t) => {
  const s = await share(t);
  const { ws } = await s.upgrade();
  assert.equal(s.room.ctx.alarmAt, START + 10_000);
  advance(t, 10_000);
  await s.room.alarm();
  assert.deepEqual(ws.closed, { code: 4401, reason: NEEDED });
  assert.equal(s.host.closed, null);
});

test("someone with the link and a member secret of their own, as a plugin connects, is turned away for good", opts, async (t) => {
  const s = await share(t);
  for (const attempt of [() => s.member("Bob", BOB), () => s.upgrade({}, `?token=${s.made.token}&name=Bob&member=${BOB}`), () => s.member("Bob", "short")]) {
    const { res, ws } = await attempt();
    assert.equal(res.upgraded, true);
    assert.equal(ws, null);
    assert.deepEqual(refusedSocket(res), { code: 4003, reason: NEEDED });
  }
});

let lastServer = null;
const Pair = globalThis.WebSocketPair;
globalThis.WebSocketPair = function () {
  const pair = Pair();
  lastServer = pair[1];
  return pair;
};
const refusedSocket = () => lastServer.closed;

test("whoever made the share connects with their member secret, as before", opts, async (t) => {
  const s = await share(t);
  assert.equal(s.host.sent[0].type, "room");
  assert.equal(s.host.sent[0].creator, true);
  advance(t, 3_600_000);
  await s.say(s.host, { type: "sync", since: 0 });
  assert.equal(s.host.closed, null);
});

// ---- Names ----

test("nobody takes the name of whoever shared it, in any lookalike, whatever name they used before", opts, async (t) => {
  const s = await share(t);
  await send(s.env, `${s.at}/leave`, { token: s.made.token, name: "Anay", member: HOST });
  await s.member("Sam", HOST);
  for (const name of ["Anay", "anay", "A.nay", "5am"]) {
    const ws = await s.visit({ name });
    assert.equal(ws.closed.code, 4409, name);
    assert.deepEqual(ws.sent, [], name);
  }
});

test("nobody gets in before whoever shared it has, so their name can't be taken first", opts, async (t) => {
  const s = await share(t, { host: false });
  const early = await s.visit({ name: "Anay" });
  assert.equal(early.closed.code, 4425);
  assert.deepEqual(early.sent, []);
  assert.equal((await s.member("Anay", HOST)).ws.sent[0].creator, true);
  assert.equal((await s.visit()).closed, null);
});

test("a name belongs to the person who first came with it; they may come back, and hold two connections", opts, async (t) => {
  const s = await share(t);
  await s.visit();
  assert.equal((await s.visit({ sub: "someone-else" })).closed.code, 4409);
  assert.equal((await s.visit({ sub: "someone-else", name: "PRIYA" })).closed.code, 4409);
  assert.equal((await s.visit()).closed, null);
});

// ---- Staying ----

test("a connection closes when its pass ends, and hears nothing after it, however late the alarm", opts, async (t) => {
  const s = await share(t);
  const ws = await s.visit();
  advance(t, 599_000);
  await s.room.alarm();
  assert.equal(s.room.ctx.alarmAt, START + 600_000);
  advance(t, 1_000);
  const heard = ws.sent.length;
  await s.say(s.host, { type: "send", id: "late", payload: "secret" });
  assert.equal(ws.sent.length, heard);
  await s.room.alarm();
  assert.deepEqual(ws.closed, { code: 4401, reason: NEEDED });
  assert.deepEqual(s.host.sent.at(-1).members, ["Anay"]);
});

test("a frame on a connection whose pass ended does nothing but close it", opts, async (t) => {
  const s = await share(t);
  const ws = await s.visit();
  advance(t, 600_000);
  const heard = ws.sent.length;
  await s.say(ws, { type: "send", id: "after", payload: "x" });
  assert.equal(ws.sent.length, heard);
  assert.equal(ws.closed.code, 4401);
  assert.ok(!s.host.sent.some((f) => f.id === "after"));
});

test("a renewed pass keeps the connection, over the relay's sleep", opts, async (t) => {
  const s = await share(t);
  const ws = await s.visit();
  advance(t, 500_000);
  await s.say(ws, { type: "pass", pass: s.pass() });
  assert.deepEqual(ws.sent.at(-1), { type: "pass", expiresAt: START + 1_100_000, now: START + 500_000 });
  // The Durable Object woke anew: only the storage, the sockets and what they carry are left.
  const awake = new Room(s.room.ctx, s.env);
  advance(t, 100_000);
  await awake.alarm();
  assert.equal(ws.closed, null);
  assert.equal(awake.ctx.alarmAt, START + 660_000);
  advance(t, 500_000);
  await awake.alarm();
  assert.deepEqual(ws.closed, { code: 4401, reason: NEEDED });
});

test("a waiting connection is still closed when the relay slept meanwhile", opts, async (t) => {
  const s = await share(t);
  const { ws } = await s.upgrade();
  const awake = new Room(s.room.ctx, s.env);
  advance(t, 10_000);
  await awake.alarm();
  assert.equal(ws.closed.code, 4401);
});

test("a renewal as someone else, under another name, or that isn't good closes the connection", opts, async (t) => {
  const s = await share(t);
  const now = START / 1000;
  for (const pass of [s.pass({ sub: "someone-else" }), s.pass({ name: "Priya S" }), s.pass({ iat: now - 700, exp: now - 1 }), s.pass({}, issuer()), undefined]) {
    const ws = await s.visit();
    assert.equal(ws.closed, null);
    await s.say(ws, { type: "pass", pass });
    assert.deepEqual(ws.closed, { code: 4401, reason: NEEDED });
  }
});

test("a renewal after the pass ended comes too late, even before the alarm", opts, async (t) => {
  const s = await share(t);
  const ws = await s.visit();
  advance(t, 600_000);
  await s.say(ws, { type: "pass", token: s.made.token, pass: s.pass() });
  assert.deepEqual(ws.closed, { code: 4401, reason: NEEDED });
});

test("closing the share closes everyone, one still waiting too, and a pass opens nothing after", opts, async (t) => {
  const s = await share(t);
  const ws = await s.visit();
  const { ws: waiting } = await s.upgrade();
  assert.equal((await send(s.env, `${s.at}/close`, { member: BOB })).status, 403);
  assert.equal((await send(s.env, `${s.at}/close`, { member: HOST })).status, 204);
  assert.equal(ws.closed.code, 4003);
  assert.equal(waiting.closed.code, 4003);
  assert.equal((await ask(s.env, reads(s)[0], { "X-Coffeehouse-Pass-Token": s.pass() })).status, 410);
});

test("when the relay's keys are taken away, a marked share stays shut", opts, async (t) => {
  const s = await share(t);
  s.env.SHARE_PASS_KEYS = "";
  assert.equal((await ask(s.env, reads(s)[0], { "X-Coffeehouse-Pass-Token": s.pass() })).status, 401);
  assert.equal((await s.visit()).closed.code, 4401);
  assert.equal((await s.member("Anay", HOST)).ws.closed, null);
});

// ---- The other ways in ----

const LOOKUP = "l".repeat(43);

test("codes, redeem, sign-in and leave answer only whoever made the share", opts, async (t) => {
  const s = await share(t);
  for (const way of ["codes", "redeem", "sign-in", "leave"]) {
    for (const member of [BOB, undefined]) {
      const res = await send(s.env, `${s.at}/${way}`, { token: s.made.token, member, name: "Bob", lookup: LOOKUP, sealed: "sealed", ticket: "t".repeat(43), githubToken: "g".repeat(40) });
      assert.equal(res.status, 401, way);
      assert.equal(await res.text(), NEEDED);
    }
  }
  assert.notEqual((await send(s.env, `${s.at}/codes`, { token: s.made.token, member: HOST, lookup: LOOKUP, sealed: "sealed" })).status, 401);
});

test("it is never listed under a repo, and has no badge", opts, async (t) => {
  const s = await share(t);
  const repo = `/repos/${"r".repeat(43)}/rooms`;
  const body = { room: s.made.room, token: s.made.token, label: "Secret plan" };
  assert.equal(await (await send(s.env, repo, { ...body, member: BOB })).text(), NEEDED);
  assert.equal((await send(s.env, repo, { ...body, member: HOST })).status, 403);
  assert.deepEqual(await (await ask(s.env, repo)).json(), { rooms: [] });
  const res = await ask(s.env, `${s.at}/badge/${s.host.sent[0].badgeKey}`);
  assert.equal(res.status, 404);
  assert.equal(await res.text(), "no such badge");
});

test("it can't be handed over or moved to GitHub sign-in, and a visitor can't rotate it", opts, async (t) => {
  const s = await share(t);
  const ws = await s.visit();
  for (const [from, frame] of [[s.host, { type: "hand_over", action: "offer", name: "Priya" }], [s.host, { type: "require_sign_in" }], [ws, { type: "rotate", tokenHash: "h".repeat(43) }], [ws, { type: "make_private" }]]) {
    await s.say(from, frame);
    assert.equal(from.sent.at(-1).type, "error", frame.type);
  }
  assert.equal(s.room.isCreator(await sha256(HOST)), true);
});

test("a rotated token still needs a pass", opts, async (t) => {
  const s = await share(t);
  await s.visit();
  await s.say(s.host, { type: "rotate", tokenHash: await sha256("new-token") });
  assert.equal((await s.visit()).closed, null);
  assert.equal((await s.visit({ sub: "late", name: "Late" })).closed.code, 4403);
  assert.equal((await s.visit({ sub: "late", name: "Late" }, { token: "new-token" })).closed, null);
  assert.equal((await s.visit({}, { token: "new-token", pass: "junk" })).closed.code, 4401);
});

test("the rooms inside it reach only connections with a good pass", opts, async (t) => {
  const s = await share(t);
  const { ws: visitor } = await s.upgrade({}, "?rooms=1");
  const { ws: waiting } = await s.upgrade({}, "?rooms=1");
  await s.say(visitor, { type: "pass", token: s.made.token, pass: s.pass() });
  await s.say(visitor, { type: "room_create", rid: "r".repeat(12), meta: "sealed name" });
  await s.say(visitor, { type: "sync", since: 0, room: "r".repeat(12) });
  await s.say(visitor, { type: "send", id: "in-1", payload: "x", room: "r".repeat(12) });
  assert.ok(visitor.sent.some((f) => f.id === "in-1"));
  assert.deepEqual(waiting.sent, []);
  advance(t, 600_000);
  const heard = visitor.sent.length;
  s.room.sendRoom("r".repeat(12), "{}");
  s.room.broadcastRooms();
  assert.equal(visitor.sent.length, heard);
});

test("on a relay of private rooms only, the pass is what lets someone in", opts, async (t) => {
  const s = await share(t, { env: relay({ ROOM_VISIBILITY: "private-only" }), more: { visibility: undefined } });
  assert.equal((await s.visit()).closed, null);
  assert.equal((await s.visit({}, { pass: "junk" })).closed.code, 4401);
});

// ---- Everything else ----

test("a share without the mark is read and joined as ever, on a relay with keys", opts, async (t) => {
  const s = await share(t, { more: { passes: undefined } });
  for (const path of reads(s)) {
    const res = await ask(s.env, path);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Cache-Control"), null);
  }
  const { ws } = await s.member("Bob", BOB);
  assert.deepEqual(kinds(ws), ["room", "presence"]);
  await s.say(ws, { type: "pass", pass: s.pass() });
  assert.equal(ws.sent.at(-1).error, 'unknown frame type "pass"');
  assert.equal(ws.closed, null);
  assert.equal((await s.upgrade()).res.status, 403);
  assert.equal((await ask(s.env, `${s.at}/badge/${s.host.sent[0].badgeKey}`)).status, 200);
});
