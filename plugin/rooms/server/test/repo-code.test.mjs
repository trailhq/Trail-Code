// A repo that publishes its room by code: { "room": "<id>", "code":
// "relay.example.com/K7QM-…" }, the same 16 characters a teammate is sent,
// in place of the whole up1. invite. Read offline (relay and room), looked
// up only to join or to take a rotated token.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { parseCode, resolveInvite } from "../src/codes.mjs";
import { codeForRepo, decodeInvite, encodeInvite, repoInvite } from "../src/invite.mjs";
import { findRepoRooms } from "../src/repo.mjs";
import { adoptRepoCode, adoptRepoToken, publishRoom, republishRoom } from "../src/rooms.mjs";
import { Store } from "../src/store.mjs";

const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const ROOM = { relayUrl: "https://relay.example.com", room: "a".repeat(24), token: "o".repeat(43), key: "k".repeat(43) };
const CODE = "K7QM-4XPA-9RTW-HD3F";
const NEWER = "AAAA-BBBB-CCCC-DDDD";

function writeFile(dir, body) {
  fs.writeFileSync(path.join(dir, ".coffeehouse.json"), JSON.stringify(body, null, 2));
}
function readFile(dir) {
  return JSON.parse(fs.readFileSync(path.join(dir, ".coffeehouse.json"), "utf8"));
}
function repoIn(room) {
  const dir = tmp("repo-");
  fs.mkdirSync(path.join(dir, ".git"));
  const store = new Store(tmp("home-"), dir);
  store.saveRoom({ ...room, name: "Me", member: "m".repeat(43) });
  return { dir, store };
}

test("codeForRepo puts the relay's host in front, and its scheme only when it isn't https", () => {
  assert.equal(codeForRepo("https://relay.example.com", CODE), `relay.example.com/${CODE}`);
  assert.equal(codeForRepo("https://relay.example.com/", CODE), `relay.example.com/${CODE}`);
  assert.equal(codeForRepo("http://localhost:8787", CODE), `http://localhost:8787/${CODE}`);
  assert.equal(codeForRepo("https://example.com/relay", CODE), null, "a code can't name a relay under a path");
  for (const relay of ["https://relay.example.com", "http://localhost:8787"]) {
    assert.deepEqual(parseCode(codeForRepo(relay, CODE)), { code: CODE, relayUrl: relay }, "join reads back what the file holds");
  }
});

test("repoInvite reads a published code: relay and room offline, the code to join with", () => {
  const dir = tmp("repo-");
  writeFile(dir, { name: "Payments", room: ROOM.room, code: "relay.example.com/k7qm 4xpa 9rtw hd3f" });
  assert.deepEqual(repoInvite(dir), {
    invite: `relay.example.com/${CODE}`,
    code: CODE,
    relayUrl: "https://relay.example.com",
    room: ROOM.room,
    file: ".coffeehouse.json",
    roomName: "Payments",
  });
});

test("repoInvite refuses a published code without its relay or room, or on a plain-http relay elsewhere", () => {
  const dir = tmp("repo-");
  for (const body of [
    { room: ROOM.room, code: CODE },
    { code: `relay.example.com/${CODE}` },
    { room: "Not A Room!", code: `relay.example.com/${CODE}` },
    { room: ROOM.room, code: `http://relay.example.com/${CODE}` },
    { room: ROOM.room, code: "relay.example.com/not-a-code" },
    { room: ROOM.room, code: 42 },
  ]) {
    writeFile(dir, body);
    assert.equal(repoInvite(dir), null, JSON.stringify(body));
  }
  writeFile(dir, { room: ROOM.room, code: `http://localhost:8787/${CODE}` });
  assert.equal(repoInvite(dir).relayUrl, "http://localhost:8787", "a relay on this machine may be plain http");
});

test("repoInvite still reads an up1. invite, with its credentials", () => {
  const dir = tmp("repo-");
  writeFile(dir, { invite: encodeInvite(ROOM) });
  const found = repoInvite(dir);
  assert.equal(found.token, ROOM.token);
  assert.equal(found.code, undefined);
});

test("publishRoom writes the room's code, not the up1. invite", () => {
  const { dir, store } = repoIn({ ...ROOM, code: CODE });
  assert.equal(publishRoom(store, os.tmpdir()).ok, true);
  const file = readFile(dir);
  assert.equal(file.invite, undefined);
  assert.equal(file.room, ROOM.room);
  assert.equal(file.code, `relay.example.com/${CODE}`);
  assert.equal(repoInvite(dir).room, ROOM.room, "and it reads back");
});

test("publishRoom writes the up1. invite when this member has no code (a relay that keeps none)", () => {
  const { dir, store } = repoIn(ROOM);
  assert.equal(publishRoom(store, os.tmpdir()).ok, true);
  const file = readFile(dir);
  assert.equal(decodeInvite(file.invite).token, ROOM.token);
  assert.equal(file.code, undefined);
});

test("republishRoom puts the new code in, and keeps an up1. file's invite current beside it", () => {
  const { dir, store } = repoIn({ ...ROOM, token: "n".repeat(43), code: NEWER });
  writeFile(dir, { name: "Payments", relay: "https://relay.example.com", room: ROOM.room, code: `relay.example.com/${CODE}` });
  assert.equal(republishRoom(store, os.tmpdir()).ok, true);
  assert.deepEqual(readFile(dir), { name: "Payments", relay: "https://relay.example.com", room: ROOM.room, code: `relay.example.com/${NEWER}` });

  // A file older plugins read: it keeps an invite, now the new one, so they
  // keep working; newer plugins read the code.
  writeFile(dir, { name: "Payments", invite: encodeInvite(ROOM) });
  assert.equal(republishRoom(store, os.tmpdir()).wrote, "code and invite");
  const file = readFile(dir);
  assert.deepEqual({ ...file, invite: undefined }, { name: "Payments", room: ROOM.room, code: `relay.example.com/${NEWER}`, invite: undefined });
  assert.equal(decodeInvite(file.invite).token, "n".repeat(43));
  assert.equal(repoInvite(dir).code, NEWER, "the code is read first");
});

test("a rooms[] entry that had an up1. invite: after a rotate a member on any plugin takes the new token", async () => {
  // Reported on #124: the entry became { label, room, code }, which nothing read.
  const { dir, store: creator } = repoIn({ ...ROOM, token: "n".repeat(43), code: NEWER });
  writeFile(dir, { rooms: [{ label: "main", invite: encodeInvite(ROOM) }] });
  assert.equal(republishRoom(creator, os.tmpdir()).ok, true);
  const [entry] = readFile(dir).rooms;
  assert.equal(entry.label, "main");
  assert.equal(entry.code, `relay.example.com/${NEWER}`);
  assert.equal(decodeInvite(entry.invite).token, "n".repeat(43));
  const member = new Store(tmp("home-"), dir);
  member.saveRoom({ ...ROOM, code: CODE });
  assert.equal(adoptRepoToken(member, os.tmpdir()), true, "an older plugin reads the invite");
  assert.equal(member.room().token, "n".repeat(43));
});

test("adoptRepoCode reads a code published in the rooms list", async () => {
  const { dir, store } = repoIn({ ...ROOM, code: CODE });
  writeFile(dir, { rooms: [{ label: "other", room: "b".repeat(24), code: `relay.example.com/${CODE}` }, { label: "main", room: ROOM.room, code: `relay.example.com/${NEWER}` }] });
  let asked = null;
  const resolve = async (text) => ((asked = text), { ...ROOM, token: "n".repeat(43) });
  assert.equal(await adoptRepoCode(store, resolve, os.tmpdir()), true);
  assert.equal(asked, `relay.example.com/${NEWER}`);
  assert.equal(store.room().code, NEWER);
});

test("a room first published by code never gets the up1. invite on a rotate", () => {
  const { dir, store } = repoIn({ ...ROOM, token: "n".repeat(43), code: NEWER });
  writeFile(dir, { rooms: [{ label: "main", room: ROOM.room, code: `relay.example.com/${CODE}` }] });
  assert.equal(republishRoom(store, os.tmpdir()).wrote, "code");
  assert.equal(readFile(dir).rooms[0].invite, undefined);
});

test("republishRoom leaves another room's code, and private markers, alone", () => {
  const { dir, store } = repoIn({ ...ROOM, code: NEWER });
  const other = { room: "b".repeat(24), code: `relay.example.com/${CODE}` };
  const marker = { private: true, room: ROOM.room, relay: "https://relay.example.com", ask: ["Sam"] };
  writeFile(dir, { ...other, rooms: [marker] });
  assert.equal(republishRoom(store, os.tmpdir()).ok, false);
  assert.deepEqual(readFile(dir), { ...other, rooms: [marker] });
});

test("adoptRepoCode takes the token a newer published code opens, and keeps that code", async () => {
  const { dir, store } = repoIn({ ...ROOM, code: CODE });
  writeFile(dir, { room: ROOM.room, code: `relay.example.com/${NEWER}` });
  const asked = [];
  const resolve = async (text, relay) => (asked.push([text, relay]), { ...ROOM, token: "n".repeat(43) });
  assert.equal(await adoptRepoCode(store, resolve, os.tmpdir()), true);
  assert.deepEqual(asked, [[`relay.example.com/${NEWER}`, "https://relay.example.com"]], "looked up on the relay the file names");
  assert.equal(store.room().token, "n".repeat(43));
  assert.equal(store.room().formerToken, ROOM.token);
  assert.equal(store.room().code, NEWER);
  assert.equal(store.room().member, "m".repeat(43), "everything else is kept");
});

test("adoptRepoCode asks nothing for the code it has, and changes nothing for another room, key or relay", async () => {
  const { dir, store } = repoIn({ ...ROOM, code: CODE });
  let asked = 0;
  const opening = (parts) => async () => ((asked += 1), parts);
  writeFile(dir, { room: ROOM.room, code: `relay.example.com/${CODE}` });
  assert.equal(await adoptRepoCode(store, opening({ ...ROOM, token: "n".repeat(43) }), os.tmpdir()), false);
  assert.equal(asked, 0, "the same code isn't looked up");
  writeFile(dir, { room: "b".repeat(24), code: `relay.example.com/${NEWER}` });
  assert.equal(await adoptRepoCode(store, opening({ ...ROOM, token: "n".repeat(43) }), os.tmpdir()), false, "the file names another room");
  writeFile(dir, { room: ROOM.room, code: `elsewhere.example.net/${NEWER}` });
  assert.equal(await adoptRepoCode(store, opening({ ...ROOM, token: "n".repeat(43) }), os.tmpdir()), false, "the file names another relay");
  assert.equal(asked, 0);
  writeFile(dir, { room: ROOM.room, code: `relay.example.com/${NEWER}` });
  assert.equal(await adoptRepoCode(store, opening({ ...ROOM, token: "n".repeat(43), key: "x".repeat(43) }), os.tmpdir()), false, "the code opens another key");
  assert.equal(await adoptRepoCode(store, opening({ ...ROOM, token: "n".repeat(43), room: "b".repeat(24) }), os.tmpdir()), false, "the code opens another room");
  assert.equal(await adoptRepoCode(store, opening({ ...ROOM, token: "n".repeat(43), ticket: "x" }), os.tmpdir()), false, "a one-time code");
  assert.equal(store.room().token, ROOM.token);
  assert.equal(store.room().code, CODE);
});

const git = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

test("findRepoRooms passes a published code on as the text to join with, and the room it must open", async () => {
  const dir = tmp("repo-");
  git(dir, "init", "-q", "-b", "main");
  fs.writeFileSync(path.join(dir, "a"), "a");
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "a");
  writeFile(dir, { name: "Payments", room: ROOM.room, code: `relay.example.com/${CODE}` });
  const found = await findRepoRooms({ projectDir: dir, home: tmp("home-"), defaultRelay: ROOM.relayUrl, listRepoRooms: async () => [] });
  assert.deepEqual(found, [{ source: "file", label: "Payments", visibility: "public", joinable: true, room: ROOM.room, invite: `relay.example.com/${CODE}` }]);
});

test("repoInvite reads a good invite when the code beside it can't be read", () => {
  const dir = tmp("repo-");
  writeFile(dir, { room: ROOM.room, code: "relay.example.com/not-a-code", invite: encodeInvite(ROOM) });
  assert.equal(repoInvite(dir).token, ROOM.token);
});

test("republishRoom leaves this room's id published on another relay alone, and says what it wrote", () => {
  const { dir, store } = repoIn({ ...ROOM, code: NEWER });
  const elsewhere = { room: ROOM.room, code: `elsewhere.example.net/${CODE}` };
  writeFile(dir, elsewhere);
  assert.equal(republishRoom(store, os.tmpdir()).ok, false);
  assert.deepEqual(readFile(dir), elsewhere);
  writeFile(dir, { room: ROOM.room, code: `relay.example.com/${CODE}` });
  assert.equal(republishRoom(store, os.tmpdir()).wrote, "code");
  const noCode = repoIn(ROOM);
  writeFile(noCode.dir, { invite: encodeInvite(ROOM) });
  assert.equal(republishRoom(noCode.store, os.tmpdir()).wrote, "invite");
});

test("adoptRepoCode passes on a lookup that may work later, and treats a gone code as stale", async () => {
  const { dir, store } = repoIn({ ...ROOM, code: CODE });
  writeFile(dir, { room: ROOM.room, code: `relay.example.com/${NEWER}` });
  await assert.rejects(
    adoptRepoCode(store, async () => { throw Object.assign(new Error("couldn't reach it"), { transient: true }); }, os.tmpdir()),
    /couldn't reach it/,
  );
  assert.equal(await adoptRepoCode(store, async () => { throw new Error("this room's invite was changed"); }, os.tmpdir()), false);
  assert.equal(store.room().token, ROOM.token);
});

test("resolveInvite says which lookups may work later: unreachable, too many, a relay error; not a gone code", async () => {
  const failing = (err) => async () => { throw err; };
  const transient = async (fetchCode) => {
    try {
      await resolveInvite(`relay.example.com/${CODE}`, { fetchCode, defaultRelay: ROOM.relayUrl });
    } catch (err) {
      return Boolean(err.transient);
    }
    return "resolved";
  };
  assert.equal(await transient(failing(new Error("network down"))), true, "unreachable");
  assert.equal(await transient(failing(Object.assign(new Error("too many"), { fromRelay: true, transient: true }))), true, "429 or 5xx");
  assert.equal(await transient(failing(Object.assign(new Error("this room's invite was changed"), { fromRelay: true, transient: false }))), false, "410");
  assert.equal(await transient(async () => null), false, "404: no such code");
});
