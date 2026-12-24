// A new person's first todos (first-todos.mjs): begun once, said in the pane
// while Trail looks, and five at most. The look itself is the package's
// (test/first-todos.test.ts).

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { readFeed } from "../src/feed.mjs";
import { LOOK_MS, lookingIn, lookOf, noteLook, startLook } from "../src/first-todos.mjs";
import { changeOwnTodos } from "../src/own-todos.mjs";
import { startServer } from "./session.mjs";

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "first-todos-")), "rooms");
const own = (home) => readFeed(home).sources.find((s) => s.own);

test("it begins once per person, and never for a list that has held a todo", () => {
  const home = tmp();
  assert.equal(startLook(home), true);
  assert.equal(startLook(home), false);
  noteLook(home, { endedAt: Date.now(), why: "failed" });
  // Not tried again by itself, even though nothing came of it.
  assert.equal(startLook(home), false);

  const used = tmp();
  changeOwnTodos(used, { op: "add", data: { title: "Mine", createdAt: "1" } });
  assert.equal(startLook(used), false);
  changeOwnTodos(used, { op: "delete", num: 1, version: 1 });
  assert.equal(startLook(used), false);
  assert.equal(lookOf(used), null);

  // A list that can't be read as one isn't an empty list.
  const damaged = tmp();
  fs.mkdirSync(damaged);
  fs.writeFileSync(path.join(damaged, "todos.json"), "{ cut short");
  assert.equal(startLook(damaged), false);
});

test("the pane is told where Trail is looking, until it ends or its time is up", () => {
  const home = tmp();
  assert.equal(own(home).looking, undefined);
  const now = Date.now();
  startLook(home, now);
  assert.equal(own(home).looking, "");
  noteLook(home, { where: "Slack and Gmail" });
  assert.equal(own(home).looking, "Slack and Gmail");
  assert.equal(lookingIn(home, now + LOOK_MS - 1), "Slack and Gmail");
  assert.equal(lookingIn(home, now + LOOK_MS), null);
  noteLook(home, { endedAt: now });
  assert.equal(own(home).looking, undefined);
});

test("someone with a board isn't told of a look on Trail's own list", () => {
  const home = tmp();
  startLook(home);
  changeOwnTodos(home, { op: "add", data: { title: "Mine", createdAt: "1" } });
  fs.mkdirSync(path.join(home, "feed"));
  fs.writeFileSync(path.join(home, "feed", "board.json"), JSON.stringify({ source: "Todo board", todos: [] }));
  assert.equal(own(home).looking, undefined);
});

test("the server that run is given has one tool, and adds five in all whatever it is asked", async (t) => {
  const home = tmp();
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "first-todos-cwd-"));
  const s = await startServer({ home: path.dirname(home), cwd, env: { TRAIL_ROOMS_HOME: home, COFFEEHOUSE_CLIENT_FEATURES: "commands", TRAIL_FIRST_TODOS: "1", CLAUDE_CONFIG_DIR: path.join(cwd, "claude") } });
  t.after(() => s.client.close());
  assert.deepEqual((await s.client.listTools()).tools.map((x) => x.name), ["add_todos"]);
  const some = (n, from) => ({ todos: Array.from({ length: n }, (_, i) => ({ title: `Todo ${from + i}` })) });
  assert.match((await s.call("add_todos", some(3, 1))).text, /^Added 3 todos/);
  assert.match((await s.call("add_todos", some(9, 4))).text, /^Added 2 todos/);
  assert.match((await s.call("add_todos", some(1, 20))).text, /^Nothing new to add/);
  assert.deepEqual(readFeed(home).todos.map((x) => x.title), ["Todo 1", "Todo 2", "Todo 3", "Todo 4", "Todo 5"]);
});
