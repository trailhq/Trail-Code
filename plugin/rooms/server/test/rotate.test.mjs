// The plugin's side of rotating a room's invite: the badge keeps its pinned
// key, and the repo's .coffeehouse.json gets the new invite.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { badgeUrl, decodeInvite, encodeInvite } from "../src/invite.mjs";
import { republishRoom } from "../src/rooms.mjs";
import { Store } from "../src/store.mjs";

const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const OLD = { relayUrl: "https://relay.example.com", room: "a".repeat(24), token: "o".repeat(43), key: "k".repeat(43) };
const NEW = { ...OLD, token: "n".repeat(43) };

function repoIn(room) {
  const dir = tmp("repo-");
  fs.mkdirSync(path.join(dir, ".git"));
  const store = new Store(tmp("home-"), dir);
  store.saveRoom({ ...room, name: "Me", member: "m".repeat(43) });
  return { dir, store };
}

test("badgeUrl uses a pinned key", () => {
  assert.equal(badgeUrl({ ...NEW, badgeKey: "B".repeat(22) }), `https://relay.example.com/rooms/${OLD.room}/badge/${"B".repeat(22)}`);
  assert.notEqual(badgeUrl(NEW), badgeUrl({ ...NEW, badgeKey: "B".repeat(22) }));
});

test("republishRoom replaces only the invite and keeps the relay field", () => {
  const { dir, store } = repoIn(NEW);
  fs.writeFileSync(path.join(dir, ".coffeehouse.json"), JSON.stringify({ relay: "https://relay.example.com", invite: encodeInvite(OLD) }, null, 2));
  assert.deepEqual(republishRoom(store, os.tmpdir()), { ok: true, file: ".coffeehouse.json", folder: fs.realpathSync(dir), wrote: "invite" });
  const file = JSON.parse(fs.readFileSync(path.join(dir, ".coffeehouse.json"), "utf8"));
  assert.equal(file.relay, "https://relay.example.com");
  assert.equal(decodeInvite(file.invite).token, NEW.token);
});

test("republishRoom updates the matching rooms[] entry", () => {
  const { dir, store } = repoIn(NEW);
  const other = encodeInvite({ ...OLD, room: "b".repeat(24) });
  fs.writeFileSync(path.join(dir, ".coffeehouse.json"), JSON.stringify({ rooms: [{ label: "other", invite: other }, { label: "main", invite: encodeInvite(OLD) }] }));
  assert.equal(republishRoom(store, os.tmpdir()).ok, true);
  const file = JSON.parse(fs.readFileSync(path.join(dir, ".coffeehouse.json"), "utf8"));
  assert.equal(file.rooms[0].invite, other, "another room's entry is untouched");
  assert.equal(decodeInvite(file.rooms[1].invite).token, NEW.token);
  assert.equal(file.rooms[1].label, "main");
});

test("republishRoom without a file says so", () => {
  const { store } = repoIn(NEW);
  assert.deepEqual(republishRoom(store, os.tmpdir()), { ok: false, why: "this repo has no .coffeehouse.json to update" });
});

test("republishRoom leaves a file that publishes another room", () => {
  const { dir, store } = repoIn(NEW);
  const other = encodeInvite({ ...OLD, room: "b".repeat(24) });
  fs.writeFileSync(path.join(dir, ".coffeehouse.json"), JSON.stringify({ invite: other }));
  assert.deepEqual(republishRoom(store, os.tmpdir()), { ok: false, why: ".coffeehouse.json publishes another room, so it was left as it is" });
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, ".coffeehouse.json"), "utf8")).invite, other);
});

// A member whose token was rotated away takes the new invite from the repo.
import { adoptRepoToken } from "../src/rooms.mjs";

test("adoptRepoToken takes the repo's newer token for this room and drops the saved code", () => {
  const { dir, store } = repoIn(OLD);
  store.saveRoom({ ...store.room(), code: "AAAA-BBBB-CCCC-DDDD" });
  fs.writeFileSync(path.join(dir, ".coffeehouse.json"), JSON.stringify({ invite: encodeInvite(NEW) }));
  assert.equal(adoptRepoToken(store, os.tmpdir()), true);
  assert.equal(store.room().token, NEW.token);
  assert.equal(store.room().code, undefined);
  assert.equal(store.room().member, "m".repeat(43), "everything else is kept");
});

test("adoptRepoToken leaves the room alone when the repo has nothing newer, or another room", () => {
  const { dir, store } = repoIn(OLD);
  assert.equal(adoptRepoToken(store, os.tmpdir()), false, "no file");
  fs.writeFileSync(path.join(dir, ".coffeehouse.json"), JSON.stringify({ invite: encodeInvite(OLD) }));
  assert.equal(adoptRepoToken(store, os.tmpdir()), false, "same token");
  fs.writeFileSync(path.join(dir, ".coffeehouse.json"), JSON.stringify({ invite: encodeInvite({ ...NEW, room: "b".repeat(24) }) }));
  assert.equal(adoptRepoToken(store, os.tmpdir()), false, "another room");
  fs.writeFileSync(path.join(dir, ".coffeehouse.json"), JSON.stringify({ invite: encodeInvite({ ...NEW, relayUrl: "https://evil.example.net" }) }));
  assert.equal(adoptRepoToken(store, os.tmpdir()), false, "another relay");
  assert.equal(store.room().token, OLD.token);
});

test("adoptRepoToken keeps the token it replaced, and restoreFormerToken puts it back", async () => {
  const { restoreFormerToken } = await import("../src/rooms.mjs");
  const { dir, store } = repoIn(OLD);
  fs.writeFileSync(path.join(dir, ".coffeehouse.json"), JSON.stringify({ invite: encodeInvite(NEW) }));
  assert.equal(adoptRepoToken(store, os.tmpdir()), true);
  assert.equal(store.room().formerToken, OLD.token);
  assert.equal(restoreFormerToken(store), true, "the repo's token was refused: back to the one that worked");
  assert.equal(store.room().token, OLD.token);
  assert.equal(store.room().formerToken, undefined);
  assert.equal(restoreFormerToken(store), false, "nothing to restore");
});

// From review (#102): a rotate whose answer never arrives must not lose the
// new token when the relay did apply it. The token waits as pendingToken;
// the relay's next room frame settles it.
test("a pending rotation is settled by the relay's room frame", async () => {
  const { RelayConnection } = await import("../src/relay-client.mjs");
  const settle = async (tokenCurrent) => {
    const store = new Store(tmp("home-"), tmp("proj-"));
    const room = { ...OLD, name: "Me", member: "m".repeat(43), pendingToken: NEW.token };
    store.saveRoom(room);
    const conn = new RelayConnection({ store, room });
    store.updateState({ owner: conn.instance });
    await conn.handle(JSON.stringify({ type: "room", visibility: "public", creator: true, tokenCurrent }));
    conn.close();
    return store;
  };
  const applied = await settle(false);
  assert.equal(applied.room().token, NEW.token, "the relay took it: the new token is the room's");
  assert.equal(applied.room().pendingToken, undefined);
  assert.equal(applied.state().tokenCurrent, true);
  const never = await settle(true);
  assert.equal(never.room().token, OLD.token, "the relay never took it: the old token stays");
  assert.equal(never.room().pendingToken, undefined);
});
