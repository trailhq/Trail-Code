// /rooms/:room/artifacts: what a shared session published, sealed, in the
// room it was shared in: a list that says what there is, and the files it
// names, in pieces. Only the room's creator writes; anyone may read (it is
// ciphertext, and the key is in the link's #).

import assert from "node:assert/strict";
import { test } from "node:test";
import { ctxWith, namespace, opts, post } from "./harness.js";

const worker = (await import("../src/index.js")).default;
const { Room } = await import("../src/index.js");
const { limits, MAX_PIECE } = await import("../src/artifacts.js");
const { Directory } = await import("../src/directory.js");
const { sha256 } = await import("../src/protocol.js");

const ROOM = "f".repeat(24);
const TOKEN = "t".repeat(43);
const ALICE = "a".repeat(43);
const BOB = "b".repeat(43);
const FILE = "F".repeat(22);
const OTHER = "G".repeat(22);
const START = 1_800_000_000_000;
const ctx = { waitUntil() {} };

async function setup(kind = "share") {
  const env = {};
  env.DIRECTORY = namespace(Directory, env);
  env.ROOMS = namespace(Room, env);
  const room = env.ROOMS.getByName(ROOM);
  await room.init(await sha256(TOKEN), await sha256(ALICE), "public", kind);
  return { env, room };
}

const at = (path) => `https://relay.test/rooms/${ROOM}/artifacts${path}`;
const putPiece = (env, file, n, bytes, member = ALICE) =>
  worker.fetch(new Request(at(`/pieces/${file}/${n}`), { method: "POST", headers: member ? { "X-Coffeehouse-Member-Secret": member } : {}, body: bytes }), env, ctx);
const getPiece = (env, file, n) => worker.fetch(new Request(at(`/pieces/${file}/${n}`)), env, ctx);
const putList = (env, body, member = ALICE) => worker.fetch(post(`/rooms/${ROOM}/artifacts`, { member, data: "sealed", keep: [], ...body }), env, ctx);
const getList = (env) => worker.fetch(new Request(at("")), env, ctx);
const bytes = (n, fill = 7) => new Uint8Array(n).fill(fill);

test("the creator puts a piece and the list, and any page reads both back", opts, async () => {
  const { env } = await setup();
  const sent = new Uint8Array([0, 255, 1, 128]);
  assert.equal((await putPiece(env, FILE, 0, sent)).status, 204);
  assert.equal((await putList(env, { data: "list-1", keep: [FILE] })).status, 204);
  const piece = await getPiece(env, FILE, 0);
  assert.equal(piece.status, 200);
  assert.equal(piece.headers.get("Access-Control-Allow-Origin"), "*");
  assert.deepEqual(new Uint8Array(await piece.arrayBuffer()), sent);
  const list = await getList(env);
  assert.equal(list.headers.get("Access-Control-Allow-Origin"), "*");
  assert.deepEqual(await list.json(), { data: "list-1" });
  await putList(env, { data: "list-2", keep: [FILE] });
  assert.deepEqual(await (await getList(env)).json(), { data: "list-2" });
});

test("before anything is published there is none, in words a page can tell from an older relay's", opts, async () => {
  const { env } = await setup();
  const list = await getList(env);
  assert.equal(list.status, 404);
  assert.equal(await list.text(), "no artifacts");
  const piece = await getPiece(env, FILE, 0);
  assert.equal(piece.status, 404);
  assert.equal(await piece.text(), "no such piece");
});

test("only the creator writes", opts, async () => {
  const { env } = await setup();
  assert.equal((await putPiece(env, FILE, 0, bytes(3), BOB)).status, 403);
  assert.equal((await putList(env, {}, BOB)).status, 403);
  assert.equal((await putPiece(env, FILE, 0, bytes(3), null)).status, 400);
  assert.equal((await getPiece(env, FILE, 0)).status, 404);
});

test("only a shared session's room keeps artifacts", opts, async () => {
  const { env } = await setup(null);
  assert.equal((await putPiece(env, FILE, 0, bytes(3))).status, 403);
  assert.equal((await putList(env, {})).status, 403);
});

test("a piece over what a row holds is refused", opts, async () => {
  const { env } = await setup();
  assert.equal((await putPiece(env, FILE, 0, bytes(MAX_PIECE + 1))).status, 413);
  assert.equal((await putPiece(env, FILE, 0, bytes(MAX_PIECE))).status, 204);
});

test("a share holds so much and no more; a piece sent again counts once", opts, async () => {
  const { env } = await setup();
  const before = limits.kept;
  limits.kept = 100;
  try {
    assert.equal((await putPiece(env, FILE, 0, bytes(60))).status, 204);
    assert.equal((await putPiece(env, FILE, 0, bytes(60))).status, 204);
    const full = await putPiece(env, OTHER, 0, bytes(60));
    assert.equal(full.status, 413);
    assert.equal(await full.text(), "the share is full");
  } finally {
    limits.kept = before;
  }
});

test("a file left out of the list goes after a minute, not at once, and one named again stays", opts, async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: START });
  const { env } = await setup();
  await putPiece(env, FILE, 0, bytes(3));
  await putPiece(env, OTHER, 0, bytes(3));
  await putList(env, { keep: [] });
  t.mock.timers.setTime(START + 59_000);
  await putList(env, { keep: [OTHER] });
  assert.equal((await getPiece(env, FILE, 0)).status, 200, "a page part way through it still gets it");
  t.mock.timers.setTime(START + 61_000);
  await putList(env, { keep: [OTHER] });
  assert.equal((await getPiece(env, FILE, 0)).status, 404);
  assert.equal((await getPiece(env, OTHER, 0)).status, 200);
});

test("closing a share deletes its list and every piece", opts, async () => {
  const { env, room } = await setup();
  await putPiece(env, FILE, 0, bytes(3));
  await putList(env, { keep: [FILE] });
  assert.equal((await worker.fetch(post(`/rooms/${ROOM}/close`, { member: ALICE }), env, ctx)).status, 204);
  assert.equal((await getPiece(env, FILE, 0)).status, 410);
  const list = await getList(env);
  assert.equal(list.status, 410);
  assert.equal(list.headers.get("Access-Control-Allow-Origin"), "*");
  assert.equal((await putPiece(env, FILE, 0, bytes(3))).status, 410);
  for (const table of ["artifact_list", "artifact_pieces"]) assert.equal(room.sql.exec(`SELECT count(*) AS n FROM ${table}`).one().n, 0, table);
});

test("a write still coming in when the share closes keeps nothing", opts, async () => {
  const slow = (url, headers, body) => {
    let end;
    const stream = new ReadableStream({ start: (c) => (c.enqueue(body.slice(0, 1)), (end = () => (c.enqueue(body.slice(1)), c.close()))) });
    return { request: new Request(url, { method: "POST", headers, body: stream, duplex: "half" }), end: () => end() };
  };
  const at = `https://relay.test/rooms/${ROOM}/artifacts`;
  for (const write of [
    slow(`${at}/pieces/${FILE}/0`, { "X-Coffeehouse-Member-Secret": ALICE }, bytes(1000)),
    slow(at, { "Content-Type": "application/json" }, new TextEncoder().encode(JSON.stringify({ member: ALICE, data: "x", keep: [] }))),
  ]) {
    const { env, room } = await setup();
    const answer = worker.fetch(write.request, env, ctx);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal((await worker.fetch(post(`/rooms/${ROOM}/close`, { member: ALICE }), env, ctx)).status, 204);
    write.end();
    assert.equal((await answer).status, 410);
    for (const table of ["artifact_list", "artifact_pieces"]) assert.equal(room.sql.exec(`SELECT count(*) AS n FROM ${table}`).one().n, 0, table);
  }
});

// Every piece put adds up the sizes of those there: SQLite reads a row's
// columns in order, so with the bytes first it would read them all.
test("a piece's size comes before its bytes in its row", opts, async () => {
  const { room } = await setup();
  const { sql } = room.sql.exec(`SELECT sql FROM sqlite_master WHERE name = 'artifact_pieces'`).one();
  assert.ok(sql.indexOf("size") < sql.indexOf("data"), sql);
  assert.ok(sql.indexOf("dropped_at") < sql.indexOf("data"), sql);
});

test("so does its time running out", opts, async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: START });
  const env = {};
  env.DIRECTORY = namespace(Directory, env);
  env.ROOMS = namespace(Room, env);
  const made = await (await worker.fetch(post("/rooms", { creator: await sha256(ALICE), visibility: "public", kind: "share", hours: 1 }), env, ctx)).json();
  const url = `https://relay.test/rooms/${made.room}/artifacts/pieces/${FILE}/0`;
  assert.equal((await worker.fetch(new Request(url, { method: "POST", headers: { "X-Coffeehouse-Member-Secret": ALICE }, body: bytes(3) }), env, ctx)).status, 204);
  t.mock.timers.setTime(START + 3_600_000);
  assert.equal((await worker.fetch(new Request(url), env, ctx)).status, 410);
  assert.equal(env.ROOMS.getByName(made.room).sql.exec(`SELECT count(*) AS n FROM artifact_pieces`).one().n, 0);
});

test("a room from before artifacts gains the tables and keeps its snapshot", opts, async () => {
  const state = ctxWith();
  const first = new Room(state, {});
  first.sql.exec(`INSERT INTO snapshot (id, data, at) VALUES (1, 'kept', 1)`);
  first.sql.exec(`DROP TABLE artifact_list`);
  first.sql.exec(`DROP TABLE artifact_pieces`);
  first.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('schema', '12')`);
  const again = new Room(state, {});
  assert.equal(again.sql.exec(`SELECT data FROM snapshot`).one().data, "kept");
  assert.equal(again.sql.exec(`SELECT count(*) AS n FROM artifact_pieces`).one().n, 0);
  assert.equal(again.meta("schema"), "13");
});

test("a bad file id, place or body is refused", opts, async () => {
  const { env } = await setup();
  assert.equal((await putPiece(env, "short", 0, bytes(3))).status, 400);
  assert.equal((await putPiece(env, FILE, 14, bytes(3))).status, 400);
  assert.equal((await putPiece(env, FILE, "x", bytes(3))).status, 400);
  assert.equal((await putPiece(env, FILE, 0, bytes(0))).status, 400);
  assert.equal((await putList(env, { data: 5 })).status, 400);
  assert.equal((await putList(env, { data: "" })).status, 400);
  assert.equal((await putList(env, { keep: ["short"] })).status, 400);
  assert.equal((await putList(env, { keep: "all" })).status, 400);
  assert.equal((await putList(env, { data: "x".repeat(400_001) })).status, 413);
});
