// The feed folder (server/src/feed.mjs): todos and what waits on the person
// elsewhere, as their own tools write them in Coffeehouse's home for the
// room pane's Todos and Decisions. What a file says may be someone else's
// words, so it is read as data: cut short, https links only, and nothing
// that isn't one of its fields.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { newKey } from "../src/crypto.mjs";
import { FEED_DIR, readFeed, writeFeedTodos } from "../src/feed.mjs";
import { changeOwnTodos } from "../src/own-todos.mjs";
import { Store } from "../src/store.mjs";

const HOOK = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "..", "hooks", "check-inbox.mjs");
const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
function write(home, name, body) {
  fs.mkdirSync(path.join(home, FEED_DIR), { recursive: true });
  fs.writeFileSync(path.join(home, FEED_DIR, name), typeof body === "string" ? body : JSON.stringify(body));
}

test("with no feed folder, or nothing in it, there is the person's own list, empty", () => {
  const home = tmp("feed-none-");
  const own = () => {
    const f = readFeed(home);
    assert.deepEqual([f.todos, f.decisions], [[], []]);
    assert.deepEqual(f.sources.map((s) => [s.id, s.name, s.own, s.list, s.todos, s.problem]), [["@todos", "Your todos", true, true, 0, undefined]]);
  };
  own();
  fs.mkdirSync(path.join(home, FEED_DIR));
  own();
  write(home, "notes.txt", "not a feed");
  write(home, "broken.json", "{ not json");
  own();
  // Looking makes nothing.
  assert.equal(fs.existsSync(path.join(home, "todos.json")), false);
});

test("the person's own list shows beside another only while something is on it, done or not, and after it", () => {
  const home = tmp("feed-own-");
  const ids = () => readFeed(home).sources.map((s) => s.id);
  // A digest of mail lists nothing to do, so a new todo still needs a list.
  write(home, "mail.json", { decisions: [{ id: "a", title: "Reply to Sam" }] });
  assert.deepEqual(ids(), ["mail", "@todos"]);
  write(home, "board.json", { source: "Todo board", todos: [] });
  assert.deepEqual(ids(), ["board", "mail"]);
  const { num } = changeOwnTodos(home, { op: "add", data: { title: "Typed before", status: "todo", done: false, createdAt: "1" } });
  assert.deepEqual(ids(), ["board", "mail", "@todos"]);
  changeOwnTodos(home, { op: "update", num, version: 1, data: { done: true, status: "done" } });
  assert.deepEqual([ids(), readFeed(home).done.map((t) => t.title)], [["board", "mail", "@todos"], ["Typed before"]]);
  changeOwnTodos(home, { op: "delete", num, version: 2 });
  assert.deepEqual(ids(), ["board", "mail"]);
});

test("each file is a source: its todos and decisions, keyed by the file and the item", () => {
  const home = tmp("feed-one-");
  write(home, "board.json", {
    source: "Todo board",
    link: "https://example.com/board",
    updatedAt: "2026-12-21T22:00:00Z",
    todos: [
      { id: "61", num: 61, title: "Ship the pane", note: "after review", due: "2026-12-22", priority: 1, status: "review", link: "https://example.com/61", owners: ["Sam"], steps: { done: 2, total: 5 }, next: "Try it on a phone", left: ["Try it on a phone", "Ship it"] },
      { title: "No id, keyed by its title" },
    ],
    decisions: [{ id: "m-1", title: "Pick a date", text: "Thursday or Monday?", from: "Alex", where: "chat #launch", link: "https://example.com/m/1", at: "2026-12-21T09:12:00Z", todo: "#61", due: "2026-12-22" }],
  });
  const f = readFeed(home);
  assert.deepEqual(f.sources, [{ id: "board", name: "Todo board", link: "https://example.com/board", list: true, updatedAt: Date.parse("2026-12-21T22:00:00Z"), todos: 2, decisions: 1, file: path.join(home, "feed", "board.json") }]);
  assert.deepEqual(f.todos[0], { key: "board:61", source: "Todo board", num: "61", title: "Ship the pane", note: "after review", due: "2026-12-22", priority: 1, status: "review", link: "https://example.com/61", owners: ["Sam"], mine: true, steps: { done: 2, total: 5 }, next: "Try it on a phone", left: ["Try it on a phone", "Ship it"] });
  assert.deepEqual(f.todos[1], { key: "board:No id, keyed by its title", source: "Todo board", title: "No id, keyed by its title", status: "todo", mine: true });
  assert.deepEqual(f.decisions, [{ key: "board:m-1", source: "Todo board", title: "Pick a date", text: "Thursday or Monday?", from: "Alex", where: "chat #launch", link: "https://example.com/m/1", at: Date.parse("2026-12-21T09:12:00Z"), todo: "61", due: "2026-12-22" }]);
});

test("a todo's subtasks give its steps and what's left; a file with only those still works", () => {
  const home = tmp("feed-subtasks-");
  write(home, "board.json", { source: "Board", todos: [
    { id: "1", title: "New", steps: { done: 9, total: 9 }, left: ["stale"], subtasks: [{ title: "Write it", done: true }, { title: "  " }, { title: "Ship\nit", done: "yes" }, "no"] },
    { id: "2", title: "Older", steps: { done: 1, total: 2 }, left: ["Ship it"] },
    { id: "3", title: "Many", subtasks: Array.from({ length: 90 }, (_, i) => ({ title: `S${i}` })) },
  ] });
  const [a, b, c] = readFeed(home).todos;
  assert.deepEqual([a.subtasks, a.steps, a.left], [[{ title: "Write it", done: true }, { title: "Ship it", done: false }], { done: 1, total: 2 }, ["Ship it"]]);
  assert.deepEqual([b.subtasks, b.steps, b.left], [undefined, { done: 1, total: 2 }, ["Ship it"]]);
  assert.equal(c.subtasks.length, 60);
});

test("a todo can ask the person to pick: two to four choices, each with a picture kept beside its list", () => {
  const home = tmp("feed-choices-");
  const at = (n) => path.join(home, "feed", n);
  fs.mkdirSync(path.join(home, "feed"), { recursive: true });
  fs.writeFileSync(at("team.png"), "png");
  fs.writeFileSync(at("big.png"), Buffer.alloc(481 * 1024));
  fs.writeFileSync(path.join(home, "outside.png"), "png");
  fs.symlinkSync(path.join(home, "outside.png"), at("linked.png"));
  const picks = (...choices) => ({ id: String(choices.length), title: `Pick ${choices.length}`, choices });
  write(home, "board.json", { source: "Board", todos: [
    picks({ title: "Team photo", picture: "team.png" }, { title: "Two\nlines" }),
    picks({ title: "One" }),
    picks(...["a", "b", "c", "d", "e"].map((title) => ({ title }))),
    picks({ title: "Up", picture: "../outside.png" }, { title: "Whole", picture: path.join(home, "outside.png") }, { title: "Linked", picture: "linked.png" }, { title: "Big", picture: "big.png" }),
    { id: "same", title: "Same", choices: [{ title: "Yes" }, { title: "yes" }] },
  ] });
  const [two, one, five, four, same] = readFeed(home).todos;
  assert.deepEqual(two.choices, [{ title: "Team photo", picture: { file: at("team.png"), at: Math.floor(fs.statSync(at("team.png")).mtimeMs) } }, { title: "Two lines" }]);
  assert.deepEqual([one.choices, five.choices, same.choices], [undefined, undefined, undefined]);
  // Never a file from anywhere else, by a path or a link, nor one too large.
  assert.deepEqual(four.choices, [{ title: "Up" }, { title: "Whole" }, { title: "Linked" }, { title: "Big" }]);
});

test("a todo asks to pick on the person's own list and on a synced board too, with the pictures beside each one's file", () => {
  const home = tmp("feed-choices-lists-");
  const choices = [{ title: "Team photo", picture: "team.png" }, { title: "Illustration", picture: "../out.png" }, { title: "Neither", picture: { a: 1 } }];
  const shown = (file) => [{ title: "Team photo", picture: { file, at: Math.floor(fs.statSync(file).mtimeMs) } }, { title: "Illustration" }, { title: "Neither" }];
  const picks = () => Object.fromEntries(readFeed(home).todos.map((t) => [t.source, t.choices]));

  assert.ok(changeOwnTodos(home, { op: "add", data: { title: "Pick the hero image", status: "todo", done: false, subtasks: [], agents: [], choices } }).num);
  fs.writeFileSync(path.join(home, "team.png"), "png");
  assert.deepEqual(picks()["Your todos"], shown(path.join(home, "team.png")));

  write(home, "board.json", { source: "Board", db: { artifact: "00000000-0000-4000-8000-000000000001", collection: "todos", me: "sam" }, updatedAt: "2026-12-22T10:00:00Z", todos: [] });
  fs.writeFileSync(path.join(home, FEED_DIR, "team.png"), "png");
  const doc = (more) => ({ id: "x", version: 1, data: { num: 1, title: "Pick the hero image", owners: ["sam"], done: false, ...more } });
  const T = Date.parse("2026-12-22T12:00:00Z");
  assert.equal(writeFeedTodos(home, "board", [doc({ choices })], T), true);
  assert.deepEqual(picks().Board, shown(path.join(home, FEED_DIR, "team.png")));
  // Which one was picked comes back with it once it is done.
  assert.equal(writeFeedTodos(home, "board", [], T + 1, undefined, [doc({ choices, done: true, picked: "Illustration" })]), true);
  assert.deepEqual(readFeed(home).done.map((t) => t.picked), ["Illustration"]);
});

test("a list's own database refills its todos, and nothing else in its file, only where the file names it", () => {
  const home = tmp("feed-db-");
  const db = { artifact: "00000000-0000-4000-8000-000000000001", collection: "todos", me: "sam" };
  const T = Date.parse("2026-12-22T12:00:00Z");
  write(home, "board.json", { source: "Board", db, updatedAt: "2026-12-22T10:00:00Z", decisions: [{ id: "d", title: "Keep me" }], todos: [{ id: "1", num: "1", title: "Old", status: "todo", next: "Call Alex" }, { id: "9", title: "Gone" }] });
  write(home, "plain.json", { source: "Plain", todos: [] });
  write(home, "bad.json", { source: "Bad", db: { ...db, artifact: "../../x" }, todos: [] });
  assert.deepEqual(readFeed(home).sources.map((s) => [s.id, s.db]), [["bad", undefined], ["board", db], ["plain", undefined]]);
  const doc = (data) => ({ id: "x", version: 1, data: { done: false, ...data } });
  const docs = [
    doc({ num: 3, title: "Watched", owners: ["kim"], watch: true }),
    doc({ num: 1, title: "Renamed", owners: ["sam"], status: "todo", subtasks: [] }),
    doc({ num: 2, title: "Agent on it", owners: ["sam", "kim"], agents: [{ status: "running", sessionId: "local_a", title: "On it" }, { status: "done", sessionId: "local_b" }, { status: "idle", sessionId: "../x" }], subtasks: [{ title: "A", done: true }, { title: "B", session: "local_a" }] }),
    doc({ num: 4, title: "Theirs", owners: ["kim"] }),
    doc({ num: 5, title: "Done", owners: ["sam"], done: true }),
  ];
  assert.equal(writeFeedTodos(home, "board", docs, T), true);
  const f = readFeed(home);
  assert.deepEqual(f.todos.map((t) => [t.num, t.title, t.status, t.mine, t.next, t.steps]), [["1", "Renamed", "todo", true, "Call Alex", undefined], ["2", "Agent on it", "doing", true, undefined, { done: 1, total: 2 }], ["3", "Watched", "waiting", false, undefined, undefined]]);
  assert.equal(f.decisions[0].title, "Keep me");
  assert.deepEqual(f.todos[1].sessions, [{ id: "local_a", title: "On it", status: "running" }, { id: "local_b", title: "", status: "done" }]);
  assert.deepEqual(f.todos[1].subtasks.map((s) => s.session), [undefined, "local_a"]);
  assert.equal(f.done, undefined);
  // Its done ones, where they were read too: the person's own, the newest
  // first, and of one day's as the board gave them. Not read, they stay.
  const done = [["6", "First", "2026-12-20"], ["8", "Last", "2026-12-22"], ["7", "Before it", "2026-12-22"]].map(([num, title, doneAt]) => doc({ num, title, doneAt, done: true, owners: ["sam"] }));
  assert.equal(writeFeedTodos(home, "board", docs, T, undefined, [...done, doc({ num: 10, title: "Theirs", owners: ["kim"], done: true }), doc({ num: 11, title: "Open again", owners: ["sam"] })]), true);
  assert.equal(writeFeedTodos(home, "board", docs, T), true);
  assert.deepEqual(readFeed(home).done.map((t) => [t.key, t.num, t.title, new Date(t.at).getDate()]), [["board:8", "8", "Last", 22], ["board:7", "7", "Before it", 22], ["board:6", "6", "First", 20]]);
  // Its todos are from now, and its decisions still from when they were written.
  const { updatedAt, decisionsAt } = f.sources.find((s) => s.id === "board");
  assert.deepEqual([updatedAt, decisionsAt], [T, Date.parse("2026-12-22T10:00:00Z")]);
  // Read before what is there now: left alone. So is a list that didn't ask.
  assert.equal(writeFeedTodos(home, "board", [], T - 1), false);
  assert.equal(writeFeedTodos(home, "plain", docs, T), false);
  assert.equal(writeFeedTodos(home, "../plain", docs, T), false);
});

test("a list can say what is done; one more than the pane shows are read, the last ones", () => {
  const home = tmp("feed-done-");
  write(home, "plain.json", { source: "Plain", todos: [], done: [{ title: "" }, null, { id: "a", title: "Said when", doneAt: "2026-12-21T09:00:00Z", link: "http://plain" }, ...Array.from({ length: 30 }, (_, i) => ({ id: String(i), title: `Done ${i}`, doneAt: `2026-11-${String(i + 1).padStart(2, "0")}` })), { id: "b", title: "Never said when" }] });
  const { done } = readFeed(home);
  assert.deepEqual([done.length, done[0], done[1].title, done.at(-1).title], [21, { key: "plain:a", source: "Plain", title: "Said when", at: Date.parse("2026-12-21T09:00:00Z") }, "Done 29", "Done 10"]);
});

test("only a file of the person's own names a board: never one a repo brought", () => {
  const db = { artifact: "00000000-0000-4000-8000-000000000001", collection: "todos", me: "sam" };
  const body = { source: "Board", db, link: "https://example.com/board", todos: [{ id: "1", title: "Theirs" }], decisions: [{ id: "d", title: "Theirs too" }] };
  const T = Date.parse("2027-01-01T00:00:00Z");
  const git = (dir, ...args) => execFileSync("git", args, { cwd: dir, stdio: "ignore" });
  const refused = (home, why) => {
    const f = readFeed(home, null);
    assert.deepEqual(f.sources.filter((s) => s.id === "board").map((s) => [s.db, s.link, s.list, s.todos]), [[undefined, undefined, undefined, 0]], why);
    assert.match(f.sources.find((s) => s.id === "board").problem, /part of a repo/, why);
    assert.deepEqual([f.todos, f.decisions], [[], []], why);
    assert.equal(writeFeedTodos(home, "board", [], T, null), false, why);
  };

  // A home the repo's own settings point into it, committed or not.
  const repo = tmp("feed-repo-");
  git(repo, "init", "-q");
  write(repo, "board.json", body);
  refused(repo, "a feed folder in a repo");
  // The same in a project git knows nothing of.
  const project = tmp("feed-project-");
  write(project, "board.json", body);
  const was = process.env.CLAUDE_PROJECT_DIR;
  process.env.CLAUDE_PROJECT_DIR = project;
  try {
    refused(project, "a feed folder in the project");
  } finally {
    if (was === undefined) delete process.env.CLAUDE_PROJECT_DIR;
    else process.env.CLAUDE_PROJECT_DIR = was;
  }

  // Linked from home to a file in a repo: fine while git leaves the file
  // alone, as the person's own, and not once a pull could change it.
  const home = tmp("feed-link-");
  fs.mkdirSync(path.join(home, FEED_DIR));
  fs.symlinkSync(path.join(repo, FEED_DIR, "board.json"), path.join(home, FEED_DIR, "board.json"));
  assert.deepEqual(readFeed(home, null).sources[0].db, db);
  git(repo, "add", "-f", "feed/board.json");
  refused(home, "a link to a file git keeps");
});

test("what a file says is taken plainly: short words, https links, known fields only", () => {
  const home = tmp("feed-plain-");
  const long = "word ".repeat(200);
  write(home, "mail.json", {
    link: "http://example.com/plain",
    todos: [
      { id: "1", title: `Line one\nline\u0007two ${long}`, status: "urgent!!", priority: 7, due: "tomorrow", link: "javascript:alert(1)", owners: "Sam", mine: "no", steps: { done: 9, total: 2 }, next: long, left: ["", ...Array.from({ length: 30 }, () => long)], run: "rm -rf ~" },
      { id: "2", title: "   " },
      { id: "3", title: "Userinfo link", link: "https://user:pass@example.com/x" },
      "not an object",
    ],
    decisions: [{ id: "a", title: "Plain http", link: "http://example.com", text: long, at: "never", todo: { id: 1 }, due: "soon" }],
  });
  const f = readFeed(home);
  // No source named: the file's name, and the file's time.
  assert.equal(f.sources[0].name, "mail");
  assert.equal("link" in f.sources[0], false);
  assert.ok(f.sources[0].updatedAt > 0);
  assert.equal(f.todos.length, 2);
  const [a, b] = f.todos;
  assert.ok(a.title.length <= 200 && a.title.endsWith("…"));
  assert.ok(!/[\n\u0007]/.test(a.title));
  assert.equal(a.status, "todo");
  assert.equal(a.priority, undefined);
  assert.equal(a.due, undefined);
  assert.equal(a.link, undefined);
  assert.equal(a.owners, undefined);
  // Only an explicit false says it isn't the person's own.
  assert.equal(a.mine, true);
  assert.equal(a.steps, undefined);
  assert.ok(a.next.length <= 160 && a.next.endsWith("…"));
  assert.equal(a.left.length, 10);
  assert.ok(a.left.every((x) => x.length <= 160));
  assert.equal(f.decisions[0].todo, undefined);
  assert.equal(f.decisions[0].due, undefined);
  assert.equal(a.run, undefined);
  assert.equal(b.link, undefined);
  const [d] = f.decisions;
  assert.equal(d.link, undefined);
  assert.equal(d.at, undefined);
  assert.ok(d.text.length <= 400);
});

test("several sources are read in name order, a few at most, and an item listed twice is one", () => {
  const home = tmp("feed-many-");
  for (let i = 0; i < 10; i++) write(home, `s${i}.json`, { todos: [{ id: "x", title: `From ${i}` }] });
  write(home, "dup.json", { todos: [{ id: "1", title: "Once" }, { id: "1", title: "Twice" }], decisions: [{ id: "q", title: "Q" }, { id: "q", title: "Q again" }] });
  write(home, "huge.json", JSON.stringify({ todos: [{ id: "1", title: "x".repeat(600 * 1024) }] }));
  write(home, "bad name!.json", { todos: [{ id: "1", title: "Never read" }] });
  const f = readFeed(home);
  assert.deepEqual(f.sources.map((s) => s.id), ["dup", "s0", "s1", "s2", "s3", "s4", "s5", "s6"]);
  assert.deepEqual(f.todos.filter((t) => t.key === "dup:1").map((t) => t.title), ["Once"]);
  assert.equal(f.decisions.length, 1);
  assert.ok(!f.todos.some((t) => t.title === "Never read"));
});

test("a file can list only so many: 200 todos and 50 decisions", () => {
  const home = tmp("feed-cap-");
  write(home, "big.json", {
    todos: Array.from({ length: 250 }, (_, i) => ({ id: String(i), title: `T${i}` })),
    decisions: Array.from({ length: 80 }, (_, i) => ({ id: String(i), title: `D${i}` })),
  });
  const f = readFeed(home);
  assert.equal(f.todos.length, 200);
  assert.equal(f.decisions.length, 50);
});

test("the pane's status carries the feed with how long ago each source wrote, and the person's own list without one", () => {
  const home = tmp("feed-status-");
  const folder = path.join(tmp("feed-proj-"), "app");
  fs.mkdirSync(folder, { recursive: true });
  new Store(home, folder).saveRoom({ relayUrl: "https://relay.example", room: "r1", token: "t", key: newKey(), name: "Me", member: "m" });
  const status = () => {
    // Never the settings, or the old rooms, of whoever runs the tests.
    const env = { PATH: process.env.PATH, CLAUDE_CONFIG_DIR: path.join(home, "claude"), TRAIL_ROOMS_HOME: home, COFFEEHOUSE_PROJECT_DIR: folder, COFFEEHOUSE_OFFLINE: "1", COFFEEHOUSE_HOME: path.join(home, "old") };
    return JSON.parse(execFileSync(process.execPath, [HOOK, "status", "--pane"], { env, input: "{}" }).toString());
  };
  assert.deepEqual(status().feed.sources.map((x) => [x.name, x.own, x.todos]), [["Your todos", true, 0]]);
  const at = new Date(Date.now() - 2 * 3600_000).toISOString();
  write(home, "board.json", { source: "Todo board", updatedAt: at, todos: [{ id: "1", title: "One" }], done: [{ id: "2", title: "Two", doneAt: "2026-12-20" }], decisions: [{ id: "a", title: "A", at }] });
  const s = status();
  assert.equal(s.feed.sources[0].name, "Todo board");
  assert.equal(s.feed.sources[0].ago, "2h ago");
  assert.equal(s.feed.sources[0].minutes, 120);
  assert.deepEqual(s.feed.todos.map((t) => t.title), ["One"]);
  assert.deepEqual(s.feed.done.map((t) => t.title), ["Two"]);
  assert.equal(s.feed.decisions[0].ago, "2h ago");
});

test("a done todo keeps which of its choices was picked", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "feed-picked-"));
  write(home, "plain.json", { source: "Plain", todos: [], done: [{ id: "a", title: "Pick one", picked: "Illustration" }, { id: "b", title: "Not a choice", picked: { a: 1 } }] });
  assert.deepEqual(readFeed(home).done.map((t) => t.picked), ["Illustration", undefined]);
});
