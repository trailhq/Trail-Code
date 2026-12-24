// The person's own todo list (own-todos.mjs), kept on this computer for
// someone whose tools write none: every change to it, from as many sessions
// as they have open, and what happens when its file is damaged.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { readFeed } from "../src/feed.mjs";
import { changeOwnTodos, ownTodos } from "../src/own-todos.mjs";

const SCRIPT = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "..", "hooks", "own-todos.mjs");
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "own-todos-")), "rooms");
const file = (home, name = "todos.json") => path.join(home, name);
const onDisk = (home, name) => JSON.parse(fs.readFileSync(file(home, name), "utf8"));
const add = (home, title, more = {}) => changeOwnTodos(home, { op: "add", data: { title, status: "todo", done: false, doneAt: null, createdAt: title, subtasks: [], agents: [], ...more } }).num;
const titles = (home) => readFeed(home).todos.map((t) => `#${t.num} ${t.title}`);

// As the pane runs it: a process of its own for each change.
function run(home, ask) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [SCRIPT], { env: { PATH: process.env.PATH, TRAIL_ROOMS_HOME: home } });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.on("error", reject);
    p.on("close", () => resolve(JSON.parse(out)));
    p.stdin.end(JSON.stringify(ask));
  });
}

test("the first todo makes the list, for the person's eyes only", () => {
  const home = tmp();
  assert.equal(add(home, "Fix the login page"), 1);
  assert.deepEqual(titles(home), ["#1 Fix the login page"]);
  if (process.platform !== "win32") {
    assert.equal(fs.statSync(home).mode & 0o777, 0o700);
    for (const f of ["todos.json", "todos.copy.json"]) assert.equal(fs.statSync(file(home, f)).mode & 0o777, 0o600);
  }
  // Nothing half written is left behind, and no lock.
  assert.deepEqual(fs.readdirSync(home).sort(), ["todos.copy.json", "todos.json"]);
});

test("numbers count up and are never given again, whatever is deleted", () => {
  const home = tmp();
  assert.deepEqual(["One", "Two", "Three"].map((t) => add(home, t)), [1, 2, 3]);
  assert.deepEqual(changeOwnTodos(home, { op: "delete", num: 3, version: 1 }), { ok: true });
  assert.deepEqual(changeOwnTodos(home, { op: "delete", num: 2, version: 1 }), { ok: true });
  assert.equal(add(home, "Four"), 4);
  assert.deepEqual(titles(home), ["#1 One", "#4 Four"]);
});

test("the same add asked for twice is one todo", () => {
  const home = tmp();
  assert.equal(add(home, "Once"), 1);
  assert.equal(add(home, "Once"), 1);
  // Typed again another time, it is another.
  assert.equal(add(home, "Once", { createdAt: "later" }), 2);
});

test("a todo's group, subtasks and session reach the pane; a done one goes to its done ones and stays in the file", () => {
  const home = tmp();
  add(home, "Launch", { link: "https://example.com/launch" });
  add(home, "Tidy");
  const put = (version, data) => assert.deepEqual(changeOwnTodos(home, { op: "update", num: 1, version, data }), { ok: true });
  put(1, { status: "review" });
  put(2, { subtasks: [{ title: "Write it", done: true }, { title: "Ship it", done: false }] });
  put(3, { agents: [{ sessionId: "local_ab-12", title: "Launch", status: "running" }] });
  const [t] = readFeed(home).todos;
  assert.deepEqual([t.status, t.link, t.steps, t.mine, t.owners], ["review", "https://example.com/launch", { done: 1, total: 2 }, true, undefined]);
  assert.deepEqual(t.subtasks, [{ title: "Write it", done: true }, { title: "Ship it", done: false }]);
  assert.deepEqual(t.sessions, [{ id: "local_ab-12", title: "Launch", status: "running" }]);
  put(4, { done: true, status: "done", doneAt: "2026-12-23" });
  assert.deepEqual(titles(home), ["#2 Tidy"]);
  assert.equal(onDisk(home).todos[0].title, "Launch");
  changeOwnTodos(home, { op: "update", num: 2, version: 1, data: { done: true, status: "done", doneAt: "2026-12-23T22:01:07.120Z" } });
  const { todos, done } = readFeed(home);
  assert.deepEqual([todos, done.map((t) => [t.key, t.num, t.title, t.link])], [[], [["@todos:2", "2", "Tidy", undefined], ["@todos:1", "1", "Launch", "https://example.com/launch"]]]);
});

test("sessions adding at the same moment lose nothing, and no two get one number", async () => {
  const home = tmp();
  const said = await Promise.all(Array.from({ length: 12 }, (_, i) => run(home, { op: "add", data: { title: `From session ${i}`, status: "todo", done: false, createdAt: String(i) } })));
  assert.deepEqual(said.map((s) => s.num).sort((a, b) => a - b), Array.from({ length: 12 }, (_, i) => i + 1));
  assert.equal(new Set(readFeed(home).todos.map((t) => t.title)).size, 12);
  assert.deepEqual(onDisk(home), onDisk(home, "todos.copy.json"));
});

test("of two sessions changing one todo at once, the second is told to read it again", async () => {
  const home = tmp();
  add(home, "Launch");
  const change = (title) => run(home, { op: "update", num: 1, version: 1, data: { subtasks: [{ title, done: false }] } });
  const said = await Promise.all([change("Write it"), change("Ship it")]);
  assert.deepEqual(said.map((s) => s.ok).sort(), [false, true]);
  const { todo } = await run(home, { op: "find", num: 1 });
  assert.equal(todo.version, 2);
  assert.equal(todo.subtasks[0].title, said[0].ok ? "Write it" : "Ship it");
  // One deleted meanwhile can't be changed, nor another's number taken for it.
  assert.deepEqual(await run(home, { op: "delete", num: 1, version: 2 }), { ok: true });
  assert.deepEqual(await run(home, { op: "update", num: 1, version: 2, data: { status: "doing" } }), { ok: false });
  assert.deepEqual(await run(home, { op: "find", num: 1 }), { todo: null });
});

const DAMAGE = {
  "cut short": (text) => text.slice(0, text.length / 2),
  empty: () => "",
  "no list": () => '{"todos":{}}',
  "two todos with one number": (text) => text.replace('"num": 2', '"num": 1'),
};
for (const [how, damage] of Object.entries(DAMAGE)) {
  test(`a damaged file (${how}) loses nothing: the list goes on from its copy, and the file is kept`, () => {
    const home = tmp();
    ["One", "Two", "Three"].forEach((t) => add(home, t));
    const broken = damage(fs.readFileSync(file(home), "utf8"));
    fs.writeFileSync(file(home), broken);
    assert.deepEqual(titles(home), ["#1 One", "#2 Two", "#3 Three"]);
    const said = () => readFeed(home).sources[0].problem;
    assert.match(said(), /was damaged/);
    assert.ok(said().endsWith(file(home)));
    // Reading it changes nothing.
    assert.equal(fs.readFileSync(file(home), "utf8"), broken);

    assert.equal(add(home, "Four"), 4);
    assert.deepEqual(titles(home), ["#1 One", "#2 Two", "#3 Three", "#4 Four"]);
    const [kept] = fs.readdirSync(home).filter((n) => n.includes("damaged"));
    assert.equal(fs.readFileSync(file(home, kept), "utf8"), broken);
    assert.ok(said().endsWith(kept));
    if (process.platform !== "win32") assert.equal(fs.statSync(file(home, kept)).mode & 0o777, 0o600);
  });
}

test("the pane says so for a week", () => {
  const home = tmp();
  add(home, "One");
  fs.writeFileSync(file(home), "");
  const now = Date.now();
  changeOwnTodos(home, { op: "update", num: 1, version: 1, data: { status: "doing" } }, now);
  assert.ok(ownTodos(home, now + 5 * 24 * 3600_000).damaged);
  assert.equal(ownTodos(home, now + 9 * 24 * 3600_000).damaged, null);
});

test("with the copy damaged too, both are kept and no number is given again", () => {
  const home = tmp();
  ["One", "Two", "Three"].forEach((t) => add(home, t));
  for (const f of ["todos.json", "todos.copy.json"]) fs.writeFileSync(file(home, f), fs.readFileSync(file(home, f), "utf8").slice(0, -30));
  assert.match(readFeed(home).sources[0].problem, /was damaged/);
  assert.equal(add(home, "Four"), 4);
  const kept = fs.readdirSync(home).filter((n) => n.includes("damaged"));
  assert.equal(kept.length, 2);
  for (const n of kept) assert.match(fs.readFileSync(file(home, n), "utf8"), /"Two"/);
});

test("a list whose file is gone comes back from its copy", () => {
  const home = tmp();
  add(home, "One");
  fs.rmSync(file(home));
  assert.deepEqual(titles(home), ["#1 One"]);
  assert.equal(add(home, "Two"), 2);
  assert.deepEqual(titles(home), ["#1 One", "#2 Two"]);
});

test("a list that can't be opened is said, never shown empty or written over", { skip: process.platform === "win32" || process.getuid?.() === 0 }, async () => {
  const home = tmp();
  add(home, "One");
  fs.chmodSync(file(home), 0);
  assert.match(readFeed(home).sources[0].problem, /couldn’t be read \(EACCES\)/);
  assert.match((await run(home, { op: "add", data: { title: "Two", createdAt: "2" } })).why, /couldn’t be written \(EACCES\)/);
  fs.chmodSync(file(home), 0o600);
  assert.deepEqual(titles(home), ["#1 One"]);
});
