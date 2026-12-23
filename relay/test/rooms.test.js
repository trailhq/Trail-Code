// Rooms inside a coffeehouse: starting one, finding and following it,
// messages that reach only its followers, and a client from before rooms
// seeing exactly what it always saw.

import assert from "node:assert/strict";
import { test } from "node:test";
import { namespace, opts } from "./harness.js";

const { Room } = await import("../src/index.js");
const { Directory } = await import("../src/directory.js");
const { MAX_INNER_ROOMS, MAX_ROOMS_PER_SEAT_PER_DAY, ProtocolError, parseClientFrame, sha256 } = await import("../src/protocol.js");

const HOUSE = "b".repeat(24);
const TOKEN = "t".repeat(43);
const START = 1_800_000_000_000;
const RID = "pricing0001";
const META = "sealed-name-of-the-room";

async function setup() {
  const env = {};
  env.DIRECTORY = namespace(Directory, env);
  env.ROOMS = namespace(Room, env);
  const room = env.ROOMS.getByName(HOUSE);
  await room.init(await sha256(TOKEN), await sha256("c".repeat(43)), "public");
  const sockets = [];
  room.ctx.getWebSockets = () => sockets;
  // A connection, as fetch() leaves one: `rooms` only when it asked for them.
  const join = (name, { rooms = true, secretHash = "h" } = {}) => {
    const ws = {
      attachment: { name, login: null, githubId: null, room: HOUSE, counted: false, connectedAt: START, activeAt: 0, secretHash, tokenHash: "t", ...(rooms && { rooms: true }) },
      sent: [],
      serializeAttachment(v) {
        this.attachment = structuredClone(v);
      },
      deserializeAttachment() {
        return this.attachment;
      },
      send(wire) {
        this.sent.push(JSON.parse(wire));
      },
      close() {},
      last(type) {
        return this.sent.filter((f) => f.type === type).at(-1);
      },
      of(type) {
        return this.sent.filter((f) => f.type === type);
      },
    };
    sockets.push(ws);
    return ws;
  };
  const say = (ws, frame) => room.webSocketMessage(ws, JSON.stringify(frame));
  return { room, join, say };
}

test("a member starts a room, and everyone who asked for rooms learns of it", opts, async () => {
  const { join, say } = await setup();
  const asha = join("Asha");
  const ben = join("Ben");
  await say(asha, { type: "room_create", rid: RID, meta: META });
  assert.equal(asha.last("notice").text, "Room started.");
  assert.deepEqual(asha.last("rooms").rooms, [
    { id: RID, meta: META, visibility: "public", joined: true, members: ["Asha"], lastSeq: 0, lastTs: 0, epoch: 0, createdBy: "Asha" },
  ]);
  assert.equal(ben.last("rooms").rooms[0].joined, false, "Ben sees the room, and that he doesn't follow it yet");
});

test("following a room needs no invite, and brings its history", opts, async () => {
  const { join, say } = await setup();
  const asha = join("Asha");
  const ben = join("Ben");
  await say(asha, { type: "room_create", rid: RID, meta: META });
  await say(asha, { type: "send", id: "m1", payload: "one", room: RID });
  await say(asha, { type: "send", id: "m2", payload: "two", room: RID });
  assert.equal(ben.of("msg").length, 0, "nothing from a room he doesn't follow");

  await say(ben, { type: "sync", since: 0, room: RID });
  assert.equal(ben.last("error").error, "join that room first");

  await say(ben, { type: "room_join", room: RID });
  assert.equal(ben.last("notice").text, "Joined the room.");
  assert.deepEqual(ben.last("rooms").rooms[0].members, ["Asha", "Ben"]);
  assert.equal(ben.last("rooms").rooms[0].lastSeq, 2);
  await say(ben, { type: "sync", since: 0, room: RID });
  assert.deepEqual(
    ben.of("msg").map((m) => [m.room, m.seq, m.from, m.payload]),
    [
      [RID, 1, "Asha", "one"],
      [RID, 2, "Asha", "two"],
    ],
  );

  await say(ben, { type: "send", id: "m3", payload: "three", room: RID });
  assert.deepEqual([asha.last("msg").room, asha.last("msg").seq, asha.last("msg").from], [RID, 3, "Ben"]);
});

test("a room's messages count on their own, apart from the main room's", opts, async () => {
  const { join, say } = await setup();
  const asha = join("Asha");
  await say(asha, { type: "send", id: "main1", payload: "in main" });
  await say(asha, { type: "room_create", rid: RID, meta: META });
  await say(asha, { type: "send", id: "room1", payload: "in the room", room: RID });
  await say(asha, { type: "send", id: "main2", payload: "in main again" });
  assert.deepEqual(
    asha.of("msg").map((m) => [m.room ?? "main", m.seq]),
    [
      ["main", 1],
      [RID, 1],
      ["main", 2],
    ],
  );
  // The same id sent again is the stored message, not a second one.
  await say(asha, { type: "send", id: "room1", payload: "in the room", room: RID });
  assert.deepEqual([asha.last("msg").room, asha.last("msg").seq], [RID, 1]);
});

test("read marks are kept per room and reach only its followers", opts, async () => {
  const { join, say } = await setup();
  const asha = join("Asha");
  const ben = join("Ben");
  const cara = join("Cara");
  await say(asha, { type: "room_create", rid: RID, meta: META });
  await say(ben, { type: "room_join", room: RID });
  await say(asha, { type: "send", id: "m1", payload: "one", room: RID });
  await say(ben, { type: "read", seq: 9, room: RID });
  assert.deepEqual(asha.last("read"), { type: "read", room: RID, name: "Ben", seq: 1 }, "never past the room's last message");
  assert.equal(cara.of("read").length, 0);
  assert.equal(cara.of("msg").length, 0);
});

test("leaving a room stops its messages", opts, async () => {
  const { join, say } = await setup();
  const asha = join("Asha");
  const ben = join("Ben");
  await say(asha, { type: "room_create", rid: RID, meta: META });
  await say(ben, { type: "room_join", room: RID });
  await say(ben, { type: "room_leave", room: RID });
  assert.equal(ben.last("notice").text, "Left the room.");
  assert.equal(ben.last("rooms").rooms[0].joined, false);
  await say(asha, { type: "send", id: "m1", payload: "one", room: RID });
  assert.equal(ben.of("msg").length, 0);
  await say(ben, { type: "send", id: "m2", payload: "two", room: RID });
  assert.equal(ben.last("error").error, "join that room first");
});

test("what the relay refuses", opts, async () => {
  const { room, join, say } = await setup();
  const asha = join("Asha");
  // A plugin from before private rooms' keys asking for a private room.
  await say(asha, { type: "room_create", rid: RID, meta: META, visibility: "private" });
  assert.equal(asha.last("error").error, "a private room needs its key, wrapped for you; update Coffeehouse");
  await say(asha, { type: "room_join", room: "nosuchroom" });
  assert.equal(asha.last("error").error, "no such room in this coffeehouse");
  await say(asha, { type: "room_create", rid: RID, meta: META });
  await say(asha, { type: "room_create", rid: RID, meta: META });
  assert.equal(asha.last("error").error, "that room id is taken; make a new one");

  // One member starts only so many rooms a day.
  for (let i = 1; i < MAX_ROOMS_PER_SEAT_PER_DAY; i++) await say(asha, { type: "room_create", rid: `daily000${i}`, meta: META });
  await say(asha, { type: "room_create", rid: "daily0009", meta: META });
  assert.match(asha.last("error").error, /started 5 rooms in the last day/);

  // And a coffeehouse holds only so many.
  for (let i = 0; i < MAX_INNER_ROOMS; i++) {
    room.sql.exec(`INSERT OR IGNORE INTO rooms (rid, meta, visibility, created_by, created_by_name, created_at) VALUES (?, 'm', 'public', 'other', 'Other', 1)`, `filler${String(i).padStart(4, "0")}`);
  }
  const ben = join("Ben");
  await say(ben, { type: "room_create", rid: "onetoomany", meta: META });
  assert.match(ben.last("error").error, /this coffeehouse has 50 rooms/);
});

test("the frames are checked", () => {
  assert.deepEqual(parseClientFrame(JSON.stringify({ type: "send", id: "a", payload: "p" })), { type: "send", id: "a", payload: "p" });
  assert.deepEqual(parseClientFrame(JSON.stringify({ type: "send", id: "a", payload: "p", room: RID })), { type: "send", id: "a", payload: "p", room: RID });
  assert.deepEqual(parseClientFrame(JSON.stringify({ type: "sync", since: 0 })), { type: "sync", since: 0 });
  assert.deepEqual(parseClientFrame(JSON.stringify({ type: "read", seq: 3, room: RID })), { type: "read", seq: 3, room: RID });
  assert.deepEqual(parseClientFrame(JSON.stringify({ type: "room_create", rid: RID, meta: "m" })), { type: "room_create", rid: RID, meta: "m", visibility: "public" });
  assert.throws(() => parseClientFrame(JSON.stringify({ type: "send", id: "a", payload: "p", room: "Bad Room" })), ProtocolError);
  assert.throws(() => parseClientFrame(JSON.stringify({ type: "room_create", rid: RID, meta: "" })), ProtocolError);
  assert.throws(() => parseClientFrame(JSON.stringify({ type: "room_join", room: 7 })), ProtocolError);
});

// Principle 6: older clients keep working. The same things are done by a
// client from before rooms in two coffeehouses: one where nothing else
// happens, and one where other members start rooms, follow them and talk in
// them all the while. Every frame it is sent must be the same, byte for byte.
test("a client from before rooms is sent exactly what it always was", opts, async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: START });
  const run = async (withRooms) => {
    const { room, join, say } = await setup();
    const old = join("Olive", { rooms: false });
    const wire = [];
    old.send = (raw) => wire.push(raw);
    const asha = join("Asha");
    const ben = join("Ben");
    const busy = async (step) => {
      if (!withRooms) return;
      if (step === 0) {
        await say(asha, { type: "room_create", rid: RID, meta: META });
        await say(ben, { type: "room_join", room: RID });
      }
      await say(asha, { type: "send", id: `room-${step}`, payload: `in the room ${step}`, room: RID });
      await say(ben, { type: "read", seq: step + 1, room: RID });
      await say(ben, { type: "sync", since: 0, room: RID });
    };
    room.broadcastPresence();
    await busy(0);
    await say(old, { type: "sync", since: 0 });
    await say(old, { type: "send", id: "old-1", payload: "from the old client" });
    await busy(1);
    await say(asha, { type: "send", id: "main-1", payload: "to everyone" });
    await say(old, { type: "read", seq: 2 });
    await say(asha, { type: "read", seq: 2 });
    await busy(2);
    await say(old, { type: "active" });
    await say(old, { type: "sync", since: 0 });
    if (withRooms) await say(ben, { type: "room_leave", room: RID });
    await say(old, { type: "invites" });
    return wire;
  };
  const before = await run(false);
  const after = await run(true);
  assert.ok(before.length >= 8, "the old client was sent messages, reads and presence");
  assert.deepEqual(after, before);
  assert.ok(!after.some((raw) => /"rooms"|"room":/.test(raw)), "and nothing about rooms");
});

test("a client from before rooms that names a room is told to update, and nothing is stored", opts, async () => {
  const { room, join, say } = await setup();
  const asha = join("Asha");
  await say(asha, { type: "room_create", rid: RID, meta: META });
  const old = join("Olive", { rooms: false });
  await say(old, { type: "room_join", room: RID });
  assert.match(old.last("error").error, /didn't ask for rooms/);
  await say(old, { type: "send", id: "x", payload: "p", room: RID });
  assert.match(old.last("error").error, /didn't ask for rooms/);
  assert.equal(room.sql.exec(`SELECT COUNT(*) AS n FROM room_messages`).one().n, 0);
  assert.equal(room.sql.exec(`SELECT COUNT(*) AS n FROM messages`).one().n, 0, "and it didn't land in the main room either");
});

test("a member removed from the coffeehouse is out of its rooms", opts, async () => {
  const { room, join, say } = await setup();
  const asha = join("Asha");
  const ben = join("Ben");
  await say(asha, { type: "room_create", rid: RID, meta: META });
  await say(ben, { type: "room_join", room: RID });
  room.sql.exec(`DELETE FROM room_members WHERE name = 'ben'`);
  room.broadcastRooms();
  assert.deepEqual(asha.last("rooms").rooms[0].members, ["Asha"]);
});

test("a member can ask for the rooms list again; a connection that didn't ask for rooms can't", opts, async () => {
  const { join, say } = await setup();
  const asha = join("Asha");
  const ben = join("Ben");
  const old = join("Old", { rooms: false });
  await say(asha, { type: "room_create", rid: RID, meta: META });
  const before = ben.of("rooms").length;
  await say(ben, { type: "rooms" });
  assert.equal(ben.of("rooms").length, before + 1);
  assert.deepEqual(ben.last("rooms").rooms.map((r) => [r.id, r.joined]), [[RID, false]]);
  await say(old, { type: "rooms" });
  assert.equal(old.of("rooms").length, 0);
  assert.match(old.last("error").error, /didn't ask for rooms/);
});

test("a room's starter, or the coffeehouse's creator, archives it: gone from lists and closed, its name kept taken", opts, async () => {
  const { join, say } = await setup();
  const asha = join("Asha");
  const ben = join("Ben");
  const owner = join("Cleo", { secretHash: await sha256("c".repeat(43)) });
  await say(asha, { type: "room_create", rid: RID, meta: META });
  await say(ben, { type: "room_join", room: RID });
  // Someone who neither started it nor made the coffeehouse can't.
  await say(ben, { type: "room_archive", room: RID });
  assert.match(ben.last("error").error, /only whoever started that room/);
  assert.equal(ben.last("rooms").rooms.length, 1);
  // Whoever started it can.
  await say(asha, { type: "room_archive", room: RID });
  assert.equal(asha.last("notice").text, "Room archived.");
  for (const ws of [asha, ben, owner]) {
    assert.deepEqual(ws.last("rooms").rooms, [], "gone from every list");
    assert.deepEqual(ws.last("rooms").archived, [{ id: RID, meta: META }], "its sealed name stays, so the name stays taken");
  }
  await say(ben, { type: "send", id: "late", payload: "x", room: RID });
  assert.equal(ben.last("error").error, "no such room in this coffeehouse");
  // The coffeehouse's creator can archive a room someone else started.
  await say(ben, { type: "room_create", rid: "design00001", meta: META });
  await say(owner, { type: "room_archive", room: "design00001" });
  assert.equal(owner.last("notice").text, "Room archived.");
  assert.equal(owner.last("rooms").archived.length, 2);
});

test("a room's sealed meta is capped for a short name, not kilobytes", opts, async () => {
  const { MAX_ROOM_META_CHARS } = await import("../src/protocol.js");
  assert.equal(MAX_ROOM_META_CHARS, 1024);
  assert.throws(() => parseClientFrame(JSON.stringify({ type: "room_create", rid: RID, meta: "x".repeat(1025) })), ProtocolError);
  assert.equal(parseClientFrame(JSON.stringify({ type: "room_archive", room: RID })).type, "room_archive");
});
