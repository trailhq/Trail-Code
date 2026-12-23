import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { encrypt, newKey } from "../src/crypto.mjs";
import { RelayConnection } from "../src/relay-client.mjs";
import { REACTIONS, Store } from "../src/store.mjs";

// Reactions: ✓ (done) and 👀 (seen) on a teammate's message. Sealed like any
// message, so the relay can't tell them apart, and kept out of every list a
// person reads as messages.

const tmpHome = () => fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-react-"));

function roomOf(name) {
  const store = new Store(tmpHome(), "/projects/demo");
  const room = { relayUrl: "http://x", room: "r1", token: "t", key: newKey(), name };
  store.saveRoom(room);
  store.updateState({ members: ["Anay", "Karthik", "Rushabh"] });
  return { store, room };
}

// The same room's messages, in each person's store.
function both(...messages) {
  const anay = roomOf("Anay").store;
  const karthik = roomOf("Karthik").store;
  for (const m of messages) {
    const full = { ts: Date.now(), id: `m${m.seq}`, body: "x", reply_to: null, to: null, ...m };
    anay.appendMessage(full);
    karthik.appendMessage(full);
  }
  return { anay, karthik };
}

const ask = { seq: 1, from: "Karthik", kind: "ask", to: ["Anay"], body: "can you review #116?" };
const react = (seq, what, extra = {}) => ({ seq, from: "Anay", kind: "react", reply_to: 1, to: ["Karthik"], body: what, ...extra });

test("a reaction is saved apart from messages, so an older plugin sharing the folder never shows it as one", () => {
  const { anay } = both(ask, react(2, "done"));
  const lines = (name) => fs.readFileSync(anay.file(name), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  assert.deepEqual(lines("messages.jsonl").map((m) => m.kind), ["ask"]);
  assert.deepEqual(lines("reactions.jsonl").map((m) => [m.seq, m.body]), [[2, "done"]]);
  assert.deepEqual(anay.reactions().map((r) => r.seq), [2]);
  assert.equal(anay.appendMessage({ ...react(2, "done"), seq: 3, id: "m2", ts: Date.now() }), false, "the same reaction by id is stored once");
  // One saved in messages.jsonl by a plugin before this is still a reaction.
  fs.appendFileSync(anay.file("messages.jsonl"), JSON.stringify({ ...react(4, "seen"), ts: Date.now(), id: "m4" }) + "\n");
  assert.deepEqual(anay.reactions().map((r) => r.seq), [2, 4]);
  assert.deepEqual(anay.messages().map((m) => m.seq), [1]);
});

test("the reactions are done and seen, and none takes one back", () => {
  assert.deepEqual(REACTIONS, ["done", "seen", "none"]);
});

test("a react is kept but never listed as a message", () => {
  const { anay, karthik } = both(ask, react(2, "done"));
  assert.deepEqual(karthik.messages().map((m) => m.seq), [1]);
  assert.equal(karthik.reactions().length, 1);
  assert.deepEqual(karthik.unread().map((m) => m.seq), []);
  assert.deepEqual(karthik.unreadForMe().map((m) => m.seq), []);
  assert.deepEqual(anay.messages().map((m) => m.seq), [1]);
});

test("a react already stored is not appended twice", () => {
  const { karthik } = both(ask, react(2, "done"));
  assert.equal(karthik.appendMessage({ ...react(3, "done"), ts: Date.now(), id: "m2" }), false);
  assert.equal(karthik.reactions().length, 1);
});

test("done closes a question for the asker and the asked; seen closes nothing", () => {
  const seen = both(ask, react(2, "seen"));
  assert.deepEqual(seen.anay.pending().toAnswer, [1]);
  assert.deepEqual(seen.karthik.pending().awaiting, [1]);
  const done = both(ask, react(2, "done"));
  assert.deepEqual(done.anay.pending().toAnswer, []);
  assert.deepEqual(done.karthik.pending().awaiting, []);
});

test("a react never counts as moving past or writing back", () => {
  const { anay, karthik } = both(ask, react(2, "seen"), { seq: 3, from: "Karthik", kind: "ask", to: ["Rushabh"] }, { seq: 4, from: "Rushabh", kind: "answer", reply_to: 3 });
  assert.deepEqual(karthik.pending().awaiting, [1]);
  assert.deepEqual(anay.pending().toAnswer, [1]);
});

test("a done from the asker themselves closes nothing", () => {
  const { anay } = both(ask, { seq: 2, from: "Karthik", kind: "react", reply_to: 1, body: "done" });
  assert.deepEqual(anay.pending().toAnswer, [1]);
});

test("the latest reaction per person wins", () => {
  const { karthik } = both(ask, react(2, "seen"), { seq: 3, from: "Rushabh", kind: "react", reply_to: 1, body: "seen" }, react(4, "done"));
  assert.deepEqual(karthik.reactionsBySeq().get(1), [
    { who: "Anay", what: "done" },
    { who: "Rushabh", what: "seen" },
  ]);
});

test("a react naming a message after it counts for nothing, so it can't close a question not yet asked", () => {
  const { anay } = both(ask, { ...react(2, "done"), reply_to: 3 }, { seq: 3, from: "Karthik", kind: "ask", to: ["Anay"], body: "later" });
  assert.equal(anay.reactionsBySeq().get(3), undefined);
  assert.deepEqual(anay.pending().toAnswer, [1, 3]);
});

test("a react arriving after an older session moved lastSeq past it is still kept", () => {
  const { anay } = both(ask);
  anay.updateState({ lastSeq: 5 }); // the older session dropped #2 and went on
  assert.equal(anay.appendMessage({ ...react(2, "done"), ts: Date.now(), id: "m2" }), true);
  assert.equal(anay.appendMessage({ ...react(2, "done"), ts: Date.now(), id: "m2b" }), false, "once");
  assert.equal(anay.state().lastSeq, 5);
  assert.deepEqual(anay.reactionsBySeq().get(1), [{ who: "Anay", what: "done" }]);
});

// A sealed react as it arrives from the relay: kept only with a known body
// and a message it points at.
async function arrive(sealed) {
  const { store, room } = roomOf("Karthik");
  const conn = new RelayConnection({ store, room });
  const payload = await encrypt(room.key, { v: 1, from: "Anay", id: "r1", kind: "react", reply_to: 1, body: "done", ...sealed }, "r1");
  await conn.handle(JSON.stringify({ type: "msg", seq: 2, ts: 0, from: "Anay", id: "r1", payload }));
  return store;
}

test("a sealed react with a known body is stored", async () => {
  const store = await arrive({});
  assert.equal(store.reactions().length, 1);
  assert.equal(store.reactions()[0].body, "done");
});

test("a sealed react naming its own or a later number is dropped", async () => {
  assert.equal((await arrive({ reply_to: 2 })).reactions().length, 0);
  assert.equal((await arrive({ reply_to: 7 })).reactions().length, 0);
});

test("a sealed react with an unknown body, or without reply_to, is dropped", async () => {
  assert.equal((await arrive({ body: "thumbs" })).reactions().length, 0);
  assert.equal((await arrive({ reply_to: null })).reactions().length, 0);
});

test("a kind this plugin doesn't know is still dropped", async () => {
  const store = await arrive({ kind: "poll" });
  assert.equal(store.reactions().length + store.messages().length, 0);
});

test("react refuses an unknown seq and the person's own message", async () => {
  const { reactTarget } = await import("../src/inbox.mjs");
  const { anay } = both(ask, { seq: 2, from: "Anay", kind: "tell", body: "mine" });
  assert.equal(reactTarget(anay, 1).target.from, "Karthik");
  assert.match(reactTarget(anay, 99).why, /no message #99/);
  assert.match(reactTarget(anay, 2).why, /your own/);
});

// Needs you: what was addressed to me and is still open.
import { needsYou } from "../src/inbox.mjs";
import { settings, updateSettings } from "../src/store.mjs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

test("needs you holds asks and notes to me, not room-wide ones, even when following the room", () => {
  const { anay } = both(
    ask,
    { seq: 2, from: "Rushabh", kind: "tell", body: "launch post is up" },
    { seq: 3, from: "Rushabh", kind: "tell", to: ["Anay"], body: "approved #124" },
    { seq: 4, from: "Karthik", kind: "tell", body: "thanks @Anay, merged" },
    { seq: 5, from: "Rushabh", kind: "away", status: "away", body: "lunch", to: ["Anay"] },
  );
  updateSettings(path.dirname(path.dirname(anay.dir)), { followAll: true });
  assert.deepEqual(needsYou(anay).map((m) => m.seq), [4, 3, 1]);
});

test("done or a reply takes a message out of needs you; seen keeps it", () => {
  const note = { seq: 2, from: "Rushabh", kind: "tell", to: ["Anay"], body: "approved #124" };
  assert.deepEqual(needsYou(both(ask, note, react(3, "seen")).anay).map((m) => m.seq), [2, 1]);
  assert.deepEqual(needsYou(both(ask, note, react(3, "done", { reply_to: 2 })).anay).map((m) => m.seq), [1]);
  assert.deepEqual(needsYou(both(ask, note, { seq: 3, from: "Anay", kind: "answer", reply_to: 1, body: "on it" }).anay).map((m) => m.seq), [2]);
});

test("needs you leaves out what is older than a working day", () => {
  const { anay } = both({ ...ask, ts: Date.now() - 9 * 60 * 60 * 1000 });
  assert.deepEqual(needsYou(anay), []);
});

const HOOK = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../hooks/check-inbox.mjs");
const hook = (store, ...args) =>
  JSON.parse(
    execFileSync(process.execPath, [HOOK, ...(args.length ? args : ["status"])], {
      env: { ...process.env, COFFEEHOUSE_HOME: path.dirname(path.dirname(store.dir)), COFFEEHOUSE_PROJECT_DIR: "/projects/demo", CLAUDE_PID: "", CLAUDE_PLUGIN_DATA: "" },
    }).toString(),
  );

test("the status carries needs you, my reaction on each, and the headline follows it", () => {
  const { anay } = both(ask, { seq: 2, from: "Rushabh", kind: "tell", to: ["Anay"], body: "approved #124" }, react(3, "seen"));
  const s = hook(anay);
  assert.equal(s.needsYouCount, 2);
  assert.deepEqual(s.needsYou.map((m) => [m.seq, m.from, m.kind, m.mine]), [[2, "Rushabh", "tell", null], [1, "Karthik", "ask", "seen"]]);
  assert.deepEqual(s.needsYou[1].reactions, [{ who: "Anay", what: "seen" }]);
  // The question I'm on no longer says it's waiting on me; the note to me is
  // named on its own.
  assert.deepEqual(s.waitingOnMe, []);
  assert.deepEqual(s.notesForMe, [{ who: "Rushabh", quote: "approved #124", kind: "tell" }]);
});

test("a question to me answered or ✓'d by someone else leaves needs you and the line", () => {
  const answered = both(ask, { seq: 2, from: "Rushabh", kind: "answer", reply_to: 1, to: ["Karthik"], body: "I reviewed it" }).anay;
  assert.deepEqual(needsYou(answered), []);
  const s = hook(answered);
  assert.equal(s.needsYouCount, 0);
  // The line says what For you lists, and For you keeps a question to me
  // that someone else answered until I reply or ✓ it: the two agree. The
  // answer is a reply in a thread I'm named in, so it's listed too. Both
  // came at the same moment, so their order is not the point.
  assert.deepEqual(
    s.moves.yours.map((x) => x.seq).sort(),
    [1, 2],
  );
  assert.deepEqual(s.waitingOnMe, [{ who: "Karthik", quote: "can you review #116?" }]);
  // ✓'d by another of the people it was for.
  const ticked = both({ ...ask, to: ["Anay", "Rushabh"] }, react(2, "done", { from: "Rushabh" })).anay;
  assert.deepEqual(needsYou(ticked), []);
  assert.deepEqual(hook(ticked).waitingOnMe, []);
  // A note to me still waits until I ✓ it or reply.
  assert.deepEqual(needsYou(both({ seq: 1, from: "Rushabh", kind: "tell", to: ["Anay"], body: "approved #124" }, react(2, "done", { from: "Karthik" })).anay).map((m) => m.seq), [1]);
});

test("on a question to named people only their ✓ closes it; on one to the room anyone's does", () => {
  const { anay } = both(
    { seq: 1, from: "Karthik", kind: "ask", to: ["Anay"], body: "can you review #116?" },
    { seq: 2, from: "Karthik", kind: "ask", body: "who knows the relay?" },
    react(3, "done", { from: "Rushabh", reply_to: 1 }),
    react(4, "done", { from: "Rushabh", reply_to: 2 }),
  );
  assert.deepEqual(needsYou(anay).map((m) => m.seq), [1], "Rushabh's ✓ doesn't close a question to Anay");
  const { karthik } = both(
    { seq: 1, from: "Karthik", kind: "ask", to: ["Anay"], body: "can you review #116?" },
    { seq: 2, from: "Karthik", kind: "ask", body: "who knows the relay?" },
    react(3, "done", { from: "Rushabh", reply_to: 1 }),
    react(4, "done", { from: "Rushabh", reply_to: 2 }),
  );
  assert.deepEqual(karthik.pending().awaiting, [1], "the room-wide one is closed; the one to Anay still waits on Anay");
});

test("an answer to a question I asked resolves it: it isn't in needs you; other answers to me are", () => {
  const { anay } = both(
    { seq: 1, from: "Anay", kind: "ask", to: ["Karthik"], body: "can you review #141?" },
    { seq: 2, from: "Karthik", kind: "answer", reply_to: 1, to: ["Anay"], body: "approved" },
    { seq: 3, from: "Rushabh", kind: "tell", body: "release is out" },
    { seq: 4, from: "Karthik", kind: "answer", reply_to: 3, to: ["Anay"], body: "Anay, can you check the notes?" },
  );
  assert.deepEqual(needsYou(anay).map((m) => m.seq), [4]);
});

test("none takes a reaction back: the question waits on me again", () => {
  const { anay } = both(ask, react(2, "done"), react(3, "none"));
  assert.deepEqual(anay.reactionsBySeq().get(1), undefined);
  assert.deepEqual(needsYou(anay).map((m) => m.seq), [1]);
});

test("old set-aside state no longer hides a question", () => {
  const { anay } = both(ask);
  anay.updateHookState(() => ({ setAside: [1] }));
  assert.deepEqual(hook(anay).needsYou.map((m) => m.seq), [1]);
});

test("history carries each message's reactions, and a done answers a question", () => {
  const { karthik } = both(ask, react(2, "done"));
  const [m] = hook(karthik, "history").messages;
  assert.equal(m.seq, 1);
  assert.equal(m.answered, true);
  assert.deepEqual(m.reactions, [{ who: "Anay", what: "done" }]);
});

test("a person's latest reaction decides everywhere: done then seen reopens it", () => {
  const { anay, karthik } = both(ask, react(2, "done"), react(3, "seen"));
  assert.deepEqual(anay.pending().toAnswer, [1]);
  assert.deepEqual(karthik.pending().awaiting, [1]);
  assert.deepEqual(needsYou(anay).map((m) => m.seq), [1]);
});

test("the inbox tells Claude, once, what the person marked in the pane", async () => {
  const { reactionsToTell } = await import("../src/inbox.mjs");
  const { anay } = both(ask, { seq: 2, from: "Karthik", kind: "tell", to: ["Anay"], body: "fyi" }, react(3, "done"), react(4, "seen", { reply_to: 2 }));
  assert.equal(reactionsToTell(anay), "Your user marked these in the room pane, so don't call them waiting on them: #1 from Karthik ✓ done; #2 from Karthik 👀 on it.");
  assert.equal(reactionsToTell(anay), null, "only once");
  anay.appendMessage({ ...react(5, "done", { reply_to: 2 }), ts: Date.now(), id: "m5" });
  assert.equal(reactionsToTell(anay), "Your user marked these in the room pane, so don't call them waiting on them: #2 from Karthik ✓ done.");
});

test("what Claude was told of reactions is counted per room, since numbers are per room", async () => {
  const { reactionsToTell } = await import("../src/inbox.mjs");
  const { store } = roomOf("Anay");
  store.saveRooms([{ id: "0123456789abcdef", name: "pricing", visibility: "public", joined: true, members: ["Anay", "Karthik"], lastSeq: 0, lastTs: 0, createdBy: "Karthik" }]);
  const pricing = store.inner("0123456789abcdef");
  const put = (s, m) => s.appendMessage({ ts: Date.now(), id: `${s.rid ?? "main"}-${m.seq}`, body: "x", reply_to: null, to: null, ...m });
  for (const s of [store, pricing]) put(s, { seq: 1, from: "Karthik", kind: "ask", to: ["Anay"] });
  put(store, { seq: 9, from: "Anay", kind: "react", reply_to: 1, body: "done" });
  assert.match(reactionsToTell(store), /#1 from Karthik ✓ done/);
  // Main's mark (9) doesn't hide pricing's #2.
  put(pricing, { seq: 2, from: "Anay", kind: "react", reply_to: 1, body: "seen" });
  assert.match(reactionsToTell(pricing), /#1 from Karthik 👀 on it/);
});

