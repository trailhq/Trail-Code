// Three things the room pane needs from the relay, on this machine's side:
// adding someone to a room by name, private rooms (this device's key pair,
// a room key wrapped per device), and the character each person picked.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { badgeOf, plainLook } from "../src/badge.mjs";
import { decrypt, encrypt, isKeyPair, keyId, newKey, newKeyPair, unwrapKey, wrapKey } from "../src/crypto.mjs";
import { RelayConnection, lookContext, memberKeyContext, roomContext, roomKeyInfo, roomMetaContext } from "../src/relay-client.mjs";
import { roomsSentence } from "../src/rooms-line.mjs";
import { Store, leftMembership, membershipElsewhere, rememberLeft } from "../src/store.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const tmpHome = () => fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-rapl-test-"));
const HOUSE = "r1";
const SECRET = "0123456789abcdef";
const OPEN = "fedcba9876543210";
const ALL = ["add", "private", "look"];
const BUN = { style: "bun", hair: 2, skin: 1 };

// A coffeehouse this folder is in, and a connection to a stand-in relay
// that records what it is sent and answers actions as told.
function setup({ features = ALL, home = tmpHome(), dir = "/projects/demo", member = "m".repeat(43) } = {}) {
  const store = new Store(home, dir);
  const room = { relayUrl: "http://relay.test", room: HOUSE, token: "t", key: newKey(), name: "Me", member };
  store.saveRoom(room);
  const conn = new RelayConnection({ store, room });
  const sent = [];
  conn.ws = { readyState: 1, send: (wire) => sent.push(JSON.parse(wire)) };
  const of = (type) => sent.filter((f) => f.type === type);
  const rooms = async (list = [], more = {}) => conn.handle(JSON.stringify({ type: "rooms", rooms: list, ...(features && { features }), ...more }));
  const meta = (rid, name) => encrypt(room.key, { v: 1, name }, roomMetaContext(HOUSE, rid));
  // Waits until a frame of this type has gone out (sealing takes a few ticks).
  const sentOne = async (type) => {
    for (let i = 0; i < 200 && !of(type).length; i++) await new Promise((r) => setTimeout(r, 5));
    assert.ok(of(type).length, `a ${type} frame went out`);
  };
  // The relay's notice for the action of this type, once it has gone out.
  const answer = async (text, type) => {
    await sentOne(type);
    await conn.handle(JSON.stringify({ type: "notice", text }));
  };
  return { home, store, room, conn, sent, of, rooms, meta, answer, sentOne };
}

// What a teammate's plugin publishes for one of their devices.
const sealedPub = (room, name, kp, kid = keyId(kp.pub)) => encrypt(room.key, { v: 1, name, kid, pub: kp.pub }, memberKeyContext(HOUSE, name));

// ---- Wrapping ----

test("a room key wrapped for a device opens only there, and only for that room", () => {
  const mine = newKeyPair();
  const theirs = newKeyPair();
  assert.ok(isKeyPair(mine));
  assert.ok(!isKeyPair({ pub: "x", priv: "y" }));
  const key = newKey();
  const info = roomKeyInfo(HOUSE, SECRET, 0, keyId(mine.pub));
  const box = wrapKey(key, mine.pub, info);
  assert.ok(box.length < 256, "fits what the relay takes");
  assert.equal(unwrapKey(box, mine, info), key);
  assert.throws(() => unwrapKey(box, theirs, info), "another device can't open it");
  assert.throws(() => unwrapKey(box, mine, roomKeyInfo(HOUSE, OPEN, 0, keyId(mine.pub))), "nor can it be moved to another room");
  assert.notEqual(wrapKey(key, mine.pub, info), box, "each wrap is fresh");
  assert.equal(keyId(mine.pub), keyId(mine.pub));
  assert.match(keyId(mine.pub), /^[A-Za-z0-9_-]{22}$/);
});

// ---- This device's key ----

test("on a relay that keeps private rooms, this device's key is made once, kept, and sent sealed once per connection", async () => {
  const { store, room, rooms, of } = setup();
  await rooms();
  const [frame] = of("key");
  const kp = store.room().keyPair;
  assert.ok(isKeyPair(kp), "kept in room.json beside the member secret");
  assert.equal(frame.kid, keyId(kp.pub));
  assert.deepEqual(await decrypt(room.key, frame.pub, memberKeyContext(HOUSE, "Me")), { v: 1, name: "Me", kid: frame.kid, pub: kp.pub });
  await assert.rejects(decrypt(room.key, frame.pub, memberKeyContext(HOUSE, "Alex")), "bound to my name");
  await rooms();
  assert.equal(of("key").length, 1, "once per connection");
  assert.equal(JSON.stringify(store.room().keyPair), JSON.stringify(kp), "and the same pair");
});

test("a relay from before these features is sent none of them, and says why each can't be done", async () => {
  const { conn, rooms, of, sent } = setup({ features: null });
  await rooms();
  assert.deepEqual(sent, [], "no key, no look");
  await assert.rejects(conn.createInnerRoom("pricing", { visibility: "private" }), /doesn't keep private rooms yet/);
  await assert.rejects(conn.addToInnerRoom(OPEN, "Alex"), /can't add people to rooms yet/);
  assert.equal(of("room_create").length + of("room_add").length, 0);
});

test("the same member secret in another folder, or kept from leaving, keeps its key pair", async () => {
  const home = tmpHome();
  const first = setup({ home, dir: "/projects/demo" });
  await first.rooms();
  const kp = first.store.room().keyPair;
  assert.deepEqual(membershipElsewhere(home, "http://relay.test", HOUSE)?.keyPair, kp);
  const second = setup({ home, dir: "/projects/demo-worktree" });
  await second.rooms();
  assert.deepEqual(second.store.room().keyPair, kp, "one device, one key");
  rememberLeft(home, first.store.room());
  assert.deepEqual(leftMembership(home, "http://relay.test", HOUSE, "Me")?.keyPair, kp);
  const other = setup({ home, dir: "/projects/elsewhere", member: "n".repeat(43) });
  await other.rooms();
  assert.notDeepEqual(other.store.room().keyPair, kp, "another member secret gets its own");
});

// ---- Private rooms ----

test("a private room starts with a key of its own, wrapped for this device", async () => {
  const { conn, store, of, answer, rooms, meta, sentOne } = setup();
  await rooms();
  const made = conn.createInnerRoom("pricing", { visibility: "private" });
  await answer("Room started.", "room_create");
  const rid = await made;
  const [create] = of("room_create");
  assert.equal(create.visibility, "private");
  assert.equal(create.keys.length, 1);
  const kp = store.room().keyPair;
  assert.equal(create.keys[0].kid, keyId(kp.pub));
  const key = unwrapKey(create.keys[0].box, kp, roomKeyInfo(HOUSE, rid, 0, keyId(kp.pub)));
  // The relay lists it back with the box it keeps for this device.
  await rooms([{ id: rid, meta: await meta(rid, "pricing"), visibility: "private", joined: true, members: ["Me"], lastSeq: 0, lastTs: 0, epoch: 0, key: create.keys[0].box }]);
  assert.deepEqual(
    store.rooms().list.map((r) => [r.name, r.visibility, r.keyed]),
    [["pricing", "private", true]],
  );
  // Its messages go out sealed with its key, not the coffeehouse's.
  void conn.send({ kind: "tell", body: "just us", room: rid }, 50).catch(() => {});
  await sentOne("send");
  const [send] = of("send");
  assert.equal((await decrypt(key, send.payload, roomContext(HOUSE, rid))).body, "just us");
  await assert.rejects(decrypt(conn.room.key, send.payload, roomContext(HOUSE, rid)));
});

test("a private room's messages read only with its key; one sealed with the coffeehouse key is unreadable", async () => {
  const { conn, store, rooms, meta, room } = setup();
  await rooms();
  const kp = store.room().keyPair;
  const key = newKey();
  const box = wrapKey(key, kp.pub, roomKeyInfo(HOUSE, SECRET, 0, keyId(kp.pub)));
  await rooms([{ id: SECRET, meta: await meta(SECRET, "pricing"), visibility: "private", joined: true, members: ["Me", "Alex"], lastSeq: 0, lastTs: 0, epoch: 0, key: box }]);
  const msg = async (seq, sealWith) =>
    conn.handle(JSON.stringify({ type: "msg", room: SECRET, seq, ts: 0, from: "Alex", id: `m${seq}`, payload: await encrypt(sealWith, { v: 1, kind: "tell", body: `#${seq}`, from: "Alex", id: `m${seq}` }, roomContext(HOUSE, SECRET)) }));
  await msg(1, key);
  await msg(2, room.key);
  assert.deepEqual(store.inner(SECRET).messages().map((m) => m.body), ["#1"]);
});

test("in a private room without a key on this device, nothing is read or sent", async () => {
  const { conn, store, rooms, meta } = setup();
  await rooms();
  // A box wrapped for some other device's key is the same as none.
  const box = wrapKey(newKey(), newKeyPair().pub, roomKeyInfo(HOUSE, SECRET, 0, keyId(store.room().keyPair.pub)));
  await rooms([{ id: SECRET, meta: await meta(SECRET, "pricing"), visibility: "private", joined: true, members: ["Me"], lastSeq: 0, lastTs: 0, epoch: 0, key: box }]);
  assert.equal(store.rooms().list[0].keyed, false);
  await assert.rejects(conn.send({ kind: "tell", body: "x", room: SECRET }), /no key for #pricing yet/);
  assert.match(roomsSentence({ list: store.rooms().list, here: null, news: new Map() }), /pricing \(private, no key on this device yet\)/);
});

// ---- Adding people ----

test("adding to an open room names them, nothing more", async () => {
  const { conn, of, answer, rooms, meta } = setup();
  await rooms([{ id: OPEN, meta: await meta(OPEN, "design"), visibility: "public", joined: true, members: ["Me"], lastSeq: 0, lastTs: 0, epoch: 0 }]);
  const added = conn.addToInnerRoom(OPEN, "Alex");
  await answer("Added Alex to the room.", "room_add");
  assert.equal(await added, "Added Alex to the room.");
  assert.deepEqual(of("room_add"), [{ type: "room_add", room: OPEN, name: "Alex" }]);
});

test("adding to a private room wraps its key for each of their devices, and for no one else's", async () => {
  const { conn, store, room, of, answer, rooms, meta, sentOne } = setup();
  await rooms();
  const kp = store.room().keyPair;
  const key = newKey();
  await rooms([{ id: SECRET, meta: await meta(SECRET, "pricing"), visibility: "private", joined: true, members: ["Me"], lastSeq: 0, lastTs: 0, epoch: 0, key: wrapKey(key, kp.pub, roomKeyInfo(HOUSE, SECRET, 0, keyId(kp.pub))) }]);
  const alexDesk = newKeyPair();
  const alexLaptop = newKeyPair();
  const eve = newKeyPair();
  const added = conn.addToInnerRoom(SECRET, "Alex");
  await sentOne("keys");
  assert.deepEqual(of("keys"), [{ type: "keys", name: "Alex" }]);
  await conn.handle(
    JSON.stringify({
      type: "keys",
      name: "Alex",
      keys: [
        { kid: keyId(alexDesk.pub), pub: await sealedPub(room, "Alex", alexDesk) },
        { kid: keyId(alexLaptop.pub), pub: await sealedPub(room, "Alex", alexLaptop) },
        // Eve's key, sealed under her own name, listed as Alex's.
        { kid: keyId(eve.pub), pub: await sealedPub(room, "Eve", eve) },
        // A key whose id isn't its own.
        { kid: keyId(alexDesk.pub), pub: await sealedPub(room, "Alex", eve, keyId(alexDesk.pub)) },
      ],
    }),
  );
  await answer("Added Alex to the room.", "room_add");
  await added;
  const [add] = of("room_add");
  assert.deepEqual(add.keys.map((k) => k.kid), [keyId(alexDesk.pub), keyId(alexLaptop.pub)]);
  assert.equal(unwrapKey(add.keys[0].box, alexDesk, roomKeyInfo(HOUSE, SECRET, 0, keyId(alexDesk.pub))), key);
  assert.equal(unwrapKey(add.keys[1].box, alexLaptop, roomKeyInfo(HOUSE, SECRET, 0, keyId(alexLaptop.pub))), key);
});

test("someone with no key for private rooms isn't added to one", async () => {
  const { conn, store, of, rooms, meta, sentOne } = setup();
  await rooms();
  const kp = store.room().keyPair;
  await rooms([{ id: SECRET, meta: await meta(SECRET, "pricing"), visibility: "private", joined: true, members: ["Me"], lastSeq: 0, lastTs: 0, epoch: 0, key: wrapKey(newKey(), kp.pub, roomKeyInfo(HOUSE, SECRET, 0, keyId(kp.pub))) }]);
  const added = conn.addToInnerRoom(SECRET, "Olive");
  await sentOne("keys");
  await conn.handle(JSON.stringify({ type: "keys", name: "Olive", keys: [], member: true }));
  await assert.rejects(added, /Olive needs to update Coffeehouse/);
  const stranger = conn.addToInnerRoom(SECRET, "Zed");
  for (let i = 0; i < 200 && of("keys").length < 2; i++) await new Promise((r) => setTimeout(r, 5));
  await conn.handle(JSON.stringify({ type: "keys", name: "Zed", keys: [], member: false }));
  await assert.rejects(stranger, /nobody called Zed is in this coffeehouse/);
  assert.equal(of("room_add").length, 0);
});

// ---- Characters ----

test("a look is checked: only its fields, only small numbers", () => {
  assert.deepEqual(plainLook(BUN), BUN);
  assert.deepEqual(plainLook({ ...BUN, style: "knit", knit: 3, extra: "x" }), { style: "knit", hair: 2, skin: 1, knit: 3 });
  for (const bad of [null, "bun", { ...BUN, style: "mohawk" }, { ...BUN, hair: -1 }, { ...BUN, skin: 1.5 }, { ...BUN, hair: 99 }, { ...BUN, knit: "3" }]) assert.equal(plainLook(bad), null);
  assert.deepEqual(badgeOf("Asha", null, BUN).look, BUN);
  assert.equal("look" in badgeOf("Asha", null, { style: "x" }), false);
});

test("teammates' looks come unsealed from presence; one sealed for another name is dropped; offline people keep theirs", async () => {
  const { store, room, conn } = setup();
  const seal = (name, look, as = name) => encrypt(room.key, { v: 1, name: as, look }, lookContext(HOUSE, name));
  const presence = async (members, looks) => conn.handle(JSON.stringify({ type: "presence", members, signedIn: {}, requireSignIn: false, active: [], ...(looks && { looks }) }));
  await presence(["Me", "Alex", "Eve", "Kim"], {
    Alex: await seal("Alex", BUN),
    // Alex's look moved under Eve's name by the relay.
    Eve: await seal("Alex", { style: "spiky", hair: 0, skin: 0 }),
    Kim: await seal("Kim", { style: "mohawk", hair: 0, skin: 0 }),
  });
  assert.deepEqual(store.state().looks, { Alex: BUN });
  await presence(["Me", "Eve"]);
  assert.deepEqual(store.state().looks, { Alex: BUN }, "Alex is offline and keeps his");
  await presence(["Me", "Alex"]);
  assert.deepEqual(store.state().looks, {}, "online without one: he cleared it");
});

test("my look goes to the relay sealed when it changes, and is cleared when I go back to the default", async () => {
  const { home, room, rooms, of, conn } = setup();
  await rooms();
  assert.equal(of("look").length, 0, "nothing picked, nothing to clear");
  fs.writeFileSync(path.join(home, "settings.json"), JSON.stringify({ look: BUN }));
  await conn.sendLook();
  assert.deepEqual((await decrypt(room.key, of("look")[0].look, lookContext(HOUSE, "Me"))).look, BUN);
  await conn.sendLook();
  assert.equal(of("look").length, 1, "the same look isn't sent again");
  fs.writeFileSync(path.join(home, "settings.json"), JSON.stringify({ look: null }));
  await conn.sendLook();
  assert.deepEqual(of("look").at(-1), { type: "look", look: null });
});

test("the pane's look step keeps the pick in settings, and the badge draws it", () => {
  const home = tmpHome();
  const project = fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-rapl-project-"));
  const script = path.join(here, "../../hooks/check-inbox.mjs");
  const env = { ...process.env, COFFEEHOUSE_HOME: home, CLAUDE_PROJECT_DIR: project };
  for (const name of ["CLAUDE_PLUGIN_DATA", "CLAUDE_PID", "CLAUDE_CONFIG_DIR", "COFFEEHOUSE_PROJECT_DIR", "UNPAIR_HOME"]) delete env[name];
  const run = (...args) => JSON.parse(execFileSync(process.execPath, [script, ...args], { env, encoding: "utf8" }));
  assert.deepEqual(run("look", JSON.stringify(BUN)), { ok: true });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(home, "settings.json"), "utf8")).look, BUN);
  assert.deepEqual(run("look", JSON.stringify({ style: "mohawk" })), { ok: false });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(home, "settings.json"), "utf8")).look, BUN, "a bad pick changes nothing");
  assert.deepEqual(run("look", "null"), { ok: true });
  assert.equal(JSON.parse(fs.readFileSync(path.join(home, "settings.json"), "utf8")).look, null);
});
