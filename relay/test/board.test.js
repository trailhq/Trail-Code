// The Board: one list of records a coffeehouse keeps in a table of its own
// (src/board.js). The relay sees who has a record and how it stands, never its
// words, and decides who was first.

import assert from "node:assert/strict";
import { test } from "node:test";
import { namespace, opts } from "./harness.js";

const { Room } = await import("../src/index.js");
const { Directory } = await import("../src/directory.js");
const { FEATURES, ProtocolError, nameSkeleton, parseClientFrame, sha256 } = await import("../src/protocol.js");
const { BOARD_ENDED_SENT, BOARD_OPEN_MAX, BOARD_PART } = await import("../src/board.js");
const { renameOnBoard } = await import("../src/board.js");

const secret = { Alice: "c".repeat(43), Bob: "b".repeat(43), Cara: "d".repeat(43) };
const hash = Object.fromEntries(await Promise.all(Object.entries(secret).map(async ([n, s]) => [n, await sha256(s)])));
const TOKEN = "o".repeat(43);
function socket(name, more = {}) {
  let attachment = { name, secretHash: hash[name], ...more };
  const sent = [];
  return { name, sent, deserializeAttachment: () => attachment, serializeAttachment: (v) => (attachment = v), send: (w) => sent.push(JSON.parse(w)), close() {} };
}
async function setup({ kind = undefined, watching = true } = {}) {
  const env = {};
  env.DIRECTORY = namespace(Directory, env);
  env.ROOMS = namespace(Room, env);
  const room = env.ROOMS.getByName("s".repeat(24));
  await room.init(await sha256(TOKEN), hash.Alice, "public", kind);
  const people = ["Alice", "Bob", "Cara"].map((n) => socket(n));
  for (const { name } of people) room.sql.exec(`INSERT INTO members (name, secret_hash) VALUES (?, ?)`, nameSkeleton(name), hash[name]);
  room.ctx.getWebSockets = () => people;
  if (watching) for (const ws of people) await say(room, ws, { type: "board" });
  for (const ws of people) ws.sent.length = 0;
  return { room, people, alice: people[0], bob: people[1], cara: people[2] };
}
const say = (room, ws, frame) => room.webSocketMessage(ws, JSON.stringify(frame));
let n = 0;
// Asks for one change, and gives back what that person was told about it.
async function put(room, ws, frame) {
  const id = `ask-${++n}`;
  await say(room, ws, { type: "board_put", id, version: 0, state: "open", ...frame });
  return ws.sent.findLast((f) => f.id === id);
}
const add = async (room, ws, record, more = {}) => (await put(room, ws, { record, payload: `sealed-${record}`, ...more })).record;
const list = async (room, ws) => {
  ws.sent.length = 0;
  await say(room, ws, { type: "board" });
  return { records: ws.sent.filter((f) => f.type === "board").flatMap((f) => f.records), last: ws.sent.at(-1), parts: ws.sent.length };
};

test("a record is kept with its number, who added it and its sealed words, and everyone looking is told", opts, async () => {
  const { room, alice, bob } = await setup();
  const r = await add(room, bob, "r1");
  assert.deepEqual([r.id, r.num, r.version, r.state, r.assignee, r.addedBy, r.changedBy, r.payload, r.epoch], ["r1", 1, 1, "open", null, "Bob", "Bob", "sealed-r1", 0]);
  assert.equal(typeof r.createdAt, "number");
  assert.deepEqual(alice.sent.find((f) => f.type === "board_change").record, r);
  assert.equal((await add(room, alice, "r2")).num, 2);
  assert.deepEqual((await list(room, alice)).records.map((x) => x.id), ["r1", "r2"]);
  // It is no message: nothing counts toward the room's own limit.
  assert.equal(room.sql.exec(`SELECT COUNT(*) AS n FROM messages`).one().n, 0);
});

test("two who claim one: the first has it, and the second is refused and told how it stands", opts, async () => {
  const { room, alice, bob } = await setup();
  await add(room, alice, "r1");
  const mine = await put(room, bob, { record: "r1", version: 1, state: "assigned", assignee: "Bob" });
  assert.deepEqual([mine.type, mine.record.assignee, mine.record.version], ["board_change", "Bob", 2]);
  const late = await put(room, alice, { record: "r1", version: 1, state: "assigned", assignee: "Alice" });
  assert.deepEqual([late.type, late.code, late.record.assignee, late.record.version], ["error", "changed", "Bob", 2]);
});

test("the same add sent again is one record, and another's id is not taken over", opts, async () => {
  const { room, alice, bob } = await setup();
  const first = await add(room, alice, "r1");
  assert.deepEqual(await add(room, alice, "r1"), first);
  assert.equal((await put(room, bob, { record: "r1", payload: "mine-now" })).code, "changed");
  assert.deepEqual((await list(room, bob)).records, [first]);
});

test("only who added it, or the house's creator, changes its words or takes it off; anyone finishes it", opts, async () => {
  const { room, alice, bob, cara } = await setup();
  await add(room, bob, "r1");
  assert.equal((await put(room, cara, { record: "r1", version: 1, payload: "other-words" })).code, "not_yours");
  assert.equal((await put(room, bob, { record: "r1", version: 1, payload: "his-own" })).record.payload, "his-own");
  assert.equal((await put(room, alice, { record: "r1", version: 2, payload: "hers" })).record.payload, "hers");
  const closed = (await put(room, cara, { record: "r1", version: 3, state: "closed", reason: "sealed-why" })).record;
  assert.deepEqual([closed.state, closed.reason, closed.payload, closed.changedBy], ["closed", "sealed-why", "hers", "Cara"]);
  // Reopened, why it was closed is no longer so.
  assert.equal("reason" in (await put(room, cara, { record: "r1", version: 4, state: "open" })).record, false);
  const off = async (ws, version) => (await say(room, ws, { type: "board_remove", id: `off-${ws.name}`, record: "r1", version }), ws.sent.findLast((f) => f.id === `off-${ws.name}`));
  assert.equal((await off(cara, 5)).code, "not_yours");
  assert.equal((await off(alice, 4)).code, "changed");
  assert.deepEqual([(await off(alice, 5)).type, bob.sent.at(-1).type], ["board_gone", "board_gone"]);
  // Its number is never given again.
  assert.equal((await add(room, bob, "r2")).num, 2);
  assert.equal((await put(room, bob, { record: "r1", version: 5, state: "done" })).code, "gone");
});

test("one is given only to a member, and whoever leaves has none that is unfinished", opts, async () => {
  const { room, alice, bob } = await setup();
  await add(room, alice, "r1");
  await add(room, alice, "r2");
  await add(room, alice, "r3");
  assert.equal((await put(room, alice, { record: "r1", version: 1, state: "assigned", assignee: "Zed" })).code, "not_member");
  await put(room, alice, { record: "r1", version: 1, state: "assigned", assignee: "Bob" });
  await put(room, alice, { record: "r2", version: 1, state: "assigned", assignee: "Bob" });
  await put(room, bob, { record: "r2", version: 2, state: "done", assignee: "Bob" });
  await put(room, alice, { record: "r3", version: 1, state: "assigned", assignee: "Cara" });
  alice.sent.length = 0;
  const gone = await room.fetch(new Request("https://relay/rooms/x/leave", { method: "POST", body: JSON.stringify({ token: TOKEN, name: "Bob", member: secret.Bob }) }));
  assert.equal(gone.status, 200);
  assert.deepEqual(alice.sent.filter((f) => f.type === "board_change").map((f) => [f.record.id, f.record.state, f.record.assignee, f.record.version]), [["r1", "open", null, 3]]);
  const after = Object.fromEntries((await list(room, alice)).records.map((r) => [r.id, [r.state, r.assignee]]));
  assert.deepEqual(after, { r1: ["open", null], r2: ["done", "Bob"], r3: ["assigned", "Cara"] });
  // Reopened, it would be theirs again: they are gone, so it is nobody's.
  const again = await put(room, alice, { record: "r2", version: 3, state: "assigned", assignee: "Bob" });
  assert.deepEqual([again.record.state, again.record.assignee], ["open", null]);
});

test("someone who signs in under a new name keeps what they have and what they added", opts, async () => {
  const { room, alice, bob } = await setup();
  await add(room, bob, "r1");
  await put(room, alice, { record: "r1", version: 1, state: "assigned", assignee: "Bob" });
  await add(room, alice, "r2");
  assert.deepEqual(renameOnBoard(room.sql, [nameSkeleton("Bob")], "Robert").map((r) => [r.id, r.assignee, r.addedBy, r.version]), [["r1", "Robert", "Robert", 3]]);
});

test("it holds so many unfinished ones, and sends those and the newest that ended, in parts", opts, async () => {
  const { room, alice } = await setup();
  for (let i = 0; i < BOARD_OPEN_MAX; i++) await add(room, alice, `r${i}`);
  assert.equal((await put(room, alice, { record: "more", payload: "x" })).code, "full");
  await put(room, alice, { record: "r0", version: 1, state: "done" });
  await add(room, alice, "more");
  assert.equal((await put(room, alice, { record: "r0", version: 2, state: "open" })).code, "full");
  for (let i = 1; i <= BOARD_ENDED_SENT + 4; i++) await put(room, alice, { record: `r${i}`, version: 1, state: "done" });
  const { records, last, parts } = await list(room, alice);
  assert.equal(records.filter((r) => r.state === "done").length, BOARD_ENDED_SENT);
  assert.equal(records.filter((r) => r.state === "open").length, BOARD_OPEN_MAX - BOARD_ENDED_SENT - 4);
  assert.deepEqual([last.last, last.ended], [true, { done: BOARD_ENDED_SENT + 5, closed: 0 }]);
  assert.equal(parts, Math.ceil(records.length / BOARD_PART));
});

test("only a connection that asked for the Board is told of it, and a shared session has none", opts, async () => {
  const { room, alice, bob } = await setup({ watching: false });
  await say(room, alice, { type: "board" });
  await add(room, alice, "r1");
  assert.deepEqual([alice.sent.at(-1).type, bob.sent], ["board_change", []]);
  const share = await setup({ kind: "share", watching: false });
  await say(share.room, share.alice, { type: "board" });
  assert.deepEqual([share.alice.sent[0].type, share.alice.sent[0].code], ["error", "no_board"]);
});

test("what isn't a change to a record is refused before anything is kept", () => {
  assert.ok(FEATURES.includes("board"));
  const good = { type: "board_put", id: "a", record: "r1", version: 0, state: "open", payload: "sealed" };
  assert.deepEqual(parseClientFrame(JSON.stringify(good)), { ...good, assignee: null });
  for (const bad of [
    { record: "no spaces" }, { record: "" }, { version: -1 }, { version: "1" }, { state: "doing" }, { state: "assigned" }, { state: "open", assignee: "Bob" }, { payload: "not base64!" },
    { payload: "x".repeat(9000) }, { payload: undefined }, { id: "" }, { reason: "why" }, { state: "assigned", assignee: "Боб" },
  ]) assert.throws(() => parseClientFrame(JSON.stringify({ ...good, ...bad })), ProtocolError, JSON.stringify(bad));
  // A room's own Board is for later: nothing is put on the house's by mistake.
  for (const type of ["board", "board_put", "board_remove"]) assert.throws(() => parseClientFrame(JSON.stringify({ ...good, type, version: 1, room: "abcd1234" })), /no Board of its own/);
});
