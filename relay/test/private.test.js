// Private rooms: one-time invites that expire, admission by member secret,
// the creator's one-way switch, and a relay-wide policy.

import assert from "node:assert/strict";
import { test } from "node:test";
import { namespace, opts, post } from "./harness.js";

const { Room } = await import("../src/index.js");
const { Directory } = await import("../src/directory.js");
const { sha256 } = await import("../src/protocol.js");
const { policyOf, effectiveVisibility, roomsConfig } = await import("../src/rooms-policy.js");

const ROOM = "b".repeat(24);
const TOKEN = "t".repeat(43);
const CREATOR = "c".repeat(43);
const BOB = "b".repeat(43);
const CAROL = "d".repeat(43);
const TICKET = "x".repeat(43);
const LOOKUP = "L".repeat(43);
const SEALED = "s".repeat(80);
const START = 1_800_000_000_000;
const H = 60 * 60 * 1000;

async function setup({ visibility = "private", env: vars = {} } = {}) {
  const env = { ...vars };
  env.DIRECTORY = namespace(Directory, env);
  env.ROOMS = namespace(Room, env);
  const room = env.ROOMS.getByName(ROOM);
  await room.init(await sha256(TOKEN), await sha256(CREATOR), visibility);
  room.sql.exec(`INSERT INTO members (name, secret_hash) VALUES (?, ?)`, "alice", await sha256(CREATOR));
  return { env, room };
}

function socket(name, secretHash) {
  return {
    attachment: { name, login: null, githubId: null, room: ROOM, counted: false, connectedAt: START, activeAt: 0, secretHash },
    sent: [],
    closed: null,
    serializeAttachment(v) {
      this.attachment = structuredClone(v);
    },
    deserializeAttachment() {
      return this.attachment;
    },
    send(wire) {
      this.sent.push(JSON.parse(wire));
    },
    close(code, reason) {
      this.closed = { code, reason };
    },
    last(type) {
      return this.sent.filter((f) => f.type === type).at(-1);
    },
  };
}

const invite = (room, body = {}) => room.fetch(post(`/rooms/${ROOM}/codes`, { token: TOKEN, member: CREATOR, lookup: LOOKUP, sealed: SEALED, ticketHash: null, ...body }));
const redeem = (room, member, name = "Bob") => room.fetch(post(`/rooms/${ROOM}/redeem`, { ticket: TICKET, member, name }));

test("a private room refuses a member secret it hasn't admitted", opts, async () => {
  const { room } = await setup();
  assert.equal(room.privateRefusal(await sha256(BOB)), "this is a private room: join with an invite code");
  assert.equal(room.privateRefusal(await sha256(CREATOR)), null);
});

test("a public room refuses nobody this way", opts, async () => {
  const { room } = await setup({ visibility: "public" });
  assert.equal(room.privateRefusal(await sha256(BOB)), null);
});

test("a ticket works once", opts, async () => {
  const { env, room } = await setup();
  assert.equal((await invite(room, { ticketHash: await sha256(TICKET) })).status, 200);
  assert.equal((await redeem(room, BOB)).status, 200);
  assert.equal(room.privateRefusal(await sha256(BOB)), null);
  assert.deepEqual(await env.DIRECTORY.getByName(`code:${LOOKUP}`).get(), { retired: "this invite was already used; ask for a new one" }, "once used, the code keeps only why it's gone");
  assert.equal((await redeem(room, BOB)).status, 200, "the same member may redeem again, to retry a join");
  const again = await redeem(room, CAROL, "Carol");
  assert.equal(again.status, 410);
  assert.equal(await again.text(), "this invite was already used; ask for a new one");
});

test("an expired ticket is refused", opts, async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: START });
  const { env, room } = await setup();
  await invite(room, { ticketHash: await sha256(TICKET) });
  t.mock.timers.tick(12 * H + 1);
  assert.deepEqual(await env.DIRECTORY.getByName(`code:${LOOKUP}`).get(), { retired: "this invite expired; ask for a new one" }, "an expired code says so");
  const res = await redeem(room, BOB);
  assert.equal(res.status, 410);
  assert.equal(await res.text(), "this invite expired (they last 12 hours); ask for a new one");
});

test("a ticket for another room is refused", opts, async () => {
  const { room } = await setup();
  const res = await redeem(room, BOB);
  assert.equal(res.status, 403);
  assert.equal(await res.text(), "not an invite to this room");
});

test("a private room refuses a standing code", opts, async () => {
  const { room } = await setup();
  const res = await invite(room);
  assert.equal(res.status, 400);
  assert.equal(await res.text(), "a private room's invites are one-time; update Coffeehouse");
});

test("making a room private admits its current members", opts, async () => {
  const { env, room } = await setup({ visibility: "public" });
  room.sql.exec(`INSERT INTO members (name, secret_hash) VALUES (?, ?)`, "bob", await sha256(BOB));
  await invite(room);
  const alice = socket("Alice", await sha256(CREATOR));
  room.ctx.getWebSockets = () => [alice];
  await room.webSocketMessage(alice, JSON.stringify({ type: "make_private" }));
  assert.equal(room.visibility(), "private");
  assert.equal(room.privateRefusal(await sha256(BOB)), null);
  assert.equal(room.privateRefusal(await sha256(CAROL)), "this is a private room: join with an invite code");
  assert.deepEqual(await env.DIRECTORY.getByName(`code:${LOOKUP}`).get(), { retired: "this room is now private: ask a member for a new invite" }, "standing codes are retired");
  assert.equal(alice.last("room").visibility, "private");
  assert.equal(alice.last("room").creator, true);
});

test("only the creator can make a room private", opts, async () => {
  const { room } = await setup({ visibility: "public" });
  const bob = socket("Bob", await sha256(BOB));
  await room.webSocketMessage(bob, JSON.stringify({ type: "make_private" }));
  assert.equal(bob.last("error").error, "only the room's creator can make it private");
  assert.equal(room.visibility(), "public");
});

test("the invites frame lists who made and used each invite, by name", opts, async () => {
  const { room } = await setup();
  await invite(room, { ticketHash: await sha256(TICKET), name: "Alice" });
  await redeem(room, BOB, "Bob");
  const alice = socket("Alice", await sha256(CREATOR));
  await room.webSocketMessage(alice, JSON.stringify({ type: "invites" }));
  const [one] = alice.last("invites").invites;
  assert.equal(one.createdBy, "Alice");
  assert.equal(one.usedBy, "Bob");
  assert.ok(one.expiresAt > one.usedAt - 1);
});

test("private-only policy refuses a public room and treats an unmarked room as private", { skip: opts.skip }, () => {
  const policy = policyOf({ ROOM_VISIBILITY: "private-only" });
  assert.equal(policy.privateOnly, true);
  assert.equal(effectiveVisibility(undefined, policy), "private");
  assert.equal(effectiveVisibility("public", policy), "private");
  assert.equal(effectiveVisibility(undefined, policyOf({})), "public");
  assert.equal(effectiveVisibility("private", policyOf({})), "private");
});

test("config reports the policy", { skip: opts.skip }, () => {
  assert.deepEqual(roomsConfig(policyOf({})), { visibilities: ["public", "private"], inviteTtlHours: 12, repoDirectory: true, inner: true, shareHours: 24, keepDays: 30, artifacts: { artifactBytes: 20_000_000, shareBytes: 100_000_000, pieceBytes: 1_500_000 } });
  assert.deepEqual(roomsConfig(policyOf({ ROOM_VISIBILITY: "private-only", INVITE_TTL_HOURS: "4", REPO_DIRECTORY: "off" })), {
    visibilities: ["private"],
    inviteTtlHours: 4,
    repoDirectory: false,
    inner: true,
    shareHours: 24,
    keepDays: 30,
    artifacts: { artifactBytes: 20_000_000, shareBytes: 100_000_000, pieceBytes: 1_500_000 },
  });
});

test("INVITE_TTL_HOURS 30 is clamped to 12", { skip: opts.skip }, () => {
  assert.equal(policyOf({ INVITE_TTL_HOURS: "30" }).ttlHours, 12);
  assert.equal(policyOf({ INVITE_TTL_HOURS: "0" }).ttlHours, 1);
  assert.equal(policyOf({ INVITE_TTL_HOURS: "soon" }).ttlHours, 12);
});

test("under private-only, a room made before the policy keeps its members", opts, async () => {
  const env = { ROOM_VISIBILITY: "private-only" };
  env.DIRECTORY = namespace(Directory, env);
  env.ROOMS = namespace(Room, env);
  const room = env.ROOMS.getByName(ROOM);
  await room.init(await sha256(TOKEN), await sha256(CREATOR));
  room.sql.exec(`DELETE FROM meta WHERE key = 'visibility'`); // as a room from before visibility
  room.sql.exec(`DELETE FROM admitted`);
  room.sql.exec(`INSERT INTO members (name, secret_hash) VALUES (?, ?)`, "bob", await sha256(BOB));
  assert.equal(room.privateRefusal(await sha256(BOB)), null, "a member it already knew");
  assert.equal(room.privateRefusal(await sha256(CAROL)), "this is a private room: join with an invite code");
});

// From review (#102): a room stored as "public" under a relay switched to
// private-only must keep the members it knew, as a room with no visibility does.
test("under private-only, a room stored as public keeps its members", opts, async () => {
  const env = { ROOM_VISIBILITY: "private-only" };
  env.DIRECTORY = namespace(Directory, env);
  env.ROOMS = namespace(Room, env);
  const room = env.ROOMS.getByName(ROOM);
  await room.init(await sha256(TOKEN), await sha256(CREATOR), "public");
  room.sql.exec(`INSERT INTO members (name, secret_hash) VALUES (?, ?)`, "alice", await sha256(CREATOR));
  room.sql.exec(`INSERT INTO members (name, secret_hash) VALUES (?, ?)`, "bob", await sha256(BOB));
  assert.equal(room.privateRefusal(await sha256(CREATOR)), null, "the creator");
  assert.equal(room.privateRefusal(await sha256(BOB)), null, "a member it knew");
  assert.equal(room.privateRefusal(await sha256(CAROL)), "this is a private room: join with an invite code");
});

test("a ticket used twice is refused before its code is claimed", opts, async () => {
  const { env, room } = await setup();
  assert.equal((await invite(room, { ticketHash: TICKET })).status, 200);
  const again = await invite(room, { ticketHash: TICKET, lookup: "M".repeat(43) });
  assert.equal(again.status, 409);
  assert.equal(await env.DIRECTORY.getByName(`code:${"M".repeat(43)}`).get(), null, "no directory entry for the refused code");
});

test("a private room holds at most 100 open invites, and forgets long-expired ones", opts, async (t) => {
  const { room } = await setup();
  t.mock.timers.enable({ apis: ["Date"], now: START });
  for (let i = 0; i < 100; i++) {
    const n = String(i).padStart(3, "0");
    assert.equal((await invite(room, { ticketHash: `T${n}`.padEnd(43, "x"), lookup: `L${n}`.padEnd(43, "x") })).status, 200, `invite ${i}`);
  }
  const over = await invite(room, { ticketHash: "Tover".padEnd(43, "x"), lookup: "Lover".padEnd(43, "x") });
  assert.equal(over.status, 409);
  assert.match(await over.text(), /100 open invites/);
  t.mock.timers.setTime(START + 13 * H);
  assert.equal((await invite(room, { ticketHash: "Tlater".padEnd(43, "x"), lookup: "Llater".padEnd(43, "x") })).status, 200, "expired ones don't count");
  t.mock.timers.setTime(START + 8 * 24 * H);
  await invite(room, { ticketHash: "Tweek".padEnd(43, "x"), lookup: "Lweek".padEnd(43, "x") });
  assert.ok(room.sql.exec(`SELECT COUNT(*) AS n FROM tickets`).toArray()[0].n <= 2, "unused invites expired a week ago are gone");
});

test("making a room private retires its codes: no other room can claim them", opts, async () => {
  const { env, room } = await setup({ visibility: "public" });
  assert.equal((await room.fetch(post(`/rooms/${ROOM}/codes`, { token: TOKEN, member: CREATOR, lookup: LOOKUP, sealed: SEALED }))).status, 200);
  const alice = socket("alice", await sha256(CREATOR));
  room.ctx.getWebSockets = () => [alice];
  await room.webSocketMessage(alice, JSON.stringify({ type: "make_private" }));
  const entry = env.DIRECTORY.getByName(`code:${LOOKUP}`);
  assert.ok((await entry.get())?.retired, "the code says why it stopped working");
  assert.equal(await entry.put({ room: "z".repeat(24), sealed: SEALED }), false, "another room can't take it");
});

test("a private room refuses a stranger's header credentials and admits a member's", opts, async () => {
  const { room } = await setup();
  const { CREDENTIAL_HEADERS } = await import("../src/credentials.js");
  const ws = (member) => new Request(`https://relay.test/rooms/${ROOM}/ws`, { headers: { Upgrade: "websocket", [CREDENTIAL_HEADERS.token]: TOKEN, [CREDENTIAL_HEADERS.name]: "Carol", [CREDENTIAL_HEADERS.member]: member } });
  const refused = await room.fetch(ws(CAROL));
  assert.equal(refused.status, 403);
  assert.equal(await refused.text(), "this is a private room: join with an invite code");
  // The creator gets past every check, to where the runtime makes the socket.
  await assert.rejects(room.fetch(ws(CREATOR)), /WebSocketPair/);
});
