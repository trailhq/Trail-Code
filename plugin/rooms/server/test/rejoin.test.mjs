import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { leftMembership, rememberLeft } from "../src/store.mjs";

const tmpHome = () => fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-rejoin-"));
const room = { relayUrl: "https://relay.example", room: "abc123", token: "t", key: "k", name: "Aarsh", member: "secret-1" };

test("leaving keeps the member secret, handed back only to a rejoin of the same room, relay and name", () => {
  const home = tmpHome();
  assert.equal(leftMembership(home, room.relayUrl, room.room, "Aarsh"), null);
  rememberLeft(home, room);
  assert.deepEqual(leftMembership(home, "https://relay.example/rooms/x", "abc123", "Aarsh"), { name: "Aarsh", member: "secret-1" });
  assert.equal(leftMembership(home, room.relayUrl, "abc123", "Someone"), null, "another name gets a new secret");
  assert.equal(leftMembership(home, room.relayUrl, "zzz", "Aarsh"), null, "another room");
  assert.equal(leftMembership(home, "https://evil.example", "abc123", "Aarsh"), null, "never another relay");
  assert.equal(fs.statSync(path.join(home, "left.json")).mode & 0o777, 0o600, "private, like room keys");
});

test("the latest membership per room wins, and the file never keeps the room key or token", () => {
  const home = tmpHome();
  rememberLeft(home, room);
  rememberLeft(home, { ...room, name: "Aarsh D", member: "secret-2" });
  assert.equal(leftMembership(home, room.relayUrl, room.room, "Aarsh"), null, "replaced by the later leave");
  assert.equal(leftMembership(home, room.relayUrl, room.room, "Aarsh D").member, "secret-2");
  const raw = fs.readFileSync(path.join(home, "left.json"), "utf8");
  assert.doesNotMatch(raw, /"token"|"key"/);
});

test("a damaged left.json is ignored rather than breaking join", () => {
  const home = tmpHome();
  fs.writeFileSync(path.join(home, "left.json"), "{not json");
  assert.equal(leftMembership(home, room.relayUrl, room.room, "Aarsh"), null);
  rememberLeft(home, room);
  assert.equal(leftMembership(home, room.relayUrl, room.room, "Aarsh").member, "secret-1");
});

test("leaving tells only the room's own relay, with its own token and member secret", async () => {
  const { leaveRoom } = await import("../src/relay-client.mjs");
  const calls = [];
  const fake = async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ freed: true }), { status: 200 });
  };
  assert.deepEqual(await leaveRoom(room, fake), { freed: true });
  assert.equal(calls[0].url, "https://relay.example/rooms/abc123/leave");
  assert.deepEqual(calls[0].body, { token: "t", name: "Aarsh", member: "secret-1" }, "never the room key");
});

test("an older relay or a missing one is told apart from a refusal", async () => {
  const { leaveRoom } = await import("../src/relay-client.mjs");
  const answer = (status, body) => async () => new Response(body, { status });
  assert.equal(await leaveRoom(room, answer(404, "Coffeehouse relay. POST /rooms to create a room.")), "unsupported");
  assert.equal(await leaveRoom(room, answer(404, "error code: 1042")), "unreachable");
  await assert.rejects(leaveRoom(room, answer(409, "this name belongs to another member")), /another member/);
});
