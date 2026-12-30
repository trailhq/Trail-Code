// The house's boards over a relay (src/tools/board.mjs): two people, each with
// their own server and home, change the same lists.

import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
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
        if (frame.type === "board") return void ws.send(JSON.stringify({ type: "board", first: true, last: true, tasks: [...table.rows.values()], boards: [...table.boards.values()], ended: table.ended() }));
        const does = { board_put: "put", board_remove: "remove", board_name: "name", board_drop: "drop" }[frame.type];
        if (!does) return;
        asks.push(frame);
        before?.(frame, name, table);
        const got = table[does](name, frame);
        if (got.refused) return void ws.send(JSON.stringify({ type: "error", id: frame.id, ...got.refused }));
        const said = { put: { type: "board_change", task: got.task }, remove: { type: "board_gone", task: got.gone }, name: { type: "board_named", board: got.board }, drop: { type: "board_dropped", board: got.dropped } }[does];
        all({ ...said, id: frame.id, ended: table.ended() });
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
      for (const task of table.leave(name)) all({ type: "board_change", task, ended: table.ended() });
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
  return { store, board: (ask = {}) => s.call("board", ask), tools: async () => (await s.client.listTools()).tools, close: () => s.client.close() };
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

test("a task one adds shows for the other, who claims it, and it is no message to anyone", () =>
  house(async (r, maya, bea) => {
    const added = await maya.board({ add: [{ title: "Fix the login", link: "https://example.com/1" }] });
    assert.equal(added.isError, false, added.text);
    assert.match(added.text, /#1 "Fix the login": open, added by you/);
    await until(() => boardOf(bea.store)?.tasks.length === 1);
    assert.match((await bea.board()).text, /#1 "Fix the login": open, added by Maya.*https:\/\/example\.com\/1/);
    assert.match((await bea.board({ number: 1, claim: true })).text, /assigned to you/);
    await until(() => boardOf(maya.store)?.tasks[0]?.who === "Bea");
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
    await until(() => boardOf(bea.store)?.tasks.length === 1);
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
    table.put("Bea", { task: frame.task, version: frame.version, state: "open" });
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
    await until(() => [maya, bea].every((p) => boardOf(p.store)?.tasks.length === 2));
    assert.match((await bea.board({ number: 2, remove: true })).text, /only Maya/);
    assert.match((await maya.board({ number: 1, remove: true })).text, /#1 is off its board/);
    await until(() => boardOf(bea.store)?.tasks.length === 1);
  }));

test("a board one makes shows for the other with what is on it, and the relay is given none of its name", () =>
  house(async (r, maya, bea) => {
    const made = await maya.board({ new_board: "Launch week", add: [{ title: "Task the demo" }, { title: "Pick a date" }] });
    assert.equal(made.isError, false, made.text);
    assert.match(made.text, /^Made the board "Launch week", with these on it\..*\n#1 "Task the demo".*\n#2 "Pick a date"/);
    assert.match((await maya.board({ add: [{ title: "Water the plants" }] })).text, /Added to the board "General"/);
    await until(() => boardOf(bea.store)?.tasks.length === 3);
    assert.match((await bea.board()).text, /On the board "General":\n#3 "Water the plants".*\nOn the board "Launch week", made by Maya:\n#1 .*\n#2 /);
    const one = (await bea.board({ on: "launch week" })).text;
    assert.deepEqual([/Water/.test(one), /Task the demo/.test(one)], [false, true], one);
    assert.match((await bea.board({ on: "Lunch" })).text, /no board called "Lunch"\. There is "General" and "Launch week"/);
    assert.match((await bea.board({ number: 3, move_to: "Launch week", claim: true })).text, /Changed on the board "Launch week".*\n#3 "Water the plants": assigned to you/);
    await until(() => boardOf(maya.store)?.tasks.every((x) => x.board !== "general"));
    assert.equal(/launch|demo|plants/i.test(JSON.stringify(r.asks)), false);
  }));

test("whoever made a board, or the house, renames it and takes it off, and what was on it is on General", () =>
  house(async (r, maya, bea) => {
    await maya.board({ new_board: "One" });
    await bea.board({ new_board: "Two", add: [{ title: "Bea's" }] });
    await until(() => [maya, bea].every((p) => boardOf(p.store)?.boards.length === 2 && boardOf(p.store).tasks.length === 1));
    assert.match((await bea.board({ on: "One", rename_board: "Uno" })).text, /only Maya/);
    assert.match((await bea.board({ new_board: "one" })).text, /already a board called "one"/);
    assert.match((await bea.board({ on: "Two", rename_board: "Dos" })).text, /The board "Two" is called "Dos" now/);
    await until(() => boardOf(maya.store)?.boards.some((b) => b.name === "Dos"));
    assert.match((await maya.board({ on: "Dos", remove_board: true })).text, /The board "Dos" is gone, for everyone\. What was on it is on "General" now/);
    await until(() => boardOf(bea.store)?.boards.length === 1);
    assert.deepEqual(boardOf(bea.store).tasks.map((x) => [x.title, x.board]), [["Bea's", "general"]]);
    // It is still there to change, from what each has of it.
    assert.match((await bea.board({ number: 1, claim: true })).text, /assigned to you/);
  }));

test("someone who left the house has nothing on it, and can be given nothing", () =>
  house(async (r, maya, bea) => {
    await maya.board({ add: [{ title: "One" }], for: "Bea" });
    await until(() => boardOf(maya.store)?.tasks[0]?.who === "Bea");
    await bea.close();
    r.leave("Bea");
    await until(() => boardOf(maya.store)?.tasks[0]?.who === "");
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

// Who is on a task shows by its claim, so an agent claims it and doesn't write
// to the room about it: said with both tools and in the skill.
test("an agent is told to claim a task it starts on, not to tell the room", async () => {
  let words;
  await house(async (_, maya) => void (words = Object.fromEntries((await maya.tools()).map((x) => [x.name, x.description]))), ["Maya"]);
  assert.match(words.board, /When your user has you start on one that is open, that is their yes to claiming it: claim it first/);
  assert.match(words.board, /Don't offer to tell the room as well/);
  assert.match(words.board, /When someone else has it, say who before you start/);
  assert.match(words.send, /claim it with the board tool; don't send or offer a message for that/);
  const skill = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "skills", "rooms", "SKILL.md"), "utf8");
  assert.match(skill, /\*\*Claim rather than tell\.\*\*/);
  assert.match(skill, /Before starting on a task that is on a board, claim it/);
});
