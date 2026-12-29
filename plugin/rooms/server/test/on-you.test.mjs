// What the line above the prompt and the pane's coffeehouse switcher say is
// for you is what the pane's For you lists when you open it. Before, the
// line counted messages for you that were still unread (another coffeehouse)
// or Needs you's last eight hours (this one), while For you lists whose move
// it is (server/src/moves.mjs): "4 for you in todos", and nothing there.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { newKey } from "../src/crypto.mjs";
import { Store } from "../src/store.mjs";

const HOOK = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "..", "hooks", "check-inbox.mjs");
const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const HOUR = 60 * 60 * 1000;

function joined(home, folder, { relayUrl = "https://relay.example", id = "r1", name = "Me" } = {}) {
  fs.mkdirSync(folder, { recursive: true });
  const store = new Store(home, folder);
  store.saveRoom({ relayUrl, room: id, token: "t", key: newKey(), name, member: "m" });
  return store;
}

function hook(store, args) {
  const env = { PATH: process.env.PATH, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR, TRAIL_ROOMS_HOME: store.home, COFFEEHOUSE_PROJECT_DIR: store.projectDir };
  return JSON.parse(execFileSync(process.execPath, [HOOK, ...args], { env, input: "{}" }).toString() || "{}");
}

let seq = 0;
const say = (store, m) => {
  const message = { seq: ++seq, id: `m${seq}`, ts: Date.now(), reply_to: null, to: null, ...m };
  store.appendMessage(message);
  return message;
};

test("another room is counted by what its For you lists, read or not, and only what it lists", () => {
  seq = 0;
  const home = tmp("coffeehouse-on-you-home-");
  const top = tmp("coffeehouse-on-you-");
  const here = joined(home, path.join(top, "todos"), { id: "t1" });
  const there = joined(home, path.join(top, "opencore"), { relayUrl: "https://other-relay.example", id: "o1" });
  // Nobody else is online there (no session of theirs listens to it), so
  // every message to everyone counts as for you in a pair's way.
  there.updateState({ members: ["Me"], presenceKnown: true });
  const count = () => hook(here, ["status", "--pane"]).houses.find((h) => h.house === "opencore");
  const listed = () => hook(here, ["status", "--pane", "--house=opencore"]).moves.yours;
  const told = () => JSON.stringify(hook(here, ["prompt"]));

  // A message to everyone, a question you marked done, and one you answered
  // from another session: all unread. The two questions are dealt with; the
  // message to everyone is For you's to list, for a day, as one to the room.
  say(there, { from: "Prathamesh", kind: "tell", body: "Results from the memory benchmark are up." });
  const done = say(there, { from: "Karan", kind: "ask", body: "Can you look at the draft?", to: ["Me"] });
  say(there, { from: "Me", kind: "react", body: "done", reply_to: done.seq, to: ["Karan"] });
  const asked = say(there, { from: "Shubhra", kind: "ask", body: "Is the campaign unblocked?", to: ["Me"] });
  say(there, { from: "Me", kind: "answer", body: "Yes, it went out.", reply_to: asked.seq, to: ["Shubhra"] });
  // Unread and for you as messages, which is what the switcher used to count.
  assert.equal(there.news().forMe, 3);
  assert.deepEqual(listed().map((x) => [x.who, x.kind, x.toRoom]), [["Prathamesh", "note", true]]);
  assert.deepEqual([count().forMe, count().ask], [1, null]);
  // It asks nothing of the person, so the agent isn't told of it.
  assert.doesNotMatch(told(), /opencore/);

  // A question to you: counted, quoted while unread, and the agent hears of it.
  say(there, { from: "Prathamesh", kind: "ask", body: "What are you thinking for the next memory bench?", to: ["Me"] });
  assert.equal(listed().length, 2);
  assert.equal(count().forMe, 2);
  assert.deepEqual([count().ask.from, count().ask.room], ["Prathamesh", "main"]);
  assert.match(count().ask.quote, /^What are you thinking/);
  assert.match(told(), /\\"Prathamesh\\" asked your user in the room \\"opencore\\"/);

  // Read but not answered: still on you, as For you keeps it; no longer
  // quoted as new, and the agent isn't told again.
  there.markRead(seq);
  assert.equal(listed().length, 2);
  assert.deepEqual([count().forMe, count().ask], [2, null]);
  assert.doesNotMatch(told(), /opencore/);

  // An answer to your own question, read: For you lists it until you reply
  // or mark it done, so it is counted too.
  const mine = say(there, { from: "Me", kind: "ask", body: "Which relay should the bench use?", to: ["Karan"] });
  say(there, { from: "Karan", kind: "answer", body: "Staging, for now.", reply_to: mine.seq, to: ["Me"] });
  there.markRead(seq);
  assert.deepEqual(
    listed().map((x) => x.kind),
    ["answered", "answer", "note"],
  );
  assert.equal(count().forMe, 3);
});

test("this team room's line leads with what For you lists here, and counts each other room by it", () => {
  seq = 0;
  const home = tmp("coffeehouse-on-you-home-");
  const here = joined(home, path.join(tmp("coffeehouse-on-you-"), "todos"), { id: "t1" });
  here.updateState({ members: ["Me", "Sam", "Priya"], presenceKnown: true });
  const old = Date.now() - 2 * 24 * HOUR;
  // Not For you: a question to everyone that names you only with an @.
  say(here, { from: "Sam", kind: "ask", body: "@Me can you check the relay logs?" });
  // For you, but past Needs you's eight hours: a note to you from two days ago.
  say(here, { from: "Priya", kind: "tell", body: "Left the pricing notes in the doc for you.", to: ["Me"], ts: old });
  // For you, and never in Needs you: the answer to your own question.
  const mine = say(here, { from: "Me", kind: "ask", body: "Is staging on the new relay?", to: ["Sam"] });
  say(here, { from: "Sam", kind: "answer", body: "Since this morning.", reply_to: mine.seq, to: ["Me"] });
  // Another room you follow, of two people: a note to everyone (For you
  // lists it, as one to the room) and a question to you by name.
  const PRICING = "0123456789abcdef";
  here.saveRooms([{ id: PRICING, name: "pricing", visibility: "public", joined: true, members: ["Me", "Priya"], lastSeq: 2, lastTs: Date.now(), createdBy: "Priya" }]);
  const pricing = here.inner(PRICING);
  pricing.appendMessage({ seq: 1, id: "p1", ts: Date.now(), from: "Priya", kind: "tell", body: "Moved the plans page to Friday.", reply_to: null, to: null });
  pricing.appendMessage({ seq: 2, id: "p2", ts: Date.now(), from: "Priya", kind: "ask", body: "Can you sign off the annual price?", reply_to: null, to: ["Me"] });

  const s = hook(here, ["status", "--pane"]);
  // The @ question isn't For you here, so the line doesn't say Sam asked
  // you: it says Sam asked the room, as it is.
  assert.deepEqual(s.waitingOnMe, []);
  assert.deepEqual(
    s.roomAsks.map((a) => a.who),
    ["Sam"],
  );
  // What For you lists in this room is what the line leads with. Sam's
  // question to the room is among it, marked as asked of the room: the line
  // says that one from roomAsks.
  assert.deepEqual(
    s.notesForMe.map((n) => [n.who, n.kind]),
    [
      ["Sam", "answer"],
      ["Priya", "tell"],
      ["Sam", "asked"],
    ],
  );
  // pricing is counted by its For you: the question, and the note to everyone.
  const room = s.elsewhere.find((e) => e.name === "pricing");
  assert.equal(room.forYou, 2);
  assert.equal(room.forMe, 2);
  assert.equal(room.ask.from, "Priya");
  // Everything For you lists is on the line: here, or in another room's count.
  const yours = s.moves.yours;
  assert.equal(yours.length, s.waitingOnMe.length + s.notesForMe.length + s.elsewhere.reduce((n, e) => n + e.forYou, 0));

  // Marked done in pricing: gone from For you, and from the count.
  pricing.appendMessage({ seq: 3, id: "p3", ts: Date.now(), from: "Me", kind: "react", body: "done", reply_to: 2, to: ["Priya"] });
  const after = hook(here, ["status", "--pane"]).elsewhere.find((e) => e.name === "pricing");
  assert.deepEqual([after.forYou, after.ask], [1, null]);
});

// Clear on an ask that needs no answer: a ✓ would tell its sender it was done.
test("Clear on an ask of me takes it off For you and the counts, and sends nothing", () => {
  seq = 0;
  const here = joined(tmp("coffeehouse-clear-ask-home-"), path.join(tmp("coffeehouse-clear-ask-"), "todos"), { id: "t1" });
  here.updateState({ members: ["Me", "Alice"], presenceKnown: true });
  const ask = say(here, { from: "Alice", to: ["Me"], kind: "ask", body: "Could you decide on the old plan?" });
  const status = () => hook(here, ["status", "--pane"]);
  assert.deepEqual([status().moves.yours.length, status().needsYou.length], [1, 1]);
  assert.deepEqual(hook(here, ["cleared", "main", String(ask.seq)]), { ok: true });
  assert.deepEqual([status().moves.yours.length, status().needsYou.length], [0, 0]);
  assert.equal(here.messages().length, 1);
  assert.deepEqual(here.reactions(), []);
});


// Done on a message to the whole room is the person's own note, kept by the
// real hook: in "main" too (which isn't a room name by isRoomName), and
// for a question to the room the line stops saying it was asked.
test("Done on a message to the whole room clears it from For you and the line, in main too", () => {
  seq = 0;
  const home = tmp("coffeehouse-cleared-home-");
  const here = joined(home, path.join(tmp("coffeehouse-cleared-"), "todos"), { id: "t1" });
  here.updateState({ members: ["Me", "Alice"], presenceKnown: true });
  const note = say(here, { from: "Alice", kind: "tell", body: "Lunch is here." });
  const ask = say(here, { from: "Alice", kind: "ask", body: "Who has the keys?" });
  const status = () => hook(here, ["status", "--pane"]);
  const yours = () => status().moves.yours.map((x) => x.seq).sort();
  assert.deepEqual(yours(), [note.seq, ask.seq]);
  assert.equal(status().roomAsks.length, 1);

  assert.deepEqual(hook(here, ["cleared", "main", String(note.seq)]), { ok: true });
  assert.deepEqual(yours(), [ask.seq]);
  assert.deepEqual(hook(here, ["cleared", "main", String(ask.seq)]), { ok: true });
  assert.deepEqual(yours(), []);
  assert.deepEqual(status().roomAsks, []);
  // Nothing was sent: no reaction is in the room for anyone else to see.
  assert.equal(here.messages().some((m) => m.kind === "react"), false);
  // What can't be kept says why, so the pane can tell the person.
  assert.equal(typeof hook(here, ["cleared", "Not A Room", "1"]).why, "string");
  assert.equal(typeof hook(here, ["cleared", "main", "x"]).why, "string");
});
