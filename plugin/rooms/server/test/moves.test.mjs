// Whose move: what is the person's to do, what they wait on, and what GitHub
// closed, from the room's messages and the pull request state their own gh
// read. The turn belongs to whoever didn't make the latest move.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { askTitle, firstLine, movesOf, prRefOf, roomRepo, takesBack } from "../src/moves.mjs";
import { prQuery, prStates, readCache, refresh, signedInHosts, stale } from "../src/pr-state.mjs";

const NOW = Date.parse("2026-12-15T12:00:00Z");
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const REPO = "https://github.com/acme/app/pull";
let seq = 0;
const msg = (from, to, body, extra = {}) => ({ seq: ++seq, from, to, kind: "ask", body, ts: NOW - 2 * HOUR + seq * 60000, ...extra });
const moves = (messages, opts = {}) => movesOf({ messages, me: "Sam", myLogin: "sam-gh", now: NOW, names: ["Sam", "Rushabh", "Prats"], ...opts });
const pr = (over = {}) => ({ state: "OPEN", title: "Rewrite the README", author: "rushabh-gh", decision: null, closedAt: null, reviews: [], ...over });

test("an ask to me is my move until I reply, and mine waits on them", () => {
  const ask = msg("Prats", ["Sam"], "Which relay do we deploy first?");
  const mine = msg("Sam", ["Rushabh"], "Can you try the invite link?");
  let m = moves([ask, mine]);
  assert.deepEqual(m.yours.map((x) => [x.who, x.kind, x.line]), [["Prats", "answer", "Which relay do we deploy first?"]]);
  assert.deepEqual(m.waiting.map((x) => [x.who, x.kind]), [["Rushabh", "waiting"]]);
  // Each carries its message, so a pane whose history lost it can open it.
  assert.equal(m.yours[0].body, "Which relay do we deploy first?");
  // My reply is the latest move on Prats's ask; Rushabh's reply on mine.
  // Rushabh's answer to mine is then mine to read.
  const works = msg("Rushabh", ["Sam"], "Works for me.", { kind: "answer", reply_to: mine.seq });
  m = moves([ask, mine, msg("Sam", ["Prats"], "Staging first.", { kind: "answer", reply_to: ask.seq }), works]);
  assert.deepEqual(m.yours.map((x) => [x.who, x.kind, x.line, x.seq]), [["Rushabh", "answered", "Works for me.", works.seq]]);
  assert.deepEqual(m.waiting, []);
  // Until I reply to it or mark it done.
  assert.deepEqual(moves([mine, works, msg("Sam", ["Rushabh"], "Thanks!", { kind: "tell", reply_to: works.seq })]).yours, []);
  assert.deepEqual(moves([mine, works], { done: new Set([works.seq]) }).yours, []);
});

test("a message to me that isn't a question is mine until I reply", () => {
  const note = msg("Prats", ["Sam"], "Deployed the relay to staging.", { kind: "tell" });
  assert.deepEqual(moves([note]).yours.map((x) => [x.who, x.kind, x.line]), [["Prats", "note", "Deployed the relay to staging."]]);
  assert.deepEqual(moves([note, msg("Sam", ["Prats"], "Nice.", { kind: "tell", reply_to: note.seq })]).yours, []);
  assert.deepEqual(moves([note], { done: new Set([note.seq]) }).yours, []);
  // Not one only saying it was passed to me. One to the whole room is
  // listed as the room's, not as one to me.
  assert.deepEqual(moves([msg("Prats", ["Sam"], "Passed it on.", { kind: "tell", passed: true })]).yours, []);
  assert.deepEqual(moves([msg("Prats", [], "Lunch?", { kind: "tell" })]).yours.map((x) => [x.who, x.kind, x.toRoom, x.line]), [["Prats", "note", true, "Lunch?"]]);
  // A follow-up on a question to me stays one item.
  const ask = msg("Prats", ["Sam"], "Which relay first?");
  assert.equal(moves([ask, msg("Prats", ["Sam"], "Any thoughts?", { kind: "tell", reply_to: ask.seq })]).yours.length, 1);
});

test("an ask leaves when I mark it done, and after seven days", () => {
  const ask = msg("Prats", ["Sam"], "Could you write the post?");
  assert.equal(moves([ask], { done: new Set([ask.seq]) }).yours.length, 0);
  // Someone it was asked of marking it done closes it too.
  assert.equal(moves([ask], { doneBy: new Map([[ask.seq, ["Sam"]]]) }).yours.length, 0);
  assert.equal(moves([{ ...ask, ts: NOW - 8 * DAY }]).yours.length, 0);
  // An ask to the whole room isn't a question put to me: For you lists it
  // as the room's.
  assert.deepEqual(moves([msg("Prats", [], "Anyone free?")]).yours.map((x) => [x.kind, x.toRoom, x.asks]), [["note", true, true]]);
});

test("a message to the whole room is everyone else's to read for a day, and a reply to it isn't", () => {
  const note = msg("Prats", [], "hey guys, what's happening", { kind: "tell" });
  const row = moves([note]).yours;
  assert.deepEqual(row.map((x) => [x.who, x.kind, x.toRoom, x.line, x.seq]), [["Prats", "note", true, "hey guys, what's happening", note.seq]]);
  assert.equal("asks" in row[0], false);
  // `to` left out is the whole room too, and a link to a pull request doesn't hide it.
  assert.equal(moves([msg("Prats", null, `PR is up: ${REPO}/12`, { kind: "tell" })]).yours[0].toRoom, true);
  // Not my own, and not for whoever wrote it.
  assert.deepEqual(moves([msg("Sam", [], "Morning all.", { kind: "tell" })]).yours, []);
  // A reply in someone else's thread isn't a row: only what starts something.
  const reply = msg("Rushabh", [], "Not much.", { kind: "tell", reply_to: note.seq });
  assert.deepEqual(moves([note, reply]).yours.map((x) => x.seq), [note.seq]);
  // Until I reply to it, mark it done, or a day passes.
  assert.deepEqual(moves([note, msg("Sam", [], "Shipping the pane.", { kind: "tell", reply_to: note.seq })]).yours, []);
  assert.deepEqual(moves([note], { done: new Set([note.seq]) }).yours, []);
  // Cleared from For you on this machine (the pane's Done on its row):
  // gone for me, and nothing about it was sent.
  assert.deepEqual(moves([note], { cleared: new Map([[note.seq, NOW]]) }).yours, []);
  assert.equal(moves([note], { cleared: new Map([[note.seq + 1, NOW]]) }).yours.length, 1);
  assert.equal(moves([{ ...note, ts: NOW - 23 * HOUR }]).yours.length, 1);
  assert.deepEqual(moves([{ ...note, ts: NOW - 25 * HOUR }]).yours, []);
  // What its sender says back to my reply is a row of its own: folded into
  // the room message's, it went with the row I had already answered.
  const mine = msg("Sam", [], "Shipping the pane.", { kind: "tell", reply_to: note.seq });
  const back = msg("Prats", [], "Nice, when?", { kind: "tell", reply_to: mine.seq });
  assert.deepEqual(moves([note, mine, back]).yours.map((x) => [x.who, x.line, x.toRoom]), [["Prats", "Nice, when?", undefined]]);
  // A question to the room says so, and leaves once anyone answers it or
  // someone other than its asker marks it done.
  const ask = msg("Prats", [], "Where should signups go?");
  assert.deepEqual(moves([ask]).yours.map((x) => [x.kind, x.toRoom, x.asks]), [["note", true, true]]);
  assert.deepEqual(moves([ask, msg("Rushabh", [], "The waitlist table.", { kind: "answer", reply_to: ask.seq })]).yours, []);
  assert.deepEqual(moves([ask], { doneBy: new Map([[ask.seq, ["Rushabh"]]]) }).yours, []);
  assert.equal(moves([ask], { doneBy: new Map([[ask.seq, ["Prats"]]]) }).yours.length, 1);
  assert.deepEqual(moves([ask], { cleared: new Map([[ask.seq, NOW]]) }).yours, []);
  // Never a question waiting on me by name, and nothing I wait on.
  assert.equal(moves([ask, note]).yours.some((x) => x.kind === "answer"), false);
  assert.deepEqual(moves([ask, note]).waiting, []);
});

test("a bare #N is a room message, and PR N is a pull request in the room's repo", () => {
  const link = msg("Rushabh", ["Sam"], `Please review ${REPO}/36`);
  const repo = roomRepo([link]);
  assert.equal(repo, "github.com/acme/app");
  assert.equal(prRefOf(msg("Prats", ["Sam"], "See #36 above"), { repo }), null);
  assert.equal(prRefOf(msg("Prats", ["Sam"], "Can you review PR 37?"), { repo })?.key, "github.com/acme/app#37");
  // A host the person's gh isn't signed in to is never named.
  assert.equal(prRefOf(msg("Prats", ["Sam"], "https://git.example.com/a/b/pull/3"), { repo }), null);
  assert.equal(firstLine("**Rushabh:** From Rushabh. Please review it. More text"), "Please review it.");
});

test("their pull request is my move until I review it on GitHub", () => {
  const ask = msg("Rushabh", ["Sam"], `Can you review ${REPO}/36?`);
  const key = "github.com/acme/app#36";
  let m = moves([ask], { prs: { [key]: pr() } });
  assert.deepEqual(m.yours.map((x) => [x.who, x.kind, x.line, x.pr.number]), [["Rushabh", "review", "Review PR 36 · Rewrite the README", 36]]);
  // My review on GitHub after the ask closes it, without a word in the room.
  m = moves([ask], { prs: { [key]: pr({ reviews: [{ login: "sam-gh", state: "APPROVED", at: new Date(ask.ts + HOUR).toISOString() }] }) } });
  assert.deepEqual(m.yours, []);
  assert.deepEqual(m.closed.map((x) => x.why), ["you reviewed it"]);
});

test("my pull request comes back to me when they review it, and closes when it merges", () => {
  const mine = msg("Sam", ["Rushabh"], `Please review ${REPO}/40`);
  const key = "github.com/acme/app#40";
  const review = (state) => ({ login: "rushabh-gh", state, at: new Date(mine.ts + HOUR).toISOString() });
  let m = moves([mine], { prs: { [key]: pr({ author: "sam-gh" }) } });
  assert.deepEqual(m.waiting.map((x) => [x.who, x.line]), [["Rushabh", "PR 40 · no review yet"]]);
  m = moves([mine], { prs: { [key]: pr({ author: "sam-gh", reviews: [review("CHANGES_REQUESTED")] }) } });
  assert.deepEqual(m.yours.map((x) => [x.who, x.kind]), [["Rushabh", "changes"]]);
  m = moves([mine], { prs: { [key]: pr({ author: "sam-gh", reviews: [review("APPROVED")] }) } });
  assert.deepEqual(m.yours.map((x) => [x.kind, x.line]), [["approved", "Approved your PR 40"]]);
  m = moves([mine], { prs: { [key]: pr({ author: "sam-gh", state: "MERGED", closedAt: new Date(NOW - HOUR).toISOString() }) } });
  assert.deepEqual([m.yours, m.waiting], [[], []]);
  assert.deepEqual(m.closed.map((x) => [x.who, x.why]), [["Rushabh", "merged on GitHub"]]);
});

test("without GitHub, a pull request item comes from the room alone", () => {
  const ask = msg("Rushabh", ["Sam"], `Can you review ${REPO}/41?`);
  const m = moves([ask], { prs: {} });
  assert.deepEqual(m.yours.map((x) => [x.kind, x.pr.state]), [["review", "open"]]);
});

test("pull request state is read with gh: hosts, the query, and what came back", async () => {
  const hosts = await signedInHosts(async () => "github.com\n  ✓ Logged in to github.com account sam-gh\nghe.example.com\n  ✓ Logged in\n");
  assert.deepEqual(hosts, ["github.com", "ghe.example.com"]);
  const ref = prRefOf(msg("Rushabh", ["Sam"], `${REPO}/36`));
  // Only plain owner and repo names go into the query.
  assert.equal(prQuery([{ ...ref, owner: 'a") { x }' }]), null);
  assert.match(prQuery([ref]), /repository\(owner: "acme", name: "app"\) \{ pullRequest\(number: 36\)/);
  const states = prStates([ref], { p0: { pullRequest: { state: "MERGED", title: "T", mergedAt: "2026-12-14T00:00:00Z", author: { login: "r" }, reviewDecision: "APPROVED", latestReviews: { nodes: [{ state: "APPROVED", submittedAt: "2026-12-13T00:00:00Z", author: { __typename: "User", login: "sam-gh" } }] }, latestOpinionatedReviews: { nodes: [{ state: "APPROVED", author: { login: "sam-gh" } }, { state: "CHANGES_REQUESTED", author: { login: "r" } }] } } } });
  assert.deepEqual(states[ref.key].approvedBy, ["sam-gh"]);
  assert.deepEqual(states[ref.key].reviews, [{ login: "sam-gh", bot: false, state: "APPROVED", at: "2026-12-13T00:00:00Z" }]);
});

test("a refresh signed out of gh reads nothing and says so in the kept file", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-prs-"));
  const asked = [];
  const run = async (args) => {
    asked.push(args[0]);
    throw Object.assign(new Error("not signed in"), { stdout: "", stderr: "You are not logged into any GitHub hosts." });
  };
  const ref = prRefOf(msg("Rushabh", ["Sam"], `${REPO}/36`));
  const cache = await refresh(home, [ref], { run, now: NOW });
  assert.deepEqual([cache.hosts, cache.login], [[], null]);
  assert.deepEqual(asked, ["auth"]);
  assert.deepEqual(readCache(home).hosts, []);
  assert.equal(stale(readCache(home), [ref], NOW), true);
});

test("a review asked for in words is mine to review, a reply to me that names nobody included", () => {
  const asked = { askedReview: { pr: `${REPO}/162`, kind: "request" } };
  // "PR 162" alone, with no link in the room to say whose: read as it was
  // when it arrived.
  const look = msg("Rushabh", ["Sam"], "PR #162 is smaller now. Could you take another look?", { kind: "tell", ...asked });
  let m = moves([look]);
  assert.deepEqual(m.yours.map((x) => [x.who, x.kind, x.pr.url]), [["Rushabh", "review", `${REPO}/162`]]);
  const mine = msg("Sam", null, "How is the relay change going?", { kind: "tell" });
  m = moves([mine, msg("Rushabh", null, "Done: can you look at PR #162?", { kind: "answer", reply_to: mine.seq, ...asked })]);
  assert.deepEqual(m.yours.map((x) => [x.who, x.kind, x.pr.url]), [["Rushabh", "review", `${REPO}/162`]]);
  // Asked of someone else, it isn't mine.
  assert.deepEqual(moves([{ ...look, to: ["Prats"] }]).yours, []);
});

test("a reply to me says whose message it answers, so the pane can say so in any room", () => {
  const first = msg("Rushabh", null, "This room is a trial.", { kind: "tell" });
  const reply = msg("Prats", ["Sam"], "Did the nudge happen?", { kind: "tell", reply_to: first.seq });
  const plain = msg("Prats", ["Sam"], "Hey Sam, a quick test.", { kind: "tell" });
  const m = moves([first, reply, plain]);
  const bySeq = new Map(m.yours.map((x) => [x.seq, x]));
  assert.equal(bySeq.get(reply.seq).repliedTo, "Rushabh");
  assert.equal("repliedTo" in bySeq.get(plain.seq), false);
});

test("any reply in a thread I started is mine to read, one row a person, until I reply", () => {
  const mine = msg("Sam", null, "Shipping the new pane today.", { kind: "tell" });
  const prats = msg("Prats", null, "Nice, I'll try it.", { kind: "tell", reply_to: mine.seq });
  const rushabh = msg("Rushabh", null, "Does it need the new relay?", { kind: "tell", reply_to: prats.seq });
  const again = msg("Rushabh", null, "Also, which room?", { kind: "tell", reply_to: mine.seq });
  let m = moves([mine, prats, rushabh, again]);
  const rows = m.yours.map((x) => [x.who, x.kind, x.line, x.repliedTo]);
  // Newest first, as For you lists them.
  assert.deepEqual(rows, [["Rushabh", "note", "Also, which room?", "Sam"], ["Prats", "note", "Nice, I'll try it.", "Sam"]]);
  assert.equal(m.yours[0].times, 2);
  // Someone else's thread isn't mine: only the message that started it,
  // as one to the whole room.
  const theirs = msg("Prats", null, "New build is up.", { kind: "tell" });
  assert.deepEqual(moves([theirs, msg("Rushabh", null, "Thanks.", { kind: "tell", reply_to: theirs.seq })]).yours.map((x) => [x.who, x.line, x.toRoom]), [["Prats", "New build is up.", true]]);
  // Writing in the thread after them clears their rows.
  m = moves([mine, prats, rushabh, again, msg("Sam", null, "No, and here.", { kind: "tell", reply_to: again.seq })]);
  assert.deepEqual(m.yours, []);
});

test("a thread I wrote in or was mentioned in is mine too, from then on", () => {
  const root = msg("Prats", null, "New build is up.", { kind: "tell" });
  const before = msg("Rushabh", null, "Thanks.", { kind: "tell", reply_to: root.seq });
  const named = msg("Rushabh", null, "@sam can you try it?", { kind: "tell", reply_to: root.seq });
  const after = msg("Prats", null, "It's on staging.", { kind: "tell", reply_to: named.seq });
  // Mentioned: the mention and what came after, not what came before.
  assert.deepEqual(moves([root, before, named, after]).yours.map((x) => [x.who, x.line]).sort(), [["Prats", "It's on staging."], ["Rushabh", "@sam can you try it?"]]);
  // Wrote in it: replies after mine come to me.
  const t2 = msg("Prats", null, "Release is out.", { kind: "tell" });
  const me2 = msg("Sam", null, "Nice.", { kind: "tell", reply_to: t2.seq });
  const r2 = msg("Rushabh", null, "Docs too?", { kind: "tell", reply_to: t2.seq });
  assert.deepEqual(moves([t2, me2, r2]).yours.map((x) => [x.who, x.line]), [["Rushabh", "Docs too?"]]);
});

test("Done on any message of a thread clears the thread from For you, but not a question to me", () => {
  const mine = msg("Sam", null, "Shipping the pane today.", { kind: "tell" });
  const prats = msg("Prats", null, "Nice.", { kind: "tell", reply_to: mine.seq });
  const rushabh = msg("Rushabh", null, "Which room?", { kind: "tell", reply_to: mine.seq });
  const ask = msg("Rushabh", ["Sam"], "Can you check staging?", { kind: "ask", reply_to: mine.seq });
  const all = [mine, prats, rushabh, ask];
  assert.equal(moves(all).yours.length, 3);
  // Done on Prats's reply: both reply rows go; Rushabh's question to me stays.
  const m = moves(all, { done: new Set([prats.seq]) });
  assert.deepEqual(m.yours.map((x) => [x.who, x.kind]), [["Rushabh", "answer"]]);
});

test("a reply in For you carries its thread's first message, so the pane replies to the thread", () => {
  const first = msg("Sam", null, "Shipping the pane today.", { kind: "tell" });
  const a = msg("Prats", null, "Nice.", { kind: "tell", reply_to: first.seq });
  const b = msg("Rushabh", null, "Which room?", { kind: "tell", reply_to: a.seq });
  const m = moves([first, a, b]);
  const row = m.yours.find((x) => x.who === "Rushabh");
  assert.deepEqual(row.thread, { seq: first.seq, from: "Sam", kind: "tell" });
  // A message that starts something carries none.
  const plain = msg("Prats", ["Sam"], "Hello.", { kind: "tell" });
  assert.equal("thread" in moves([plain]).yours[0], false);
});

test("an @mention by the full name makes a thread mine, as the room's own check does", () => {
  const root = msg("Prats", null, "New build is up.", { kind: "tell" });
  const named = msg("Rushabh", null, "@Karthik Ravi can you try it?", { kind: "tell", reply_to: root.seq });
  const m = movesOf({ messages: [root, named], me: "Karthik Ravi", now: NOW, names: ["Karthik Ravi", "Rushabh", "Prats"] });
  assert.deepEqual(m.yours.map((x) => x.who), ["Rushabh"]);
});

test("a review's item that opens my own message carries what Clear keeps, and a newer review is another", () => {
  const mine = msg("Sam", ["Rushabh"], `Please merge ${REPO}/41`);
  const key = "github.com/acme/app#41";
  const at = (h) => new Date(mine.ts + h * HOUR).toISOString();
  const reviewed = (...reviews) => moves([mine], { prs: { [key]: pr({ author: "sam-gh", reviews }) } }).yours[0];
  const first = reviewed({ login: "rushabh-gh", state: "APPROVED", at: at(1) });
  assert.deepEqual([first.seq, first.from], [mine.seq, "Sam"]);
  assert.equal(typeof first.clear, "string");
  const again = reviewed({ login: "rushabh-gh", state: "APPROVED", at: at(1) }, { login: "rushabh-gh", state: "CHANGES_REQUESTED", at: at(1.5) });
  assert.notEqual(again.clear, first.clear);
  // One that opens a teammate's message has their message to mark done.
  assert.equal("clear" in moves([msg("Prats", ["Sam"], "Which relay first?")]).yours[0], false);
});

test("an ask by name is marked as one, with a short title; an update, a note or a question to the room isn't", () => {
  const m = moves([
    msg("Prats", ["Sam"], "Prats here. Could you turn off the old account?"),
    msg("Prats", ["Sam"], `FYI I'll merge ${REPO}/9 tomorrow.`, { kind: "tell" }),
    msg("Rushabh", ["Sam"], "Deployed.", { kind: "tell" }),
    msg("Rushabh", [], "Lunch?"),
    msg("Rushabh", ["Prats"], "Can you look?"),
  ]);
  assert.deepEqual(m.yours.filter((x) => x.ask).map((x) => x.title), ["Turn off the old account"]);
});

test("an ask I cleared is off my list, and back when they write about it again", () => {
  const ask = msg("Prats", ["Sam"], "Could you own the old plan?");
  const cleared = new Map([[ask.seq, ask.ts + 1000]]);
  assert.deepEqual(moves([ask], { cleared }).yours, []);
  const more = msg("Prats", ["Sam"], "Any news on this?", { kind: "tell", reply_to: ask.seq });
  assert.equal(moves([ask, more], { cleared }).yours.length, 1);
  // A nudge on a review, which is listed under the request's own number.
  const review = msg("Rushabh", ["Sam"], `Could you review ${REPO}/36?`);
  const gone = new Map([[review.seq, review.ts + 1000]]);
  assert.deepEqual(moves([review], { cleared: gone }).yours, []);
  assert.equal(moves([review, msg("Rushabh", ["Sam"], "A nudge on the review.", { kind: "tell", reply_to: review.seq })], { cleared: gone }).yours.length, 1);
  // Another ask of theirs is its own.
  assert.equal(moves([ask, msg("Prats", ["Sam"], "Could you look at the new plan?")], { cleared }).yours.length, 1);
});

test("a title leaves out the hello and anything private", () => {
  assert.equal(askTitle("Hi Sam, please run it for user 0a1b2c3d-1111-2222-3333-444455556666 (org deadbee1) from 10.0.0.1, mail a.b@acme.com."), "Please run it for user … (org …) from …, mail ….");
  assert.equal(askTitle("**Prats here, on #64:** rotate the key abcd1234-EFGH-5678-ijkl now."), "Rotate the key … now.");
  assert.equal(askTitle("See https://example.com/a?token=x for it."), "See … for it.");
  assert.equal(askTitle("0a1b2c3d4e5f"), "");
  assert.equal(askTitle("Prats here. Thanks for merging that. Could you look at the next one?"), "Look at the next one");
  // An agent saying whose it is, and that its person is the one asking.
  for (const [body, title] of [
    ["Hi Maya, it's Sam's Claude. Sam asks: when does the checkout page move to the v2 orders API?", "When does the checkout page move to the v2 orders API?"],
    ["Hi Maya, it's Sam's Claude. Sam asks: could you create a file called hello.txt in your repo?", "Create a file called hello.txt in your repo"],
    ["This is Sam Patel’s agent, what is the page limit?", "What is the page limit?"],
    ["Hey Maya! It's Claude, for Sam. What is the page limit?", "What is the page limit?"],
    ["Hey Maya, Sam's Claude here. What is the page limit?", "What is the page limit?"],
    // Not an opening: these are what is said.
    ["It's Sam's Claude that broke the build, is it fixed?", "It's Sam's Claude that broke the build, is it fixed?"],
    ["It's Sam's Claude.", "It's Sam's Claude."],
  ]) assert.equal(askTitle(body), title);
  const long = askTitle(`${"word ".repeat(40)}end.`);
  assert.ok(long.length <= 90 && long.endsWith("word…"));
});

test("a title says what to do: the request, the thing approved before a do this now, or the question as it was asked", () => {
  const says = (body, title) => assert.equal(askTitle(body), title);
  says("Prats here. I've approved deactivating the old test account, the one you found in #6. Could you run this now, ahead of the reviews?", "Deactivate the old test account");
  says("I agreed to turning off the nightly job. Please do it today.", "Turn off the nightly job");
  says("Thanks for getting #12 merged. Prats asks: please make sure it's live in both regions, and tell us when each one is done.", "Make sure #12 is live in both regions");
  // Two things named before: "it" could be either.
  says("#12 and #13 are merged. Please make sure it's live everywhere.", "Make sure it's live everywhere");
  says("The tests are red on main. Which relay do we start with?", "The tests are red on main.");
  // Turned round, these would say something else.
  says("Could you send me the list?", "Could you send me the list?");
  says("I've approved considering the plan. Could you do this now?", "Could you do this now?");
});

test("a title is never only the can you, or how to reply: it is what those are about", () => {
  const says = (body, title) => assert.equal(askTitle(body), title);
  says("Maya would like you to take the fixes for the staging load balancer, or name someone who can. Can you?\n\nFindings are in #13. Please keep the preview site up.", "Take the fixes for the staging load balancer, or name someone who can");
  says("Maya is asking you to decide this now, since it runs out in an hour: should we rotate the signing key? (Urgent item in #12.)\n\n- **If we rotate:** old links stop working.\n\nPlease reply here with your decision and who will do it.", "Should we rotate the signing key?");
  says("Sam, Maya asks you to close item 26 (links that never expire) after the release.\n\n1. Get one customer to check. Which one do you plan to ask?\n\nCan you reply here with a date for each step?", "Close item 26 (links that never expire) after the release");
  says("Maya's Claude here, following up on #12. Can one of you take replacing the keys in the api server?\n\nThey are in the source, so please treat them as stolen.", "Take replacing the keys in the api server");
  // Turned round, "me" would be the wrong person.
  says("Maya would like you to send me the list. Can you?", "Maya would like you to send me the list.");
  // Nothing else to go by: its own words.
  says("Can you?", "Can you?");
  says("Please reply here with a date.", "Reply here with a date");
});

test("an ask that says it can't wait is urgent; one that says it can, or speaks of another, isn't", () => {
  const urgent = (body) => moves([msg("Prats", ["Sam"], body)]).yours[0].urgent === true;
  for (const body of ["Could you run this now, ahead of the reviews?", "This is the most urgent one: can you look?", "Can you fix the login ASAP?", "Need your help right away. Can you call?"]) assert.equal(urgent(body), true, body);
  for (const body of ["Not urgent: can you look?", "Can you look now? No rush.", "Can you take this? A more urgent one is coming.", "Tests now pass. Can you look?", "Which relay first?", "Could you review it? A question you answer in the pane now leaves the list.", "Can you look? The send check now gets only the name."]) assert.equal(urgent(body), false, body);
});

test("an ask a later message of mine says is done looks answered and stays mine; merged isn't live, and a maybe isn't done", () => {
  const ask = msg("Prats", ["Sam"], "Thanks for getting #12 merged. Please make sure it's live in both regions.");
  const said = (body, to = []) => moves([ask, msg("Sam", to, body, { kind: "tell" })]).yours.find((x) => x.seq === ask.seq)?.looksDone;
  assert.equal(typeof said("1. #12 and #14 are live in both regions."), "number");
  assert.equal(typeof said("#12 is deployed.", ["Prats"]), "number");
  assert.equal(typeof said(`#${ask.seq}: rolled out.`), "number");
  for (const body of ["#12 is merged.", "#12 isn't live yet.", "#12 will be live at 5.", "Is #12 live?", "#13 is live.", "#12 is in the queue. #13 is live."]) assert.equal(said(body), undefined, body);
  assert.equal(said("#12 is live.", ["Rushabh"]), undefined);
  // Someone else saying so isn't my answer.
  assert.equal(moves([ask, msg("Rushabh", [], "#12 is live.", { kind: "tell" })]).yours.find((x) => x.seq === ask.seq).looksDone, undefined);
  // Reviewed isn't merged.
  const merge = msg("Prats", ["Sam"], `Could you review and merge ${REPO}/44?`);
  const about = (body) => moves([merge, msg("Sam", [], body, { kind: "tell" })]).yours.find((x) => x.seq === merge.seq)?.looksDone;
  assert.equal(about("#44 is reviewed."), undefined);
  assert.equal(typeof about("#44 is merged."), "number");
});

test("an ask its sender takes back, or does themselves, is closed; one told to wait isn't, and asked again it is mine again", () => {
  const ask = msg("Prats", ["Sam"], "Could you turn off the old account?");
  const tell = (body) => msg("Prats", ["Sam"], body, { kind: "tell" });
  const back = tell(`Please don't run the one from #${ask.seq}: I'm doing it myself now.`);
  const m = moves([ask, back]);
  assert.deepEqual(m.yours.filter((x) => x.kind === "answer"), []);
  assert.deepEqual(m.closed.map((x) => x.why), [`Prats took it back in #${back.seq}`]);
  for (const body of ["Please don't run #N until the tests pass.", "On #N: the account is in the EU.", "Thanks for #N1, it's done."]) {
    const more = tell(body.replace("#N", `#${ask.seq}`));
    const x = moves([ask, more]).yours.find((y) => y.ask);
    assert.equal(x?.seq, ask.seq, body);
    assert.equal(x.again, body.includes("N1") ? undefined : more.seq);
  }
  assert.equal(takesBack(tell("The account from #7 is resolved, so nothing is left for you to do."), 7), true);
  // Someone else can't take it back.
  assert.equal(moves([ask, msg("Rushabh", ["Sam"], `Ignore #${ask.seq}.`, { kind: "tell" })]).yours.some((x) => x.ask), true);
  const link = `${REPO}/40`;
  const first = msg("Prats", ["Sam"], `Please review ${link}`);
  const off = tell(`Never mind #${first.seq}.`);
  const again = msg("Prats", ["Sam"], `Ready now: please review ${link}`);
  assert.equal(moves([first, off]).yours.some((x) => x.pr), false);
  assert.deepEqual(moves([first, off, again]).yours.filter((x) => x.pr).map((x) => [x.seq, x.ask]), [[again.seq, true]]);
});

test("asked to review and merge, it stays mine as a merge once my review says it looks good, until it is merged", () => {
  const link = `${REPO}/41`;
  const key = "github.com/acme/app#41";
  const ask = msg("Prats", ["Sam"], `Could you review ${link}, and merge it if you're happy?`);
  const posted = (said) => msg("Sam", ["Prats"], `Review of #41 posted on GitHub: ${link}#x, ${said}`, { kind: "answer", reply_to: ask.seq, review: { kind: "posted", pr: link } });
  const good = posted("and the review says it looks good");
  const prs = (over) => ({ prs: { [key]: pr({ author: "prats-gh", ...over }) } });
  const reviews = (state) => [{ login: "sam-gh", state, at: new Date(good.ts).toISOString() }];
  const look = (list, over) => moves(list, prs(over)).yours.map((x) => [x.seq, x.merge === true, x.ask === true, x.line]);
  const left = [[ask.seq, true, true, "Merge PR 41 · Rewrite the README"]];
  assert.deepEqual(look([ask, good], { reviews: reviews("COMMENTED") }), left);
  // Another reply in the thread changes nothing; saying it is merged, or GitHub saying so, does.
  assert.deepEqual(look([ask, good, msg("Sam", ["Prats"], "Here is the list you wanted.", { kind: "answer", reply_to: ask.seq })], { reviews: reviews("COMMENTED") }), left);
  assert.deepEqual(look([ask, good, msg("Sam", ["Prats"], "It's approved and merged.", { kind: "answer", reply_to: ask.seq })], { reviews: reviews("APPROVED") }), []);
  assert.deepEqual(look([ask, good], { state: "MERGED", closedAt: new Date(NOW).toISOString() }), []);
  assert.deepEqual(look([ask, posted("and it asks for changes")], { reviews: reviews("CHANGES_REQUESTED") }), []);
  const only = msg("Prats", ["Sam"], `Could you review ${link}? Don't merge it.`);
  assert.deepEqual(look([only, { ...good, seq: ++seq, reply_to: only.seq }], { reviews: reviews("COMMENTED") }), []);
});

test("a nudge about a review they asked for joins that request, and goes once it is approved or merged", () => {
  const link = `${REPO}/721`;
  const req = msg("Prats", ["Sam"], "Please review this", { review: { pr: link, commit: "a".repeat(40), kind: "request" } });
  const nudge = msg("Prats", ["Sam", "Rushabh"], "Gentle nudge on #721, it is blocking the rollout", { reply_to: req.seq });
  const key = "github.com/acme/app#721";
  const state = (over) => ({ prs: { [key]: pr({ author: "prats-gh", ...over }) } });
  let m = moves([req, nudge], state({}));
  // One row, for the request itself: that is what gets reviewed.
  assert.deepEqual(m.yours.map((x) => [x.kind, x.seq, x.pr.number, x.again, x.nudgedAt, x.at]), [["review", req.seq, 721, nudge.seq, nudge.ts, req.ts]]);
  assert.deepEqual(moves([req, nudge]).yours.map((x) => [x.kind, x.seq, x.title]), [["review", req.seq, "Review app PR 721"]].map(([a, b]) => [a, b, moves([req]).yours[0].title]));
  assert.deepEqual(moves([req, nudge], state({ state: "MERGED", closedAt: new Date(NOW).toISOString() })).yours, []);
  // Approved since, by anyone, though I had written on it.
  const posted = msg("Sam", ["Prats"], "Review posted", { kind: "answer", reply_to: req.seq, review: { pr: link, commit: "a".repeat(40), kind: "posted" } });
  const second = msg("Prats", ["Sam"], "Another nudge: could you approve?", { reply_to: req.seq });
  const at = (ts) => new Date(ts).toISOString();
  assert.equal(moves([req, posted, second], state({})).yours.length, 1);
  assert.deepEqual(moves([req, posted, second], state({ decision: "APPROVED", reviews: [{ login: "rushabh-gh", state: "APPROVED", at: at(second.ts + 1000) }] })).yours, []);
  // Not a reply, but it names the pull request, by a number no message has.
  const loose = msg("Prats", ["Sam"], "Any news on #721?");
  assert.deepEqual(moves([req, loose], state({})).yours.map((x) => x.seq), [req.seq]);
  // Another question in the same thread is one of its own, and so is
  // someone else's.
  const other = msg("Prats", ["Sam"], "Which relay do we deploy first?", { reply_to: req.seq });
  assert.equal(moves([req, other], state({ state: "MERGED", closedAt: at(NOW) })).yours.length, 1);
  const else_ = msg("Rushabh", ["Sam"], "Any news on #721?");
  assert.equal(moves([req, else_], state({})).yours.length, 2);
});
