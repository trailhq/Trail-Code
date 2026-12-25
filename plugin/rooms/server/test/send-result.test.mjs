// A send either reaches the relay or says why not. Nothing is kept to go out
// later: a message held in this process's memory was lost when the session
// closed, and one that survived went out hours later, out of its context.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { newKey } from "../src/crypto.mjs";
import { RelayConnection } from "../src/relay-client.mjs";
import { Store } from "../src/store.mjs";

function connection() {
  const store = new Store(fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-send-")), "/projects/demo");
  const room = { relayUrl: "http://x", room: "r1", token: "t", key: newKey(), name: "Me" };
  store.saveRoom(room);
  const conn = new RelayConnection({ store, room });
  const sent = [];
  return { conn, sent, open: () => (conn.ws = { readyState: 1, send: (wire) => sent.push(JSON.parse(wire)) }) };
}

test("a send the relay confirms gives its number", async () => {
  const { conn, sent, open } = connection();
  open();
  const result = conn.send({ kind: "tell", body: "pushed" });
  // It goes out once it is encrypted, however long that takes here.
  while (!sent.length) await new Promise((r) => setTimeout(r, 5));
  await conn.handle(JSON.stringify({ type: "msg", seq: 7, ts: 0, from: "Me", id: sent[0].id, payload: sent[0].payload }));
  assert.equal(await result, 7);
});

test("a send with no connection is refused, and nothing is kept to go out later", async () => {
  const { conn, sent, open } = connection();
  conn.lastError = "relay not reachable";
  await assert.rejects(conn.send({ kind: "tell", body: "pushed" }, 50), /not connected to the relay \(relay not reachable\)/);
  assert.equal(conn.pending.size, 0);
  open();
  conn.ws.onopen?.();
  assert.deepEqual(sent, [], "nothing goes out on the next connection");
});

test("a send made while the connection is opening goes out once it opens", async () => {
  const { conn, sent } = connection();
  const result = conn.send({ kind: "tell", body: "pushed" }, 1000);
  await new Promise((r) => setTimeout(r, 10));
  // What the connection's open does: the frames waiting for it go out.
  conn.ws = { readyState: 1, send: (wire) => sent.push(JSON.parse(wire)) };
  conn.flushWaiting();
  assert.equal(sent.length, 1);
  await conn.handle(JSON.stringify({ type: "msg", seq: 3, ts: 0, from: "Me", id: sent[0].id, payload: sent[0].payload }));
  assert.equal(await result, 3);
});

test("the relay's refusal of a send names it, and is that send's answer, not an owner action's", async () => {
  const { conn, sent, open } = connection();
  open();
  const result = conn.send({ kind: "tell", body: "pushed" });
  // It goes out once it is encrypted, however long that takes here.
  while (!sent.length) await new Promise((r) => setTimeout(r, 5));
  let ownerAction = null;
  conn.waiters.push({ resolve: () => (ownerAction = "resolved"), reject: () => (ownerAction = "rejected") });
  await conn.handle(JSON.stringify({ type: "error", error: "room is full; start a new room", id: sent[0].id }));
  await assert.rejects(result, /^Error: room is full/);
  assert.equal(ownerAction, null, "the owner action still waits for its own answer");
  assert.equal(conn.pending.size, 0);
});

test("a send the relay never confirms says it may have arrived, and isn't sent again", async () => {
  const { conn, sent, open } = connection();
  open();
  await assert.rejects(conn.send({ kind: "tell", body: "pushed" }, 50), /didn't confirm.*may still have arrived/i);
  assert.equal(conn.pending.size, 0);
  assert.equal(sent.length, 1);
});
