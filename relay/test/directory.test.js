import assert from "node:assert/strict";
import { test } from "node:test";
import { namespace, opts, post, sqlite } from "./harness.js";

const { Room } = await import("../src/index.js");
const { Directory, validateLookup, validateSealed } = await import("../src/directory.js");
const { sha256 } = await import("../src/protocol.js");

const ROOM = "a".repeat(24);
const TOKEN = "t".repeat(43);
const MEMBER = "m".repeat(43);
const lookup = (n) => (String(n).padStart(3, "0") + "L".repeat(43)).slice(0, 43);
const SEALED = "s".repeat(80);

async function setup() {
  const env = {};
  env.DIRECTORY = namespace(Directory, env);
  env.ROOMS = namespace(Room, env);
  const room = env.ROOMS.getByName(ROOM);
  await room.init(await sha256(TOKEN), await sha256(MEMBER));
  room.sql.exec(`INSERT INTO members (name, secret_hash) VALUES (?, ?)`, "alice", await sha256(MEMBER));
  return { env, room };
}

const addCode = (room, body) => room.fetch(post(`/rooms/${ROOM}/codes`, { token: TOKEN, member: MEMBER, sealed: SEALED, ...body }));

test("stores and serves a sealed code", opts, async () => {
  const { env, room } = await setup();
  const res = await addCode(room, { lookup: lookup(1) });
  assert.equal(res.status, 200);
  assert.deepEqual(await env.DIRECTORY.getByName(`code:${lookup(1)}`).get(), { sealed: SEALED });
});

test("an unknown code is null", opts, async () => {
  const { env } = await setup();
  assert.equal(await env.DIRECTORY.getByName(`code:${lookup(9)}`).get(), null);
});

test("a room keeps every standing code", opts, async () => {
  const { env, room } = await setup();
  assert.equal((await addCode(room, { lookup: lookup(1) })).status, 200);
  assert.equal((await addCode(room, { lookup: lookup(2) })).status, 200);
  assert.deepEqual(await env.DIRECTORY.getByName(`code:${lookup(1)}`).get(), { sealed: SEALED });
  assert.deepEqual(await env.DIRECTORY.getByName(`code:${lookup(2)}`).get(), { sealed: SEALED });
});

test("refuses a non-member", opts, async () => {
  const { room } = await setup();
  const res = await addCode(room, { lookup: lookup(1), member: "x".repeat(43) });
  assert.equal(res.status, 403);
  assert.equal(await res.text(), "not a member of this room");
});

test("refuses a wrong room token", opts, async () => {
  const { room } = await setup();
  const res = await addCode(room, { lookup: lookup(1), token: "w".repeat(43) });
  assert.equal(res.status, 403);
  assert.equal(await res.text(), "wrong room token");
});

test("refuses the 101st code", opts, async () => {
  const { room } = await setup();
  // A hundred codes from a hundred makers (or from before codes had makers).
  for (let i = 0; i < 100; i++) room.sql.exec(`INSERT INTO codes (lookup, created_at, member) VALUES (?, ?, ?)`, lookup(i), 1, i % 2 ? `maker-${i}` : null);
  const res = await addCode(room, { lookup: lookup(100) });
  assert.equal(res.status, 409);
  assert.equal(await res.text(), "this room has 100 invite codes; rotate it to start over");
});

test("each member's codes count once against the room's cap, so codes don't grow with each invite", opts, async () => {
  const { env, room } = await setup();
  // 99 other members have a code each: this member's first and later codes
  // count once, so they still fit.
  for (let i = 0; i < 99; i++) room.sql.exec(`INSERT INTO codes (lookup, created_at, member) VALUES (?, ?, ?)`, lookup(200 + i), 1, `maker-${i}`);
  for (let i = 0; i < 20; i++) assert.equal((await addCode(room, { lookup: lookup(i) })).status, 200, `code ${i}`);
  // Every one still opens, and is still in the room's list, so a rotation retires it.
  assert.deepEqual(await env.DIRECTORY.getByName(`code:${lookup(0)}`).get(), { sealed: SEALED });
  assert.equal(room.sql.exec(`SELECT COUNT(*) AS n FROM codes`).one().n, 119);
  // A member who keeps making codes stops at twenty.
  const more = await addCode(room, { lookup: lookup(20) });
  assert.equal(more.status, 409);
  assert.match(await more.text(), /you have made 20 invite codes/);
});

test("validateLookup rejects 42 characters and /", { skip: opts.skip }, () => {
  assert.equal(validateLookup("A".repeat(43)), "A".repeat(43));
  assert.throws(() => validateLookup("A".repeat(42)));
  assert.throws(() => validateLookup("A".repeat(42) + "/"));
});

test("validateSealed rejects 2049 characters", { skip: opts.skip }, () => {
  assert.equal(validateSealed("a".repeat(2048)), "a".repeat(2048));
  assert.throws(() => validateSealed("a".repeat(2049)));
  assert.throws(() => validateSealed("a".repeat(15)));
  assert.throws(() => validateSealed("a+b".repeat(10)));
});

void sqlite;

// The repo directory: a repo's rooms, by a hash of its first commit.
const worker = (await import("../src/index.js")).default;
const REPO = "R".repeat(43);
const ROOM2 = "c".repeat(24);
const BOB = "b".repeat(43);

async function directorySetup(vars = {}) {
  const env = { ...vars };
  env.DIRECTORY = namespace(Directory, env);
  env.ROOMS = namespace(Room, env);
  const room = env.ROOMS.getByName(ROOM);
  await room.init(await sha256(TOKEN), await sha256(MEMBER), "public");
  room.sql.exec(`INSERT INTO members (name, secret_hash) VALUES (?, ?)`, "alice", await sha256(MEMBER));
  room.sql.exec(`INSERT INTO members (name, secret_hash) VALUES (?, ?)`, "bob", await sha256(BOB));
  return { env, room };
}
const call = (env, method, path, body) =>
  worker.fetch(new Request(`https://relay.test${path}`, { method, headers: { "Content-Type": "application/json" }, ...(body && { body: JSON.stringify(body) }) }), env, { waitUntil() {} });
const register = (env, body = {}) => call(env, "POST", `/repos/${REPO}/rooms`, { room: ROOM, token: TOKEN, member: MEMBER, label: "acme/payments", sealed: SEALED, ...body });

test("registers and lists a repo's rooms", opts, async () => {
  const { env } = await directorySetup();
  assert.equal((await register(env)).status, 200);
  const res = await call(env, "GET", `/repos/${REPO}/rooms`);
  assert.equal(res.status, 200);
  // With how many people are in it: alice and bob.
  assert.deepEqual(await res.json(), { rooms: [{ room: ROOM, visibility: "public", label: "acme/payments", ask: [], sealed: SEALED, members: 2 }] });
});

test("a room nobody is in any more isn't offered, and comes off the list", opts, async () => {
  const { env, room } = await directorySetup();
  assert.equal((await register(env, { sealed: undefined, ask: ["alice"] })).status, 200);
  room.sql.exec(`DELETE FROM members`);
  assert.deepEqual(await (await call(env, "GET", `/repos/${REPO}/rooms`)).json(), { rooms: [] });
  assert.deepEqual(await env.DIRECTORY.getByName(`repo:${REPO}`).listRooms(), [], "dropped, not only hidden");
});

test("a private room's entry doesn't say how many are in it", opts, async () => {
  const { env, room } = await directorySetup();
  room.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('visibility', 'private')`);
  assert.equal((await register(env, { sealed: undefined, ask: ["alice"] })).status, 200);
  const [entry] = (await (await call(env, "GET", `/repos/${REPO}/rooms`)).json()).rooms;
  assert.equal(entry.visibility, "private");
  assert.equal("members" in entry, false);
});

test("an unknown repo has no rooms", opts, async () => {
  const { env } = await directorySetup();
  assert.deepEqual(await (await call(env, "GET", `/repos/${"Q".repeat(43)}/rooms`)).json(), { rooms: [] });
});

test("a private entry never carries a sealed invite", opts, async () => {
  const { env, room } = await directorySetup();
  room.sql.exec(`UPDATE meta SET value = 'private' WHERE key = 'visibility'`);
  const refused = await register(env);
  assert.equal(refused.status, 400);
  assert.equal(await refused.text(), "a private room's entry can't carry an invite");
  assert.equal((await register(env, { sealed: undefined, ask: ["Alice", "Bob"] })).status, 200);
  assert.deepEqual((await (await call(env, "GET", `/repos/${REPO}/rooms`)).json()).rooms, [{ room: ROOM, visibility: "private", label: "acme/payments", ask: ["Alice", "Bob"] }]);
});

test("a non-member can't register", opts, async () => {
  const { env } = await directorySetup();
  const res = await register(env, { member: "z".repeat(43) });
  assert.equal(res.status, 403);
  assert.equal(await res.text(), "not a member of this room");
});

test("only the creator can unregister", opts, async () => {
  const { env } = await directorySetup();
  await register(env);
  const bob = await call(env, "DELETE", `/repos/${REPO}/rooms/${ROOM}`, { token: TOKEN, member: BOB });
  assert.equal(bob.status, 403);
  assert.equal(await bob.text(), "only the room's creator can take it out of the repo's list");
  assert.equal((await call(env, "DELETE", `/repos/${REPO}/rooms/${ROOM}`, { token: TOKEN, member: MEMBER })).status, 200);
  assert.deepEqual(await (await call(env, "GET", `/repos/${REPO}/rooms`)).json(), { rooms: [] });
});

test("making a room private updates its entry", opts, async () => {
  const { env, room } = await directorySetup();
  await register(env);
  const alice = { attachment: { name: "Alice", secretHash: await sha256(MEMBER) }, sent: [], deserializeAttachment() { return this.attachment; }, serializeAttachment(v) { this.attachment = v; }, send(w) { this.sent.push(JSON.parse(w)); }, close() {} };
  room.ctx.getWebSockets = () => [alice];
  await room.webSocketMessage(alice, JSON.stringify({ type: "make_private" }));
  assert.deepEqual((await (await call(env, "GET", `/repos/${REPO}/rooms`)).json()).rooms, [{ room: ROOM, visibility: "private", label: "acme/payments", ask: [] }]);
});

test("REPO_DIRECTORY off answers 404", opts, async () => {
  const { env } = await directorySetup({ REPO_DIRECTORY: "off" });
  for (const res of [await register(env), await call(env, "GET", `/repos/${REPO}/rooms`)]) {
    assert.equal(res.status, 404);
    assert.equal(await res.text(), "this relay has no repo directory");
  }
});

test("labels and ask names are checked", opts, async () => {
  const { env } = await directorySetup();
  assert.equal((await register(env, { label: "" })).status, 400);
  assert.equal((await register(env, { label: "x".repeat(61) })).status, 400);
  assert.equal((await register(env, { ask: ["ok", "not\nok"] })).status, 400);
  assert.equal((await register(env, { ask: Array(11).fill("Al") })).status, 400);
  void ROOM2;
});

// A code belongs to the room that made it first; nobody can point it at
// another room or bring a used or rotated one back.
test("another room can't take over a code, nor revive a retired one", opts, async () => {
  const { env, room } = await setup();
  assert.equal((await addCode(room, { lookup: lookup(1) })).status, 200);
  const other = env.ROOMS.getByName("e".repeat(24));
  await other.init(await sha256("u".repeat(43)), await sha256("v".repeat(43)));
  other.sql.exec(`INSERT INTO members (name, secret_hash) VALUES (?, ?)`, "mallory", await sha256("v".repeat(43)));
  const steal = await other.fetch(post(`/rooms/${"e".repeat(24)}/codes`, { token: "u".repeat(43), member: "v".repeat(43), lookup: lookup(1), sealed: "z".repeat(80) }));
  assert.equal(steal.status, 409);
  assert.equal(await steal.text(), "that code is taken; make a new one");
  assert.deepEqual(await env.DIRECTORY.getByName(`code:${lookup(1)}`).get(), { sealed: SEALED }, "the code still opens the first room");
  await env.DIRECTORY.getByName(`code:${lookup(2)}`).put({ room: ROOM, sealed: SEALED });
  await env.DIRECTORY.getByName(`code:${lookup(2)}`).retire("this invite was already used; ask for a new one");
  const revive = await addCode(room, { lookup: lookup(2) });
  assert.equal(revive.status, 409, "not even by its own room");
  assert.deepEqual(await env.DIRECTORY.getByName(`code:${lookup(2)}`).get(), { retired: "this invite was already used; ask for a new one" });
});

test("a repo lists at most 20 rooms", opts, async () => {
  const { env } = await directorySetup();
  const entry = env.DIRECTORY.getByName(`repo:${REPO}`);
  for (let i = 0; i < 20; i++) await entry.setRoom({ room: `r${String(i).padStart(23, "0")}`, visibility: "public", label: "x", sealed: SEALED, ask: [] });
  const res = await register(env);
  assert.equal(res.status, 409);
  assert.equal(await res.text(), "this repo already lists 20 rooms");
});

test("a full list makes room for a shared entry by dropping the oldest one listed only to ask", opts, async () => {
  const { env } = await directorySetup();
  const entry = env.DIRECTORY.getByName(`repo:${REPO}`);
  const id = (i) => `r${String(i).padStart(23, "0")}`;
  for (let i = 0; i < 20; i++) await entry.setRoom({ room: id(i), visibility: "public", label: "x", sealed: i < 18 ? SEALED : null, ask: i < 18 ? [] : ["Anay"] });
  entry.sql.exec(`UPDATE rooms SET at = 1000 + CAST(substr(room, 2) AS INTEGER)`);
  // Another default listing, without an invite, doesn't push one out.
  assert.equal((await register(env, { sealed: undefined, ask: ["Alice"] })).status, 409);
  // A shared one does: the oldest ask-only entry (room 18) goes.
  assert.equal((await register(env)).status, 200);
  const rooms = (await entry.listRooms()).map((r) => r.room);
  assert.equal(rooms.length, 20);
  assert.ok(rooms.includes(ROOM));
  assert.ok(!rooms.includes(id(18)));
  assert.ok(rooms.includes(id(19)));
});

// From review (#102): an expired code is retired, not deleted, so its lookup
// can't be claimed by another room.
test("an expired code says so and can't be claimed again", opts, async (t) => {
  const { Directory: D } = await import("../src/directory.js");
  const env = {};
  const entry = namespace(D, env).getByName("code:x");
  t.mock.timers.enable({ apis: ["Date"], now: 1_800_000_000_000 });
  assert.equal(await entry.put({ room: "a".repeat(24), sealed: "s".repeat(40), expiresAt: 1_800_000_000_000 + 1000 }), true);
  t.mock.timers.setTime(1_800_000_000_000 + 2000);
  assert.match((await entry.get())?.retired ?? "", /expired/);
  assert.equal(await entry.put({ room: "b".repeat(24), sealed: "s".repeat(40) }), false);
});

test("code, redeem and repo writes are rate limited per address", opts, async () => {
  const worker = (await import("../src/index.js")).default;
  const env = { LIMIT_CONNECTS: { limit: async () => ({ success: false }) }, ROOMS: { getByName: () => ({ fetch: async () => new Response("reached the room") }) }, DIRECTORY: { getByName: () => ({}) } };
  const room = "a".repeat(24);
  for (const [path, body] of [[`/rooms/${room}/codes`, {}], [`/rooms/${room}/redeem`, {}], [`/repos/${"k".repeat(43)}/rooms`, { room }]]) {
    const res = await worker.fetch(post(path, body), env, { waitUntil() {} });
    assert.equal(res.status, 429, path);
  }
});

test("a code lookup can be read by a web page: the site's /join opens invites in the browser", opts, async () => {
  const { env, room } = await setup();
  const { default: worker } = await import("../src/index.js");
  await addCode(room, { lookup: lookup(5) });
  const ctx = { waitUntil() {} };
  const found = await worker.fetch(new Request(`https://relay.test/codes/${lookup(5)}`), env, ctx);
  assert.equal(found.status, 200);
  assert.equal(found.headers.get("Access-Control-Allow-Origin"), "*");
  assert.deepEqual(await found.json(), { sealed: SEALED });
  const missing = await worker.fetch(new Request(`https://relay.test/codes/${lookup(6)}`), env, ctx);
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.get("Access-Control-Allow-Origin"), "*", "a page can tell a missing code from a network failure");
  // A used or changed invite says why, and a page can read that too.
  await env.DIRECTORY.getByName(`code:${lookup(7)}`).put({ room: ROOM, sealed: SEALED });
  await env.DIRECTORY.getByName(`code:${lookup(7)}`).retire("this invite was already used; ask for a new one");
  const used = await worker.fetch(new Request(`https://relay.test/codes/${lookup(7)}`), env, ctx);
  assert.equal(used.status, 410);
  assert.equal(used.headers.get("Access-Control-Allow-Origin"), "*");
  assert.equal(await used.text(), "this invite was already used; ask for a new one");
  // Too many lookups: the page can read the answer and when to try again.
  const limited = { ...env, LIMIT_CONNECTS: { limit: async () => ({ success: false }) } };
  const many = await worker.fetch(new Request(`https://relay.test/codes/${lookup(5)}`), limited, ctx);
  assert.equal(many.status, 429);
  assert.equal(many.headers.get("Access-Control-Allow-Origin"), "*");
  assert.equal(many.headers.get("Access-Control-Expose-Headers"), "Retry-After");
  // Only code lookups are open to pages.
  const other = await worker.fetch(post(`/rooms/${"a".repeat(24)}/codes`, {}), env, ctx);
  assert.equal(other.headers.get("Access-Control-Allow-Origin"), null);
});
