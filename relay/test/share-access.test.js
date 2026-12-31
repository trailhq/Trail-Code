// What a pass says its holder may do (can), and which version of the share's
// settings it was signed under (rev): a newer one shuts out the older ones.

import assert from "node:assert/strict";
import { test } from "node:test";
import { opts } from "./harness.js";
import { HOST, NEEDED, Room, START, advance, app, ask, kinds, relay, send, share } from "./share-kit.js";

const OWNER = { sub: "owner-1", name: "Anay Dongre", owner: true };
const SAM = { sub: "sam-1", name: "Sam" };
const last = (ws, type) => ws.sent.filter((f) => f.type === type).at(-1);
const outdated = { code: 4401, reason: NEEDED };
const headers = (pass) => ({ "X-Coffeehouse-Pass-Token": pass });
const snapshot = async (s, more) => (await ask(s.env, `${s.at}/snapshot`, headers(s.pass(more)))).status;
const renew = (s, ws, more) => s.say(ws, { type: "pass", pass: s.pass(more) });
// Everyone here came with a ten-minute pass of just now, unless it says.
const access = (rev, people, can) => ({ type: "access", rev, ...(can && { can }), people: people.map((p) => ({ until: START + 600_000, ...p })) });

// ---- A newer version of the settings ----

test("a newer pass shuts out everyone let in by an older one, and refuses the older ones from then on", opts, async (t) => {
  const s = await share(t);
  const priya = await s.visit({ rev: 1, can: "full" });
  const sam = await s.visit({ ...SAM, rev: 1, can: "suggest" });
  assert.equal(priya.closed, null);
  const owner = await s.visit({ ...OWNER, rev: 2 });
  assert.deepEqual([priya.closed, sam.closed], [outdated, outdated]);
  assert.equal(owner.closed, null);
  assert.equal(s.host.closed, null);
  assert.deepEqual(last(s.host, "presence").members, ["Anay"]);
  assert.equal(await snapshot(s, { rev: 1, can: "full" }), 401);
  assert.deepEqual((await s.visit({ rev: 1, can: "full" })).closed, outdated);
  // Whoever still may comes back, with what they may do now.
  assert.equal((await s.visit({ rev: 2, can: "suggest" })).closed, null);
  assert.equal(await snapshot(s, { rev: 2, can: "suggest" }), 200);
});

test("any pass brings the news: a visitor's renewal, which stays in, or a read", opts, async (t) => {
  const s = await share(t);
  const priya = await s.visit({ rev: 1, can: "suggest" });
  const sam = await s.visit({ ...SAM, rev: 1, can: "suggest" });
  await renew(s, priya, { rev: 2, can: "suggest" });
  assert.equal(priya.closed, null);
  assert.deepEqual(sam.closed, outdated);
  assert.equal(await snapshot(s, { rev: 3, can: "suggest" }), 200);
  assert.deepEqual(priya.closed, outdated);
});

test("the owner's own renewal brings it too, and an older tab of theirs is closed", opts, async (t) => {
  const s = await share(t);
  const [one, two] = [await s.visit({ ...OWNER, rev: 1 }), await s.visit({ ...OWNER, rev: 1 })];
  const priya = await s.visit({ rev: 1, can: "full" });
  await renew(s, one, { ...OWNER, rev: 2 });
  assert.equal(one.closed, null);
  assert.deepEqual([two.closed, priya.closed], [outdated, outdated]);
});

test("once a version was seen, a pass that names none is refused", opts, async (t) => {
  const s = await share(t);
  const plain = await s.visit();
  assert.equal(plain.closed, null);
  await s.visit({ ...SAM, rev: 1, can: "suggest" });
  assert.deepEqual(plain.closed, outdated);
  assert.equal(await snapshot(s), 401);
});

test("a pass that isn't good brings no news", opts, async (t) => {
  const s = await share(t);
  const priya = await s.visit({ rev: 1, can: "full" });
  const { ws } = await s.upgrade();
  await s.say(ws, { type: "pass", token: s.made.token, pass: `${s.pass({ rev: 9, can: "full" }).slice(0, -4)}AAAA` });
  assert.deepEqual(ws.closed, outdated);
  assert.equal(priya.closed, null);
  assert.equal(await snapshot(s, { rev: 1, can: "full" }), 200);
});

test("an older pass still being checked when the settings change doesn't slip in", opts, async (t) => {
  const s = await share(t);
  const { ws } = await s.upgrade();
  const entering = s.say(ws, { type: "pass", token: s.made.token, pass: s.pass({ rev: 1, can: "full" }) });
  await Promise.all([entering, s.visit({ ...OWNER, rev: 2 })]);
  assert.deepEqual(ws.closed, outdated);
});

test("when someone may do less with no new version, their older pass brings nothing back, here or on another page", opts, async (t) => {
  const s = await share(t);
  const old = s.pass({ rev: 1, can: "full" });
  const [one, two] = [await s.visit({}, { pass: old }), await s.visit({}, { pass: old })];
  advance(t, 60_000);
  await renew(s, one, { rev: 1, can: "suggest" });
  assert.equal(one.closed, null);
  assert.deepEqual(two.closed, outdated);
  assert.equal((await ask(s.env, `${s.at}/snapshot`, headers(old))).status, 401);
  assert.deepEqual((await s.visit({}, { pass: old })).closed, outdated);
  await s.say(one, { type: "pass", pass: old });
  assert.deepEqual(one.closed, outdated);
  assert.equal(last(s.host, "access").people[0].can, "suggest");
  // Allowed more again, by a newer pass.
  advance(t, 1000);
  assert.equal((await s.visit({ rev: 1, can: "full" })).closed, null);
});

test("two pages of one person who may do the same don't trouble each other, whichever pass is older", opts, async (t) => {
  const s = await share(t);
  const old = s.pass({ rev: 1, can: "full" });
  advance(t, 60_000);
  const one = await s.visit({ rev: 1, can: "full" });
  const two = await s.visit({}, { pass: old });
  assert.deepEqual([one.closed, two.closed], [null, null]);
  assert.equal(last(s.host, "access").people[0].until, START + 660_000);
});

test("asleep and awake again, the relay still knows the version and who is in", opts, async (t) => {
  const s = await share(t);
  await s.visit({ rev: 2, can: "full" });
  const awake = new Room(s.room.ctx, s.env);
  assert.deepEqual(awake.metaJson("access"), s.room.metaJson("access"));
  assert.equal(awake.metaJson("access").rev, 2);
});

// ---- What a message carries ----

test("a visitor's message carries what their pass lets them do, live, in the history and sent again", opts, async (t) => {
  const s = await share(t);
  const priya = await s.visit({ rev: 1, can: "full" });
  const sent = { type: "send", id: "m1", payload: "x" };
  await s.say(priya, { ...sent, can: "suggest", rev: 99 });
  const got = last(s.host, "msg");
  assert.deepEqual([got.can, got.rev], ["full", 1]);
  await s.say(s.host, { type: "sync", since: 0 });
  assert.deepEqual(last(s.host, "msg"), got);
  // Sent again after a renewal: still as it was first said.
  await renew(s, priya, { rev: 2, can: "suggest" });
  await s.say(priya, sent);
  assert.deepEqual(last(priya, "msg"), got);
  await s.say(priya, { ...sent, id: "m2" });
  assert.deepEqual([last(s.host, "msg").can, last(s.host, "msg").rev], ["suggest", 2]);
});

test("the owner's and the maker's messages carry neither, nor does one sent with a pass that says nothing", opts, async (t) => {
  const s = await share(t);
  const priya = await s.visit();
  await s.say(priya, { type: "send", id: "p", payload: "x", can: "full", rev: 1 });
  const owner = await s.visit({ ...OWNER, rev: 1, can: "full" });
  await s.say(owner, { type: "send", id: "o", payload: "x" });
  await s.say(s.host, { type: "send", id: "h", payload: "x" });
  const said = s.host.sent.filter((f) => f.type === "msg");
  assert.deepEqual(said.map((f) => f.id), ["p", "o", "h"]);
  for (const f of said) assert.ok(!("can" in f) && !("rev" in f), f.id);
  assert.equal(said[1].owner, true);
});

test("a message being taken in when the settings change goes nowhere, or carries what its sender may do now", opts, async (t) => {
  for (const stays of [false, true]) {
    const s = await share(t);
    const priya = await s.visit({ rev: 1, can: "full" });
    let open;
    const held = new Promise((r) => (open = r));
    s.env.LIMIT_SENDS = { limit: async () => (await held, { success: true }) };
    const sending = s.say(priya, { type: "send", id: "slow", payload: "x" });
    await new Promise((r) => setImmediate(r));
    if (stays) await renew(s, priya, { rev: 2, can: "suggest" });
    else await s.visit({ ...OWNER, rev: 2 });
    open();
    await sending;
    const got = s.host.sent.filter((f) => f.id === "slow").map((f) => [f.can, f.rev]);
    assert.deepEqual(got, stays ? [["suggest", 2]] : []);
    t.mock.timers.reset();
  }
});

// ---- What whoever made the share is told ----

test("the maker alone is told who came with a pass of this version, and what each may do", opts, async (t) => {
  const s = await share(t);
  assert.ok(!kinds(s.host).includes("access"));
  const priya = await s.visit({ rev: 1, can: "full" });
  assert.deepEqual(last(s.host, "access"), access(1, [{ name: "Priya", can: "full" }]));
  const owner = await s.visit({ ...OWNER, rev: 1, can: "full" });
  await s.visit({ ...SAM, rev: 1, can: "suggest" });
  const both = [{ name: "Priya", can: "full" }, { name: "Sam", can: "suggest" }];
  assert.deepEqual(last(s.host, "access"), access(1, both, "full"));
  // One who closes the page may still have asked something.
  await s.room.webSocketClose(priya);
  await renew(s, owner, { ...OWNER, rev: 1, can: "full" });
  assert.deepEqual(last(s.host, "access"), access(1, both, "full"));
  await renew(s, owner, { ...OWNER, rev: 2, can: "suggest" });
  assert.deepEqual(last(s.host, "access"), access(2, [], "suggest"));
  for (const ws of [priya, owner]) assert.ok(!kinds(ws).includes("access"));
});

test("the maker is told until when each person is known to be let in, and again when it moves", opts, async (t) => {
  const s = await share(t);
  const priya = await s.visit({ rev: 1, can: "full" });
  advance(t, 480_000);
  await renew(s, priya, { rev: 1, can: "full" });
  assert.deepEqual(last(s.host, "access"), access(1, [{ name: "Priya", can: "full", until: START + 1_080_000 }]));
  // The app signs no more passes for them. Nothing says so but the time.
  advance(t, 1_200_000);
  const { ws } = await s.member("Anay", HOST);
  assert.ok(last(ws, "access").people[0].until < Date.now());
});

test("a maker who was away is told on connecting, and nothing is said in a share whose passes name no version", opts, async (t) => {
  const s = await share(t);
  await s.visit({ ...SAM, rev: 1, can: "suggest" });
  await s.visit({ ...OWNER, rev: 4 });
  const { ws } = await s.member("Anay", HOST);
  assert.deepEqual(last(ws, "access"), access(4, []));
  t.mock.timers.reset();
  const plain = await share(t);
  await plain.visit();
  await plain.visit(OWNER);
  assert.ok(!kinds(plain.host).includes("access"));
  assert.ok(!kinds((await plain.member("Anay", HOST)).ws).includes("access"));
});

test("someone removed is out of that list, and back in it only once they come back", opts, async (t) => {
  const s = await share(t);
  await s.visit({ rev: 1, can: "full" });
  const owner = await s.visit({ ...OWNER, rev: 1 });
  await s.say(owner, { type: "owner", id: "r1", action: "remove", name: "Priya" });
  assert.deepEqual(last(s.host, "access"), access(1, []));
  await s.say(owner, { type: "owner", id: "r2", action: "readmit", name: "Priya" });
  assert.deepEqual(last(s.host, "access"), access(1, []));
  await s.visit({ rev: 1, can: "suggest" });
  assert.deepEqual(last(s.host, "access"), access(1, [{ name: "Priya", can: "suggest" }]));
});

// ---- Whether full access is on, as the maker's computer says ----

test("the maker says whether full access is allowed there, and every page is told, one just opened too", opts, async (t) => {
  const s = await share(t);
  const priya = await s.visit({ rev: 1, can: "full" });
  assert.equal("fullAccess" in last(priya, "presence"), false);
  for (const state of ["waiting", "refused", "allowed"]) {
    await s.say(s.host, { type: "full_access", state });
    assert.equal(last(priya, "presence").fullAccess, state);
  }
  assert.equal(last(await s.visit({ ...OWNER, rev: 1 }), "presence").fullAccess, "allowed");
});

test("nobody else can say it, and a state the relay doesn't know changes nothing", opts, async (t) => {
  const s = await share(t);
  await s.say(s.host, { type: "full_access", state: "waiting" });
  const [priya, owner] = [await s.visit({ rev: 1, can: "full" }), await s.visit({ ...OWNER, rev: 1 })];
  for (const [ws, state] of [[priya, "allowed"], [owner, "allowed"], [s.host, "yes"], [s.host, undefined], [s.host, { a: 1 }]]) {
    const before = ws.sent.length;
    await s.say(ws, { type: "full_access", state });
    assert.deepEqual(ws.sent.slice(before).map((f) => f.type), ["error"]);
  }
  advance(t, 1000);
  assert.equal(last(await s.visit({ ...SAM, rev: 1, can: "full" }), "presence").fullAccess, "waiting");
});

test("closing the share forgets both", opts, async (t) => {
  const s = await share(t);
  await s.visit({ rev: 1, can: "full" });
  await s.say(s.host, { type: "full_access", state: "allowed" });
  assert.equal((await send(s.env, `${s.at}/close`, { member: HOST })).ok, true);
  assert.deepEqual([s.room.meta("access"), s.room.meta("full_access")], [null, null]);
});

test("/config says a pass can carry this", opts, async () => {
  assert.deepEqual((await (await ask(relay(), "/config")).json()).rooms.passes, { maxSeconds: 900, can: true });
  assert.ok(app.kid);
});
