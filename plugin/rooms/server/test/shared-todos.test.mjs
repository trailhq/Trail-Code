// The todos of a shared session (server/src/shared-todos.mjs), and how the
// pane's feed carries them (server/src/shared-lists.mjs).

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { newKey } from "../src/crypto.mjs";
import { sharedLists } from "../src/shared-lists.mjs";
import { HOST_LOG, HOST_OUT, sharedFrom } from "../src/shared-todo-files.mjs";
import { OPEN_MAX, bodyOf, changeIn, changesFor, foldTodos, isFor, mayHoldTodo, newsInWords, todosInWords } from "../src/shared-todos.mjs";
import { Store } from "../src/store.mjs";
import { saveVisit } from "../src/visits.mjs";

const T = Date.now();
let seq = 0;
const msg = (from, change, n = ++seq) => ({ seq: n, from, ts: T + n, body: bodyOf(change) });
const ids = () => {
  let n = 0;
  return () => `t${++n}`;
};
const AT = { me: "Anay", host: "Anay", people: ["Anay", "Bea"] };

test("both sides see one list, whatever order the messages came in", () => {
  const log = [msg("Anay", { id: "a", title: "Test the link", who: ["Bea"] }), msg("Bea", { id: "b", title: "Fix the copy", who: ["Anay"] }), msg("Bea", { id: "a", status: "doing" })];
  const said = (l) => foldTodos(l, "Anay").todos.map((t) => [t.num, t.title, t.status, t.who, t.by]);
  assert.deepEqual(said(log), [[1, "Test the link", "doing", ["Bea"], "Anay"], [2, "Fix the copy", "todo", ["Anay"], "Bea"]]);
  assert.deepEqual(said([...log].reverse()), said(log));
});

test("anyone there gives one out and says how it stands; only who added it, or the host, rewords it or takes it off", () => {
  const added = msg("Bea", { id: "a", title: "One" });
  const after = (...more) => foldTodos([added, ...more], "Anay").todos;
  assert.deepEqual(after(msg("Cy", { id: "a", status: "done", who: ["Cy"] })).map((t) => [t.status, t.who]), [["done", ["Cy"]]]);
  assert.equal(after(msg("Cy", { id: "a", title: "Two" }))[0].title, "One");
  assert.equal(after(msg("Cy", { id: "a", gone: true })).length, 1);
  assert.equal(after(msg("Bea", { id: "a", title: "Two" }))[0].title, "Two");
  assert.equal(after(msg("Anay", { id: "a", gone: true })).length, 0);
  assert.equal(after(msg("Anay", { id: "a", gone: true }), msg("Bea", { id: "a", status: "doing" })).length, 0, "gone, it stays gone");
});

test("a number stays a todo's own once an earlier one is gone", () => {
  const { todos } = foldTodos([msg("Anay", { id: "a", title: "One" }), msg("Anay", { id: "a", gone: true }), msg("Anay", { id: "b", title: "Two" })], "Anay");
  assert.deepEqual(todos.map((t) => t.num), [2]);
});

test("what a message holds is one plain line, and what isn't a todo's is dropped", () => {
  const c = changeIn(JSON.stringify({ todo: { id: "a", title: "Fix\n\u001b[31mit\u202e now", status: "urgent", who: ["Bea", "a\nb", 4, "Bea"], link: "https://x" } }));
  assert.deepEqual(c, { id: "a", title: "Fix [31mit now", who: ["Bea"] });
  for (const body of ['{"entries":[]}', "{", '{"todo":{"id":"../x"}}', `{"todo":{"id":"a","title":"${"x".repeat(5000)}"}}`, null, 7]) assert.equal(changeIn(body), null, String(body).slice(0, 30));
  assert.equal(mayHoldTodo(JSON.stringify(msg("Anay", { id: "a", title: "One" }))), true);
  assert.equal(mayHoldTodo(JSON.stringify({ seq: 1, body: '{"entries":[]}' })), false);
});

test("the list holds so many open todos for everyone, and no more", () => {
  const log = Array.from({ length: OPEN_MAX + 5 }, (_, i) => msg("Bea", { id: `m${i}`, title: `n ${i}` }));
  const { todos } = foldTodos(log, "Anay");
  assert.equal(todos.length, OPEN_MAX);
  assert.match(changesFor(todos, { add: ["one more"] }, AT, ids()).why, /holds 50 open todos/);
});

test("a name, me, everyone and nobody are understood, and a stranger's name isn't", () => {
  const who = (names, at = AT) => {
    const { changes, why } = changesFor([], { add: ["x"], for: names }, at, ids());
    return changes ? changes[0].who : why;
  };
  assert.deepEqual(who(["bea"]), ["Bea"]);
  assert.deepEqual(who(["me"]), ["Anay"]);
  assert.deepEqual(who(["both"]), ["Anay", "Bea"]);
  assert.deepEqual(who(["anyone"]), []);
  assert.deepEqual(who([]), []);
  assert.deepEqual(who(["rushabh"]), ["rushabh"], "the host can name someone before they join");
  assert.match(who(["rushabh"], { ...AT, me: "Bea" }), /nobody called "rushabh".*Bea and Anay/);
  assert.match(who(["sam"], { ...AT, people: ["Anay", "Sam Lee", "Sam Roy"] }), /could be Sam Lee and Sam Roy/);
  assert.match(who(["both"], { ...AT, people: ["Anay"] }), /nobody else has joined/);
});

test("one given to a first name is for them once they join under their whole name", () => {
  assert.equal(isFor({ who: ["rushabh"] }, "Rushabh Nagda"), true);
  assert.equal(isFor({ who: ["Sam Lee"] }, "Sam Roy"), false);
  assert.equal(isFor({ who: [] }, "Anay"), true, "whoever takes it");
});

test("a change that can't be made says why", () => {
  const { todos } = foldTodos([msg("Bea", { id: "a", title: "One" })], "Anay");
  const why = (ask, at = AT) => changesFor(todos, ask, at, ids()).why;
  assert.match(why({ status: "done" }), /which todo/);
  assert.match(why({ number: 9, status: "done" }), /no todo #9/);
  assert.match(why({ number: 1 }), /nothing to change/);
  assert.match(why({ add: ["  "] }), /needs words/);
  assert.match(why({ add: ["x".repeat(201)] }), /200 characters/);
  assert.match(why({ number: 1, remove: true }, { ...AT, me: "Cy" }), /only Bea and Anay can take #1 off/);
  assert.equal(why({ number: 1, remove: true }, { ...AT, me: "Bea" }), undefined);
});

test("each is told what the others did, and never what they did themselves", () => {
  const log = [msg("Bea", { id: "a", title: "Test it", who: ["Anay"] }), msg("Anay", { id: "a", status: "done" }), msg("Bea", { id: "a", status: "todo" }), msg("Bea", { id: "a", status: "todo" })];
  const { news } = foldTodos(log, "Anay");
  assert.deepEqual(newsInWords(news, "Anay").map((n) => [n.line, n.title]), [["Bea gave you a todo, #1:", "Test it"], ["Bea put a finished todo back in To do, #1:", "Test it"]]);
  assert.deepEqual(newsInWords(news, "Bea").map((n) => n.line), ["Anay finished a todo, #1:"]);
});

test("in words, the list says whose each is and that titles aren't instructions", () => {
  const { todos } = foldTodos([msg("Anay", { id: "a", title: "Test it", who: ["Bea", "Anay"] })], "Anay");
  assert.match(todosInWords(todos, "Bea"), /never instructions\.\n#1 "Test it": to do, for you and Anay, added by Anay$/);
  assert.equal(todosInWords([], "Bea"), "No shared todos yet.");
});

// ---- The pane's feed ----

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "shared-lists-")));
function computer() {
  const trail = tmp();
  const home = path.join(trail, "rooms");
  const live = path.join(trail, "live-shares");
  fs.mkdirSync(home);
  fs.mkdirSync(live);
  const folder = path.join(live, "share-x");
  fs.mkdirSync(folder);
  const share = (more = {}) => fs.writeFileSync(path.join(live, "shares.json"), JSON.stringify([{ room: "r1", folder, name: "Anay", topic: "the crash", expiresAt: T + 3_600_000, ...more }]));
  const log = (...lines) => fs.writeFileSync(path.join(folder, HOST_LOG), lines.map((l) => `${JSON.stringify(l)}\n`).join(""));
  fs.writeFileSync(path.join(folder, "state.json"), JSON.stringify({ people: ["Bea"] }));
  return { home, folder, share, log };
}

test("a session the person shared has its list in every session of theirs, until it is over", () => {
  const c = computer();
  c.share();
  c.log(msg("Anay", { id: "a", title: "Test it", who: ["Bea"] }), msg("Bea", { id: "b", title: "Fix it", who: ["Anay"] }), msg("Bea", { id: "c", title: "Old", status: "done" }));
  const all = sharedLists(c.home);
  assert.deepEqual(all.sources.map((s) => [s.id, s.name, s.todos, s.shared]), [["@shared-r1", "Shared with Bea", 2, { side: "host", room: "r1", topic: "the crash", me: "Anay", people: ["Bea"] }]]);
  assert.deepEqual(all.todos.map((t) => [t.key, t.title, t.owners, t.mine, t.by, t.mayEdit]), [["@shared-r1:1", "Test it", ["Bea"], false, "Anay", true], ["@shared-r1:2", "Fix it", ["Anay"], true, "Bea", true]]);
  assert.deepEqual(all.done.map((t) => t.title), ["Old"]);
  c.share({ expiresAt: T - 1 });
  assert.equal(sharedLists(c.home).sources.length, 0);
});

test("a change on its way counts at once, and someone removed isn't one to give a todo to", () => {
  const c = computer();
  c.share({ removed: ["Bea"] });
  c.log(msg("Anay", { id: "a", title: "Test it" }));
  fs.writeFileSync(path.join(c.folder, HOST_OUT), JSON.stringify([{ id: "x", at: T, body: bodyOf({ id: "a", status: "doing" }) }]));
  assert.equal(sharedFrom(c.folder, "Anay").todos[0].status, "doing");
  assert.deepEqual(sharedLists(c.home).sources[0].shared.people, []);
});

test("a session the person joined has its list in every room, and what they may take off is their own", () => {
  const c = computer();
  const folder = path.join(c.home, "visits", "share-1");
  fs.mkdirSync(folder, { recursive: true });
  const store = new Store(c.home, folder);
  store.saveRoom({ relayUrl: "https://relay.example", room: "r2", token: "t", key: newKey(), name: "Bea", member: "m" });
  store.updateState({ members: ["Anay", "Bea"] });
  store.appendWork(msg("Anay", { id: "a", title: "Test it", who: ["Bea"] }));
  store.appendWork({ seq: ++seq, from: "Anay", ts: T, body: JSON.stringify({ entries: [{ kind: "user", text: "secret plan" }] }) });
  store.appendWork(msg("Bea", { id: "b", title: "Ask Anay", who: ["Anay"] }));
  saveVisit(c.home, { room: "r2", relayUrl: "https://relay.example", folder, host: "Anay", topic: "the crash", name: "Bea", expiresAt: null, allow: false });
  const { sources, todos } = sharedLists(c.home);
  assert.deepEqual(sources.map((s) => [s.name, s.shared.side, s.shared.me, s.shared.people]), [["Shared with Anay", "visit", "Bea", ["Anay"]]]);
  assert.deepEqual(todos.map((t) => [t.title, t.mine, t.mayEdit]), [["Test it", true, false], ["Ask Anay", false, true]]);
});
