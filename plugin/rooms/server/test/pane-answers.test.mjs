// Answers the person sends from the room pane: the conversation beside the
// pane never sees them, so the question stays "open" to Claude unless the
// store tells it. The question drops out of unread, and the pane's answer is
// told to the inbox once, as the reactions are.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { newKey } from "../src/crypto.mjs";
import { answersToTell, inboxSections, notePaneAnswer, newMessages } from "../src/inbox.mjs";
import { Store } from "../src/store.mjs";

const tmpHome = () => fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-pane-answer-"));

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

const ask = (seq, body = "Should webhooks retry 3 times or 5?") => ({ seq, from: "Karthik", kind: "ask", to: ["Anay"], body });
const answer = (seq, replyTo, body = "3 times.") => ({ seq, from: "Anay", kind: "answer", reply_to: replyTo, to: ["Karthik"], body });

test("a question I answered is not still new, however far back my read mark is", () => {
  const { anay } = both(ask(1), answer(2, 1), ask(3, "Do we ship the export on Friday?"));
  // The read mark never moved (answering in the pane doesn't move it).
  assert.deepEqual(anay.unread().map((m) => m.seq), [1, 3]);
  assert.deepEqual(newMessages(anay).map((m) => m.seq), [3]);
});

test("an answer that only passes the question to the person leaves it new", () => {
  const { anay } = both(ask(1), { ...answer(2, 1), passed: true });
  assert.deepEqual(newMessages(anay).map((m) => m.seq), [1]);
});

test("a question I answered is not waiting on me in the grouped inbox either", () => {
  const { anay } = both(ask(1), answer(2, 1), ask(3, "Do we ship the export on Friday?"));
  const sections = inboxSections(anay);
  assert.deepEqual(sections.waitingOnYou.map((m) => m.seq), [3]);
  assert.deepEqual(sections.rest.map((m) => m.seq), []);
  assert.deepEqual(newMessages(anay).map((m) => m.seq), [3]);
});

test("the inbox tells Claude, once, what the person answered in the pane", () => {
  const { anay } = both(ask(1), answer(2, 1));
  notePaneAnswer(anay, 1);
  assert.equal(answersToTell(anay), "Your user answered these in the room pane, so don't call them open: #1 from Karthik: 3 times.");
  assert.equal(answersToTell(anay), null, "only once");
});

test("a pane answer whose reply hasn't come back is kept for the next read", () => {
  const { anay } = both(ask(1));
  notePaneAnswer(anay, 1);
  assert.equal(answersToTell(anay), null);
  anay.appendMessage({ ...answer(2, 1), ts: Date.now(), id: "m2" });
  assert.match(answersToTell(anay), /#1 from Karthik: 3 times\./);
});

test("an answer the agent sent itself is never a pane answer", () => {
  const { anay } = both(ask(1), answer(2, 1));
  assert.equal(answersToTell(anay), null);
});

test("what Claude was told of pane answers is counted per room, since numbers are per room", () => {
  const { store } = roomOf("Anay");
  store.saveRooms([{ id: "0123456789abcdef", name: "pricing", visibility: "public", joined: true, members: ["Anay", "Karthik"], lastSeq: 0, lastTs: 0, createdBy: "Karthik" }]);
  const pricing = store.inner("0123456789abcdef");
  const put = (s, m) => s.appendMessage({ ts: Date.now(), id: `${s.rid ?? "main"}-${m.seq}`, body: "x", reply_to: null, to: null, ...m });
  for (const s of [store, pricing]) put(s, { seq: 1, from: "Karthik", kind: "ask", to: ["Anay"] });
  put(store, answer(9, 1));
  notePaneAnswer(store, 1);
  assert.match(answersToTell(store), /#1 from Karthik: 3 times\./);
  // Main's note (answer #9) doesn't hide pricing's answer to its own #1.
  put(pricing, answer(2, 1, "Yes, Friday works."));
  notePaneAnswer(pricing, 1);
  assert.match(answersToTell(pricing), /#1 from Karthik: Yes, Friday works\./);
  assert.equal(answersToTell(pricing), null);
});
