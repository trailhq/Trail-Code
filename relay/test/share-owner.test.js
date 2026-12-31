// The owner of a share, at a browser: an app signs them a pass that says so,
// and what they ask of whoever made the share reaches it marked as theirs.

import assert from "node:assert/strict";
import { test } from "node:test";
import { opts } from "./harness.js";
import { randomRoomId } from "../src/protocol.js";
import { issuer } from "./pass-kit.js";
import { BOB, HOST, NEEDED, Room, START, advance, app, ask, assertNoneMade, kinds, make, reads, relay, send, sha256, share } from "./share-kit.js";

const other = issuer("k2");
const twoKeys = () => relay({ SHARE_PASS_KEYS: `${app.setting},${other.setting}` });
const OWNER = { sub: "owner-1", name: "Anay Dongre", owner: true };
const open = { passes: undefined, ownerKey: app.kid };
const last = (ws, type) => ws.sent.filter((f) => f.type === type).at(-1);
const passClosed = { code: 4401, reason: NEEDED };

let n = 0;
// The owner's page asks something of the share; what it is told.
async function asks(s, ws, action, name, id = `o${++n}`) {
  await s.say(ws, { type: "owner", id, action, ...(name && { name }) });
  return last(ws, "owner_result");
}

// ---- Which shares have one ----

test("a share says which key its owner's passes are signed with, and the answer confirms it", opts, async () => {
  const env = relay();
  assert.equal((await (await make(env, open)).json()).ownerKey, app.kid);
  const both = await (await make(env, { ownerKey: app.kid })).json();
  assert.deepEqual([both.passes, both.ownerKey], [true, app.kid]);
  assert.equal("ownerKey" in (await (await make(env)).json()), false);
});

test("a key the relay doesn't trust, or a room that isn't a share, is refused and nothing is made", opts, async () => {
  const env = relay();
  for (const more of [{ ownerKey: "k9" }, { ownerKey: true }, { ownerKey: "" }, { ownerKey: app.kid, kind: undefined }, { ownerKey: app.kid, creator: undefined }]) {
    assert.equal((await make(env, { passes: undefined, ...more })).status, 400, JSON.stringify(more));
  }
  assertNoneMade(env);
});

test("an open share made without a key for its owner takes no owner pass", opts, async (t) => {
  const s = await share(t, { more: { passes: undefined } });
  const { res, ws } = await s.upgrade();
  assert.equal(res.status, 403);
  assert.equal(ws, null);
  const { ws: bob } = await s.member("Bob", BOB);
  for (const frame of [{ type: "pass", pass: s.pass(OWNER) }, { type: "owner", id: "x", action: "close" }, { type: "owner_answer", id: "x", ok: true }]) {
    await s.say(bob, frame);
    assert.equal(last(bob, "error").error, `unknown frame type "${frame.type}"`);
  }
  assert.equal("owner" in last(bob, "presence"), false);
});

test("the owner's pass must be signed with the key the share named", opts, async (t) => {
  for (const more of [open, { ownerKey: app.kid }]) {
    const s = await share(t, { env: twoKeys(), more });
    const { ws } = await s.upgrade();
    await s.say(ws, { type: "pass", token: s.made.token, pass: s.pass(OWNER, other) });
    assert.deepEqual(ws.closed, passClosed);
    assert.deepEqual(ws.sent, []);
    assert.equal(last(await s.visit(OWNER), "pass").owner, true);
    t.mock.timers.reset();
  }
});

test("a marked share that named no key takes an owner's pass from any key the relay trusts", opts, async (t) => {
  const s = await share(t, { env: twoKeys() });
  const { ws } = await s.upgrade();
  await s.say(ws, { type: "pass", pass: s.pass(OWNER, other) });
  assert.equal(last(ws, "pass").owner, true);
});

// ---- Visitors of an open share ----

test("visitors of an open share with an owner still read and join with no pass, and a visitor's pass opens nothing new", opts, async (t) => {
  const s = await share(t, { more: open });
  for (const path of reads(s)) assert.equal((await ask(s.env, path)).status, 200);
  const { ws: bob } = await s.member("Bob", BOB);
  assert.deepEqual(kinds(bob), ["room", "presence"]);
  assert.deepEqual((await s.visit()).closed, passClosed);
  await s.say(bob, { type: "send", id: "b1", payload: "hi" });
  assert.equal(last(s.host, "msg").from, "Bob");
});

test("in an open share with an owner, a name stays with whoever first had it, so a yes to one person never passes to another", opts, async (t) => {
  const s = await share(t, { more: open });
  await s.member("Bob", BOB);
  const left = await send(s.env, `${s.at}/leave`, { token: s.made.token, name: "Bob", member: BOB });
  assert.deepEqual(await left.json(), { freed: false });
  assert.equal((await s.member("Bob", "e".repeat(43))).res.status, 409);
  assert.equal((await s.member("Bob", BOB)).res.upgraded, true);
  assert.equal((await send(s.env, `${s.at}/sign-in`, { token: s.made.token, name: "Bob", member: BOB, githubToken: "g".repeat(40) })).status, 403);
});

test("nobody in an open share with an owner takes the maker's name: not first, not after they left, not a lookalike", opts, async (t) => {
  const s = await share(t, { more: open, host: false });
  assert.equal((await s.member("Anay", BOB)).res.status, 403);
  await s.member("Anay", HOST);
  await send(s.env, `${s.at}/leave`, { token: s.made.token, name: "Anay", member: HOST });
  for (const name of ["Anay", "a.nay"]) assert.equal((await s.member(name, BOB)).res.status, 409);
  assert.equal((await s.member("Bob", BOB)).res.upgraded, true);
});

// ---- Who the owner's browser is ----

test("the owner's browser goes by the maker's name, beside the people here and not among them", opts, async (t) => {
  for (const more of [open, {}]) {
    const s = await share(t, { more });
    const visitor = more === open ? (await s.member("Priya", BOB)).ws : await s.visit();
    assert.deepEqual(last(visitor, "presence").owner, { name: "Anay", web: false });
    const owner = await s.visit(OWNER);
    assert.deepEqual([last(owner, "pass").owner, last(owner, "pass").name], [true, "Anay"]);
    assert.deepEqual(last(visitor, "presence").members.sort(), ["Anay", "Priya"]);
    assert.deepEqual(last(visitor, "presence").owner, { name: "Anay", web: true });
    // The maker's computer goes: the page can still tell that from members.
    await s.room.webSocketClose((s.host.attachment = { ...s.host.attachment, gone: true }) && s.host);
    assert.deepEqual(last(visitor, "presence").members, ["Priya"]);
    assert.deepEqual(last(visitor, "presence").owner, { name: "Anay", web: true });
    t.mock.timers.reset();
  }
});

test("what the owner writes from the browser is marked, live and in the history, and nobody else's is", opts, async (t) => {
  const s = await share(t);
  const visitor = await s.visit();
  const owner = await s.visit(OWNER);
  await s.say(owner, { type: "send", id: "o-1", payload: "x" });
  await s.say(visitor, { type: "send", id: "v-1", payload: "x", owner: true, by_owner: 1 });
  await s.say(s.host, { type: "send", id: "h-1", payload: "x" });
  await s.say(visitor, { type: "sync", since: 0 });
  const marks = visitor.sent.filter((f) => f.type === "msg").map((f) => [f.id, f.from, f.owner]);
  assert.deepEqual(marks.slice(0, 3), [["o-1", "Anay", true], ["v-1", "Priya", undefined], ["h-1", "Anay", undefined]]);
  assert.deepEqual(marks.slice(3), marks.slice(0, 3));
});

test("the owner's browser follows the maker to a new name", opts, async (t) => {
  const s = await share(t);
  const owner = await s.visit(OWNER);
  await s.member("Anay D", HOST);
  assert.equal(last(owner, "presence").owner.name, "Anay D");
  await s.say(owner, { type: "send", id: "o-2", payload: "x" });
  assert.equal(last(owner, "msg").from, "Anay D");
});

test("without the room's token the owner sees who is here and manages the share, and gets none of what is said", opts, async (t) => {
  const s = await share(t, { more: open });
  const { ws: bob } = await s.member("Bob", BOB);
  const { ws } = await s.upgrade({}, "?rooms=1");
  await s.say(ws, { type: "pass", pass: s.pass(OWNER) });
  assert.deepEqual(kinds(ws), ["pass", "presence"]);
  await s.say(bob, { type: "send", id: "b-1", payload: "words" });
  await s.room.broadcastRoom();
  s.room.broadcastRooms();
  for (const frame of [{ type: "sync", since: 0 }, { type: "send", id: "o-3", payload: "x" }]) {
    await s.say(ws, frame);
    assert.equal(ws.sent.at(-1).type, "error");
  }
  assert.ok(!kinds(ws).some((k) => ["msg", "room", "rooms", "read"].includes(k)));
  assert.equal((await asks(s, ws, "talk_only", "Bob")).ok, true);
  const { ws: wrong } = await s.upgrade();
  await s.say(wrong, { type: "pass", pass: s.pass(OWNER), token: "wrong" });
  assert.equal(wrong.closed.code, 4403);
});

test("the owner's browser can't act as the maker's own connection", opts, async (t) => {
  const s = await share(t);
  const owner = await s.visit(OWNER);
  for (const frame of [{ type: "rotate", tokenHash: "h".repeat(43) }, { type: "make_private" }, { type: "read", seq: 0 }, { type: "look", look: null }, { type: "key", kid: "k".repeat(16), pub: "p" }, { type: "rooms" }, { type: "sync", since: 0, room: "r".repeat(12) }, { type: "owner_answer", id: "x", ok: true }]) {
    await s.say(owner, frame);
    assert.equal(owner.sent.at(-1).type, "error", frame.type);
  }
  assert.equal((await send(s.env, `${s.at}/snapshot`, { member: s.pass(OWNER), data: "theirs" })).status, 400);
});

// ---- What the owner asks ----

test("letting someone make changes, and back, reach the maker alone, marked as the owner's", opts, async (t) => {
  const s = await share(t);
  const visitor = await s.visit();
  const owner = await s.visit(OWNER);
  const heard = visitor.sent.length;
  assert.deepEqual(await asks(s, owner, "allow_changes", "priya", "a1"), { type: "owner_result", id: "a1", ok: true });
  assert.deepEqual(last(s.host, "owner"), { type: "owner", id: "a1", action: "allow_changes", name: "Priya", at: START });
  await asks(s, owner, "talk_only", "Priya", "a2");
  assert.equal(last(s.host, "owner").action, "talk_only");
  assert.equal(visitor.sent.length, heard);
});

test("the maker's answer goes back to the owner's browser, and only the maker can give one", opts, async (t) => {
  const s = await share(t);
  const visitor = await s.visit();
  const owner = await s.visit(OWNER);
  await asks(s, owner, "allow_changes", "Priya", "a1");
  await s.say(visitor, { type: "owner_answer", id: "a1", ok: true });
  assert.equal(last(owner, "owner_answer"), undefined);
  assert.equal(last(visitor, "error").error, "only whoever made this share can answer its owner");
  await s.say(s.host, { type: "owner_answer", id: "a1", ok: false, reason: "not_from_web", more: "x" });
  assert.deepEqual(last(owner, "owner_answer"), { type: "owner_answer", id: "a1", ok: false, reason: "not_from_web" });
  assert.equal(last(visitor, "owner_answer"), undefined);
  await s.say(s.host, { type: "owner_answer", id: "a1", ok: "yes" });
  assert.equal(last(s.host, "error").error, "owner_answer needs an id and ok, true or false");
});

test("an ask that can't be passed on says so, and is never kept for later", opts, async (t) => {
  const s = await share(t);
  await s.visit();
  const owner = await s.visit(OWNER);
  const why = async (...a) => (await asks(s, owner, ...a)).reason;
  assert.equal(await why("allow_changes", "Nobody"), "nobody");
  assert.equal(await why("allow_changes", "Anay"), "nobody");
  assert.equal(await why("allow_changes"), "malformed");
  assert.equal(await why("format_disk", "Priya"), "malformed");
  assert.equal(await why("readmit", "Priya"), "not_removed");
  s.host.attachment = { ...s.host.attachment, gone: true };
  assert.equal((await asks(s, owner, "allow_changes", "Priya", "late")).reason, "away");
  const { ws: back } = await s.member("Anay", HOST);
  assert.equal(last(back, "owner"), undefined);
  // Never passed on, so the same ask may be made again.
  assert.equal((await asks(s, owner, "allow_changes", "Priya", "late")).ok, true);
  assert.equal(last(back, "owner").id, "late");
});

test("an ask that was passed on isn't passed on twice, so an old yes can't undo a newer no", opts, async (t) => {
  const s = await share(t);
  await s.visit();
  const owner = await s.visit(OWNER);
  await asks(s, owner, "allow_changes", "Priya", "yes-1");
  await asks(s, owner, "talk_only", "Priya", "no-1");
  const again = await s.visit(OWNER);
  assert.equal((await asks(s, again, "allow_changes", "Priya", "yes-1")).reason, "repeated");
  assert.equal(last(s.host, "owner").id, "no-1");
});

test("the owner closes the share from the browser, whether or not the maker is there", opts, async (t) => {
  for (const here of [true, false]) {
    const s = await share(t, { more: open });
    const owner = await s.visit(OWNER);
    if (!here) s.host.attachment = { ...s.host.attachment, gone: true };
    assert.equal((await asks(s, owner, "close")).ok, true);
    assert.equal(owner.closed.code, 4003);
    if (here) assert.equal(last(s.host, "owner").action, "close");
    assert.equal((await ask(s.env, reads(s)[0])).status, 410);
    t.mock.timers.reset();
  }
});

// ---- Removing someone ----

test("a removed person is out at once, and no pass of theirs, old or new, brings them back", opts, async (t) => {
  const s = await share(t);
  const visitor = await s.visit();
  const second = await s.visit();
  const good = s.pass();
  const headers = { "X-Coffeehouse-Pass-Token": good };
  assert.equal((await ask(s.env, reads(s)[0], headers)).status, 200);
  const owner = await s.visit(OWNER);
  assert.equal((await asks(s, owner, "remove", "Priya")).ok, true);
  const out = { code: 4003, reason: "you were removed from this shared session" };
  assert.deepEqual([visitor.closed, second.closed], [out, out]);
  assert.deepEqual(last(owner, "presence").members, ["Anay"]);
  assert.equal(last(s.host, "owner").action, "remove");
  for (const path of reads(s)) assert.equal((await ask(s.env, path, headers)).status, 401);
  advance(t, 60_000);
  for (const more of [{}, { name: "Someone Else" }]) assert.deepEqual((await s.visit(more)).closed, out);
  // A frame still on its way from the closed connection does nothing.
  await s.say(visitor, { type: "send", id: "after", payload: "x" });
  assert.ok(!s.host.sent.some((f) => f.id === "after"));
  // Asleep and awake again, the relay still knows; and nobody gets the name.
  assert.equal(new Room(s.room.ctx, s.env).metaJson("removed_people") !== null, true);
  assert.equal((await s.visit({ sub: "someone-else" })).closed.code, 4409);
  assert.equal((await asks(s, owner, "allow_changes", "Priya")).reason, "removed");
});

test("someone removed while their pass is being checked doesn't slip in", opts, async (t) => {
  const s = await share(t);
  await s.visit();
  const owner = await s.visit(OWNER);
  const { ws } = await s.upgrade();
  const entering = s.say(ws, { type: "pass", token: s.made.token, pass: s.pass() });
  await Promise.all([entering, asks(s, owner, "remove", "Priya")]);
  assert.equal(ws.closed.code, 4003);
});

test("someone can be removed with the maker away, who learns it on connecting", opts, async (t) => {
  const s = await share(t);
  await s.visit();
  const owner = await s.visit(OWNER);
  s.host.attachment = { ...s.host.attachment, gone: true };
  assert.equal((await asks(s, owner, "remove", "Priya")).ok, true);
  const { ws: back } = await s.member("Anay", HOST);
  assert.deepEqual(last(back, "room").removed, ["Priya"]);
  assert.equal("removed" in (await s.visit({ sub: "x-2", name: "Lee" })).sent.find((f) => f.type === "room"), false);
});

test("the owner lets a removed person back in", opts, async (t) => {
  const s = await share(t);
  await s.visit();
  const owner = await s.visit(OWNER);
  await asks(s, owner, "remove", "Priya");
  assert.equal((await asks(s, owner, "readmit", "Priya")).ok, true);
  assert.equal(last(s.host, "owner").action, "readmit");
  assert.equal((await s.visit()).closed, null);
});

test("nobody can be removed from an open share: they could walk back in", opts, async (t) => {
  const s = await share(t, { more: open });
  await s.member("Bob", BOB);
  const owner = await s.visit(OWNER);
  assert.equal((await asks(s, owner, "remove", "Bob")).reason, "open");
});

// ---- Trying to be the owner ----

test("a visitor's connection can't ask as the owner, whatever it sends", opts, async (t) => {
  const s = await share(t);
  await s.visit({ sub: "lee-1", name: "Lee" });
  const visitor = await s.visit();
  const owner = await s.visit(OWNER);
  await asks(s, owner, "allow_changes", "Lee", "real");
  const count = () => s.host.sent.filter((f) => f.type === "owner").length;
  const before = count();
  const exact = last(s.host, "owner");
  for (const frame of [exact, { ...exact, id: "new" }, { type: "owner", id: "z", action: "close" }, { type: "owner", id: "z", action: "allow_changes", name: "Priya", owner: true }]) {
    await s.say(visitor, frame);
    assert.equal(last(visitor, "error").error, "only this share's owner can ask that, with an owner's pass");
  }
  await s.say(visitor, { type: "send", id: "fake", payload: JSON.stringify(exact), owner: true });
  assert.equal(count(), before);
  assert.equal(last(s.host, "msg").owner, undefined);
  assert.equal((await ask(s.env, reads(s)[0], { "X-Coffeehouse-Pass-Token": s.pass() })).status, 200);
});

test("a connection can't turn into the owner's, or from it, by renewing", opts, async (t) => {
  const s = await share(t);
  const visitor = await s.visit({ sub: OWNER.sub, name: "Priya" });
  await s.say(visitor, { type: "pass", pass: s.pass({ ...OWNER, name: "Priya" }) });
  assert.deepEqual(visitor.closed, passClosed);
  const owner = await s.visit(OWNER);
  await s.say(owner, { type: "pass", pass: s.pass({ ...OWNER, owner: undefined }) });
  assert.deepEqual(owner.closed, passClosed);
  const stays = await s.visit(OWNER);
  await s.say(stays, { type: "pass", pass: s.pass({ ...OWNER, name: "Anay" }) });
  assert.equal(stays.closed, null);
});

test("an owner's pass that isn't good is no pass: another share's, ended, altered, or with an odd mark", opts, async (t) => {
  const s = await share(t, { more: open });
  const now = START / 1000;
  const [h, , sig] = s.pass({ sub: OWNER.sub }).split(".");
  const forged = `${h}.${s.pass(OWNER).split(".")[1]}.${sig}`;
  for (const pass of [s.pass({ ...OWNER, room: "e".repeat(24) }), s.pass({ ...OWNER, iat: now - 700, exp: now - 100 }), forged, s.pass({ ...OWNER, owner: "true" }), s.pass({ ...OWNER, owner: 1 }), s.pass(OWNER, issuer())]) {
    const { ws } = await s.upgrade();
    await s.say(ws, { type: "pass", token: s.made.token, pass });
    assert.deepEqual(ws.closed, passClosed);
    assert.deepEqual(ws.sent, []);
  }
});

test("when the owner's pass ends, so does what they can ask", opts, async (t) => {
  const s = await share(t, { more: open });
  await s.member("Bob", BOB);
  const owner = await s.visit(OWNER);
  advance(t, 600_000);
  await s.say(owner, { type: "owner", id: "late", action: "allow_changes", name: "Bob" });
  assert.deepEqual(owner.closed, passClosed);
  assert.equal(last(s.host, "owner"), undefined);
});

test("a share with an owner stays with whoever made it", opts, async (t) => {
  const s = await share(t, { more: open });
  await s.member("Bob", BOB);
  for (const frame of [{ type: "hand_over", action: "offer", name: "Bob" }, { type: "require_sign_in" }]) {
    await s.say(s.host, frame);
    assert.equal(s.host.sent.at(-1).type, "error");
  }
  assert.equal(s.room.isCreator(await sha256(HOST)), true);
});

test("asking too fast is refused, not dropped", opts, async (t) => {
  const s = await share(t);
  await s.visit();
  const owner = await s.visit(OWNER);
  s.env.LIMIT_SENDS = { limit: async () => ({ success: false }) };
  assert.equal((await asks(s, owner, "allow_changes", "Priya")).reason, "too_fast");
  // Shutting it all is never held back.
  assert.equal((await asks(s, owner, "close")).ok, true);
});

test("a message still being taken in when its sender is removed goes nowhere, in the main room or another", opts, async (t) => {
  for (const room of [false, true]) {
    const s = await share(t);
    const { ws: visitor } = await s.upgrade({}, "?rooms=1");
    await s.say(visitor, { type: "pass", token: s.made.token, pass: s.pass() });
    const owner = await s.visit(OWNER);
    let into = {};
    if (room) {
      const id = randomRoomId();
      await s.say(visitor, { type: "room_create", rid: id, meta: "side" });
      assert.deepEqual(visitor.sent.at(-1), { type: "notice", text: "Room started." });
      into = { room: id };
    }
    // The first to ask the limiter, the visitor, hears back last.
    let open;
    let asked = 0;
    const held = new Promise((r) => (open = r));
    s.env.LIMIT_SENDS = { limit: async () => { if (++asked === 1) await held; return { success: true }; } };
    const sending = s.say(visitor, { type: "send", id: "slow", payload: "x", ...into });
    await new Promise((r) => setImmediate(r));
    assert.equal(asked, 1);
    assert.equal((await asks(s, owner, "remove", "Priya")).ok, true);
    open();
    await sending;
    for (const table of ["messages", "room_messages"]) assert.deepEqual(s.room.sql.exec(`SELECT cid FROM ${table}`).toArray(), []);
    assert.ok(!s.host.sent.some((f) => f.id === "slow"));
    t.mock.timers.reset();
  }
});

test("rotating the link leaves an owner who came without it managing the share", opts, async (t) => {
  const s = await share(t);
  await s.visit();
  const { ws } = await s.upgrade();
  await s.say(ws, { type: "pass", pass: s.pass(OWNER) });
  await s.say(s.host, { type: "rotate", tokenHash: await sha256("n".repeat(32)) });
  assert.equal((await asks(s, ws, "remove", "Priya")).ok, true);
  assert.deepEqual([...new Set(kinds(ws))].sort(), ["owner_result", "pass", "presence"]);
});

// ---- Who may make changes now ----

const says = (s, names, ws = s.host) => s.say(ws, { type: "may_change", names });
const shown = (ws) => last(ws, "presence").mayChange;

test("whoever made the share says who may make changes, and everyone on the page sees it, one just opened too", opts, async (t) => {
  for (const more of [open, {}]) {
    const s = await share(t, { more });
    const visitor = more === open ? (await s.member("Priya", BOB)).ws : await s.visit();
    const owner = await s.visit(OWNER);
    const { ws: apart } = await s.upgrade();
    await s.say(apart, { type: "pass", pass: s.pass(OWNER) });
    assert.equal("mayChange" in last(visitor, "presence"), false);
    await says(s, ["priya", "Priya"]);
    for (const ws of [visitor, owner, apart, s.host]) assert.deepEqual(shown(ws), ["Priya"]);
    assert.deepEqual(shown(await s.visit(OWNER)), ["Priya"]);
    // Still there once the relay has slept, and with the maker away.
    const awake = new Room(s.room.ctx, s.env);
    s.host.attachment = { ...s.host.attachment, gone: true };
    awake.broadcastPresence();
    assert.deepEqual(shown(visitor), ["Priya"]);
    const { ws: back } = await s.member("Anay", HOST);
    await says(s, [], back);
    assert.deepEqual(shown(visitor), []);
    t.mock.timers.reset();
  }
});

test("nobody but whoever made the share can say who may make changes", opts, async (t) => {
  const s = await share(t);
  const visitor = await s.visit();
  const owner = await s.visit(OWNER);
  for (const ws of [visitor, owner]) {
    await says(s, ["Priya"], ws);
    assert.equal(ws.sent.at(-1).error, "only whoever made this share can say who may make changes");
  }
  await asks(s, owner, "allow_changes", "Priya");
  await s.visit({ sub: "lee-1", name: "Lee" });
  assert.equal("mayChange" in last(visitor, "presence"), false);
});

test("the list takes only people of this share, and a bad one changes nothing", opts, async (t) => {
  const s = await share(t);
  const visitor = await s.visit();
  await says(s, ["Priya", "Nobody", "Anay"]);
  assert.deepEqual(shown(visitor), ["Priya"]);
  for (const names of [undefined, "Priya", { 0: "Priya" }, [7], ["\u0000"], Array(201).fill("Priya")]) {
    await says(s, names);
    assert.equal(s.host.sent.at(-1).error, "may_change needs names, a list of up to 200 names");
  }
  assert.deepEqual(shown(visitor), ["Priya"]);
});

test("being on the list grants nothing", opts, async (t) => {
  const s = await share(t);
  const visitor = await s.visit();
  await says(s, ["Priya"]);
  await s.say(visitor, { type: "owner", id: "x", action: "close" });
  assert.equal(last(visitor, "error").error, "only this share's owner can ask that, with an owner's pass");
  await says(s, [], visitor);
  assert.deepEqual(shown(visitor), ["Priya"]);
});

test("someone removed is off the list under every name of theirs, and isn't back on it when let back in", opts, async (t) => {
  const s = await share(t);
  await s.visit();
  await s.visit({ name: "Priya S" });
  const lee = await s.visit({ sub: "lee-1", name: "Lee" });
  const owner = await s.visit(OWNER);
  await says(s, ["Priya", "Priya S", "Lee"]);
  assert.deepEqual(shown(lee), ["Lee", "Priya", "Priya S"]);
  await asks(s, owner, "remove", "Priya");
  assert.deepEqual(shown(lee), ["Lee"]);
  // A list sent before the maker heard of it.
  await says(s, ["Priya", "Lee"]);
  assert.deepEqual(shown(lee), ["Lee"]);
  await asks(s, owner, "readmit", "Priya");
  await s.visit();
  assert.deepEqual(shown(lee), ["Lee"]);
});

test("closing the share forgets who may make changes", opts, async (t) => {
  const s = await share(t);
  await s.visit();
  await says(s, ["Priya"]);
  await asks(s, await s.visit(OWNER), "close");
  assert.equal(s.room.meta("may_change"), null);
});

test("a share that can't have an owner has no such list", opts, async (t) => {
  const s = await share(t, { more: { passes: undefined } });
  await s.member("Bob", BOB);
  await says(s, ["Bob"]);
  assert.equal(last(s.host, "error").error, 'unknown frame type "may_change"');
  assert.equal("mayChange" in last(s.host, "presence"), false);
});

// ---- Closing it with a request ----

const closeWith = (s, pass) => ask(s.env, `${s.at}/close`, pass === undefined ? {} : { "X-Coffeehouse-Pass-Token": pass }, "POST");

test("an app closes a share with its owner's pass, with nobody connected, and closing again is harmless", opts, async (t) => {
  for (const more of [{}, open]) {
    const s = await share(t, { more });
    assert.equal((await closeWith(s, s.pass(OWNER))).status, 204);
    assert.deepEqual(s.host.closed, { code: 4003, reason: "this coffeehouse was closed" });
    for (const path of reads(s)) assert.equal((await ask(s.env, path, { "X-Coffeehouse-Pass-Token": s.pass(OWNER) })).status, 410);
    assert.equal((await closeWith(s, s.pass(OWNER))).status, 204);
    t.mock.timers.reset();
  }
});

test("no other pass closes a share: a visitor's, an older one, one for another room or signed with another key", opts, async (t) => {
  const s = await share(t);
  await s.visit({ ...OWNER, rev: 2 });
  const refused = [s.pass({ rev: 2, can: "full" }), s.pass({ ...OWNER, rev: 1 }), s.pass(OWNER), s.pass({ ...OWNER, rev: 2, room: randomRoomId() }), s.pass({ ...OWNER, rev: 2 }, other), "", "x"];
  for (const pass of refused) {
    const res = await closeWith(s, pass);
    assert.deepEqual([res.status, await res.text()], [401, NEEDED]);
  }
  assert.equal(s.host.closed, null);
  // With no pass it is the maker's member secret that counts, as ever.
  assert.equal((await closeWith(s)).status, 400);
  assert.equal((await send(s.env, `${s.at}/close`, { member: BOB })).status, 403);
  assert.equal((await send(s.env, `${s.at}/close`, { member: HOST })).status, 204);
});

test("an open share that named no key isn't closed by a pass, and a room there isn't is not found", opts, async (t) => {
  const s = await share(t, { more: { passes: undefined } });
  assert.equal((await closeWith(s, s.pass(OWNER))).status, 401);
  assert.equal(s.host.closed, null);
  const nowhere = { env: s.env, at: `/rooms/${randomRoomId()}` };
  assert.equal((await closeWith(nowhere, s.pass(OWNER))).status, 404);
});
