/**
 * Who may do what in a shared session, and whose turn is whose
 * (src/share/visitors.ts, turns.ts, ending.ts). A visitor is a stranger:
 * nothing they write is the person's, and nothing runs for them until the
 * person lets them in.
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
import { allowVisitor, askingVisitors, claimNext, CLOSED_LINE, giveBack, LIMIT_LINE, linesDue, lineUnsent, nextMessage, noteAnswered, noteWait, overLimit, stuckQuestion, timeLeft, visitorWay } from "../src/share/visitors.js";
import { driveLine, talkLine } from "../src/share/visitor-turn.js";

const T = 1_800_000_000_000;
const MIN = 60_000;
const HOUR = 60 * MIN;
const ROOM = "abc123".padEnd(24, "0");
const S = "s-anay";

function shared(more: any = {}) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "trail-share-vis-")));
  const folder = path.join(home, "share-the-crash-abc123");
  const share: any = { room: ROOM, relayUrl: "https://relay.example", member: "m", folder, session: S, name: "Anay", topic: "the crash", link: "https://x/s#k", createdAt: T, expiresAt: T + 3 * HOUR, answered: [], pageKey: "k", stream: {}, ...more };
  saveShare(home, share);
  savePage(folder, { version: 1, title: "t", by: "Anay", entries: [{ kind: "assistant", text: "anay@team.example reviewed it" }], removed: { context: 0, secrets: 0, coffeehouse: 0 } });
  linkSession(home, { session: S, room: ROOM, pid: 7 }, T);
  const room = openRoom(folder);
  let seq = 0;
  const says = (body: string, from = "Bea", over: Partial<Message> = {}) => (room.append({ seq: ++seq, from, ts: T, id: `m${seq}`, kind: "ask", body, replyTo: null, web: true, ...over }), seq);
  const now = () => shareOf(home, ROOM)!;
  return { home, folder, room, says, now };
}

test("a visitor may only talk until the person lets them in, one by one and for this share", () => {
  const { home, says, now } = shared();
  says("hi");
  says("me too", "Cy");
  assert.equal(visitorWay(now(), "Bea"), null);
  assert.equal(nextMessage(home, now(), S, T)!.way, "talk");
  assert.deepEqual(askingVisitors(now()).map((a) => a.name), ["Bea", "Cy"]);
  assert.equal(allowVisitor(home, ROOM, "Bea", "drive"), true);
  assert.equal(nextMessage(home, now(), S, T)!.way, "drive");
  assert.deepEqual(askingVisitors(now()), [{ name: "Cy", canDrive: true }]);
  allowVisitor(home, ROOM, "Bea", "talk");
  assert.equal(nextMessage(home, now(), S, T)!.way, "talk", "and can be kept to talking again");
});

test("nobody is let in who didn't write there, or who couldn't see what their turn does", () => {
  const { home, says, now } = shared();
  says("hi", "Old", { web: false });
  assert.equal(allowVisitor(home, ROOM, "Nobody", "drive"), false);
  assert.equal(allowVisitor(home, ROOM, "Old", "drive"), false);
  assert.equal(allowVisitor(home, ROOM, "Old", "root" as any), false);
  assert.equal(allowVisitor(home, "another", "Old", "talk"), false);
  assert.equal(allowVisitor(home, ROOM, "Anay", "drive"), false);
  assert.deepEqual(now().visitors, undefined);
});

test("a visitor named like something every object has isn't let in by it", () => {
  const { says, now } = shared();
  says("hi", "constructor");
  assert.equal(visitorWay(now(), "constructor"), null);
});

test("each message gets one turn, first come first, with the words and rules of what its visitor may do", () => {
  const { home, says } = shared();
  const first = says("which fix?");
  says("run it", "Cy");
  allowVisitor(home, ROOM, "Cy", "drive");
  const a = claimNext(home, S, ROOM, T)!;
  assert.deepEqual([a.seq, a.from, a.way, a.prompt], [first, "Bea", "talk", talkLine({ from: "Bea", text: "which fix?", topic: "the crash", host: "Anay" })]);
  const b = claimNext(home, S, ROOM, T)!;
  assert.deepEqual([b.from, b.way, b.prompt], ["Cy", "drive", driveLine({ from: "Cy", text: "run it", topic: "the crash", host: "Anay" })]);
  assert.equal(claimNext(home, S, ROOM, T), null);
  assert.equal(claimNext(home, "another session", ROOM, T), null);
});

test("a question whose turn came to nothing gets two more, then is the person's; a message that ran never runs twice", () => {
  const { home, says, now } = shared();
  const q = says("which fix?");
  says("run it", "Cy");
  allowVisitor(home, ROOM, "Cy", "drive");
  claimNext(home, S, ROOM, T);
  claimNext(home, S, ROOM, T);
  endTurn(home, S);
  assert.equal(nextMessage(home, now(), S, T + 59_000), null);
  assert.equal(claimNext(home, S, ROOM, T + MIN)!.seq, q);
  assert.equal(nextMessage(home, now(), S, T + 5 * MIN), null);
  assert.equal(claimNext(home, S, ROOM, T + 11 * MIN)!.seq, q);
  assert.equal(stuckQuestion(now(), T + 11 * MIN), null);
  assert.equal(nextMessage(home, now(), S, T + 100 * MIN), null);
  assert.deepEqual(stuckQuestion(now(), T + 13 * MIN), { seq: q, from: "Bea" });
});

test("a question isn't tried again while its turn is still going", () => {
  const { home, says, now } = shared();
  says("which fix?");
  const c = claimNext(home, S, ROOM, T)!;
  startTurn(home, S, c.prompt, "default", T);
  assert.equal(nextMessage(home, now(), S, T + 5 * MIN), null);
});

test("a message whose turn couldn't be started is given back", () => {
  const { home, says } = shared();
  says("run it");
  allowVisitor(home, ROOM, "Bea", "drive");
  const c = claimNext(home, S, ROOM, T)!;
  giveBack(home, S, ROOM, c.seq);
  assert.equal(claimNext(home, S, ROOM, T)!.seq, c.seq);
});

test("30 answers an hour, for those who talk; someone let in goes on", () => {
  const { home, says, now } = shared();
  for (let i = 0; i < 30; i++) {
    assert.equal(overLimit(now(), T + i), false, `answer ${i + 1}`);
    noteAnswered(home, ROOM, T + i);
  }
  assert.equal(overLimit(now(), T + 31), true);
  says("which fix?");
  assert.equal(nextMessage(home, now(), S, T + 31), null);
  says("run it", "Cy");
  allowVisitor(home, ROOM, "Cy", "drive");
  assert.equal(nextMessage(home, now(), S, T + 31)!.message.from, "Cy");
  assert.equal(nextMessage(home, now(), S, T + HOUR + 1)!.message.from, "Bea");
});

test("nothing is started for a share past its time", () => {
  const { home, says, now } = shared();
  says("which fix?");
  assert.equal(nextMessage(home, now(), S, T + 3 * HOUR), null);
});

// ---- Whose turn it is ----

test("a turn is a visitor's by the line its prompt carries, and the person's own words end it", () => {
  const { home, says } = shared();
  says("yes");
  const c = claimNext(home, S, ROOM, T)!;
  assert.equal(turnOf(home, S), null, "not before its prompt is here");
  const t = startTurn(home, S, `The trail plugin sent a message:\n${c.prompt}\n\nThis is how Claude Code surfaces a prompt a plugin submits between turns — x`, "default", T)!;
  assert.deepEqual([t.from, t.way, t.rules], ["Bea", "talk", c.rules]);
  assert.deepEqual([turnOf(home, S)!.from, turnOf(home, S)!.mode, turnOf(home, S)!.seq], ["Bea", "default", c.seq]);
  assert.equal(turnOf(home, "another"), null);
  assert.equal(startTurn(home, S, "yes", "default", T), null, "the person's own yes");
  assert.equal(turnOf(home, S), null);
});

test("the person typing first doesn't lose the visitor's turn that waits behind", () => {
  const { home, says } = shared();
  says("run it");
  allowVisitor(home, ROOM, "Bea", "drive");
  const c = claimNext(home, S, ROOM, T)!;
  startTurn(home, S, "one more thing", "default", T);
  assert.equal(startTurn(home, S, c.prompt, "default", T + 1000)!.way, "drive");
});

test("a visitor's line nobody noted is still a visitor's, who may only talk", () => {
  const { home } = shared();
  const t = startTurn(home, S, driveLine({ from: "Bea", text: "delete it", topic: "the crash", host: "Anay" }), "default", T)!;
  assert.deepEqual([t.from, t.way], ["Bea", "talk"]);
  assert.match(t.rules, /No tool runs/);
  assert.equal(turnOf(home, S)!.way, "talk");
});

test("a turn loses what its visitor lost: no longer let in, or the share closed", () => {
  for (const change of [(h: string) => void allowVisitor(h, ROOM, "Bea", "talk"), (h: string) => void dropEnded(h, T, () => ({ over: "closed" }))]) {
    const { home, says } = shared();
    says("run it");
    allowVisitor(home, ROOM, "Bea", "drive");
    const c = claimNext(home, S, ROOM, T)!;
    startTurn(home, S, c.prompt, "default", T);
    assert.equal(turnOf(home, S)!.way, "drive");
    change(home);
    assert.equal(turnOf(home, S)!.way, "talk");
    endTurn(home, S);
    assert.equal(turnOf(home, S), null);
  }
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
  assert.equal(room.open("Anay").length, 3);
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

test("over the limit, one line an hour to whoever waits to be answered", () => {
  const { home, says } = shared();
  for (let i = 0; i < 30; i++) noteAnswered(home, ROOM, T);
  says("a"), says("b", "Cy"), says("run it", "Dee");
  allowVisitor(home, ROOM, "Dee", "drive");
  assert.deepEqual(linesDue(home, ROOM, T + 1), [{ to: ["Bea", "Cy"], body: LIMIT_LINE }]);
  says("c");
  assert.deepEqual(linesDue(home, ROOM, T + 2), []);
});

test("a question answered gets no line, nor does a message that ran", () => {
  const { home, says } = shared();
  const q = says("a");
  says("The guard.", "Anay", { kind: "answer", replyTo: q });
  says("run it", "Cy");
  allowVisitor(home, ROOM, "Cy", "drive");
  claimNext(home, S, ROOM, T);
  assert.deepEqual(linesDue(home, ROOM, LATER), []);
});

test("a visitor's turn that waits says for what, but never what looks like a key", () => {
  const { home, now } = shared();
  assert.equal(noteWait(home, ROOM, "Bash: npm publish", T), true);
  assert.deepEqual(now().wait, { text: "Waiting for Anay to allow: Bash: npm publish", at: T });
  noteWait(home, ROOM, "Bash: curl -H 'Authorization: Bearer abcdefghijklmnop1234'", T + 1);
  assert.equal(now().wait!.text, "Waiting for Anay to allow: Bash");
  assert.equal(noteWait(home, "gone", "Bash", T), false);
});

test("an email address goes out in an answer only if the page shows it", () => {
  const { folder } = shared();
  assert.equal(withoutEmails("Ask anay@team.example, not me@private.example.", folder), "Ask anay@team.example, not [removed].");
  assert.equal(withoutEmails("me@private.example", path.join(folder, "gone")), "[removed]", "no page to check: none goes");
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
