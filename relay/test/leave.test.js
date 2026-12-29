// POST /rooms/:room/leave: the leaver's name goes back to the room.

import assert from "node:assert/strict";
import { test } from "node:test";
import { namespace, opts, post } from "./harness.js";

const { Room } = await import("../src/index.js");
const { Directory } = await import("../src/directory.js");
const { nameSkeleton, sha256 } = await import("../src/protocol.js");
const ALICE_KEY = nameSkeleton("Alice");

const ROOM = "e".repeat(24);
const TOKEN = "t".repeat(43);
const ALICE = "a".repeat(43);
const BOB = "b".repeat(43);
const START = 1_800_000_000_000;

async function setup() {
  const env = {};
  env.DIRECTORY = namespace(Directory, env);
  env.ROOMS = namespace(Room, env);
  const room = env.ROOMS.getByName(ROOM);
  await room.init(await sha256(TOKEN), await sha256(ALICE), "public");
  room.sql.exec(`INSERT INTO members (name, secret_hash) VALUES (?, ?)`, ALICE_KEY, await sha256(ALICE));
  room.sql.exec(`INSERT INTO reads (name, seq) VALUES (?, ?)`, "Alice", 3);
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
  };
}

const leave = (room, body) => room.fetch(post(`/rooms/${ROOM}/leave`, { token: TOKEN, name: "Alice", member: ALICE, ...body }));
const holder = (room, name) => room.sql.exec(`SELECT secret_hash FROM members WHERE name = ?`, name).toArray()[0]?.secret_hash ?? null;

test("leaving frees the name, its read mark, and closes the leaver's connections", opts, async () => {
  const { room } = await setup();
  const mine = socket("Alice", await sha256(ALICE));
  const theirs = socket("Bob", await sha256(BOB));
  room.ctx.acceptWebSocket(mine);
  room.ctx.acceptWebSocket(theirs);
  const res = await leave(room);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { freed: true });
  assert.equal(holder(room, ALICE_KEY), null, "anyone can take the name now");
  assert.equal(room.sql.exec(`SELECT 1 FROM reads WHERE name = 'Alice'`).toArray().length, 0);
  assert.equal(mine.closed?.code, 1000, "a live connection would claim the name back");
  assert.equal(theirs.closed, null, "nobody else is disconnected");
});

test("leaving also forgets which installs the name connected from; everyone else's stay", opts, async () => {
  const { room } = await setup();
  room.sql.exec(`INSERT INTO member_installs (name, tag, seen_at) VALUES (?, 'A', 1), ('bob', 'B', 1)`, ALICE_KEY);
  const res = await leave(room);
  assert.equal(res.status, 200);
  assert.deepEqual(room.sql.exec(`SELECT name FROM member_installs ORDER BY name`).toArray().map((r) => r.name), ["bob"]);
});

test("the creator stays the creator after leaving, so coming back with the same secret keeps it", opts, async () => {
  const { room } = await setup();
  await leave(room);
  assert.equal(room.isCreator(await sha256(ALICE)), true);
});

test("only the name's holder can give it up", opts, async () => {
  const { room } = await setup();
  const res = await leave(room, { member: BOB });
  assert.equal(res.status, 409);
  assert.equal(holder(room, ALICE_KEY), await sha256(ALICE));
});

test("a lookalike of the name counts as the name", opts, async () => {
  const { room } = await setup();
  assert.deepEqual(await (await leave(room, { name: "ALICE" })).json(), { freed: true });
  assert.equal(holder(room, ALICE_KEY), null);
});

test("the wrong room token is refused", opts, async () => {
  const { room } = await setup();
  assert.equal((await leave(room, { token: "w".repeat(43) })).status, 403);
  assert.equal(holder(room, ALICE_KEY), await sha256(ALICE));
});

test("leaving a name nobody holds is fine and frees nothing", opts, async () => {
  const { room } = await setup();
  assert.deepEqual(await (await leave(room, { name: "Nobody", member: BOB })).json(), { freed: false });
});

test("a signed-in name stays with its account while another of its devices is in the room", opts, async () => {
  const { room } = await setup();
  room.sql.exec(`UPDATE members SET github_id = 7, login = 'alice' WHERE name = ?`, ALICE_KEY);
  room.sql.exec(`INSERT INTO devices (secret_hash, github_id, checked_at) VALUES (?, 7, ?)`, await sha256(ALICE), START);
  room.sql.exec(`INSERT INTO devices (secret_hash, github_id, checked_at) VALUES (?, 7, ?)`, await sha256(BOB), START);
  assert.deepEqual(await (await leave(room)).json(), { freed: false });
  assert.notEqual(holder(room, ALICE_KEY), null);
  assert.deepEqual(await (await leave(room, { member: BOB })).json(), { freed: true }, "the account's last device frees it");
  assert.equal(holder(room, ALICE_KEY), null);
});
