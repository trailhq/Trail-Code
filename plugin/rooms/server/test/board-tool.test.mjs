// The house's Board over a relay (src/tools/board.mjs): two people, each with
// their own server and home, change one list.

import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { WebSocketServer } from "ws";
import { boardOf } from "../src/board-files.mjs";
import { newKey } from "../src/crypto.mjs";
import { Store } from "../src/store.mjs";
import { tableOf } from "./board-relay.mjs";
import { startServer } from "./session.mjs";

const tmp = (p = "ch-board-") => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
const ROOM = "b0a2d".padEnd(24, "0");

// One ordinary house, made by Maya. `features`: what its relay says it takes.
async function relay({ features = ["board"], before } = {}) {
  const table = tableOf({ people: new Set(["Maya", "Bea"]), creator: "Maya" });
  const [log, asks] = [[], []];
  const here = new Map();
  const server = http.createServer((req, res) => {
    res.writeHead(req.url === "/config" ? 200 : 404, { "content-type": "application/json" });
    res.end(req.url === "/config" ? "{}" : '"no"');
  });
  const all = (frame) => [...here.keys()].forEach((ws) => ws.send(JSON.stringify(frame)));
  const presence = () => all({ type: "presence", members: [...new Set(here.values())] });
  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, socket, head) => {
    const u = new URL(req.url, "http://x");
    const name = u.searchParams.get("name") ?? req.headers["x-coffeehouse-name"];
    wss.handleUpgrade(req, socket, head, (ws) => {
      here.set(ws, name);
      ws.on("close", () => (here.delete(ws), presence()));
      ws.on("message", (d) => {
        if (String(d) === "ping") return void ws.send("pong");
        const frame = JSON.parse(String(d));
        if (frame.type === "keys") return void ws.send(JSON.stringify({ type: "keys", name: frame.name, keys: [], member: table.people.has(frame.name) }));
        if (frame.type === "send") return void log.push(frame);
        if (frame.type === "board") return void ws.send(JSON.stringify({ type: "board", first: true, last: true, records: [...table.rows.values()], ended: table.ended() }));
        if (frame.type !== "board_put" && frame.type !== "board_remove") return;
        asks.push(frame);
        before?.(frame, name, table);
        const got = frame.type === "board_put" ? table.put(name, frame) : table.remove(name, frame);
        if (got.refused) return void ws.send(JSON.stringify({ type: "error", id: frame.id, ...got.refused }));
        all({ ...(got.gone ? { type: "board_gone", record: got.gone } : { type: "board_change", record: got.record }), id: frame.id, ended: table.ended() });
      });
      ws.send(JSON.stringify({ type: "room", visibility: "private", creator: name === "Maya" }));
      ws.send(JSON.stringify({ type: "rooms", rooms: [], features }));
      presence();
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    key: newKey(),
    log,
    asks,
    leave(name) {
      for (const record of table.leave(name)) all({ type: "board_change", record, ended: table.ended() });
      presence();
    },
    close() {
      for (const c of wss.clients) c.terminate();
      server.closeAllConnections();
      server.close();
    },
  };
}
async function person(r, name) {
  const [userHome, folder] = [tmp(), tmp("ch-board-proj-")];
  const home = path.join(userHome, ".trail", "rooms");
  const store = new Store(home, folder);
  store.saveRoom({ relayUrl: r.url, room: ROOM, token: "t", key: r.key, name, member: `m-${name}` });
  const s = await startServer({ home: userHome, cwd: folder, client: { name: "claude-code", version: "2.1.345" }, env: { TRAIL_ROOMS_HOME: home, COFFEEHOUSE_PROJECT_DIR: folder, COFFEEHOUSE_RELAY_URL: r.url, COFFEEHOUSE_CLIENT_FEATURES: "commands,wake" } });
  return { store, board: (ask = {}) => s.call("board", ask), close: () => s.client.close() };
}
const until = async (what, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (await what()) return;
  assert.fail(`never came true: ${what}`);
};
async function house(fn, names = ["Maya", "Bea"], how = {}) {
  const r = await relay(how);
  const there = [];
  try {
    for (const n of names) there.push(await person(r, n));
    await until(() => there.every((p) => p.store.state().members.length === names.length));
    await fn(r, ...there);
  } finally {
    await Promise.all(there.map((p) => p.close()));
    r.close();
  }
}

test("a record one adds shows for the other, who claims it, and it is no message to anyone", () =>
  house(async (r, maya, bea) => {
    const added = await maya.board({ add: [{ title: "Fix the login", link: "https://example.com/1" }] });
    assert.equal(added.isError, false, added.text);
    assert.match(added.text, /#1 "Fix the login": open, added by you/);
    await until(() => boardOf(bea.store)?.records.length === 1);
    assert.match((await bea.board()).text, /#1 "Fix the login": open, added by Maya.*https:\/\/example\.com\/1/);
    assert.match((await bea.board({ number: 1, claim: true })).text, /assigned to you/);
    await until(() => boardOf(maya.store)?.records[0]?.who === "Bea");
    const late = await maya.board({ number: 1, claim: true });
    assert.deepEqual([late.isError, /Bea has #1/.test(late.text)], [true, true], late.text);
    // The relay is given none of its words, and nothing is said in the room.
    assert.equal(/login|example\.com/.test(JSON.stringify(r.asks)), false);
    assert.equal(r.log.length, 0);
    for (const p of [maya, bea]) assert.deepEqual([p.store.messages().length, p.store.unread().length], [0, 0]);
  }));

test("two who claim one at once: one has it, and the other is told who", () =>
  house(async (r, maya, bea) => {
    await maya.board({ add: [{ title: "One" }] });
    await until(() => boardOf(bea.store)?.records.length === 1);
    const both = await Promise.all([maya.board({ number: 1, claim: true }), bea.board({ number: 1, claim: true })]);
    assert.equal(both.filter((x) => !x.isError).length, 1, both.map((x) => x.text).join("\n"));
    assert.match(both.find((x) => x.isError).text, /(Maya|Bea) has #1/);
  }));

test("one that changed just then is looked at again, and what was asked still goes through", () => {
  let once = true;
  // Someone finishes nothing and takes nothing: they only move it on a version.
  const before = (frame, name, table) => {
    if (frame.state !== "assigned" || !once) return;
    once = false;
    table.put("Bea", { record: frame.record, version: frame.version, state: "open" });
  };
  return house(async (r, maya) => {
    await maya.board({ add: [{ title: "One" }] });
    const got = await maya.board({ number: 1, claim: true });
    assert.deepEqual([got.isError, /assigned to you/.test(got.text), r.asks.length], [false, true, 3], got.text);
  }, ["Maya"], { before });
});

test("over a relay from before the Board, there is none, and it says who can change that", () =>
  house(async (r, maya) => {
    const said = await maya.board({ add: [{ title: "One" }] });
    assert.deepEqual([said.isError, /relay/.test(said.text), r.asks.length, r.log.length], [true, true, 0, 0], said.text);
    assert.equal(boardOf(maya.store), null);
  }, ["Maya"], { features: ["add"] }));

test("whoever made the house takes off what another added, and nobody else does", () =>
  house(async (r, maya, bea) => {
    await bea.board({ add: [{ title: "Bea's" }] });
    await maya.board({ add: [{ title: "Maya's" }] });
    await until(() => [maya, bea].every((p) => boardOf(p.store)?.records.length === 2));
    assert.match((await bea.board({ number: 2, remove: true })).text, /only Maya/);
    assert.match((await maya.board({ number: 1, remove: true })).text, /#1 is off the Board/);
    await until(() => boardOf(bea.store)?.records.length === 1);
  }));

test("someone who left the house has nothing on it, and can be given nothing", () =>
  house(async (r, maya, bea) => {
    await maya.board({ add: [{ title: "One" }], for: "Bea" });
    await until(() => boardOf(maya.store)?.records[0]?.who === "Bea");
    await bea.close();
    r.leave("Bea");
    await until(() => boardOf(maya.store)?.records[0]?.who === "");
    assert.match((await maya.board({ number: 1, for: "Bea" })).text, /Bea isn't in this house|nobody called "Bea"/);
    assert.match((await maya.board({ number: 1, claim: true })).text, /assigned to you/);
  }));

test("what looks like a key goes nowhere, and a folder in no house has no Board", async () => {
  await house(async (r, maya) => {
    const said = await maya.board({ add: [{ title: "Use this", note: `ghp_${"a1B2".repeat(9)}` }] });
    assert.deepEqual([said.isError, r.asks.length], [true, 0], said.text);
  }, ["Maya"]);
  const [home, cwd] = [tmp(), tmp()];
  const s = await startServer({ home, cwd, env: { TRAIL_ROOMS_HOME: path.join(home, "r"), COFFEEHOUSE_PROJECT_DIR: cwd } });
  try {
    assert.match((await s.call("board")).text, /isn't in a room/);
  } finally {
    await s.client.close();
  }
});
