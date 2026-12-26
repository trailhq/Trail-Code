// The plugin's side of private rooms: tickets in sealed invites, redeeming
// them, the relay's room frame, and refusing to publish a private room.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { codeLookup, openInvite, resolveInvite, sealInvite } from "../src/codes.mjs";
import { newKey } from "../src/crypto.mjs";
import { RelayConnection, createRoom, redeemTicket } from "../src/relay-client.mjs";
import { publishRoom } from "../src/rooms.mjs";
import { Store } from "../src/store.mjs";

const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const INVITE = { relayUrl: "https://relay.example.com", room: "a".repeat(24), token: "t".repeat(43), key: "k".repeat(43) };
const TICKET = "x".repeat(43);
const answer = (status, body) => async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });

test("a sealed private invite carries its ticket", async () => {
  const code = "K7QM-4XPA-9RTW-HD3F";
  assert.deepEqual(await openInvite(code, await sealInvite(code, { ...INVITE, ticket: TICKET })), { ...INVITE, ticket: TICKET });
  assert.deepEqual(await openInvite(code, await sealInvite(code, INVITE)), INVITE, "a public code has none");
});

test("resolveInvite passes the ticket on", async () => {
  const code = "K7QM-4XPA-9RTW-HD3F";
  const fetchCode = async (relay, lookup) => (lookup === (await codeLookup(code)) ? sealInvite(code, { ...INVITE, ticket: TICKET }) : null);
  assert.equal((await resolveInvite(code, { fetchCode, defaultRelay: INVITE.relayUrl })).ticket, TICKET);
});

test("createRoom asks for the visibility the person chose", async () => {
  let body;
  await createRoom("https://relay.example.com", "c".repeat(43), "private", async (url, init) => {
    body = JSON.parse(init.body);
    return new Response(JSON.stringify({ room: "r".repeat(24), token: "t" }));
  });
  assert.deepEqual(body, { creator: "c".repeat(43), visibility: "private" });
});

test("redeemTicket sends the ticket, member and name, and passes on the relay's refusal", async () => {
  let sent;
  await redeemTicket(INVITE, { ticket: TICKET, member: "m".repeat(43), name: "Bob" }, async (url, init) => {
    sent = { url: String(url), body: JSON.parse(init.body) };
    return new Response(JSON.stringify({ ok: true }));
  });
  assert.equal(sent.url, `https://relay.example.com/rooms/${INVITE.room}/redeem`);
  assert.deepEqual(sent.body, { ticket: TICKET, member: "m".repeat(43), name: "Bob" });
  await assert.rejects(redeemTicket(INVITE, { ticket: TICKET, member: "m".repeat(43), name: "Bob" }, answer(410, "this invite was already used; ask for a new one")), {
    message: "this invite was already used; ask for a new one",
  });
});

test("the relay's room frame is kept in the folder's state, and only well-formed values", async () => {
  const store = new Store(tmp("coffeehouse-home-"), "/projects/demo");
  const room = { relayUrl: "http://127.0.0.1:9", room: "r1", token: "t", key: newKey(), name: "Me" };
  store.saveRoom(room);
  const conn = new RelayConnection({ store, room });
  store.updateState({ owner: conn.instance }); // as when it connects
  await conn.handle(JSON.stringify({ type: "room", visibility: "private", creator: true, badgeKey: "B".repeat(22) }));
  assert.equal(store.state().visibility, "private");
  assert.equal(store.state().creator, true);
  assert.equal(store.state().badgeKey, "B".repeat(22));
  await conn.handle(JSON.stringify({ type: "room", visibility: "secret", creator: "yes", badgeKey: "<script>" }));
  assert.equal(store.state().visibility, "public");
  assert.equal(store.state().creator, false);
  assert.equal(store.state().badgeKey, null);
  // A connection that was replaced (or closed) says nothing about the live one.
  const next = new RelayConnection({ store, room });
  store.updateState({ owner: next.instance });
  await conn.handle(JSON.stringify({ type: "room", visibility: "public", creator: false, tokenCurrent: false }));
  assert.equal(store.state().tokenCurrent, true, "the old connection's late frame is ignored");
  conn.close();
  next.close();
});

test("the invites frame answers the request that asked for it", async () => {
  const store = new Store(tmp("coffeehouse-home-"), "/projects/demo");
  const room = { relayUrl: "http://127.0.0.1:9", room: "r1", token: "t", key: newKey(), name: "Me" };
  store.saveRoom(room);
  const conn = new RelayConnection({ store, room });
  conn.ws = { readyState: 1, send() {}, close() {} };
  const asked = conn.admin({ type: "invites" });
  await conn.handle(JSON.stringify({ type: "invites", invites: [{ createdBy: "Alice", expiresAt: 5, usedBy: null, usedAt: null }] }));
  assert.deepEqual(await asked, [{ createdBy: "Alice", expiresAt: 5, usedBy: null, usedAt: null }]);
  conn.close();
});

test("publishRoom refuses a private room", () => {
  const home = tmp("coffeehouse-home-");
  const dir = tmp("proj-");
  fs.mkdirSync(path.join(dir, ".git"));
  const store = new Store(home, dir);
  store.saveRoom({ ...INVITE, name: "Me", member: "m".repeat(43) });
  store.updateState({ visibility: "private" });
  assert.deepEqual(publishRoom(store, os.tmpdir()), { ok: false, why: "a private room can't be published: its invites are one-time" });
  assert.equal(fs.existsSync(path.join(dir, ".coffeehouse.json")), false);
});
