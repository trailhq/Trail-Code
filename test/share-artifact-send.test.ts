/**
 * What a shared session published, sealed and sent (src/share/artifact-send.ts):
 * pieces first, then the list that names them, so its page never reads half a
 * version, and never more than its page's key opens.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { PIECE, sendArtifacts } from "../src/share/artifact-send.js";
import { keepPublishes, takeNotices } from "../src/share/artifact-keep.js";
import { putArtifacts, putPiece } from "../src/share/relay.js";
import { newKey, openList, openPiece, sealList, sealPiece } from "../src/share/seal.js";
import { saveShare } from "../src/share/records.js";

let rooms = 0;
function setup() {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "trail-share-send-")));
  const folder = path.join(home, "share-x");
  fs.mkdirSync(folder, { recursive: true });
  const room = { room: `r${++rooms}`.padEnd(24, "0"), relayUrl: "https://relay.example", member: "m" };
  const share: any = { room: room.room, folder, session: "s1", live: true, pageKey: newKey(), stream: { withheld: [] } };
  saveShare(home, share);
  const list: any[] = [];
  const v = {};
  const publish = (id, content, more = {}) => {
    v[id] = (v[id] ?? 0) + 1;
    const call = typeof content === "string" ? { how: "content", files: [], content, remove: [], replace: false, base: null } : content;
    list.push({ id, v: v[id], title: `Secret plan ${id}`, entry: list.length, key: "KEY", version: `${v[id]}`, askedAt: 1, at: Date.now() + 5, call, ...more });
    keepPublishes(share, list);
  };
  // Stands in for the relay: what it was given, in order.
  const relay: any = { pieces: new Map(), sent: [], lists: [], config: { artifacts: { pieceBytes: PIECE } }, asked: 0 };
  const api = {
    config: async () => (relay.asked++, relay.config),
    putPiece: async (file, n, bytes) => {
      relay.sent.push([file, n]);
      const said = await relay.onPiece?.(file, n);
      if (said) return said;
      relay.pieces.set(`${file}/${n}`, Buffer.from(bytes));
      return "ok";
    },
    putList: async (body) => {
      relay.sent.push("list");
      const said = await relay.onList?.();
      if (said) return said;
      relay.lists.push({ ...body, list: await openList(body.data, share.pageKey, share.room) });
      return "ok";
    },
  };
  let now = 1_000_000;
  const send = (ms = 0) => sendArtifacts({ share, api, now: (now += ms) });
  const last = () => relay.lists.at(-1).list;
  const read = async (id) => {
    const { shown } = last().items.find((i) => i.id === id);
    const f = shown.files.find((x) => x.path === shown.entry);
    const parts = [];
    for (let n = 0; n < f.pieces; n++) parts.push(Buffer.from(await openPiece(relay.pieces.get(`${f.file}/${n}`), share.pageKey, { room: share.room, file: f.file, n, of: f.pieces })));
    return Buffer.concat(parts).toString("utf8");
  };
  return { home, share, room, relay, publish, send, last, read };
}

test("a version is named only after all of it is up, and opens with the page's key", async () => {
  const s = setup();
  const page = "<p>é</p>" + "x".repeat(PIECE * 2);
  s.publish("a1", page);
  await s.send();
  assert.deepEqual(s.relay.lists.map((l) => [l.list.n, l.list.items[0].state, l.list.items[0].shown?.v]), [[1, "coming", undefined], [2, "ok", 1]]);
  assert.deepEqual(s.relay.sent.map((x) => (x === "list" ? x : x[1])), ["list", 0, 1, 2, "list"]);
  assert.equal(await s.read("a1"), page);
  const { shown, ...item } = s.last().items[0];
  assert.deepEqual(Object.keys(item).sort(), ["at", "id", "state", "title", "v"]);
  assert.deepEqual(Object.keys(shown.files[0]).sort(), ["file", "path", "pieces", "size", "type"]);
  await s.send(5000);
  assert.equal(s.relay.lists.length, 2, "nothing new, nothing sent");
});

test("a new version leaves the old one up until it is whole", async () => {
  const s = setup();
  s.publish("a1", "one");
  await s.send();
  s.publish("a1", "two");
  let during;
  s.relay.onPiece = () => void (during = s.last());
  await s.send(5000);
  assert.deepEqual([during.items[0].state, during.items[0].v, during.items[0].shown.v], ["coming", 2, 1]);
  assert.equal(await s.read("a1"), "two");
});

test("published again while the last is on its way: straight to the newest, the skipped one let go", async () => {
  const s = setup();
  s.publish("a1", "one");
  await s.send();
  const one = s.last().items[0].shown.files[0].file;
  s.publish("a1", "2".repeat(PIECE * 3));
  s.relay.onPiece = (_file, n) => void (n === 0 && !s.again && ((s.again = true), s.publish("a1", "three")));
  await s.send(5000);
  assert.equal(await s.read("a1"), "three");
  assert.ok(!s.relay.lists.some((l) => l.list.items[0].shown?.v === 2));
  const [file] = s.last().items[0].shown.files;
  assert.deepEqual(s.relay.lists.at(-1).keep, [file.file]);
  assert.ok(file.file !== one);
});

test("an upload that failed goes on from the piece it stopped at, after a wait that grows", async () => {
  const s = setup();
  s.publish("a1", "x".repeat(PIECE * 3));
  let down = true;
  s.relay.onPiece = (_f, n) => {
    if (n === 1 && down) throw new Error("offline");
  };
  await assert.rejects(s.send(), /offline/);
  s.relay.sent.length = 0;
  await s.send(1000);
  assert.deepEqual(s.relay.sent, [], "not before 2 seconds");
  await assert.rejects(s.send(1500), /offline/);
  s.relay.sent.length = 0;
  await s.send(3000);
  assert.deepEqual(s.relay.sent, [], "then not before 4");
  down = false;
  await s.send(1500);
  assert.deepEqual(s.relay.sent.map((x) => (x === "list" ? x : x[1])), [1, 2, "list"]);
  assert.equal((await s.read("a1")).length, PIECE * 3);
});

test("a file that didn't change isn't sent again, nor is another artifact's part way let go", async () => {
  const s = setup();
  const video = path.join(s.home, "v.mp4");
  fs.writeFileSync(video, Buffer.alloc(PIECE + 5, 1));
  const files = (page) => {
    fs.writeFileSync(path.join(s.home, "p.html"), page);
    return { how: "files", files: [{ as: "index.html", path: path.join(s.home, "p.html") }, { as: "v.mp4", path: video }], remove: [], replace: false, base: null };
  };
  s.publish("a1", files("one"));
  await s.send();
  const id = () => s.last().items[0].shown.files.find((f) => f.path === "v.mp4").file;
  const first = id();
  s.relay.sent.length = 0;
  s.publish("a1", files("two"));
  await s.send(5000);
  assert.equal(id(), first);
  assert.equal(s.relay.sent.filter((x) => x !== "list").length, 1);
  for (const l of s.relay.lists.slice(-2)) assert.ok(l.keep.includes(first));
});

test("one held back says so, with nothing of it sent", async () => {
  const s = setup();
  s.publish("a1", "one");
  await s.send();
  s.publish("a1", `hf_${"a1".repeat(15)}`);
  const pieces = s.relay.pieces.size;
  await s.send(5000);
  assert.deepEqual([s.last().items[0].state, s.last().items[0].v, s.last().items[0].shown.v], ["held", 2, 1]);
  assert.equal(s.relay.pieces.size, pieces);
});

test("a relay from before artifacts is sent nothing, and asked again only later", async () => {
  const s = setup();
  s.relay.config = { visibilities: ["public"] };
  s.publish("a1", "one");
  await s.send();
  await s.send(5000);
  assert.deepEqual([s.relay.sent, s.relay.asked], [[], 1]);
  s.relay.config = { artifacts: { pieceBytes: PIECE } };
  await s.send(11 * 60_000);
  assert.equal(await s.read("a1"), "one");
});

test("a share that is full is tried again, and one that closed is left alone", async () => {
  const s = setup();
  s.publish("a1", "one");
  s.relay.onPiece = () => "full";
  await assert.rejects(s.send(), /full/);
  s.relay.onPiece = null;
  await s.send(2500);
  assert.equal(await s.read("a1"), "one");
  const c = setup();
  c.publish("a1", "one");
  c.relay.onList = () => "closed";
  await c.send();
  await c.send(60_000);
  assert.deepEqual(c.relay.sent, ["list"]);
});

test("nothing published, nothing asked or sent", async () => {
  const s = setup();
  await s.send();
  assert.deepEqual([s.relay.asked, s.relay.sent], [0, []]);
});

test("the relay is given nothing that says what it is", async () => {
  const s = setup();
  s.publish("a1", "<title>x</title>one");
  await s.send();
  const given = JSON.stringify(s.relay.lists.map(({ data, keep }) => ({ data, keep }))) + JSON.stringify(s.relay.sent) + [...s.relay.pieces.values()].map((b) => b.toString("latin1")).join("");
  for (const word of ["Secret plan", "index.html", "text/html", "KEY\"", "one</", s.share.pageKey]) assert.ok(!given.includes(word), word);
});

test("a piece can't stand in for another, nor a list for another room's", async () => {
  const key = newKey();
  const place = { room: "r", file: "f", n: 0, of: 2 };
  const sealed = await sealPiece(Buffer.from("hi"), key, place);
  assert.equal(Buffer.from(await openPiece(sealed, key, place)).toString(), "hi");
  for (const other of [{ room: "q" }, { file: "g" }, { n: 1 }, { of: 1 }]) await assert.rejects(openPiece(sealed, key, { ...place, ...other }));
  const list = await sealList({ v: 1, n: 1, items: [] }, key, "r");
  assert.deepEqual(await openList(list, key, "r"), { v: 1, n: 1, items: [] });
  await assert.rejects(openList(list, key, "q"));
});

test("the relay is asked as it expects, and its answers are told apart", async () => {
  const s = setup();
  const calls = [];
  const fake = (status, body) => async (url, init) => (calls.push([String(url), init]), new Response(body ?? null, { status }));
  assert.equal(await putPiece(s.room, "f".repeat(22), 3, new Uint8Array([1]), fake(204)), "ok");
  assert.equal(calls[0][0], `https://relay.example/rooms/${s.room.room}/artifacts/pieces/${"f".repeat(22)}/3`);
  assert.equal(calls[0][1].headers["X-Coffeehouse-Member-Secret"], "m");
  assert.equal(await putArtifacts(s.room, { data: "d", keep: ["x"] }, fake(204)), "ok");
  assert.deepEqual(JSON.parse(calls[1][1].body), { member: "m", data: "d", keep: ["x"] });
  assert.equal(await putPiece(s.room, "f", 0, new Uint8Array([1]), fake(413, "the share is full")), "full");
  assert.equal(await putArtifacts(s.room, { data: "d", keep: [] }, fake(410, "closed")), "closed");
  await assert.rejects(putPiece(s.room, "f", 0, new Uint8Array([1]), fake(429, "too many uploads")), /too many uploads/);
});

test("the shared session is told once what was held back, and no other session is", () => {
  const s = setup();
  s.publish("a1", `hf_${"a1".repeat(15)}`);
  assert.deepEqual(takeNotices(s.home, "other"), []);
  const [said] = takeNotices(s.home, "s1");
  assert.match(said, /^"Secret plan a1" isn't shown to the people in your shared session: index\.html looks like it holds a key\./);
  assert.deepEqual(takeNotices(s.home, "s1"), []);
});
