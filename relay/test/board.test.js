// The boards: lists of tasks a coffeehouse keeps in tables of its own
// (src/board.js). The relay sees who has a task, how it stands and which
// board it is on, never its words nor a board's name, and decides who was first.

import assert from "node:assert/strict";
import { test } from "node:test";
import { namespace, opts } from "./harness.js";

const { Room } = await import("../src/index.js");
const { Directory } = await import("../src/directory.js");
const { FEATURES, ProtocolError, nameSkeleton, parseClientFrame, sha256 } = await import("../src/protocol.js");
const { BOARD_ENDED_ALL, BOARD_ENDED_SENT, BOARD_OPEN_MAX, BOARD_PART, BOARDS_MAX, GENERAL, renameOnBoard } = await import("../src/board.js");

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
const add = async (room, ws, task, more = {}) => (await put(room, ws, { task, payload: `sealed-${task}`, ...more })).task;
const list = async (room, ws) => {
  ws.sent.length = 0;
  await say(room, ws, { type: "board" });
  return { tasks: ws.sent.filter((f) => f.type === "board").flatMap((f) => f.tasks), boards: ws.sent[0].boards, last: ws.sent.at(-1), parts: ws.sent.length };
};
const name = async (room, ws, board, more = {}) => {
  const id = `name-${++n}`;
  await say(room, ws, { type: "board_name", id, board, version: 0, payload: `name-of-${board}`, ...more });
  return ws.sent.findLast((f) => f.id === id);
};
const drop = async (room, ws, board, version = 1) => {
  const id = `drop-${++n}`;
  await say(room, ws, { type: "board_drop", id, board, version });
  return ws.sent.findLast((f) => f.id === id);
};

test("a task is kept with its number, who added it and its sealed words, and everyone looking is told", opts, async () => {
  const { room, alice, bob } = await setup();
  const r = await add(room, bob, "r1");
  assert.deepEqual([r.id, r.num, r.version, r.state, r.assignee, r.addedBy, r.changedBy, r.payload, r.epoch], ["r1", 1, 1, "open", null, "Bob", "Bob", "sealed-r1", 0]);
  assert.equal(typeof r.createdAt, "number");
  assert.deepEqual(alice.sent.find((f) => f.type === "board_change").task, r);
  assert.equal((await add(room, alice, "r2")).num, 2);
  assert.deepEqual((await list(room, alice)).tasks.map((x) => x.id), ["r1", "r2"]);
  // It is no message: nothing counts toward the room's own limit.
  assert.equal(room.sql.exec(`SELECT COUNT(*) AS n FROM messages`).one().n, 0);
});

test("two who claim one: the first has it, and the second is refused and told how it stands", opts, async () => {
  const { room, alice, bob } = await setup();
  await add(room, alice, "r1");
  const mine = await put(room, bob, { task: "r1", version: 1, state: "assigned", assignee: "Bob" });
  assert.deepEqual([mine.type, mine.task.assignee, mine.task.version], ["board_change", "Bob", 2]);
  const late = await put(room, alice, { task: "r1", version: 1, state: "assigned", assignee: "Alice" });
  assert.deepEqual([late.type, late.code, late.task.assignee, late.task.version], ["error", "changed", "Bob", 2]);
});

test("the same add sent again is one task, and another's id is not taken over", opts, async () => {
  const { room, alice, bob } = await setup();
  const first = await add(room, alice, "r1");
  assert.deepEqual(await add(room, alice, "r1"), first);
  assert.equal((await put(room, bob, { task: "r1", payload: "mine-now" })).code, "changed");
  assert.deepEqual((await list(room, bob)).tasks, [first]);
});

test("only who added it, or the house's creator, changes its words or takes it off; anyone finishes it", opts, async () => {
  const { room, alice, bob, cara } = await setup();
  await add(room, bob, "r1");
  assert.equal((await put(room, cara, { task: "r1", version: 1, payload: "other-words" })).code, "not_yours");
  assert.equal((await put(room, bob, { task: "r1", version: 1, payload: "his-own" })).task.payload, "his-own");
  assert.equal((await put(room, alice, { task: "r1", version: 2, payload: "hers" })).task.payload, "hers");
  const closed = (await put(room, cara, { task: "r1", version: 3, state: "closed", reason: "sealed-why" })).task;
  assert.deepEqual([closed.state, closed.reason, closed.payload, closed.changedBy], ["closed", "sealed-why", "hers", "Cara"]);
  // Reopened, why it was closed is no longer so.
  assert.equal("reason" in (await put(room, cara, { task: "r1", version: 4, state: "open" })).task, false);
  const off = async (ws, version) => (await say(room, ws, { type: "board_remove", id: `off-${ws.name}`, task: "r1", version }), ws.sent.findLast((f) => f.id === `off-${ws.name}`));
  assert.equal((await off(cara, 5)).code, "not_yours");
  assert.equal((await off(alice, 4)).code, "changed");
  assert.deepEqual([(await off(alice, 5)).type, bob.sent.at(-1).type], ["board_gone", "board_gone"]);
  // Its number is never given again.
  assert.equal((await add(room, bob, "r2")).num, 2);
  assert.equal((await put(room, bob, { task: "r1", version: 5, state: "done" })).code, "gone");
});

test("one is given only to a member, and whoever leaves has none that is unfinished", opts, async () => {
  const { room, alice, bob } = await setup();
  await add(room, alice, "r1");
  await add(room, alice, "r2");
  await add(room, alice, "r3");
  assert.equal((await put(room, alice, { task: "r1", version: 1, state: "assigned", assignee: "Zed" })).code, "not_member");
  await put(room, alice, { task: "r1", version: 1, state: "assigned", assignee: "Bob" });
  await put(room, alice, { task: "r2", version: 1, state: "assigned", assignee: "Bob" });
  await put(room, bob, { task: "r2", version: 2, state: "done", assignee: "Bob" });
  await put(room, alice, { task: "r3", version: 1, state: "assigned", assignee: "Cara" });
  alice.sent.length = 0;
  const gone = await room.fetch(new Request("https://relay/rooms/x/leave", { method: "POST", body: JSON.stringify({ token: TOKEN, name: "Bob", member: secret.Bob }) }));
  assert.equal(gone.status, 200);
  assert.deepEqual(alice.sent.filter((f) => f.type === "board_change").map((f) => [f.task.id, f.task.state, f.task.assignee, f.task.version]), [["r1", "open", null, 3]]);
  const after = Object.fromEntries((await list(room, alice)).tasks.map((r) => [r.id, [r.state, r.assignee]]));
  assert.deepEqual(after, { r1: ["open", null], r2: ["done", "Bob"], r3: ["assigned", "Cara"] });
  // Reopened, it would be theirs again: they are gone, so it is nobody's.
  const again = await put(room, alice, { task: "r2", version: 3, state: "assigned", assignee: "Bob" });
  assert.deepEqual([again.task.state, again.task.assignee], ["open", null]);
});

test("someone who signs in under a new name keeps what they have and what they added", opts, async () => {
  const { room, alice, bob } = await setup();
  await add(room, bob, "r1");
  await put(room, alice, { task: "r1", version: 1, state: "assigned", assignee: "Bob" });
  await add(room, alice, "r2");
  await name(room, bob, "b1");
  await name(room, alice, "b2");
  const kept = renameOnBoard(room.sql, [nameSkeleton("Bob")], "Robert");
  assert.deepEqual(kept.tasks.map((r) => [r.id, r.assignee, r.addedBy, r.version]), [["r1", "Robert", "Robert", 3]]);
  assert.deepEqual(kept.boards.map((b) => [b.id, b.addedBy, b.version]), [["b1", "Robert", 2]]);
});

test("it holds so many unfinished ones, and sends those and the newest that ended, in parts", opts, async () => {
  const { room, alice } = await setup();
  for (let i = 0; i < BOARD_OPEN_MAX; i++) await add(room, alice, `r${i}`);
  assert.equal((await put(room, alice, { task: "more", payload: "x" })).code, "full");
  await put(room, alice, { task: "r0", version: 1, state: "done" });
  await add(room, alice, "more");
  assert.equal((await put(room, alice, { task: "r0", version: 2, state: "open" })).code, "full");
  for (let i = 1; i <= BOARD_ENDED_SENT + 4; i++) await put(room, alice, { task: `r${i}`, version: 1, state: "done" });
  const { tasks, last, parts } = await list(room, alice);
  assert.equal(tasks.filter((r) => r.state === "done").length, BOARD_ENDED_SENT);
  assert.equal(tasks.filter((r) => r.state === "open").length, BOARD_OPEN_MAX - BOARD_ENDED_SENT - 4);
  assert.deepEqual([last.last, last.ended], [true, { [GENERAL]: { done: BOARD_ENDED_SENT + 5, closed: 0 } }]);
  assert.equal(parts, Math.ceil(tasks.length / BOARD_PART));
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

test("what isn't a change to a task is refused before anything is kept", () => {
  assert.ok(FEATURES.includes("board"));
  const good = { type: "board_put", id: "a", task: "r1", version: 0, state: "open", payload: "sealed" };
  assert.deepEqual(parseClientFrame(JSON.stringify(good)), { ...good, assignee: null });
  for (const bad of [
    { task: "no spaces" }, { task: "" }, { version: -1 }, { version: "1" }, { state: "doing" }, { state: "assigned" }, { state: "open", assignee: "Bob" }, { payload: "not base64!" },
    { payload: "x".repeat(9000) }, { payload: undefined }, { id: "" }, { reason: "why" }, { state: "assigned", assignee: "Боб" },
  ]) assert.throws(() => parseClientFrame(JSON.stringify({ ...good, ...bad })), ProtocolError, JSON.stringify(bad));
  // A room's own boards are for later: nothing is put on the house's by mistake.
  for (const type of ["board", "board_put", "board_remove", "board_name", "board_drop"]) assert.throws(() => parseClientFrame(JSON.stringify({ ...good, type, version: 1, room: "abcd1234", board: "b1" })), /no boards of its own/);
  const named = { type: "board_name", id: "a", board: "b1", version: 0, payload: "sealed" };
  assert.deepEqual(parseClientFrame(JSON.stringify(named)), named);
  assert.deepEqual(parseClientFrame(JSON.stringify({ type: "board_drop", id: "a", board: "b1", version: 3 })), { type: "board_drop", id: "a", board: "b1", version: 3 });
  assert.equal(parseClientFrame(JSON.stringify({ ...good, board: "b1" })).board, "b1");
  // The first board can't be named or taken off, by anyone.
  for (const bad of [{ board: GENERAL }, { board: undefined }, { board: "no spaces" }, { payload: undefined }, { payload: "x".repeat(600) }, { version: -1 }]) assert.throws(() => parseClientFrame(JSON.stringify({ ...named, ...bad })), ProtocolError, JSON.stringify(bad));
  assert.throws(() => parseClientFrame(JSON.stringify({ type: "board_drop", id: "a", board: GENERAL, version: 1 })), /stays/);
  assert.throws(() => parseClientFrame(JSON.stringify({ ...good, board: "../x" })), ProtocolError);
});

test("anyone makes a board, everyone looking is told, and a task goes on it or moves there and keeps its number", opts, async () => {
  const { room, alice, bob, cara } = await setup();
  const made = await name(room, bob, "launch");
  assert.deepEqual([made.type, made.board.id, made.board.version, made.board.addedBy, made.board.payload], ["board_named", "launch", 1, "Bob", "name-of-launch"]);
  assert.deepEqual(alice.sent.at(-1).board, made.board);
  assert.equal((await add(room, alice, "r1")).board, GENERAL);
  assert.deepEqual([(await add(room, cara, "r2", { board: "launch" })).board, (await add(room, cara, "r3", { board: "launch" })).num], ["launch", 3]);
  // Anyone moves one; how it stands and whose it is come along.
  const moved = (await put(room, cara, { task: "r1", version: 1, state: "assigned", assignee: "Bob", board: "launch" })).task;
  assert.deepEqual([moved.board, moved.num, moved.version, moved.assignee], ["launch", 1, 2, "Bob"]);
  // Any other change leaves it where it is.
  assert.equal((await put(room, bob, { task: "r1", version: 2, state: "done", assignee: "Bob" })).task.board, "launch");
  assert.equal((await put(room, bob, { task: "r2", version: 1, board: "nowhere" })).code, "board_gone");
  assert.equal((await put(room, bob, { task: "r9", payload: "x", board: "nowhere" })).code, "board_gone");
  const { boards, tasks, last } = await list(room, alice);
  assert.deepEqual([boards.map((b) => b.id), tasks.map((r) => [r.id, r.board]), last.ended], [["launch"], [["r1", "launch"], ["r2", "launch"], ["r3", "launch"]], { launch: { done: 1, closed: 0 } }]);
});

test("only whoever made a board, or the house's creator, names it again or takes it off, and never from an older one", opts, async () => {
  const { room, alice, bob, cara } = await setup();
  await name(room, bob, "launch");
  assert.equal((await name(room, cara, "launch", { version: 1, payload: "other" })).code, "not_yours");
  assert.equal((await name(room, bob, "launch", { version: 1, payload: "again" })).board.payload, "again");
  const late = await name(room, alice, "launch", { version: 1, payload: "late" });
  assert.deepEqual([late.code, late.board.payload, late.board.version], ["changed", "again", 2]);
  assert.equal((await name(room, alice, "launch", { version: 2, payload: "hers" })).board.changedBy, "Alice");
  assert.equal((await drop(room, cara, "launch", 3)).code, "not_yours");
  assert.equal((await drop(room, bob, "launch", 2)).code, "changed");
  assert.equal((await drop(room, bob, "launch", 3)).type, "board_dropped");
  assert.equal((await drop(room, bob, "launch", 3)).code, "board_gone");
  assert.equal((await name(room, bob, "launch", { version: 3 })).code, "board_gone");
});

test("a board taken off loses nothing: what was on it is on the first one, and can still be changed from what was seen", opts, async () => {
  const { room, alice, bob } = await setup();
  await name(room, bob, "launch");
  await add(room, alice, "r1", { board: "launch" });
  await add(room, alice, "r2", { board: "launch" });
  await put(room, alice, { task: "r2", version: 1, state: "done" });
  const off = await drop(room, bob, "launch");
  assert.deepEqual([off.board, off.ended, alice.sent.at(-1).type], ["launch", { [GENERAL]: { done: 1, closed: 0 } }, "board_dropped"]);
  const { boards, tasks } = await list(room, alice);
  assert.deepEqual([boards, tasks.map((r) => [r.id, r.board, r.version])], [[], [["r1", GENERAL, 1], ["r2", GENERAL, 2]]]);
  assert.equal((await put(room, bob, { task: "r1", version: 1, state: "assigned", assignee: "Bob" })).task.board, GENERAL);
});

test("the same board sent again is one board, another's id is not taken over, and there are only so many", opts, async () => {
  const { room, alice, bob } = await setup();
  const first = await name(room, alice, "b0");
  assert.deepEqual((await name(room, alice, "b0")).board, first.board);
  assert.equal((await name(room, bob, "b0")).code, "changed");
  for (let i = 1; i < BOARDS_MAX; i++) await name(room, alice, `b${i}`);
  assert.equal((await name(room, alice, "more")).code, "boards_full");
  await drop(room, alice, "b0");
  assert.equal((await name(room, alice, "more")).type, "board_named");
});

test("a quiet board's finished tasks are sent beside a busy one's, up to so many in all", opts, async () => {
  const { room, alice } = await setup();
  const boards = Array.from({ length: BOARD_ENDED_ALL / BOARD_ENDED_SENT + 1 }, (_, i) => `b${i}`);
  await name(room, alice, "quiet");
  await add(room, alice, "old", { board: "quiet", state: "closed" });
  for (const b of boards.slice(0, 2)) await name(room, alice, b);
  for (const b of boards.slice(0, 2)) for (let i = 0; i < BOARD_ENDED_SENT + 3; i++) await add(room, alice, `${b}-${i}`, { board: b, state: "done" });
  const some = (await list(room, alice)).tasks;
  assert.deepEqual(["quiet", ...boards.slice(0, 2)].map((b) => some.filter((r) => r.board === b).length), [1, BOARD_ENDED_SENT, BOARD_ENDED_SENT]);
  for (const b of boards.slice(2)) await name(room, alice, b);
  for (const b of boards.slice(2)) for (let i = 0; i < BOARD_ENDED_SENT; i++) await add(room, alice, `${b}-${i}`, { board: b, state: "done" });
  assert.equal((await list(room, alice)).tasks.length, BOARD_ENDED_ALL);
});

test("a coffeehouse from before the boards gets them the next time it is opened, and keeps what it had", opts, async () => {
  const { room, alice } = await setup();
  room.sql.exec(`DROP TABLE board_tasks`);
  room.sql.exec(`DROP TABLE boards`);
  room.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('schema', '13')`);
  const again = new Room(room.ctx, room.env);
  assert.equal(again.meta("schema"), "14");
  assert.equal(again.sql.exec(`SELECT COUNT(*) AS n FROM members`).one().n, 3);
  assert.deepEqual(again.sql.exec(`SELECT id, payload FROM boards`).toArray().map((b) => [b.id, b.payload]), [[GENERAL, null]]);
  assert.deepEqual([(await add(again, alice, "t1")).num, (await name(again, alice, "launch")).type], [1, "board_named"]);
});

test("every task is on a board that has a row, the first one too, whatever becomes of its own", opts, async () => {
  const { room, alice, bob } = await setup();
  const lost = () => room.sql.exec(`SELECT COUNT(*) AS n FROM board_tasks WHERE board_id NOT IN (SELECT id FROM boards)`).one().n;
  const on = () => room.sql.exec(`SELECT num, board_id FROM board_tasks ORDER BY num`).toArray().map((t) => [t.num, t.board_id]);
  await name(room, bob, "launch");
  await add(room, alice, "t1");
  await add(room, alice, "t2", { board: "launch" });
  assert.deepEqual([on(), lost()], [[[1, GENERAL], [2, "launch"]], 0]);
  await drop(room, bob, "launch");
  assert.deepEqual([on(), lost()], [[[1, GENERAL], [2, GENERAL]], 0]);
  // It has no name to give, and isn't among the boards people made.
  assert.deepEqual((await list(room, alice)).boards, []);
  for (const frame of [{ type: "board_name", version: 1, payload: "x" }, { type: "board_drop", version: 1 }]) await assert.rejects(async () => parseClientFrame(JSON.stringify({ ...frame, id: "a", board: GENERAL })), /stays/);
});

test("a number is never given twice, not even the last one after its task is taken off", opts, async () => {
  const { room, alice } = await setup();
  for (const id of ["t1", "t2", "t3"]) await add(room, alice, id);
  for (const id of ["t3", "t2"]) await say(room, alice, { type: "board_remove", id: `off-${id}`, task: id, version: 1 });
  assert.deepEqual((await list(room, alice)).tasks.map((t) => t.num), [1]);
  assert.equal((await add(room, alice, "t4")).num, 4);
});
