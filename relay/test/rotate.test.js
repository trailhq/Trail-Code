// Rotating a public room's invite: the creator swaps the room token; the
// README badge, members and their connections carry on; old codes and the
// old token let nobody new in.

import assert from "node:assert/strict";
import { test } from "node:test";
import { namespace, opts, post } from "./harness.js";

const { Room } = await import("../src/index.js");
const worker = (await import("../src/index.js")).default;
const { Directory } = await import("../src/directory.js");
const { sha256 } = await import("../src/protocol.js");
const { badgeKey } = await import("../src/badge.js");

const ROOM = "e".repeat(24);
const OLD = "o".repeat(43);
const NEW = "n".repeat(43);
const CREATOR = "c".repeat(43);
const BOB = "b".repeat(43);
const STRANGER = "s".repeat(43);
const LOOKUP = "L".repeat(43);

function socket(name, secretHash) {
  return {
    attachment: { name, secretHash },
    sent: [],
    deserializeAttachment() {
      return this.attachment;
    },
    serializeAttachment(v) {
      this.attachment = v;
    },
    send(w) {
      this.sent.push(JSON.parse(w));
    },
    close() {},
    last(type) {
      return this.sent.filter((f) => f.type === type).at(-1);
    },
  };
}

async function setup(visibility = "public") {
  const env = {};
  env.DIRECTORY = namespace(Directory, env);
  env.ROOMS = namespace(Room, env);
  const room = env.ROOMS.getByName(ROOM);
  await room.init(await sha256(OLD), await sha256(CREATOR), visibility);
  room.sql.exec(`INSERT INTO members (name, secret_hash) VALUES (?, ?)`, "alice", await sha256(CREATOR));
  room.sql.exec(`INSERT INTO members (name, secret_hash) VALUES (?, ?)`, "bob", await sha256(BOB));
  const alice = socket("Alice", await sha256(CREATOR));
  room.ctx.getWebSockets = () => [alice];
  return { env, room, alice };
}
const rotate = async (room, ws) => room.webSocketMessage(ws, JSON.stringify({ type: "rotate", tokenHash: await sha256(NEW) }));

test("the badge keeps its key after rotation", opts, async () => {
  const { room, alice } = await setup();
  const before = await badgeKey(await sha256(OLD));
  await rotate(room, alice);
  const res = await room.fetch(new Request(`https://relay.test/rooms/${ROOM}/badge/${before}.json`));
  assert.equal(res.status, 200);
  assert.equal(alice.last("room").badgeKey, before);
});

test("members connect with the old token after rotation", opts, async () => {
  const { room, alice } = await setup();
  await rotate(room, alice);
  assert.equal(await room.tokenRefusal(await sha256(OLD), await sha256(BOB)), null);
  assert.equal(await room.tokenRefusal(await sha256(NEW), await sha256(STRANGER)), null, "the new token admits newcomers");
});

test("a newcomer with the old token is refused", opts, async () => {
  const { room, alice } = await setup();
  await rotate(room, alice);
  assert.deepEqual(await room.tokenRefusal(await sha256(OLD), await sha256(STRANGER)), { status: 403, reason: "this room's invite was changed; ask a member for the new one" });
  assert.deepEqual(await room.tokenRefusal(await sha256("w".repeat(43)), await sha256(BOB)), { status: 403, reason: "wrong room token" });
});

test("old codes answer 410 with the pull message", opts, async () => {
  const { env, room, alice } = await setup();
  await room.fetch(post(`/rooms/${ROOM}/codes`, { token: OLD, member: CREATOR, lookup: LOOKUP, sealed: "s".repeat(80) }));
  await rotate(room, alice);
  const res = await worker.fetch(new Request(`https://relay.test/codes/${LOOKUP}`), env, { waitUntil() {} });
  assert.equal(res.status, 410);
  assert.equal(await res.text(), "this room's invite was changed: pull the repo's latest .coffeehouse.json, or ask a member for the new invite");
});

test("a code made with the old token is refused: it would carry an invite nobody new can use", opts, async () => {
  const { room, alice } = await setup();
  await rotate(room, alice);
  const res = await room.fetch(post(`/rooms/${ROOM}/codes`, { token: OLD, member: BOB, lookup: LOOKUP, sealed: "s".repeat(80) }));
  assert.equal(res.status, 409);
  assert.equal(await res.text(), "this room's invite was changed: pull the repo's latest .coffeehouse.json, or ask a member for the new invite");
  const ok = await room.fetch(post(`/rooms/${ROOM}/codes`, { token: NEW, member: BOB, lookup: LOOKUP, sealed: "s".repeat(80) }));
  assert.equal(ok.status, 200);
});

test("the room frame says whether a connection's token is still current", opts, async () => {
  const { room, alice } = await setup();
  alice.attachment.tokenHash = await sha256(OLD);
  await room.broadcastRoom();
  assert.equal(alice.last("room").tokenCurrent, true);
  await rotate(room, alice);
  assert.equal(alice.last("room").tokenCurrent, false);
});

test("only the creator can rotate", opts, async () => {
  const { room } = await setup();
  const bob = socket("Bob", await sha256(BOB));
  await rotate(room, bob);
  assert.equal(bob.last("error").error, "only the room's creator can rotate its invite");
  assert.equal(await room.tokenRefusal(await sha256(OLD), await sha256(STRANGER)), null, "nothing changed");
});

test("a private room can't rotate", opts, async () => {
  const { room, alice } = await setup("private");
  await rotate(room, alice);
  assert.equal(alice.last("error").error, "a private room has no standing invite to rotate");
});

test("rotate needs a well-formed token hash", opts, async () => {
  const { room, alice } = await setup();
  await room.webSocketMessage(alice, JSON.stringify({ type: "rotate", tokenHash: "short" }));
  assert.match(alice.last("error").error, /tokenHash/);
});

test("a repo entry carrying an invite sealed with the old token is refused", opts, async () => {
  const { room, alice } = await setup();
  await rotate(room, alice);
  const res = await room.fetch(post(`/repos/${"R".repeat(43)}/rooms`, { room: ROOM, token: OLD, member: CREATOR, label: "acme", sealed: "s".repeat(40) }));
  assert.equal(res.status, 409);
});

test("a member signing in with the old token isn't refused for it", opts, async () => {
  const { room, alice } = await setup();
  await rotate(room, alice);
  const asMember = await room.fetch(post(`/rooms/${ROOM}/sign-in`, { token: OLD, member: BOB, name: "bob", githubToken: "g" }));
  assert.notEqual(await asMember.text(), "wrong room token");
  const asStranger = await room.fetch(post(`/rooms/${ROOM}/sign-in`, { token: OLD, member: STRANGER, name: "eve", githubToken: "g" }));
  assert.equal(asStranger.status, 403);
  assert.equal(await asStranger.text(), "this room's invite was changed; ask a member for the new one");
});

// From review (#102): a rotate whose code retirement fails must still finish,
// tell everyone, and leave the room usable.
test("a rotate still finishes when a code's retirement fails", opts, async () => {
  const { env, room, alice } = await setup();
  room.sql.exec(`INSERT INTO codes (lookup, created_at) VALUES (?, ?)`, LOOKUP, Date.now());
  const real = env.DIRECTORY.getByName;
  env.DIRECTORY.getByName = (name) => (name === `code:${LOOKUP}` ? { retire: async () => { throw new Error("directory down"); } } : real(name));
  await rotate(room, alice);
  assert.equal(room.meta("token_hash"), await sha256(NEW));
  assert.ok(alice.last("notice"), "everyone is told");
  assert.ok(alice.last("room"), "the room frame goes out");
  assert.equal(room.sql.exec(`SELECT COUNT(*) AS n FROM codes`).toArray()[0].n, 0);
});

test("after rotation, a stranger's header credentials with the old token are refused", opts, async () => {
  const { room, alice } = await setup();
  await rotate(room, alice);
  const { CREDENTIAL_HEADERS } = await import("../src/credentials.js");
  const ws = (member) => new Request(`https://relay.test/rooms/${ROOM}/ws`, { headers: { Upgrade: "websocket", [CREDENTIAL_HEADERS.token]: OLD, [CREDENTIAL_HEADERS.name]: "Sam", [CREDENTIAL_HEADERS.member]: member } });
  const refused = await room.fetch(ws(STRANGER));
  assert.equal(refused.status, 403);
  assert.match(await refused.text(), /invite was changed/);
  await assert.rejects(room.fetch(ws(BOB)), /WebSocketPair/, "a member with the old token gets in");
});
