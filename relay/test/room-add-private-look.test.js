// Three things a room pane needs from the relay: adding someone to a room
// by name, private rooms (each device's public key, a room key wrapped per
// device), and the character each member picked, shown in presence. The
// relay keeps what the clients seal and never opens it.

import assert from "node:assert/strict";
import { test } from "node:test";
import { namespace, opts, post } from "./harness.js";

const { Room } = await import("../src/index.js");
const { Directory } = await import("../src/directory.js");
const { FEATURES, ProtocolError, nameSkeleton, parseClientFrame, sha256 } = await import("../src/protocol.js");

const HOUSE = "f".repeat(24);
const TOKEN = "t".repeat(43);
const START = 1_800_000_000_000;
const RID = "design00001";
const SECRET = "pricing0001";
const META = "sealed-name-of-the-room";
const KID = { asha: "kidasha000000000", ben: "kidben0000000000", ben2: "kidbenlaptop0000", cara: "kidcara000000000" };
const BOX = (who) => `box-for-${who}`;

async function setup() {
  const env = {};
  env.DIRECTORY = namespace(Directory, env);
  env.ROOMS = namespace(Room, env);
  const room = env.ROOMS.getByName(HOUSE);
  await room.init(await sha256(TOKEN), await sha256("c".repeat(43)), "public");
  const sockets = [];
  room.ctx.getWebSockets = () => sockets;
  // A connection, as fetch() leaves one, for a member the relay knows: the
  // member row is what connecting would have written.
  const join = (name, { secretHash = `hash-${name.toLowerCase()}`, display = name } = {}) => {
    room.sql.exec(`INSERT OR IGNORE INTO members (name, secret_hash, display) VALUES (?, ?, ?)`, nameSkeleton(name), secretHash, display);
    const ws = {
      attachment: { name, login: null, githubId: null, room: HOUSE, counted: false, connectedAt: START, activeAt: 0, secretHash, tokenHash: "t", rooms: true },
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
    };
    sockets.push(ws);
    return ws;
  };
  const say = (ws, frame) => room.webSocketMessage(ws, JSON.stringify(frame));
  const room0 = (ws, rid) => ws.last("rooms")?.rooms.find((r) => r.id === rid);
  return { room, sockets, join, say, room0 };
}

// ---- Adding someone to a room by name ----

test("someone in a room adds another member by name; they follow it as if they had joined", opts, async () => {
  const { join, say, room0 } = await setup();
  const asha = join("Asha");
  const ben = join("Ben");
  await say(asha, { type: "room_create", rid: RID, meta: META });
  await say(asha, { type: "send", id: "m1", payload: "before Ben", room: RID });
  await say(asha, { type: "room_add", room: RID, name: "ben" });
  assert.equal(asha.last("notice").text, "Added Ben to the room.", "named as Ben types it, not as Asha did");
  assert.deepEqual(room0(asha, RID).members, ["Asha", "Ben"]);
  assert.equal(room0(ben, RID).joined, true, "Ben's own list says he is in it");
  await say(ben, { type: "sync", since: 0, room: RID });
  assert.equal(ben.last("msg").payload, "before Ben", "and its history is his to read");
  await say(asha, { type: "room_add", room: RID, name: "Ben" });
  assert.equal(asha.last("notice").text, "Ben is already in the room.");
});

test("adding is refused to someone outside the room, for a stranger, and in a room that isn't there", opts, async () => {
  const { room, join, say } = await setup();
  const asha = join("Asha");
  const ben = join("Ben");
  join("Cara");
  await say(asha, { type: "room_create", rid: RID, meta: META });
  await say(ben, { type: "room_add", room: RID, name: "Cara" });
  assert.equal(ben.last("error").error, "only someone in that room can add people to it; join it first");
  await say(asha, { type: "room_add", room: RID, name: "Priya" });
  assert.equal(asha.last("error").error, "nobody called Priya is in this coffeehouse; send them an invite");
  await say(asha, { type: "room_add", room: "nosuchroom", name: "Ben" });
  assert.equal(asha.last("error").error, "no such room in this coffeehouse");
  assert.deepEqual(room.sql.exec(`SELECT name FROM room_members WHERE rid = ?`, RID).toArray().map((r) => r.name), ["asha"]);
});

test("a member's name is kept as they type it when they connect", opts, async () => {
  const { room } = await setup();
  const secret = "m".repeat(43);
  const res = await room.fetch(
    new Request(`https://relay.test/rooms/${HOUSE}/ws`, {
      headers: { Upgrade: "websocket", "X-Coffeehouse-Token": TOKEN, "X-Coffeehouse-Name": "Priya", "X-Coffeehouse-Member-Secret": secret },
    }),
  ).catch((err) => err);
  // The stand-in runtime has no WebSocketPair; the member row is written
  // before the socket is made.
  void res;
  assert.equal(room.memberRow(nameSkeleton("Priya"))?.display, "Priya");
});

// ---- Private rooms ----

// Asha's, Ben's and Cara's devices publish their keys, as their plugins do
// on connecting to a relay that lists "private".
async function withKeys() {
  const s = await setup();
  const asha = s.join("Asha");
  const ben = s.join("Ben");
  const cara = s.join("Cara");
  await s.say(asha, { type: "key", kid: KID.asha, pub: "sealedPubAsha" });
  await s.say(ben, { type: "key", kid: KID.ben, pub: "sealedPubBen" });
  return { ...s, asha, ben, cara };
}

test("a private room starts with its key wrapped for its starter's device, and only members see it", opts, async () => {
  const { asha, ben, say, room0 } = await withKeys();
  assert.equal(asha.sent.filter((f) => f.type === "notice" || f.type === "error").length, 0, "publishing a key is answered with nothing");
  await say(asha, { type: "room_create", rid: SECRET, meta: META, visibility: "private", keys: [{ kid: KID.asha, box: BOX("asha") }] });
  assert.equal(asha.last("notice").text, "Room started.");
  assert.equal(room0(asha, SECRET).visibility, "private");
  assert.equal(room0(asha, SECRET).key, BOX("asha"), "Asha's device gets the key wrapped for it");
  assert.equal(room0(ben, SECRET), undefined, "Ben isn't told the room exists");
  await say(ben, { type: "room_join", room: SECRET });
  assert.equal(ben.last("error").error, "that room is private: someone in it has to add you");
});

test("a private room is refused without a key for this device", opts, async () => {
  const { room, asha, cara, say } = await withKeys();
  await say(cara, { type: "room_create", rid: SECRET, meta: META, visibility: "private", keys: [{ kid: KID.cara, box: BOX("cara") }] });
  assert.equal(cara.last("error").error, "this device has no key for private rooms yet; update Coffeehouse and reconnect");
  await say(asha, { type: "room_create", rid: SECRET, meta: META, visibility: "private", keys: [{ kid: KID.ben, box: BOX("ben") }] });
  assert.equal(asha.last("error").error, "a private room's key must be wrapped for this device");
  assert.equal(room.sql.exec(`SELECT COUNT(*) AS n FROM rooms`).one().n, 0, "and nothing was stored");
  assert.equal(room.sql.exec(`SELECT COUNT(*) AS n FROM room_keys`).one().n, 0);
});

test("a member's public keys are given to anyone who asks, sealed as published", opts, async () => {
  const { asha, say } = await withKeys();
  await say(asha, { type: "keys", name: "BEN" });
  assert.deepEqual(asha.last("keys"), { type: "keys", name: "BEN", keys: [{ kid: KID.ben, pub: "sealedPubBen" }], member: true });
  await say(asha, { type: "keys", name: "Cara" });
  assert.deepEqual([asha.last("keys").keys, asha.last("keys").member], [[], true], "Cara is a member who has published none");
  await say(asha, { type: "keys", name: "Nobody" });
  assert.deepEqual([asha.last("keys").keys, asha.last("keys").member], [[], false]);
});

test("adding to a private room hands over its key, only to that member's devices", opts, async () => {
  const { room, asha, ben, cara, say, room0 } = await withKeys();
  await say(asha, { type: "room_create", rid: SECRET, meta: META, visibility: "private", keys: [{ kid: KID.asha, box: BOX("asha") }] });

  await say(asha, { type: "room_add", room: SECRET, name: "Ben" });
  assert.equal(asha.last("error").error, "adding someone to a private room needs its key, wrapped for them; update Coffeehouse");
  await say(asha, { type: "room_add", room: SECRET, name: "Cara", keys: [{ kid: KID.cara, box: BOX("cara") }] });
  assert.equal(asha.last("error").error, "Cara can't hold a private room's key yet: they need to update Coffeehouse, then be added again");
  // A box under Asha's own key id, sent as if for Ben, is dropped: it is no
  // device of Ben's.
  await say(asha, { type: "room_add", room: SECRET, name: "Ben", keys: [{ kid: KID.asha, box: "aBoxBenCantOpen" }] });
  assert.match(asha.last("error").error, /^Ben can't hold/);
  assert.equal(room0(asha, SECRET).key, BOX("asha"), "Asha's own box is untouched");

  await say(asha, { type: "room_add", room: SECRET, name: "Ben", keys: [{ kid: KID.ben, box: BOX("ben") }] });
  assert.equal(asha.last("notice").text, "Added Ben to the room.");
  assert.equal(room0(ben, SECRET).key, BOX("ben"));
  assert.deepEqual(room0(ben, SECRET).members, ["Asha", "Ben"]);
  assert.equal(room0(cara, SECRET), undefined);
  assert.equal(room.sql.exec(`SELECT added_by FROM room_keys WHERE kid = ?`, KID.ben).one().added_by, "asha");
});

test("Ben's second laptop gets the key when someone adds him again", opts, async () => {
  const { join, asha, say, room0 } = await withKeys();
  await say(asha, { type: "room_create", rid: SECRET, meta: META, visibility: "private", keys: [{ kid: KID.asha, box: BOX("asha") }] });
  await say(asha, { type: "room_add", room: SECRET, name: "Ben", keys: [{ kid: KID.ben, box: BOX("ben") }] });
  // His laptop: another member secret under the same name, its own key.
  const laptop = join("Ben", { secretHash: "hash-ben-laptop" });
  await say(laptop, { type: "key", kid: KID.ben2, pub: "sealedPubBenLaptop" });
  await say(laptop, { type: "rooms" });
  assert.equal(room0(laptop, SECRET).joined, true);
  assert.equal(room0(laptop, SECRET).key, undefined, "in the room, but no key on this laptop yet");
  await say(asha, { type: "keys", name: "Ben" });
  assert.deepEqual(asha.last("keys").keys.map((k) => k.kid).sort(), [KID.ben, KID.ben2].sort());
  await say(asha, { type: "room_add", room: SECRET, name: "Ben", keys: [{ kid: KID.ben2, box: BOX("ben2") }] });
  assert.equal(asha.last("notice").text, "Ben is already in the room; their devices have its key now.");
  assert.equal(room0(laptop, SECRET).key, BOX("ben2"));
});

test("leaving a private room drops the keys wrapped for that member", opts, async () => {
  const { room, asha, ben, say, room0 } = await withKeys();
  await say(asha, { type: "room_create", rid: SECRET, meta: META, visibility: "private", keys: [{ kid: KID.asha, box: BOX("asha") }] });
  await say(asha, { type: "room_add", room: SECRET, name: "Ben", keys: [{ kid: KID.ben, box: BOX("ben") }] });
  await say(ben, { type: "room_leave", room: SECRET });
  assert.equal(room0(ben, SECRET), undefined, "gone from his list");
  assert.equal(room.sql.exec(`SELECT COUNT(*) AS n FROM room_keys WHERE kid = ?`, KID.ben).one().n, 0);
  assert.equal(room.sql.exec(`SELECT COUNT(*) AS n FROM room_keys WHERE kid = ?`, KID.asha).one().n, 1, "Asha's stays");
});

test("leaving the coffeehouse takes a device's key, and a freed name every key under it", opts, async () => {
  const { room, say } = await setup();
  const secret = "s".repeat(43);
  const hash = await sha256(secret);
  room.sql.exec(`INSERT INTO members (name, secret_hash) VALUES (?, ?)`, nameSkeleton("Dev"), hash);
  const dev = { attachment: { name: "Dev", secretHash: hash, rooms: true }, sent: [], deserializeAttachment() { return this.attachment; }, serializeAttachment() {}, send(w) { this.sent.push(JSON.parse(w)); }, close() {} };
  await say(dev, { type: "key", kid: "kiddev0000000000", pub: "sealedPubDev" });
  assert.equal(room.sql.exec(`SELECT COUNT(*) AS n FROM member_keys`).one().n, 1);
  const res = await room.fetch(post(`/rooms/${HOUSE}/leave`, { token: TOKEN, name: "Dev", member: secret }));
  assert.deepEqual(await res.json(), { freed: true });
  assert.equal(room.sql.exec(`SELECT COUNT(*) AS n FROM member_keys`).one().n, 0);
});

// ---- Characters ----

test("a member's sealed look is kept and shown in presence; the same look again tells nobody", opts, async () => {
  const { room, join, say } = await setup();
  const asha = join("Asha");
  const ben = join("Ben");
  room.broadcastPresence();
  assert.equal(ben.last("presence").looks, undefined, "no looks: the frame is what it always was");
  await say(asha, { type: "look", look: "sealedBun" });
  assert.deepEqual(ben.last("presence").looks, { Asha: "sealedBun" });
  assert.equal(asha.sent.filter((f) => f.type === "notice" || f.type === "error").length, 0, "answered with nothing");
  const count = ben.sent.length;
  await say(asha, { type: "look", look: "sealedBun" });
  assert.equal(ben.sent.length, count, "nothing new to tell");
  await say(asha, { type: "look", look: null });
  assert.equal(ben.last("presence").looks, undefined, "cleared");
  assert.equal(room.memberRow("asha").look, null);
});

test("a look is shown only for members online now", opts, async () => {
  const { room, sockets, join, say } = await setup();
  const asha = join("Asha");
  const ben = join("Ben");
  await say(asha, { type: "look", look: "sealedBun" });
  sockets.splice(sockets.indexOf(asha), 1);
  room.broadcastPresence();
  assert.equal(ben.last("presence").looks, undefined);
  assert.equal(room.memberRow("asha").look, "sealedBun", "kept for when she is back");
});

// ---- What the relay says it takes, and the frames ----

test("the rooms frame lists what this relay takes", opts, async () => {
  const { join, say } = await setup();
  const asha = join("Asha");
  await say(asha, { type: "rooms" });
  assert.deepEqual(asha.last("rooms").features, ["add", "private", "look", "events", "board"]);
  assert.deepEqual(FEATURES, ["add", "private", "look", "events", "board"]);
});

test("the new frames are checked", () => {
  const parse = (f) => parseClientFrame(JSON.stringify(f));
  assert.deepEqual(parse({ type: "room_add", room: RID, name: " Ben " }), { type: "room_add", room: RID, name: "Ben" });
  assert.deepEqual(parse({ type: "room_add", room: RID, name: "Ben", keys: [{ kid: KID.ben, box: "abc" }] }), { type: "room_add", room: RID, name: "Ben", keys: [{ kid: KID.ben, box: "abc" }] });
  assert.deepEqual(parse({ type: "key", kid: KID.ben, pub: "abc_-" }), { type: "key", kid: KID.ben, pub: "abc_-" });
  assert.deepEqual(parse({ type: "keys", name: "Ben" }), { type: "keys", name: "Ben" });
  assert.deepEqual(parse({ type: "look", look: null }), { type: "look", look: null });
  assert.deepEqual(parse({ type: "room_create", rid: RID, meta: "m", visibility: "private", keys: [{ kid: KID.asha, box: "b" }] }).keys, [{ kid: KID.asha, box: "b" }]);
  assert.equal(parse({ type: "room_create", rid: RID, meta: "m", keys: [{ kid: KID.asha, box: "b" }] }).keys, undefined, "a public room keeps no key");
  for (const bad of [
    { type: "room_add", room: "main", name: "Ben" },
    { type: "room_add", room: RID, name: "Бен" },
    { type: "room_add", room: RID, name: "Ben", keys: [] },
    { type: "room_add", room: RID, name: "Ben", keys: [{ kid: KID.ben, box: "a" }, { kid: KID.ben, box: "b" }] },
    { type: "room_add", room: RID, name: "Ben", keys: [{ kid: "short", box: "a" }] },
    { type: "room_add", room: RID, name: "Ben", keys: [{ kid: KID.ben, box: "x".repeat(257) }] },
    { type: "key", kid: KID.ben, pub: "not base64url!" },
    { type: "key", kid: KID.ben, pub: "x".repeat(513) },
    { type: "look", look: "" },
    { type: "look", look: 7 },
    { type: "room_create", rid: RID, meta: "m", visibility: "private" },
  ]) {
    assert.throws(() => parse(bad), ProtocolError, JSON.stringify(bad));
  }
});
