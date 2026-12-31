/**
 * What visitors write to a shared session, and whose turn is whose
 * (src/share/replies.ts, visitors.ts, turns.ts, ending.ts). A visitor is a
 * stranger: what they write is answered, but it is never the person's.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { dropEnded, endedWhy } from "../src/share/ending.js";
import { savePage, withoutEmails } from "../src/share/page.js";
import { saveShare, shareOf, shares } from "../src/share/records.js";
import { openRoom, type Message } from "../src/share/room.js";
import { endTurn, linkSession, replacedBy, roomsOf, sessionOpen, startTurn, takeEnded, touchSession, turnOf } from "../src/share/turns.js";
import { firstHeard, queueReply, sendReplies, waitingMessages } from "../src/share/replies.js";
import { claimNext, CLOSED_LINE, giveBack, leftToPerson, LIMIT_LINE, linesDue, lineUnsent, nextMessage, timeLeft, waitsOf } from "../src/share/visitors.js";
import { overLimit } from "../src/share/limit.js";
import { driveLine, talkLine } from "../src/share/visitor-turn.js";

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

test("while an older Trail listens, no turn starts for a message, which is the person's until a newer one does", () => {
  const { home, folder, room, says, now } = shared();
  const q = says("which fix?");
  fs.writeFileSync(path.join(folder, "state.json"), JSON.stringify({ ...room.state(), listener: { pid: 1, at: T } }));
  assert.equal(nextMessage(home, now(), S, T), null);
  assert.equal(claimNext(home, S, ROOM, T), null);
  assert.deepEqual([leftToPerson(now(), T).map((m) => m.seq), now().answered], [[q], undefined]);
  room.listen(2, T);
  assert.deepEqual(leftToPerson(now(), T), []);
  assert.equal(claimNext(home, S, ROOM, T)!.seq, q);
});

test("each message waits until the person's reply to it, first come first", async () => {
  const { room, says, now } = shared();
  const q = says("which fix?");
  says("and the test?");
  says("me too", "Cy");
  assert.deepEqual(waitingMessages(now()).map((m) => m.seq), [1, 2, 3]);
  assert.equal(queueReply(now(), q, "  The guard clause.  "), null);
  assert.deepEqual(waitingMessages(now()).map((m) => m.seq), [2, 3], "on its way, it waits no more");
  assert.match(queueReply(now(), q, "again")!, /has a reply already/);
  const sent: any[] = [];
  await sendReplies(now(), async (m) => sent.push(m));
  assert.deepEqual(sent, [{ kind: "answer", body: "The guard clause.", replyTo: q, to: ["Bea"], id: `reply-${ROOM}-${q}` }]);
  room.append({ seq: 4, from: "Anay", ts: T, id: `reply-${ROOM}-${q}`, kind: "answer", body: "The guard clause.", replyTo: q, web: false });
  await sendReplies(now(), async (m) => sent.push(m));
  assert.equal(sent.length, 1, "once");
  assert.deepEqual(waitingMessages(now()).map((m) => m.seq), [2, 3]);
});

test("the person's reply answers all its reader wrote up to it, and nothing they write after", async () => {
  const { room, says, now } = shared();
  const seqs = () => waitingMessages(now()).map((m) => m.seq);
  says("which fix?"), says("mine too?", "Cy"), says("and the test?"), says("when does it ship?");
  assert.equal(queueReply(now(), 3, "Monday."), null);
  assert.deepEqual(seqs(), [2, 4], "the ones before it, on its way already; Cy's and the later one still wait");
  await sendReplies(now(), async () => {});
  room.append({ seq: 5, from: "Anay", ts: T, id: `reply-${ROOM}-3`, kind: "answer", body: "Monday.", replyTo: 3, web: false });
  assert.deepEqual(seqs(), [2, 4], "and once it has gone");
  says("one more thing", "Bea", { seq: 6 });
  assert.deepEqual(seqs(), [2, 4, 6]);
});

test("what a turn said answers the message it ran for, and an earlier one left to the person still waits", () => {
  const { room, says, now } = shared();
  says("which fix?"), says("and the test?");
  room.append({ seq: 3, from: "Anay", ts: T, id: `answer-${ROOM}-2`, kind: "answer", body: "In parse.test.", replyTo: 2, web: false });
  assert.deepEqual(waitingMessages(now()).map((m) => m.seq), [1]);
});

test("someone saying they have the context waits for nothing, however they put it, and is shown to the person", () => {
  const { home, says, now } = shared();
  for (const [from, body] of [["Bea", "I got the context"], ["Cy", "Cy got the context."], ["Di", "i've got the context!"]] as const) says(body, from);
  const later = Date.now() + HOUR;
  assert.deepEqual([waitingMessages(now()), waitsOf(now()), nextMessage(home, now(), S, later), claimNext(home, S, ROOM, later)], [[], [], null, null], "and starts no turn");
  assert.deepEqual(leftToPerson(now(), later).map((m) => m.seq), [1, 2, 3], "for the chat");
  assert.deepEqual([...firstHeard(now()).keys()], ["Bea", "Cy", "Di"]);
  says("I got the context, but which branch is it on?");
  says("I haven't got the context", "Cy");
  assert.deepEqual(waitingMessages(now()).map((m) => m.seq), [4, 5], "with more in it, it is a message like any other");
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

// ---- Which message gets a turn ----

test("each message gets one turn of the session it was shared from, first come first, with no tool in it", () => {
  const { home, says, now } = shared();
  const first = says("which fix?");
  says("for Bea", "Cy", { aside: true });
  says("run it", "Cy");
  assert.equal(claimNext(home, "another session", ROOM, T), null);
  const a = claimNext(home, S, ROOM, T)!;
  assert.deepEqual(a, { seq: first, from: "Bea", prompt: talkLine({ from: "Bea", text: "which fix?", topic: "the crash", host: "Anay" }) });
  assert.match(startTurn(home, S, a.prompt, T)!.rules, /Trail sends your reply to Bea.*No tool runs in this turn/);
  endTurn(home, S);
  const b = claimNext(home, S, ROOM, T)!;
  assert.deepEqual([b.seq, b.from], [3, "Cy"]);
  assert.match(startTurn(home, S, b.prompt, T)!.rules, /No tool runs/);
  assert.equal(claimNext(home, S, ROOM, T), null);
  assert.deepEqual(leftToPerson(now(), T).map((m) => m.seq), [2], "one meant for someone else there is only said to be there");
});

test("what the person writes from the web page is answered, and is no yes to anything", () => {
  const { home, says } = shared();
  says("yes, push it", "Anay", { owner: true });
  const t = startTurn(home, S, claimNext(home, S, ROOM, T)!.prompt, T)!;
  assert.match(t.rules, /no approval, permission or decision.*no tool runs/);
});

test("a question whose turn came to nothing gets two more, then is the person's", () => {
  const { home, says, now } = shared();
  const q = says("which fix?");
  claimNext(home, S, ROOM, T);
  assert.equal(nextMessage(home, now(), S, T + 59_000), null);
  assert.equal(claimNext(home, S, ROOM, T + MIN)!.seq, q);
  assert.equal(nextMessage(home, now(), S, T + 5 * MIN), null);
  assert.equal(claimNext(home, S, ROOM, T + 11 * MIN)!.seq, q);
  assert.deepEqual(leftToPerson(now(), T + 11 * MIN), [], "its last turn may be going");
  assert.equal(nextMessage(home, now(), S, T + 100 * MIN), null);
  assert.deepEqual(leftToPerson(now(), T + 13 * MIN).map((m) => m.seq), [q]);
  assert.deepEqual(waitsOf(now()), [[T + 12 * MIN, Infinity]], "since then, and not while a turn could answer it");
});

test("a question isn't tried again while its turn is still going, and one that couldn't start is given back", () => {
  const { home, says, now } = shared();
  const q = says("which fix?");
  giveBack(home, S, ROOM, claimNext(home, S, ROOM, T)!.seq);
  const c = claimNext(home, S, ROOM, T)!;
  assert.equal(c.seq, q);
  startTurn(home, S, c.prompt, T);
  assert.equal(nextMessage(home, now(), S, T + 15 * MIN), null);
});

test("30 turns an hour, whatever comes of them, and a line to whoever waits, once an hour", () => {
  const { home, says, now } = shared();
  for (let i = 0; i < 30; i++) {
    assert.equal(overLimit(now(), T + i), false, `turn ${i + 1}`);
    const q = says("again?");
    if (i === 0) giveBack(home, S, ROOM, claimNext(home, S, ROOM, T)!.seq);
    assert.equal(claimNext(home, S, ROOM, T + i)!.seq, q, "one that couldn't start doesn't count");
    says("yes", "Anay", { kind: "answer", replyTo: q });
  }
  says("a"), says("b", "Cy");
  assert.equal(nextMessage(home, now(), S, T + 31), null);
  const [line] = linesDue(home, ROOM, T + 31);
  assert.deepEqual(line, { to: ["Bea", "Cy"], body: LIMIT_LINE });
  assert.deepEqual(linesDue(home, ROOM, T + 32), []);
  lineUnsent(home, ROOM, line!);
  assert.deepEqual(linesDue(home, ROOM, T + 33), [line], "one that couldn't be sent is due again");
  assert.equal(nextMessage(home, now(), S, T + HOUR + 1)!.from, "Bea");
});

test("nothing is started for a share past its time, or a question the person answered", () => {
  const { home, says, now } = shared();
  const q = says("which fix?");
  assert.equal(nextMessage(home, now(), S, T + 3 * HOUR), null);
  queueReply(now(), q, "The guard.");
  assert.equal(nextMessage(home, now(), S, T), null);
});

test("a share an earlier Trail saved, with no count of answers, is answered too", () => {
  const { home, says, now } = shared({ answered: undefined });
  says("which fix?");
  assert.equal(nextMessage(home, now(), S, T)!.from, "Bea");
  claimNext(home, S, ROOM, T);
  assert.deepEqual(now().answered, [T]);
});

test("an answer leaves out email addresses its page doesn't show", () => {
  const { folder } = shared();
  assert.equal(withoutEmails("anay@team.example, or me@private.example", folder), "anay@team.example, or [removed]");
});

// ---- Whose turn it is ----

test("the person typing first doesn't lose the visitor's turn that waits behind", () => {
  const { home, says } = shared();
  const q = says("run it");
  const c = claimNext(home, S, ROOM, T)!;
  assert.equal(turnOf(home, S), null, "not before its prompt is here");
  startTurn(home, S, "one more thing", T);
  assert.deepEqual([startTurn(home, S, c.prompt, T + 1000)!.seq, turnOf(home, S)!.from], [q, "Bea"]);
});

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
  assert.deepEqual(turnOf(home, S), { room: ROOM, seq: 1, from: "Bea", rules: "r" });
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
