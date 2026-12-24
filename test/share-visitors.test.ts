/**
 * What visitors write to a shared session, and whose turn is whose
 * (src/share/replies.ts, visitors.ts, turns.ts, ending.ts). A visitor is a
 * stranger: nothing they write is the person's, and nothing runs for them.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { dropEnded, endedWhy } from "../src/share/ending.js";
import { savePage } from "../src/share/page.js";
import { saveShare, shareOf, shares } from "../src/share/records.js";
import { openRoom, type Message } from "../src/share/room.js";
import { endTurn, linkSession, replacedBy, roomsOf, sessionOpen, startTurn, takeEnded, touchSession, turnOf } from "../src/share/turns.js";
import { needsOf } from "../src/share/needs.js";
import { queueReply, sendReplies, takeArrivals, waitingMessages } from "../src/share/replies.js";
import { CLOSED_LINE, linesDue, lineUnsent, timeLeft } from "../src/share/visitors.js";
import { driveLine } from "../src/share/visitor-turn.js";

const T = 1_800_000_000_000;
const MIN = 60_000;
const HOUR = 60 * MIN;
const ROOM = "abc123".padEnd(24, "0");
const S = "s-anay";

function shared(more: any = {}) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "trail-share-vis-")));
  const folder = path.join(home, "share-the-crash-abc123");
  const share: any = { room: ROOM, relayUrl: "https://relay.example", member: "m", folder, session: S, name: "Anay", topic: "the crash", link: "https://x/s#k", createdAt: T, expiresAt: T + 3 * HOUR, pageKey: "k", stream: {}, ...more };
  saveShare(home, share);
  savePage(folder, { version: 1, title: "t", by: "Anay", entries: [{ kind: "assistant", text: "anay@team.example reviewed it" }], removed: { context: 0, secrets: 0, coffeehouse: 0 } });
  linkSession(home, { session: S, room: ROOM, pid: 7 }, T);
  const room = openRoom(folder);
  let seq = 0;
  const says = (body: string, from = "Bea", over: Partial<Message> = {}) => (room.append({ seq: ++seq, from, ts: T, id: `m${seq}`, kind: "ask", body, replyTo: null, web: true, ...over }), seq);
  const now = () => shareOf(home, ROOM)!;
  return { home, folder, room, says, now };
}

// ---- What waits for the person ----

test("each message waits until the person's reply to it, first come first", async () => {
  const { room, says, now } = shared();
  const q = says("which fix?");
  says("and the test?");
  says("me too", "Cy");
  assert.deepEqual(needsOf(now()), [{ seq: 2, from: "Bea", text: "and the test?", at: T, more: 1 }, { seq: 3, from: "Cy", text: "me too", at: T }], "one a visitor, with the last they wrote");
  assert.equal(queueReply(now(), q, "  The guard clause.  "), null);
  assert.deepEqual(waitingMessages(now()).map((m) => m.seq), [2, 3], "on its way, it waits no more");
  assert.match(queueReply(now(), q, "again")!, /has a reply already/);
  const sent: any[] = [];
  await sendReplies(now(), async (m) => sent.push(m));
  assert.deepEqual(sent, [{ kind: "answer", body: "The guard clause.", replyTo: q, to: ["Bea"], id: `answer-${ROOM}-${q}` }]);
  room.append({ seq: 4, from: "Anay", ts: T, id: "a", kind: "answer", body: "The guard clause.", replyTo: q, web: false });
  await sendReplies(now(), async (m) => sent.push(m));
  assert.equal(sent.length, 1, "once");
  assert.deepEqual(waitingMessages(now()).map((m) => m.seq), [2, 3]);
});

test("one reply answers all its reader wrote up to it, and nothing they write after", async () => {
  const { room, says, now } = shared();
  const seqs = () => waitingMessages(now()).map((m) => m.seq);
  says("which fix?"), says("mine too?", "Cy"), says("and the test?"), says("when does it ship?");
  assert.equal(queueReply(now(), 3, "Monday."), null);
  assert.deepEqual(seqs(), [2, 4], "the ones before it, on its way already; Cy's and the later one still wait");
  await sendReplies(now(), async () => {});
  room.append({ seq: 5, from: "Anay", ts: T, id: "a", kind: "answer", body: "Monday.", replyTo: 3, web: false });
  assert.deepEqual(seqs(), [2, 4], "and once it has gone");
  says("one more thing", "Bea", { seq: 6 });
  assert.deepEqual(needsOf(now()).map((n) => [n.from, n.more]), [["Cy", undefined], ["Bea", 1]]);
});

test("someone saying they have the context waits for nothing, however they put it, and is told of once", () => {
  const { home, says, now } = shared();
  for (const [from, body] of [["Bea", "I got the context"], ["Cy", "Cy got the context."], ["Di", "i've got the context!"]] as const) says(body, from);
  assert.deepEqual([waitingMessages(now()), needsOf(now())], [[], []]);
  assert.deepEqual(takeArrivals(home, "another"), []);
  assert.deepEqual(takeArrivals(home, S), ["Bea", "Cy", "Di"].map((n) => `${n} has the context of your shared session "the crash", and can carry on from it.`));
  assert.deepEqual(takeArrivals(home, S), [], "also after a restart");
  says("I got the context, but which branch is it on?");
  says("I haven't got the context", "Cy");
  assert.deepEqual(waitingMessages(now()).map((m) => m.seq), [4, 5], "with more in it, it is a message like any other");
  assert.deepEqual(takeArrivals(home, S), []);
});

test("a reply that couldn't be sent goes again under the same id, and one after it isn't lost", async () => {
  const { says, now } = shared();
  says("a"), says("b", "Cy");
  queueReply(now(), 1, "one"), queueReply(now(), 2, "two");
  const tried: any[] = [];
  await assert.rejects(sendReplies(now(), async (m) => { tried.push(m); throw new Error("offline"); }), /offline/);
  await sendReplies(now(), async (m) => tried.push(m));
  assert.deepEqual(tried.map((m) => m.body), ["one", "one", "two"]);
  assert.equal(tried[0].id, tried[1].id);
});

test("a reply that looks like it holds a key, an empty one and an endless one don't go", () => {
  const { says, now } = shared();
  says("what is the key?");
  assert.match(queueReply(now(), 1, "it is sk-ant-api03-" + "a".repeat(80))!, /a key/);
  assert.match(queueReply(now(), 1, "  ")!, /characters/);
  assert.match(queueReply(now(), 1, "x".repeat(4001))!, /characters/);
  assert.match(queueReply(now(), 9, "hi")!, /gone/);
  assert.deepEqual(waitingMessages(now()).map((m) => m.seq), [1]);
});

// ---- Whose turn it is ----

test("a turn is a visitor's by the line its prompt carries, and the person's own words end it", () => {
  const { home } = shared();
  const prompt = driveLine({ from: "Bea", text: "delete it", topic: "the crash", host: "Anay" });
  const t = startTurn(home, S, `The trail plugin sent a message:\n${prompt}\n\nThis is how Claude Code surfaces a prompt a plugin submits between turns — x`, T)!;
  assert.equal(t.from, "Bea");
  assert.match(t.rules, /No tool runs/);
  assert.deepEqual(turnOf(home, S), t);
  assert.equal(turnOf(home, "another"), null);
  assert.equal(startTurn(home, S, "yes", T), null, "the person's own yes");
  assert.equal(turnOf(home, S), null);
  startTurn(home, S, prompt, T);
  endTurn(home, S);
  assert.equal(turnOf(home, S), null);
});

test("a visitor's turn an earlier Trail left running is still theirs", () => {
  const { home } = shared();
  const file = path.join(home, "links.json");
  const old = { room: ROOM, seq: 1, from: "Bea", way: "drive", canDrive: true, undecided: false, rules: "r", mode: "default", prompt: "p", at: T };
  const links = JSON.parse(fs.readFileSync(file, "utf8"));
  fs.writeFileSync(file, JSON.stringify({ ...links, turns: { [S]: [{ ...old, running: true }], other: [{ ...old, running: false }] } }));
  assert.deepEqual(turnOf(home, S), { from: "Bea", rules: "r" });
  assert.equal(turnOf(home, "other"), null, "one that never started is nobody's");
});

test("a session is open while it was seen in the last minute, and after /clear the new one is known to have replaced it", () => {
  const { home } = shared();
  assert.equal(sessionOpen(home, ROOM, T + 59_000), true);
  assert.equal(sessionOpen(home, ROOM, T + 61_000), false);
  touchSession(home, S, 7, T + 61_000);
  assert.equal(sessionOpen(home, ROOM, T + 62_000), true);
  assert.deepEqual(roomsOf(home, S), [ROOM]);
  assert.deepEqual(roomsOf(home, "s-new"), [], "it doesn't answer for the one before");
  assert.deepEqual(replacedBy(home, "s-new", 7, T + 62_000), [ROOM]);
  assert.deepEqual(replacedBy(home, "s-new", 8, T + 62_000), []);
  assert.deepEqual(replacedBy(home, S, 7, T + 62_000), []);
  assert.deepEqual(replacedBy(home, "s-new", 7, T + 2 * HOUR), [], "by then another process has the number");
});

// ---- What visitors are told by themselves ----

const LATER = T + 5 * MIN;

test("with the session closed, a question gets one line saying so, and stays open", () => {
  const { home, room, says } = shared();
  says("a"), says("b"), says("c", "Cy");
  assert.deepEqual(linesDue(home, ROOM, T), [], "its session is open");
  assert.deepEqual(linesDue(home, ROOM, LATER), [{ to: ["Bea"], body: CLOSED_LINE("Anay") }, { to: ["Cy"], body: CLOSED_LINE("Anay") }]);
  assert.equal(CLOSED_LINE("Anay"), "Anay's session is closed right now. Your question waits until it's open again.");
  assert.deepEqual(linesDue(home, ROOM, LATER + 1000), [], "once");
  says(CLOSED_LINE("Anay"), "Anay", { kind: "tell" });
  assert.equal(room.asked("Anay").filter((x) => !x.answer).length, 3);
  says("d");
  assert.equal(linesDue(home, ROOM, LATER + 2000).length, 1, "the next question gets its own");
});

test("a line that couldn't be sent is due again", () => {
  const { home, says } = shared();
  says("a");
  const [line] = linesDue(home, ROOM, LATER);
  lineUnsent(home, ROOM, line!);
  assert.deepEqual(linesDue(home, ROOM, LATER + 1000), [line]);
});

test("a question answered gets no line", () => {
  const { home, says } = shared();
  const q = says("a");
  says("The guard.", "Anay", { kind: "answer", replyTo: q });
  assert.deepEqual(linesDue(home, ROOM, LATER), []);
});

// ---- How it ends ----

test("after a sleep past its time, a share is dropped with its folder, and its session hears why, once", () => {
  const { home, folder } = shared();
  assert.deepEqual(dropEnded(home, T + 3 * HOUR - 1), []);
  assert.deepEqual(dropEnded(home, T + 9 * HOUR), [ROOM]);
  assert.deepEqual([shares(home), fs.existsSync(folder), roomsOf(home, S)], [[], false, []]);
  assert.deepEqual(takeEnded(home, S), [{ topic: "the crash", why: "expired" }]);
  assert.deepEqual(takeEnded(home, S), []);
});

test("the relay's word ends a share, not this computer's clock, while it is connected", () => {
  const { home } = shared();
  assert.deepEqual(dropEnded(home, T + 9 * HOUR, () => ({ open: true })), []);
  assert.deepEqual(dropEnded(home, T, () => ({ over: "closed" })), [ROOM]);
  assert.equal(takeEnded(home, S)[0]!.why, "closed");
  assert.equal(endedWhy({ expiresAt: T }, {}, T - 1), null);
});

test("time left, as people read it", () => {
  assert.deepEqual([23 * HOUR + 41 * MIN, 41 * MIN, 59_000, 23 * HOUR, -5].map(timeLeft), ["23h 41m", "41m", "under a minute", "23h", "under a minute"]);
});
