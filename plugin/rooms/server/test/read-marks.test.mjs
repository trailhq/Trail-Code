// One person, many sessions: what they read or cleared in one place isn't
// new to them in another. Found on 2026-12-21: a coffeehouse joined from two
// folders of one computer kept two read marks, the relay told the second how
// far its own member had read, and nothing used it, so sessions elsewhere
// said "2 new for you" of messages read long before, by the wrong folder's
// name.

import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { newKey } from "../src/crypto.mjs";
import { RelayConnection } from "../src/relay-client.mjs";
import { Store, yourHouses } from "../src/store.mjs";

const HERE = path.dirname(new URL(import.meta.url).pathname);
const HOOK = path.join(HERE, "..", "..", "hooks", "check-inbox.mjs");
const RID = "0123456789abcdef";
const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

function joined(home, folder, { id = "r1", name = "Me" } = {}) {
  fs.mkdirSync(folder, { recursive: true });
  const store = new Store(home, folder);
  store.saveRoom({ relayUrl: "https://relay.example", room: id, token: "t", key: newKey(), name, member: "m" });
  return store;
}

function hook(store, args) {
  const env = { PATH: process.env.PATH, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR, TRAIL_ROOMS_HOME: store.home, COFFEEHOUSE_PROJECT_DIR: store.projectDir };
  return JSON.parse(execFileSync(process.execPath, [HOOK, ...args], { env, input: "{}" }).toString() || "{}");
}

const say = (store, seq, m = {}) => store.appendMessage({ seq, id: `m${seq}`, ts: Date.now(), from: "Sam", kind: "tell", body: "hello", reply_to: null, to: ["Me"], ...m });
const rooms = (store) => store.saveRooms([{ id: RID, name: "pricing", visibility: "public", joined: true, members: ["Me", "Sam"], lastSeq: 2, lastTs: 1, createdBy: "Sam" }]);

test("what I read in another folder or on another computer is read here too, in main and in a room", async () => {
  const store = joined(tmp("marks-home-"), path.join(tmp("marks-"), "site"));
  rooms(store);
  const conn = new RelayConnection({ store, room: store.room() });
  const read = (frame) => conn.handle(JSON.stringify({ type: "read", ...frame }));
  for (const s of [store, store.inner(RID)]) for (const n of [1, 2, 3]) say(s, n);
  await read({ name: "Sam", seq: 3 });
  assert.equal(store.unread().length, 3, "a teammate's mark is not mine");
  await read({ name: "Me", seq: 2 });
  assert.deepEqual(store.unread().map((m) => m.seq), [3]);
  assert.equal(store.inner(RID).unread().length, 3, "each room numbers its own messages");
  await read({ name: "Me", seq: 3, room: RID });
  assert.equal(store.inner(RID).unread().length, 0);
  // An older mark never brings anything back.
  await read({ name: "Me", seq: 1 });
  assert.deepEqual(store.unread().map((m) => m.seq), [3]);
});

test("a mark an earlier version kept and never used counts once the relay repeats it", async () => {
  const store = joined(tmp("marks-home-"), path.join(tmp("marks-"), "site"));
  say(store, 1);
  say(store, 2);
  store.updateState({ reads: { Me: 2 } });
  assert.equal(store.unread().length, 2);
  await new RelayConnection({ store, room: store.room() }).handle(JSON.stringify({ type: "read", name: "Me", seq: 2 }));
  assert.equal(store.unread().length, 0);
});

test("a read mark survives other sessions writing the same folder's state at the same time", async () => {
  const store = joined(tmp("marks-home-"), path.join(tmp("marks-"), "site"));
  const src = JSON.stringify(path.join(HERE, "..", "src", "store.mjs"));
  const run = (body) => promisify(execFile)(process.execPath, ["--input-type=module", "-e", `import { Store } from ${src}; const s = new Store(${JSON.stringify(store.home)}, ${JSON.stringify(store.projectDir)}); ${body}`]);
  const other = `for (let i = 0; i < 400; i++) s.updateState({ members: ["Me", "Sam" + i] });`;
  const reader = `for (let i = 1; i <= 400; i++) { const at = s.state().readSeq; if (at !== i - 1) throw new Error("read mark went from " + (i - 1) + " to " + at); s.markRead(i); }`;
  await Promise.all([run(reader), run(other), run(other)]);
  assert.equal(store.state().readSeq, 400);
});

// A linked worktree of `clone`, by the files git keeps for one.
function worktreeOf(clone, folder) {
  const gitDir = path.join(clone, ".git", "worktrees", path.basename(folder));
  fs.mkdirSync(gitDir, { recursive: true });
  fs.writeFileSync(path.join(gitDir, "commondir"), "../..\n");
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, ".git"), `gitdir: ${gitDir}\n`);
}

test("a worktree that joined another repo's coffeehouse doesn't stand for it, nor name it", () => {
  const home = tmp("marks-home-");
  const top = tmp("marks-");
  const todos = path.join(top, "todos");
  joined(home, todos, { id: "t1" }).writeJson("name.json", { name: "todos" });
  joined(home, path.join(top, "coffeehouse"), { id: "c1" }).writeJson("name.json", { name: "coffeehouse" });
  // Shorter than the coffeehouse's own folder, and named after its clone.
  const wt = path.join(top, "t-2");
  joined(home, wt, { id: "c1" }).writeJson("name.json", { name: "todos" });
  worktreeOf(todos, wt);
  const houses = yourHouses(home);
  assert.deepEqual(houses.map((h) => h.name), ["coffeehouse", "todos"]);
  assert.equal(path.basename(houses[0].folder), "coffeehouse");
  assert.equal(houses[0].folders.length, 2);
});

test("an answer stops being news once shown to me, read out or marked done, in every folder, and another one doesn't", () => {
  const home = tmp("marks-home-");
  const top = tmp("marks-");
  const a = joined(home, path.join(top, "site"));
  const b = joined(home, path.join(top, "site-two"));
  for (const s of [a, b]) {
    s.updateState({ members: ["Me", "Sam", "Priya"], presenceKnown: true });
    s.updateHookState({ lookedSeq: 0 });
    say(s, 1, { from: "Me", kind: "ask", body: "Which page size?", to: ["Sam"] });
    say(s, 2, { from: "Me", kind: "ask", body: "Which region?", to: ["Priya"] });
    say(s, 3, { kind: "answer", body: "Forty.", reply_to: 1 });
    say(s, 4, { from: "Priya", kind: "answer", body: "Both.", reply_to: 2 });
    say(s, 5, { kind: "answer", body: "Forty, at most.", reply_to: 1 });
  }
  const news = (s) => {
    const { replies, notesForMe } = hook(s, ["status", "--pane"]);
    return [replies.map((r) => r.seq), notesForMe.map((n) => n.seq).sort()];
  };
  assert.deepEqual(news(b), [[3, 4, 5], [4, 5]]);
  // Priya's, opened first: Sam's are still news.
  assert.deepEqual(hook(a, ["shown", "4,2,99"]), { ok: true });
  assert.deepEqual(news(b), [[3, 5], [5]]);
  // It is still in For you, to reply to or mark done.
  assert.deepEqual(hook(b, ["status", "--pane"]).moves.yours.map((x) => x.seq).sort(), [4, 5]);
  // Done on the newest answer to a question covers the ones before it.
  for (const s of [a, b]) say(s, 6, { from: "Me", kind: "react", body: "done", reply_to: 5, to: ["Sam"] });
  assert.deepEqual(news(a), [[], []]);
  assert.deepEqual(hook(a, ["shown", "3", "nowhere"]), { ok: false });
});

test("a question to someone who left waits on nobody, on the line and in the pane", () => {
  const home = tmp("marks-home-");
  const s = joined(home, path.join(tmp("marks-"), "site"));
  s.updateState({ members: ["Me"], presenceKnown: true });
  say(s, 1, { from: "Me", kind: "ask", body: "Which page size?", to: ["Sam"] });
  const waits = () => {
    const { waitingOn, awaiting, moves } = hook(s, ["status", "--pane"]);
    return [waitingOn.map((w) => w.who), awaiting, moves.waiting.map((x) => x.who)];
  };
  assert.deepEqual(waits(), [[["Sam"]], 1, ["Sam"]]);
  s.updateState({ left: ["Sam"] });
  assert.deepEqual(waits(), [[], 0, []]);
});

test("what I looked at or cleared in one folder of a coffeehouse is so in its others", () => {
  const home = tmp("marks-home-");
  const top = tmp("marks-");
  const a = joined(home, path.join(top, "site"));
  const b = joined(home, path.join(top, "site-two"));
  // The same room under another name is another member's.
  const c = joined(home, path.join(top, "site-three"), { name: "Bot" });
  for (const s of [a, b, c]) {
    s.updateState({ members: ["Me", "Sam", "Bot"], presenceKnown: true });
    s.updateHookState({ lookedSeq: 0 });
    say(s, 1, { to: null, body: "to everyone" });
    say(s, 2, { to: null, body: "again" });
  }
  const fresh = (s) => hook(s, ["status", "--pane"]).freshCount;
  const yours = (s) => hook(s, ["status", "--pane"]).moves.yours.map((x) => x.seq).sort();
  assert.equal(fresh(b), 2);
  assert.deepEqual(yours(b), [1, 2]);
  hook(a, ["looked", "2"]);
  assert.deepEqual(hook(a, ["cleared", "main", "1"]), { ok: true });
  assert.equal(fresh(b), 0);
  assert.deepEqual(yours(b), [2]);
  assert.equal(fresh(c), 2);
  assert.deepEqual(yours(c), [1, 2]);
});

test("the status names the newest message for me elsewhere, so a toast is for a message and never a count", () => {
  const home = tmp("marks-home-");
  const top = tmp("marks-");
  const here = joined(home, path.join(top, "site"));
  const there = joined(home, path.join(top, "todos"), { id: "t1" });
  rooms(here);
  here.updateState({ members: ["Me", "Sam"], presenceKnown: true });
  say(here.inner(RID), 1);
  say(here.inner(RID), 2, { to: ["Alex"] });
  say(there, 1, { ts: Date.now() - 5000 });
  const at = Date.now() - 1000;
  say(there, 2, { ts: at });
  there.markRead(1);
  const s = hook(here, ["status", "--pane"]);
  const pricing = s.elsewhere.find((e) => e.name === "pricing");
  assert.deepEqual([pricing.newestForMe, pricing.newest], [1, 2]);
  const [h] = s.otherHouses;
  assert.deepEqual([h.forMe, h.fresh, h.newestAt], [2, 1, at]);
  assert.equal(h.key, "https://relay.example#t1");
  there.markRead(2);
  const [after] = hook(here, ["status", "--pane"]).otherHouses;
  assert.deepEqual([after.forMe, after.fresh, after.newestAt], [2, 0, 0]);
});
