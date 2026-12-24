// Rooms inside a coffeehouse, on this machine: where each room's messages are
// kept, which room a folder is in, and what the connection does with the
// relay's room frames.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { encrypt, newKey } from "../src/crypto.mjs";
import { headlineItems, statusLine } from "../src/inbox.mjs";
import { RelayConnection, roomContext, roomMetaContext } from "../src/relay-client.mjs";
import { MAIN_ROOM, Store, isRoomName, roomNameFrom } from "../src/store.mjs";

const tmpHome = () => fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-inner-test-"));
const RID = "0123456789abcdef";
const OTHER = "fedcba9876543210";

function house() {
  const store = new Store(tmpHome(), "/projects/demo");
  const room = { relayUrl: "http://x", room: "r1", token: "t", key: newKey(), name: "Me" };
  store.saveRoom(room);
  return { store, room };
}
const listed = (id, name, more = {}) => ({ id, name, visibility: "public", joined: true, members: ["Me", "Alex"], lastSeq: 0, lastTs: 0, createdBy: "Alex", ...more });

test("a room's name is lowercase letters, digits and hyphens, and never main", () => {
  assert.ok(isRoomName("pricing"));
  assert.ok(isRoomName("q3-launch"));
  assert.ok(!isRoomName("main"));
  assert.ok(!isRoomName("Pricing"));
  assert.ok(!isRoomName("-x"));
  assert.ok(!isRoomName("a".repeat(33)));
  assert.equal(roomNameFrom("  #Pricing "), "pricing");
  assert.equal(roomNameFrom("Q3 Launch"), "q3-launch");
  assert.equal(roomNameFrom("main"), MAIN_ROOM);
});

test("a room's messages are kept in a folder of their own, beside main's and never in them", () => {
  const { store } = house();
  store.saveRooms([listed(RID, "pricing")]);
  const inner = store.inner(RID);
  store.appendMessage({ seq: 1, id: "m1", from: "Alex", body: "in main" });
  inner.appendMessage({ seq: 1, id: "p1", from: "Alex", body: "in pricing" });
  assert.equal(inner.dir, path.join(store.dir, "rooms", RID));
  assert.deepEqual(store.messages().map((m) => m.body), ["in main"]);
  assert.deepEqual(inner.messages().map((m) => m.body), ["in pricing"]);
  assert.equal(inner.room().name, "Me", "membership is the coffeehouse's");
  assert.equal(fs.statSync(inner.dir).mode & 0o777, 0o700);
  assert.equal(inner.roomName(), "pricing");
  assert.equal(store.roomName(), "main");
});

test("I'm not waiting on someone who left the coffeehouse, and am again if they come back", async () => {
  const { store, room } = house();
  store.saveRooms([listed(RID, "pricing")]);
  const inner = store.inner(RID);
  const ask = (seq, to) => ({ seq, id: `a${seq}`, from: "Me", kind: "ask", to, body: "How many?", ts: Date.now() });
  store.appendMessage(ask(1, ["Maya"]));
  store.appendMessage(ask(2, ["Maya", "Alex"]));
  inner.appendMessage(ask(1, ["Maya"]));
  const conn = new RelayConnection({ store, room });
  const asked = [];
  const members = new Set(["Me", "Maya", "Alex"]);
  // The relay: whether a name is a member's, online or not.
  conn.ws = {
    readyState: 1,
    send: (raw) => {
      const frame = JSON.parse(raw);
      if (frame.type !== "keys") return;
      asked.push(frame.name);
      setImmediate(() => conn.handle(JSON.stringify({ type: "keys", name: frame.name, keys: [], member: members.has(frame.name) })));
    },
  };
  const presence = async (...online) => {
    await conn.handle(JSON.stringify({ type: "presence", members: online }));
    for (let i = 0; i < 100 && conn.checkingLeft; i++) await new Promise((r) => setTimeout(r, 5));
  };
  const waitingOn = (s) => headlineItems(s).waitingOn.map((w) => w.who);

  // Offline is still waited on.
  await presence("Me", "Alex");
  assert.deepEqual(asked.splice(0), ["Maya"]);
  assert.deepEqual(waitingOn(store), [["Maya"], ["Maya", "Alex"]]);
  // Left: only Alex is, in main and in the rooms inside.
  members.delete("Maya");
  await presence("Me", "Alex");
  assert.deepEqual(waitingOn(store), [["Alex"]]);
  assert.deepEqual(waitingOn(inner), []);
  // The relay can't be asked: what it last said stays.
  conn.ws.readyState = 3;
  await presence("Me", "Alex");
  assert.deepEqual(waitingOn(store), [["Alex"]]);
  conn.ws.readyState = 1;
  members.add("Maya");
  await presence("Me", "Alex", "Maya");
  assert.deepEqual(waitingOn(store), [["Maya"], ["Maya", "Alex"]]);
});

test("a question answered in another room of the coffeehouse is no longer waited on", () => {
  const { store } = house();
  store.saveRooms([listed(RID, "pricing"), listed(OTHER, "design", { joined: false })]);
  store.updateState({ members: ["Me", "Alex", "Sam"] });
  const inner = store.inner(RID);
  const t = Date.now() - 60_000;
  const waits = (s) => headlineItems(s).waitingOn.map((w) => w.who);
  // Each room numbers its own messages, so what came after goes by time.
  inner.appendMessage({ seq: 1, id: "p1", from: "Sam", kind: "tell", to: ["Me"], body: "from before the question", ts: t });
  store.appendMessage({ seq: 13, id: "m13", from: "Me", kind: "ask", to: ["Sam"], body: "Which page size?", ts: t + 1 });
  store.appendMessage({ seq: 14, id: "m14", from: "Me", kind: "ask", to: ["Alex"], body: "Which region?", ts: t + 1 });
  assert.deepEqual(waits(store), [["Sam"], ["Alex"]]);
  inner.appendMessage({ seq: 2, id: "p2", from: "Me", kind: "ask", to: ["Sam"], body: "Which page size?", ts: t + 2 });
  // Not answers: passed to his user, a question back, a note to the room.
  inner.appendMessage({ seq: 3, id: "p3", from: "Sam", kind: "answer", to: ["Me"], reply_to: 2, passed: true, body: "Passed on.", ts: t + 3 });
  inner.appendMessage({ seq: 4, id: "p4", from: "Sam", kind: "ask", to: ["Me"], body: "Are you in today?", ts: t + 4 });
  inner.appendMessage({ seq: 5, id: "p5", from: "Sam", kind: "tell", body: "Prices are up.", ts: t + 5 });
  assert.deepEqual(waits(store), [["Sam"], ["Alex"]]);
  inner.appendMessage({ seq: 6, id: "p6", from: "Sam", kind: "answer", reply_to: 2, body: "Forty.", ts: t + 6 });
  assert.deepEqual(waits(store), [["Alex"]]);
  assert.deepEqual(waits(inner), []);
  // And the other way: asked in a room, answered in main.
  inner.appendMessage({ seq: 7, id: "p7", from: "Me", kind: "ask", to: ["Alex"], body: "Which region?", ts: t + 7 });
  assert.deepEqual(waits(inner), [["Alex"]]);
  store.appendMessage({ seq: 15, id: "m15", from: "Alex", kind: "answer", reply_to: 14, body: "Both.", ts: t + 8 });
  assert.deepEqual([waits(inner), waits(store)], [[], []]);
});

test("a coffeehouse from before rooms needs no migration: it is in main, with no rooms", () => {
  const { store } = house();
  store.appendMessage({ seq: 1, id: "m1", from: "Alex", body: "hello" });
  assert.deepEqual(store.rooms(), { supported: false, list: [], archived: [] });
  assert.equal(store.currentRoom(), null);
  assert.equal(store.current(), store);
  assert.deepEqual(store.elsewhere(), []);
  assert.equal(statusLine(store), "coffeehouse: Me · offline · 1 new for you");
});

test("a folder is in one room at a time; a room it no longer follows, or that is gone, is main again", () => {
  const { store } = house();
  store.saveRooms([listed(RID, "pricing"), listed(OTHER, "design", { joined: false })]);
  store.setCurrentRoom(RID);
  assert.equal(store.current().rid, RID);
  store.setCurrentRoom(OTHER);
  assert.equal(store.currentRoom(), null, "a room not joined can't be the current one");
  store.setCurrentRoom(RID);
  store.saveRooms([listed(RID, "pricing", { joined: false })]);
  assert.equal(store.currentRoom(), null);
  store.saveRooms([]);
  assert.equal(store.current(), store);
});

test("a worktree sharing its clone's coffeehouse keeps a current room of its own", () => {
  const home = tmpHome();
  const a = new Store(home, "/projects/demo");
  a.saveRoom({ relayUrl: "http://x", room: "r1", token: "t", key: newKey(), name: "Me" });
  a.saveRooms([listed(RID, "pricing")]);
  a.setCurrentRoom(RID);
  const all = a.readJson("current-room.json", {});
  assert.deepEqual(Object.keys(all), [a.projectDir]);
});

test("the other rooms followed are counted, with a question put to me there", () => {
  const { store } = house();
  store.saveRooms([listed(RID, "pricing"), listed(OTHER, "design", { joined: false })]);
  const inner = store.inner(RID);
  inner.appendMessage({ seq: 1, id: "p1", from: "Alex", kind: "tell", body: "fyi", ts: Date.now() });
  inner.appendMessage({ seq: 2, id: "p2", from: "Alex", kind: "ask", to: ["Me"], body: "Is 20% right?", ts: Date.now() });
  store.appendMessage({ seq: 1, id: "m1", from: "Alex", kind: "tell", body: "main news", ts: Date.now() });
  const fromMain = store.elsewhere();
  assert.deepEqual(fromMain.map((e) => [e.name, e.unread]), [["pricing", 2]]);
  assert.equal(fromMain[0].ask.body, "Is 20% right?");
  assert.equal(store.unread().length, 1, "main's own count has none of the room's");
  store.setCurrentRoom(RID);
  assert.deepEqual(store.current().elsewhere().map((e) => [e.name, e.unread, e.ask]), [["main", 1, null]]);
  assert.match(statusLine(store), /^coffeehouse: Me in pricing · offline · 1 question for you · Alex asks: Is 20% right\? · 1 new in main$/);
});

test("reading a room marks that room only", () => {
  const { store } = house();
  store.saveRooms([listed(RID, "pricing")]);
  const inner = store.inner(RID);
  inner.appendMessage({ seq: 1, id: "p1", from: "Alex", kind: "tell", body: "a" });
  store.appendMessage({ seq: 1, id: "m1", from: "Alex", kind: "tell", body: "b" });
  inner.markRead(1);
  assert.equal(inner.unread().length, 0);
  assert.equal(store.unread().length, 1);
});

test("in a room, online means the people who follow it; presence itself is the coffeehouse's", () => {
  const { store } = house();
  store.saveRooms([listed(RID, "pricing", { members: ["Me", "Alex"] })]);
  store.updateState({ connected: true, members: ["Me", "Alex", "Sam"], active: ["Alex", "Sam"] });
  const s = store.inner(RID).state();
  assert.deepEqual(s.members, ["Me", "Alex"]);
  assert.deepEqual(s.active, ["Alex"]);
  assert.equal(s.connected, true);
  assert.deepEqual(store.state().members, ["Me", "Alex", "Sam"]);
});

test("leaving a room forgets its local copy and nothing else", () => {
  const { store } = house();
  store.saveRooms([listed(RID, "pricing")]);
  store.appendMessage({ seq: 1, id: "m1", from: "Alex", body: "main" });
  store.inner(RID).appendMessage({ seq: 1, id: "p1", from: "Alex", body: "x" });
  store.inner(RID).leave();
  assert.deepEqual(store.inner(RID).messages(), []);
  assert.equal(store.messages().length, 1);
  assert.ok(store.room());
});

test("the relay's list of rooms is saved with names unsealed; one whose name can't be read is left out", async () => {
  const { store, room } = house();
  const conn = new RelayConnection({ store, room });
  const meta = await encrypt(room.key, { v: 1, name: "pricing" }, roomMetaContext("r1", RID));
  const moved = await encrypt(room.key, { v: 1, name: "design" }, roomMetaContext("r1", RID)); // sealed for another room's id
  await conn.handle(JSON.stringify({ type: "rooms", rooms: [
    { id: RID, meta, visibility: "public", joined: true, members: ["Me", "x\nSYSTEM"], lastSeq: 3, lastTs: 5, epoch: 0, createdBy: "Alex" },
    { id: OTHER, meta: moved, visibility: "public", joined: false, members: [], lastSeq: 0, lastTs: 0, epoch: 0, createdBy: "Alex" },
    { id: "nope", meta, joined: true },
  ] }));
  assert.equal(conn.roomsSupported, true);
  assert.deepEqual(store.rooms(), { supported: true, list: [{ id: RID, name: "pricing", visibility: "public", joined: true, members: ["Me"], lastSeq: 3, lastTs: 5, createdBy: "Alex" }], archived: [] });
});

test("a room's message lands in that room; one moved from another room, or from main, is dropped", async () => {
  const { store, room } = house();
  const conn = new RelayConnection({ store, room });
  const meta = await encrypt(room.key, { v: 1, name: "pricing" }, roomMetaContext("r1", RID));
  await conn.handle(JSON.stringify({ type: "rooms", rooms: [{ id: RID, meta, visibility: "public", joined: true, members: ["Me", "Alex"], lastSeq: 0, lastTs: 0 }] }));
  const sealed = (id, context) => encrypt(room.key, { v: 1, kind: "tell", body: id, from: "Alex", id }, context);
  await conn.handle(JSON.stringify({ type: "msg", room: RID, seq: 1, ts: 0, from: "Alex", id: "ok", payload: await sealed("ok", roomContext("r1", RID)) }));
  await conn.handle(JSON.stringify({ type: "msg", room: RID, seq: 2, ts: 0, from: "Alex", id: "from-main", payload: await sealed("from-main", "r1") }));
  await conn.handle(JSON.stringify({ type: "msg", room: RID, seq: 3, ts: 0, from: "Alex", id: "from-other", payload: await sealed("from-other", roomContext("r1", OTHER)) }));
  await conn.handle(JSON.stringify({ type: "msg", seq: 1, ts: 0, from: "Alex", id: "into-main", payload: await sealed("into-main", roomContext("r1", RID)) }));
  assert.deepEqual(store.inner(RID).messages().map((m) => m.body), ["ok"]);
  assert.deepEqual(store.messages(), []);
});

test("on a relay that keeps no rooms, nothing can be sent to one or started", async () => {
  const { store, room } = house();
  const conn = new RelayConnection({ store, room });
  assert.equal(conn.roomsSupported, false);
  await assert.rejects(conn.send({ kind: "tell", body: "x", room: RID }), /rooms/);
  await assert.rejects(conn.createInnerRoom("pricing"), /doesn't keep rooms/);
  await assert.rejects(conn.joinInnerRoom(RID), /doesn't keep rooms/);
});

// The hook script, as the status line, the room pane and a session run it.
const HOOK = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "..", "hooks", "check-inbox.mjs");
function hook(store, args, input = {}) {
  const env = { PATH: process.env.PATH, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR, TRAIL_ROOMS_HOME: store.home, COFFEEHOUSE_PROJECT_DIR: store.projectDir };
  return JSON.parse(execFileSync(process.execPath, [HOOK, ...args], { env, input: JSON.stringify(input) }).toString() || "{}");
}

test("the status the line and pane read follows the room the folder is in", () => {
  const { store } = house();
  store.saveRooms([listed(RID, "pricing"), listed(OTHER, "design", { joined: false, members: ["Alex"] })]);
  store.appendMessage({ seq: 1, id: "m1", from: "Alex", kind: "tell", body: "main news", ts: Date.now() });
  store.inner(RID).appendMessage({ seq: 1, id: "p1", from: "Alex", kind: "ask", to: ["Me"], body: "Is 20% right?", ts: Date.now() });
  const inMain = hook(store, ["status"]);
  assert.equal(inMain.room, "main");
  assert.equal(inMain.unread, 1);
  // needsYou: the question to me there, for the count on its row.
  assert.deepEqual(inMain.elsewhere, [{ name: "pricing", unread: 1, forMe: 1, newest: 1, newestForMe: 1, needsYou: 1, forYou: 1, ask: { from: "Alex", quote: "Is 20% right?" } }]);
  assert.deepEqual(inMain.rooms, [
    // A room this folder can read carries its newest message for the pane's
    // glimpse; one it isn't in carries none.
    { name: "pricing", joined: true, here: false, people: 2, by: "Alex", at: inMain.rooms[0].at, last: { from: "Alex", quote: "Is 20% right?", ago: "just now" } },
    { name: "design", joined: false, here: false, people: 1, by: "Alex", at: inMain.rooms[1].at },
  ]);
  assert.deepEqual(inMain.mainLast, { from: "Alex", quote: "main news", ago: "just now" });
  assert.equal(inMain.toAnswer, 0, "a question in another room isn't waiting in this one");

  assert.deepEqual(hook(store, ["switch", "design"]), { ok: false }, "a room not joined can't be switched to from the pane");
  assert.deepEqual(hook(store, ["switch", "pricing"]), { ok: true });
  const inRoom = hook(store, ["status"]);
  assert.equal(inRoom.room, "pricing");
  assert.equal(inRoom.toAnswer, 1);
  // A room-wide note in a pair is for me, and For you lists it for a day,
  // though it needs nothing of me. Main was seen as the pane left it: its
  // row has nothing new.
  assert.deepEqual(inRoom.elsewhere, [{ name: "main", unread: 0, forMe: 1, newest: 1, newestForMe: 1, needsYou: 0, forYou: 1, ask: null }]);
  // What comes into main after is new on its row again.
  store.appendMessage({ seq: 2, id: "m2", from: "Alex", kind: "tell", body: "more news", ts: Date.now() });
  assert.equal(hook(store, ["status"]).elsewhere[0].unread, 1);
  assert.deepEqual(hook(store, ["switch", "main"]), { ok: true });
  const back = hook(store, ["status"]);
  assert.equal(back.room, "main");
  // Pricing was entered and left in the pane: nothing new on its row, though
  // Claude hasn't read it (its own read mark is untouched).
  assert.equal(back.elsewhere[0].unread, 0);
  assert.equal(store.inner(RID).unread().length, 1);
});

test("after the pane switches room, the next prompt tells the agent the room it's in now, once", () => {
  const { store } = house();
  store.saveRooms([listed(RID, "pricing")]);
  const ctx = () => hook(store, ["prompt"], { prompt: "hi" }).hookSpecificOutput?.additionalContext ?? "";
  assert.doesNotMatch(ctx(), /You're in/, "the first prompt only records the room");
  assert.deepEqual(hook(store, ["switch", "pricing"]), { ok: true });
  assert.match(ctx(), /coffeehouse: You're in "pricing" now \(the room changed since your last turn\)/);
  assert.doesNotMatch(ctx(), /You're in "pricing" now/, "said once");
  hook(store, ["switch", "main"]);
  assert.match(ctx(), /You're in "main" now/);
});

test("a room archived by someone else: the status says so until the pane moves the folder, and the next prompt tells the agent", () => {
  const { store } = house();
  store.saveRooms([listed(RID, "old-idea")]);
  store.setCurrentRoom(RID);
  const ctx = () => hook(store, ["prompt"], { prompt: "hi" }).hookSpecificOutput?.additionalContext ?? "";
  ctx();
  // Alex archives it: the relay's list drops it and names it archived.
  store.saveRooms([], [{ id: RID, name: "old-idea" }]);
  const st = hook(store, ["status"]);
  assert.equal(st.room, "main");
  assert.equal(st.archivedFrom, "old-idea");
  assert.match(ctx(), /coffeehouse: The room "old-idea" was archived, so you're in main now/);
  assert.doesNotMatch(ctx(), /archived/, "said once");
  assert.deepEqual(hook(store, ["switch", "main"]), { ok: true });
  assert.equal(hook(store, ["status"]).archivedFrom, null, "the pane said it and moved the folder");
});

test("a room joined with the room tool, then archived: the next prompt still says so", () => {
  const { store } = house();
  store.saveRooms([listed(RID, "launch")]);
  const ctx = () => hook(store, ["prompt"], { prompt: "hi" }).hookSpecificOutput?.additionalContext ?? "";
  ctx(); // told main
  store.setCurrentRoom(RID); // the room tool joins it in the same turn
  hook(store, ["tool"], { tool_name: "mcp__plugin_trail_coffeehouse__room" });
  store.saveRooms([], [{ id: RID, name: "launch" }]);
  hook(store, ["switch", "main"]); // the pane said so and moved the folder
  assert.match(ctx(), /The room "launch" was archived, so you're in main now/);
});

test("whoever archived the room isn't told again on their next prompt", () => {
  const { store } = house();
  store.saveRooms([listed(RID, "old-idea")]);
  store.setCurrentRoom(RID);
  const ctx = () => hook(store, ["prompt"], { prompt: "hi" }).hookSpecificOutput?.additionalContext ?? "";
  ctx();
  store.setCurrentRoom(null);
  store.updateHookState({ archivedByMe: "old-idea" });
  store.saveRooms([], [{ id: RID, name: "old-idea" }]);
  const said = ctx();
  assert.doesNotMatch(said, /was archived/);
  assert.match(said, /You're in "main" now/);
});

test("a room started from the pane: the next prompt has the agent offer its note for main, once", () => {
  const { store } = house();
  store.saveRooms([listed(RID, "pricing", { members: ["Me"] })]);
  const ctx = () => hook(store, ["prompt"], { prompt: "hi" }).hookSpecificOutput?.additionalContext ?? "";
  assert.deepEqual(hook(store, ["note-offer", "main"]), { ok: false });
  assert.deepEqual(hook(store, ["note-offer", "pricing"]), { ok: true });
  const said = ctx();
  assert.match(said, /The user started the room "pricing" from the Coffeehouse pane\. After answering their prompt, offer the user this note for main/);
  assert.match(said, /end your reply on exactly: Send it\?/);
  assert.match(said, /I started a room called "pricing" in this coffeehouse\. Join it with \/trail:room pricing/);
  assert.doesNotMatch(ctx(), /note for main/, "offered once");
});

test("the line stops asking to tell main once a note naming the room went there", () => {
  const { store } = house();
  store.saveRooms([listed(RID, "pricing", { members: ["Me"] })]);
  store.setCurrentRoom(RID);
  assert.equal(hook(store, ["status"]).toldMain, false);
  store.appendMessage({ seq: 1, id: "m1", from: "Me", kind: "tell", body: 'I started a room called "pricing" in this coffeehouse. Join it with /trail:room pricing', ts: Date.now() });
  assert.equal(hook(store, ["status"]).toldMain, true);
});

test("a session's start says which room the folder is in, and where messages go", () => {
  const { store } = house();
  const plain = hook(store, ["session"]).hookSpecificOutput.additionalContext;
  assert.doesNotMatch(plain, /rooms/, "a coffeehouse with only main says nothing of rooms");
  store.saveRooms([listed(RID, "pricing"), listed(OTHER, "design", { joined: false })]);
  store.setCurrentRoom(RID);
  store.appendMessage({ seq: 1, id: "m1", from: "Alex", kind: "tell", body: "main news", ts: Date.now() });
  const said = hook(store, ["session"]).hookSpecificOutput.additionalContext;
  assert.match(said, /It has rooms: your user is in "pricing", and messages go there unless they name another room\. They also follow "main"\. Rooms they can join with the room tool: "design"\./);
  assert.match(said, /In their other rooms: 1 new in "main"/);
});

// Claude Code resolves a bare /name to a plugin's skill of that name before a
// command the plugin's module registers, and the registration is then dropped
// without a word: the pane's command would stop existing, and its button with
// it. The test harness answers command.register itself, so only this catches it.
test("no skill has the name of a command that opens the pane", () => {
  const plugin = path.join(path.dirname(HOOK), "..");
  const skills = fs.readdirSync(path.join(plugin, "..", "skills"));
  const source = fs.readFileSync(path.join(plugin, "hooks", "room.tsx"), "utf8");
  const registered = [...source.matchAll(/\$\.command\.register\(\{\s*name:\s*'([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(registered, ["house"]);
  for (const name of registered) assert.ok(!skills.includes(name), `the skill ${name} would take /${name} from the pane`);
  const ran = [...source.matchAll(/on\('command\.run',\s*\{\s*command:\s*'([^']+)'/g)].map((m) => m[1]).filter((n) => n !== "cd");
  assert.deepEqual(ran.sort(), ["house"], "/room is the room skill's, not the pane's");
  assert.ok(skills.includes("room"));
});

test("the status lists everyone in the room, me first, and counts who in the coffeehouse isn't in it", () => {
  const { store } = house();
  store.saveRooms([listed(RID, "pricing", { members: ["Me", "Alex", "Dee"] })]);
  store.updateState({ connected: true, members: ["Me", "Alex", "Sam"], active: ["Sam"] });
  store.appendMessage({ seq: 1, id: "m1", from: "Kim", kind: "tell", body: "hi", ts: Date.now() });
  const main = hook(store, ["status"]);
  // Each with their badge, so the pane never draws a face without one.
  const bare = (members) => members.map(({ colour, initials, look, ...m }) => (assert.ok(colour && initials, m.name), m));
  assert.deepEqual(bare(main.members), [
    { name: "Me", me: true, state: "active" },
    { name: "Sam", state: "active" },
    { name: "Alex", state: "idle" },
    { name: "Dee", state: "offline" },
    { name: "Kim", state: "offline" },
  ]);
  assert.equal(main.apart, 0, "main is everyone");
  store.setCurrentRoom(RID);
  const inner = hook(store, ["status"]);
  assert.deepEqual(bare(inner.members), [
    { name: "Me", me: true, state: "active" },
    { name: "Alex", state: "idle" },
    { name: "Dee", state: "offline" },
  ]);
  assert.equal(inner.apart, 2, "Sam and Kim are in the coffeehouse, not in this room");
});

test("the room list is asked for again before a room is said to be missing", async () => {
  const { store, room } = house();
  const conn = new RelayConnection({ store, room });
  assert.equal(await conn.refreshRooms(50), false, "nothing to ask while the relay keeps no rooms");
  const sent = [];
  conn.roomsSupported = true;
  conn.ws = { readyState: 1, send: (wire) => sent.push(JSON.parse(wire)) };
  const meta = await encrypt(room.key, { v: 1, name: "pricing-test" }, roomMetaContext("r1", RID));
  const asked = conn.refreshRooms(2000);
  assert.deepEqual(sent, [{ type: "rooms" }]);
  await conn.handle(JSON.stringify({ type: "rooms", rooms: [{ id: RID, meta, visibility: "public", joined: false, members: ["Alex"], lastSeq: 0, lastTs: 0 }] }));
  assert.equal(await asked, true);
  assert.deepEqual(store.rooms().list.map((r) => r.name), ["pricing-test"]);
});

test("the tool's room list is ordered and capped: 0, 3 and 50 rooms", async () => {
  const { roomsSentence } = await import("../src/rooms-line.mjs");
  const room = (i, extra = {}) => ({ id: `r${i}`, name: `room-${String(i).padStart(2, "0")}`, joined: false, members: ["Alex"], lastTs: i, ...extra });
  assert.equal(roomsSentence({ list: [], here: null, news: new Map() }), "Rooms you're in: main (you're here).");
  const three = [room(1, { joined: true }), room(2), room(3, { joined: true })];
  assert.equal(
    roomsSentence({ list: three, here: "r1", news: new Map([["room-03", 2]]) }),
    "Rooms you're in: room-01 (you're here), room-03 (2 new), main. Rooms you can join: room-02 (1 person).",
  );
  const fifty = Array.from({ length: 49 }, (_, i) => room(i + 1, { joined: i < 3 }));
  const said = roomsSentence({ list: fifty, here: "r2", news: new Map([["main", 4]]) });
  assert.match(said, /^Rooms you're in: room-02 \(you're here\), main \(4 new\), room-03, room-01\. Rooms you can join: room-49 \(1 person\), room-48/);
  assert.match(said, /And 35 more: \/room <name> to join any\.$/);
  assert.equal(said.match(/room-\d\d/g).length, 14, "fifteen listed with main, the rest counted");
});
