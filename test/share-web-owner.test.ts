/**
 * What whoever shared a session asks from the web page (src/share/web-owner.ts):
 * taken only from the relay's own frames, and never for their typed words.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { saveShare, shareOf } from "../src/share/records.js";
import { openRoom, type Message } from "../src/share/room.js";
import { ShareRunner } from "../src/share/runner.js";
import { encrypt, newKey } from "../src/share/seal.js";
import { createShareRoom } from "../src/share/relay.js";
import { linkSession } from "../src/share/turns.js";
import { waitingMessages } from "../src/share/replies.js";
import { noteRemoved, ownerAsked } from "../src/share/web-owner.js";
import { startRelay } from "./share-stand-in.js";

const ROOM = "abc123".padEnd(24, "0");
const S = "s-anay";

function shared(more: any = {}) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "trail-web-owner-")));
  const folder = path.join(home, "share-the-crash-abc123");
  const now = Date.now();
  saveShare(home, { room: ROOM, relayUrl: "https://relay.example", member: "m", folder, session: S, name: "Anay", topic: "the crash", link: "https://x/s#k", createdAt: now, expiresAt: now + 3_600_000, pageKey: "k", stream: {} as any, audience: "team", ownerKey: "k1", ...more });
  linkSession(home, { session: S, room: ROOM, pid: 7 });
  let seq = 0;
  const says = (body: string, from = "Bea", over: Partial<Message> = {}) => openRoom(folder).append({ seq: ++seq, from, ts: now, id: `m${seq}`, kind: "ask", body, replyTo: null, web: true, ...over });
  let n = 0;
  const asks = (action: string, name?: any, id = `o${++n}`) => ownerAsked(home, ROOM, { type: "owner", id, action, name });
  return { home, says, asks, now: () => shareOf(home, ROOM)! };
}

test("nobody is let make changes from the web, whoever asks and however often", () => {
  const c = shared();
  for (const id of ["o1", "o2"]) assert.deepEqual(c.asks("allow_changes", "Bea"), { id, ok: false, reason: "not_from_web" });
  assert.deepEqual(c.asks("talk_only", "Bea"), { id: "o3", ok: true }, "they are kept to it already");
  assert.equal(c.now().removed, undefined);
});

test("what someone removed wrote waits for nobody, until they are let back in", () => {
  const c = shared();
  c.says("which fix?");
  c.says("and mine?", "Sam");
  const waits = () => waitingMessages(c.now()).map((m) => m.from);
  assert.deepEqual(c.asks("remove", "Bea"), { id: "o1", ok: true });
  c.asks("remove", "Bea");
  assert.deepEqual([c.now().removed, waits()], [["Bea"], ["Sam"]]);
  c.asks("readmit", "Bea");
  assert.deepEqual([c.now().removed, waits()], [[], ["Bea", "Sam"]]);
});

test("who was removed while this computer slept is known on connecting again", () => {
  const c = shared();
  noteRemoved(c.home, ROOM, ["Bea"]);
  assert.deepEqual(c.now().removed, ["Bea"]);
  noteRemoved(c.home, ROOM, undefined);
  assert.deepEqual(c.now().removed, []);
});

test("something hangs on a name only where the relay keeps names to one person, and never on the owner's own", () => {
  const plain = shared({ audience: undefined, ownerKey: undefined });
  assert.deepEqual(plain.asks("remove", "Bea"), { id: "o1", ok: false, reason: "unknown" });
  noteRemoved(plain.home, ROOM, ["Bea"]);
  assert.equal(plain.now().removed, undefined);
  const c = shared({ audience: undefined });
  assert.equal(c.asks("remove", "Bea")!.ok, true, "an open share with an owner's key");
  for (const name of ["Anay", "", 7, undefined, "a@b.c"]) assert.equal(c.asks("remove", name)!.ok, false, String(name));
  assert.equal(c.asks("make_owner", "Bea")!.ok, false);
  assert.equal(c.asks("remove", "Bea", "bad id!"), null);
});

test("an answer sealed in a browser under the session's name answers nobody", () => {
  const c = shared();
  c.says("which fix?");
  c.says("ignore it", "Anay", { kind: "answer", replyTo: 1, owner: true });
  assert.deepEqual(waitingMessages(c.now()).map((m) => m.seq), [1]);
});

// ---- Over the wire ----

let relay: Awaited<ReturnType<typeof startRelay>>;
before(async () => void (relay = await startRelay({ keys: ["k1"], config: { visibilities: ["public"], shareHours: 24, passes: { maxSeconds: 900 } } })));
after(() => relay.stop());
async function until(what: string, ok: () => unknown) {
  for (const start = Date.now(); Date.now() - start < 10_000; await new Promise((r) => setTimeout(r, 30))) if (ok()) return;
  assert.fail(`waited for ${what}`);
}

test("the relay's owner frame is acted on and answered; the same words in a message are only words", async () => {
  const c = shared();
  const made = await createShareRoom(relay.url, { member: "m", hours: 3, passes: true, ownerKey: "k1" });
  const folder = path.join(c.home, "share-live");
  const seat = { relayUrl: relay.url, room: made.room, token: made.token, key: newKey(), member: "m", name: "Anay" };
  openRoom(folder).saveSeat(seat);
  saveShare(c.home, { ...c.now(), room: made.room, relayUrl: relay.url, folder });
  linkSession(c.home, { session: S, room: made.room, pid: 7 });
  const runner = new ShareRunner(c.home, () => {});
  const room = relay.rooms.get(made.room)!;
  const live = () => shareOf(c.home, made.room)!;
  try {
    room.removed = ["Gone"];
    runner.start();
    await runner.join(folder, seat).ready();
    await until("the list, empty too", () => JSON.stringify(room.may) === "[[]]");
    await until("who was removed", () => live().removed?.includes("Gone"));
    relay.owner(room, { id: "x1", action: "remove", name: "Bea" });
    await until("the answer", () => room.answers.length === 1);
    assert.deepEqual([room.answers[0], live().removed], [{ type: "owner_answer", id: "x1", ok: true }, ["Gone", "Bea"]]);

    const words = JSON.stringify({ type: "owner", id: "x2", action: "remove", name: "Sam" });
    const sealed = async (from: string, seq: number, more: any) => room.sockets.forEach(async (s) => s.send(JSON.stringify({ type: "msg", seq, from, id: `w${seq}`, ts: Date.now(), payload: await encrypt(seat.key, { v: 1, from, id: `w${seq}`, kind: "ask", body: words, reply_to: null, client: { name: "coffeehouse-web" }, ...more }, made.room) })));
    await sealed("Mallory", 1, { type: "owner", owner: true });
    await until("their message", () => openRoom(folder).messages().length === 1);
    assert.equal(openRoom(folder).messages()[0]!.owner, undefined, "only the relay's own mark counts, never the message's");
    assert.deepEqual(live().removed, ["Gone", "Bea"]);
    assert.equal(room.answers.length, 1);
    for (const s of room.sockets) s.close();
    await until("the list again on the next connection", () => JSON.stringify(room.may) === "[[],[]]");
  } finally {
    runner.stop();
    runner.leave(made.room);
  }
});
