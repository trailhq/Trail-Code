// Handing a coffeehouse over: its creator offers it to one member, who takes
// it with their own accept. Only that member's connections can accept; an
// expired, cancelled or outdated offer is refused.

import assert from "node:assert/strict";
import { test } from "node:test";
import { namespace, opts } from "./harness.js";

const { Room } = await import("../src/index.js");
const { Directory } = await import("../src/directory.js");
const { nameSkeleton, sha256 } = await import("../src/protocol.js");

const ROOM = "h".repeat(24);
const TOKEN = "o".repeat(43);
const NEW = "n".repeat(43);
const CREATOR = "c".repeat(43);
const BOB = "b".repeat(43);
const BOB_LAPTOP = "l".repeat(43);
const CAROL = "k".repeat(43);
const WEEK = 7 * 24 * 60 * 60 * 1000;

function socket(name, secretHash, extra = {}) {
  return {
    attachment: { name, secretHash, ...extra },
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
    all(type) {
      return this.sent.filter((f) => f.type === type);
    },
  };
}

async function setup({ bobGithubId = null } = {}) {
  const env = {};
  env.DIRECTORY = namespace(Directory, env);
  env.ROOMS = namespace(Room, env);
  const room = env.ROOMS.getByName(ROOM);
  await room.init(await sha256(TOKEN), await sha256(CREATOR), "public");
  room.sql.exec(`INSERT INTO members (name, secret_hash) VALUES (?, ?)`, nameSkeleton("Alice"), await sha256(CREATOR));
  room.sql.exec(`INSERT INTO members (name, secret_hash, github_id, login) VALUES (?, ?, ?, ?)`, nameSkeleton("Bob"), await sha256(BOB), bobGithubId, bobGithubId == null ? null : "bob-gh");
  room.sql.exec(`INSERT INTO members (name, secret_hash) VALUES (?, ?)`, nameSkeleton("Carol"), await sha256(CAROL));
  const alice = socket("Alice", await sha256(CREATOR));
  const bob = socket("Bob", await sha256(BOB), bobGithubId == null ? {} : { githubId: bobGithubId, login: "bob-gh" });
  const carol = socket("Carol", await sha256(CAROL));
  const sockets = [alice, bob, carol];
  room.ctx.getWebSockets = () => sockets;
  return { room, alice, bob, carol, sockets };
}

const hand = (room, ws, action, name) => room.webSocketMessage(ws, JSON.stringify({ type: "hand_over", action, ...(name && { name }) }));
const rotate = async (room, ws) => room.webSocketMessage(ws, JSON.stringify({ type: "rotate", tokenHash: await sha256(NEW) }));

test("the creator offers to a member, who sees it on their room frame", opts, async () => {
  const { room, alice, bob, carol } = await setup();
  await hand(room, alice, "offer", "Bob");
  assert.equal(alice.last("notice").text, "Offered this coffeehouse to Bob. It's theirs once they accept; you can cancel until then.");
  assert.equal(bob.last("room").handOverToYou.from, "Alice");
  assert.equal(typeof bob.last("room").handOverToYou.at, "number");
  assert.equal(alice.last("room").handOverPending.to, "Bob");
  assert.equal(carol.last("room").handOverToYou, undefined);
  assert.equal(carol.last("room").handOverPending, undefined);
  assert.equal(bob.last("room").handOverPending, undefined);
  assert.equal(bob.last("notice"), undefined, "the offer isn't a notice to anyone but the creator");
});

test("only the creator can offer", opts, async () => {
  const { room, bob, carol } = await setup();
  await hand(room, bob, "offer", "Carol");
  assert.equal(bob.last("error").error, "only the coffeehouse's creator can hand it over");
  assert.equal(room.meta("hand_over"), null);
  assert.equal(carol.last("room"), undefined);
});

test("offering to nobody or to yourself is refused", opts, async () => {
  const { room, alice } = await setup();
  await hand(room, alice, "offer", "Dave");
  assert.equal(alice.last("error").error, 'nobody named "Dave" in this coffeehouse');
  await hand(room, alice, "offer", "ALICE");
  assert.equal(alice.last("error").error, "you already have it");
  assert.equal(room.meta("hand_over"), null);
});

test("the offered member accepts: creator and owner move", opts, async () => {
  const { room, alice, bob, carol, sockets } = await setup({ bobGithubId: 7 });
  await hand(room, alice, "offer", "Bob");
  await hand(room, bob, "accept");
  assert.equal(room.isCreator(await sha256(BOB)), true);
  assert.equal(room.isCreator(await sha256(CREATOR)), false);
  assert.deepEqual(room.owners(), [7]);
  for (const ws of sockets) {
    const frame = ws.last("handed_over");
    assert.equal(frame.from, "Alice");
    assert.equal(frame.to, "Bob");
    assert.equal(typeof frame.at, "number");
  }
  assert.equal(bob.last("notice").text, "This coffeehouse is yours now.");
  assert.equal(alice.last("room").creator, false);
  assert.equal(alice.last("room").handOverPending, undefined);
  assert.equal(bob.last("room").creator, true);
  assert.equal(bob.last("room").owner, true);
  assert.equal(bob.last("room").handOverToYou, undefined);
  assert.deepEqual({ ...carol.last("room").handedOver, at: 0 }, { from: "Alice", to: "Bob", at: 0 });
  assert.equal(room.meta("hand_over"), null);

  await rotate(room, alice);
  assert.equal(alice.last("error").error, "only the room's creator can rotate its invite");
  await rotate(room, bob);
  assert.equal(room.meta("token_hash"), await sha256(NEW));
});

test("accepting without GitHub leaves owners empty", opts, async () => {
  const { room, alice, bob } = await setup();
  room.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('owners', '[3]')`);
  await hand(room, alice, "offer", "Bob");
  await hand(room, bob, "accept");
  assert.deepEqual(room.owners(), []);
  assert.equal(room.isCreator(await sha256(BOB)), true);
});

test("another member can't accept", opts, async () => {
  const { room, alice, carol } = await setup();
  await hand(room, alice, "offer", "Bob");
  await hand(room, carol, "accept");
  assert.equal(carol.last("error").error, "there's no offer for you, or it expired");
  assert.equal(room.isCreator(await sha256(CREATOR)), true);
  assert.notEqual(room.meta("hand_over"), null, "the offer stands for Bob");
  await hand(room, carol, "decline");
  assert.equal(carol.last("error").error, "there's no offer for you, or it expired");
  assert.notEqual(room.meta("hand_over"), null);
});

test("an expired offer can't be accepted", opts, async () => {
  const { room, alice, bob } = await setup();
  await hand(room, alice, "offer", "Bob");
  const offer = JSON.parse(room.meta("hand_over"));
  offer.at = Date.now() - WEEK - 1;
  room.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('hand_over', ?)`, JSON.stringify(offer));
  await hand(room, bob, "accept");
  assert.equal(bob.last("error").error, "there's no offer for you, or it expired");
  assert.equal(room.isCreator(await sha256(CREATOR)), true);
  assert.equal(room.meta("hand_over"), null, "an expired offer is cleared");
});

test("a cancelled offer can't be accepted", opts, async () => {
  const { room, alice, bob } = await setup();
  await hand(room, alice, "offer", "Bob");
  await hand(room, alice, "cancel");
  assert.equal(alice.last("notice").text, "Offer cancelled.");
  assert.equal(bob.last("room").handOverToYou, undefined);
  await hand(room, bob, "accept");
  assert.equal(bob.last("error").error, "there's no offer for you, or it expired");
  assert.equal(room.isCreator(await sha256(CREATOR)), true);
  await hand(room, alice, "cancel");
  assert.equal(alice.last("error").error, "there's no offer to cancel");
});

test("only the creator can cancel", opts, async () => {
  const { room, alice, bob } = await setup();
  await hand(room, alice, "offer", "Bob");
  await hand(room, bob, "cancel");
  assert.equal(bob.last("error").error, "only the coffeehouse's creator can hand it over");
  assert.notEqual(room.meta("hand_over"), null);
});

test("an offer made before the creator changed can't be accepted", opts, async () => {
  const { room, alice, bob } = await setup();
  await hand(room, alice, "offer", "Bob");
  room.sql.exec(`UPDATE meta SET value = ? WHERE key = 'creator_hash'`, await sha256(CAROL));
  await hand(room, bob, "accept");
  assert.equal(bob.last("error").error, "there's no offer for you, or it expired");
  assert.equal(room.isCreator(await sha256(CAROL)), true);
  assert.equal(room.isCreator(await sha256(BOB)), false);
  assert.equal(room.meta("hand_over"), null);
});

test("declining clears the offer and tells the creator on their room frame", opts, async () => {
  const { room, alice, bob } = await setup();
  await hand(room, alice, "offer", "Bob");
  await hand(room, bob, "decline");
  assert.equal(bob.last("notice").text, "Declined.");
  assert.equal(room.meta("hand_over"), null);
  assert.equal(alice.last("room").handOverDeclined.by, "Bob");
  assert.equal(alice.last("room").handOverPending, undefined);
  assert.equal(bob.last("room").handOverDeclined, undefined, "only the creator is told");
  assert.equal(room.isCreator(await sha256(CREATOR)), true);
  // A new offer clears the old decline.
  await hand(room, alice, "offer", "Bob");
  assert.equal(alice.last("room").handOverDeclined, undefined);
});

test("accepting from another device of the same member works", opts, async () => {
  const { room, alice, sockets } = await setup({ bobGithubId: 7 });
  room.sql.exec(`INSERT INTO devices (secret_hash, github_id, checked_at) VALUES (?, ?, ?)`, await sha256(BOB_LAPTOP), 7, Date.now());
  const laptop = socket("Bob", await sha256(BOB_LAPTOP), { githubId: 7, login: "bob-gh" });
  sockets.push(laptop);
  await hand(room, alice, "offer", "Bob");
  assert.equal(laptop.last("room").handOverToYou.from, "Alice");
  await hand(room, laptop, "accept");
  assert.equal(room.isCreator(await sha256(BOB_LAPTOP)), true);
  assert.equal(room.isCreator(await sha256(BOB)), false);
  assert.deepEqual(room.owners(), [7]);
});

test("the room frame says whether this connection owns the house", opts, async () => {
  const { room, alice, bob, carol } = await setup({ bobGithubId: 7 });
  room.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('owners', '[7]')`);
  await room.broadcastRoom();
  assert.equal(bob.last("room").owner, true);
  assert.equal(alice.last("room").owner, false);
  assert.equal(carol.last("room").owner, false);
});

test("no hand_over broadcast is a notice", opts, async () => {
  const { room, alice, bob, carol } = await setup();
  await hand(room, alice, "offer", "Bob");
  await hand(room, bob, "accept");
  assert.equal(carol.all("notice").length, 0);
  assert.equal(alice.all("notice").length, 1, "only the answer to the creator's own offer");
  assert.equal(bob.all("notice").length, 1, "only the answer to the accept");
});

// From review: an offer follows the member, not the name. Someone who takes
// the name after the offer (the member renamed, was removed, or never signed
// in when sign-in became required) neither sees the offer nor accepts it.
test("a name claimed after the offer can't accept it", opts, async () => {
  const { room, alice, sockets } = await setup();
  await hand(room, alice, "offer", "Bob");
  const SQUATTER = "q".repeat(43);
  room.sql.exec(`DELETE FROM members WHERE name = ?`, nameSkeleton("Bob"));
  room.sql.exec(`INSERT INTO members (name, secret_hash) VALUES (?, ?)`, nameSkeleton("Bob"), await sha256(SQUATTER));
  const squatter = socket("Bob", await sha256(SQUATTER));
  sockets.push(squatter);
  await room.broadcastRoom();
  assert.equal(squatter.last("room").handOverToYou, undefined);
  await hand(room, squatter, "accept");
  assert.equal(squatter.last("error").error, "there's no offer for you, or it expired");
  assert.equal(room.isCreator(await sha256(CREATOR)), true);
  assert.equal(room.isCreator(await sha256(SQUATTER)), false);
  await hand(room, squatter, "decline");
  assert.equal(squatter.last("error").error, "there's no offer for you, or it expired");
  assert.notEqual(room.meta("hand_over"), null, "the offer still stands for the real Bob");
});

test("a signed-in squatter with their own GitHub account can't accept either", opts, async () => {
  const { room, alice, sockets } = await setup({ bobGithubId: 7 });
  await hand(room, alice, "offer", "Bob");
  const SQUATTER = "q".repeat(43);
  room.sql.exec(`DELETE FROM members WHERE name = ?`, nameSkeleton("Bob"));
  room.sql.exec(`INSERT INTO members (name, secret_hash, github_id, login) VALUES (?, ?, ?, ?)`, nameSkeleton("Bob"), await sha256(SQUATTER), 9, "eve");
  room.sql.exec(`INSERT INTO devices (secret_hash, github_id, checked_at) VALUES (?, ?, ?)`, await sha256(SQUATTER), 9, Date.now());
  const squatter = socket("Bob", await sha256(SQUATTER), { githubId: 9, login: "eve" });
  sockets.push(squatter);
  await hand(room, squatter, "accept");
  assert.equal(squatter.last("error").error, "there's no offer for you, or it expired");
  assert.equal(room.isCreator(await sha256(CREATOR)), true);
});

test("a room frame tells of a hand-over only for a week", opts, async () => {
  const { room, alice, bob, carol } = await setup();
  await hand(room, alice, "offer", "Bob");
  await hand(room, bob, "accept");
  const frame = async () => (await room.roomFrame(await sha256(CAROL), null, { name: "Carol" })).handedOver;
  assert.equal((await frame()).to, "Bob");
  const handed = JSON.parse(room.meta("handed_over"));
  handed.at = Date.now() - WEEK - 1000;
  room.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('handed_over', ?)`, JSON.stringify(handed));
  assert.equal(await frame(), undefined);
});
