// Review runs, one per pull request and commit (src/review-runs.mjs): the
// queue, the wake claims and the clean-up.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { decrypt } from "../src/crypto.mjs";
import { RelayConnection } from "../src/relay-client.mjs";
import { announceBody, announceId, announceRuns } from "../src/review-announce.mjs";
import { clearAnswered } from "../src/inbox.mjs";
import { STUCK_MS, asksHere, cleanUpRuns, envFileFor, failRun, headsFor, needsHead, outdateRun, reviewKey, runFor, runs, runsByRequest, reviewLines, runsToStart, sessionName, updateRun, whyNotTmux } from "../src/review-runs.mjs";
import { reviewAsksWaiting } from "../src/review.mjs";
import { Store, claimMemberWake, houseKey, memberWakeFired, releaseMemberWake, updateSettings, wakeClaimRoom, withHomeLock } from "../src/store.mjs";
import { COMMIT, COMMIT_B, fakeGh, fakeTmux, pr, request, setup, takeReview, takeReviews, tmp } from "./review-fakes.mjs";

// These tests move the clock by minutes. On a computer that only just started
// (CI's), that reads as a time before its last start, so here it has been on a month.
os.uptime = () => 30 * 86_400;

// alsoAnswers without when each was added.
const noAt = (list) => list.map(({ at, ...q }) => q);
const dead = () => spawnSync(process.execPath, ["-e", ""]).pid;

test("keys and session names", () => {
  assert.equal(reviewKey("https://GitHub.com/Acme/App/pull/7", COMMIT), `github.com/acme/app#7@${COMMIT}`);
  for (const page of ["/", "/files", "/commits/abc", "?w=1", "#discussion_r1", "/files#diff-1"]) assert.equal(reviewKey(pr(7) + page, COMMIT), reviewKey(pr(7), COMMIT), page);
  assert.notEqual(reviewKey(pr(7), COMMIT), reviewKey(pr(70), COMMIT));
  assert.equal(sessionName("https://github.com/Acme/my.app/pull/12"), "coffeehouse-review-acme-my-app-12");
  assert.match(sessionName("https://example.com/a b/c;d/pull/3"), /^[A-Za-z0-9_-]+$/);
});

test("one run per pull request and commit, across sessions, folders and requests", () => {
  const a = setup();
  const b = setup({ home: a.home });
  for (const { store } of [a, b]) for (const seq of [1, 2]) request(store, seq, 7);
  const first = takeReview(a.store);
  assert.equal(first.key, reviewKey(pr(7), COMMIT));
  assert.equal(first.state, "running");
  assert.equal(takeReview(b.store), null);
  assert.equal(takeReview(a.store), null);
  assert.equal(runs(a.home).length, 1);
  assert.equal(first.session, sessionName(pr(7)));
});

test("a newer commit of the same pull request is a run of its own, after the first", () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const a = takeReview(store);
  assert.equal(a.commit, COMMIT);
  request(store, 2, 7, { review: { pr: pr(7), commit: COMMIT_B, kind: "request" } });
  assert.equal(takeReview(store), null, "one at a time per pull request");
  assert.equal(runFor(home, reviewKey(pr(7), COMMIT_B)).state, "queued");
  updateRun(home, a.key, { state: "posted", postedUrl: "https://github.com/acme/app/pull/7#r1" });
  const b = takeReview(store);
  assert.equal(b.key, reviewKey(pr(7), COMMIT_B));
  assert.equal(b.state, "running");
});

test("a second request for a reviewed commit is answered from the key", () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const a = takeReview(store);
  updateRun(home, a.key, { state: "posted", postedUrl: "https://github.com/acme/app/pull/7#r1" });
  request(store, 3, 7);
  assert.equal(takeReview(store), null);
  assert.equal(runs(home).length, 1);
  assert.deepEqual(noAt(runFor(home, a.key).alsoAnswers), [{ room: "r1", rid: null, seq: 3 }]);
  takeReview(store);
  assert.deepEqual(noAt(runFor(home, a.key).alsoAnswers), [{ room: "r1", rid: null, seq: 3 }], "once");
  // The same number in a room inside the coffeehouse is another request.
  const rid = "c".repeat(22);
  store.writeJson("rooms.json", { supported: true, list: [{ id: rid, name: "pricing", visibility: "open", joined: true, members: ["Sam"] }] });
  request(store.inner(rid), 3, 7);
  takeReview(store.inner(rid));
  assert.deepEqual(noAt(runFor(home, a.key).alsoAnswers), [{ room: "r1", rid: null, seq: 3 }, { room: "r1", rid, seq: 3 }]);
});

test("inner room #N and main #N are different requests", () => {
  const { home, store } = setup();
  const rid = "b".repeat(22);
  store.writeJson("rooms.json", { supported: true, list: [{ id: rid, name: "pricing", visibility: "open", joined: true, members: ["Sam"] }] });
  const inner = store.inner(rid);
  request(store, 1, 7);
  request(inner, 1, 8);
  takeReview(store);
  takeReview(inner);
  const all = runs(home);
  assert.equal(all.length, 2);
  assert.deepEqual(all.map((r) => [r.seq, r.rid, r.pr]), [[1, null, pr(7)], [1, rid, pr(8)]]);
});

test("an inner room's request doesn't take the wake claim of main's request of the same number", () => {
  const { home, store } = setup({ mode: "manual" });
  const rid = "b".repeat(22);
  store.writeJson("rooms.json", { supported: true, list: [{ id: rid, name: "pricing", visibility: "open", joined: true, members: ["Sam"] }] });
  const inner = store.inner(rid);
  request(store, 4, 7);
  request(inner, 4, 8);
  assert.equal(wakeClaimRoom(store), "r1");
  assert.equal(wakeClaimRoom(inner), `r1/${rid}`);
  assert.equal(claimMemberWake(home, wakeClaimRoom(inner), 4), true);
  assert.deepEqual(reviewAsksWaiting(inner), []);
  assert.deepEqual(reviewAsksWaiting(store).map((m) => m.seq), [4], "main #4 still waits for its wake");
  assert.equal(memberWakeFired(home, wakeClaimRoom(store), 4), false);
  // Nor does a run taken for it.
  const auto = setup();
  auto.store.writeJson("rooms.json", { supported: true, list: [{ id: rid, name: "pricing", visibility: "open", joined: true, members: ["Sam"] }] });
  request(auto.store.inner(rid), 4, 8);
  takeReview(auto.store.inner(rid));
  assert.equal(memberWakeFired(auto.home, wakeClaimRoom(auto.store.inner(rid)), 4), true);
  assert.equal(memberWakeFired(auto.home, "r1", 4), false);
});

test("a claim from before inner rooms had their own still counts for an inner room's request", () => {
  const { home, store } = setup({ mode: "manual" });
  const rid = "b".repeat(22);
  store.writeJson("rooms.json", { supported: true, list: [{ id: rid, name: "pricing", visibility: "open", joined: true, members: ["Sam"] }] });
  const inner = store.inner(rid);
  for (const seq of [4, 5, 6]) request(inner, seq, seq);
  request(store, 5, 9);
  const waits = (s) => reviewAsksWaiting(s).map((m) => m.seq);
  assert.deepEqual(waits(inner), [4, 5, 6]);
  // As an older plugin left it, for a session that woke for inner #4; and one
  // of main's #6, from long before inner #6 was sent.
  fs.writeFileSync(path.join(home, "wake-claims.json"), JSON.stringify({ "r1:4": Date.now(), "r1:6": Date.now() - 24 * 60 * 60_000 }));
  assert.deepEqual(waits(inner), [5, 6], "#4 was woken for already; #6 wasn't");
  const ts = inner.messages().find((m) => m.seq === 4).ts;
  assert.equal(claimMemberWake(home, wakeClaimRoom(inner), 4, Date.now(), ts), false);
  // Main's #5, claimed by this version, is main's alone.
  claimMemberWake(home, wakeClaimRoom(store), 5);
  assert.deepEqual(waits(inner), [5, 6]);
  // Given back, it waits again.
  releaseMemberWake(home, wakeClaimRoom(inner), 4);
  assert.deepEqual(waits(inner), [4, 5, 6]);
});

test("only a pull request on GitHub, of a repository the person works on, is reviewed in tmux; another waits for a session", () => {
  const none = { roots: [] };
  const elsewhere = "https://git.example.com/acme/app/pull/7";
  for (const [remote, link, roots, why] of [
    ["https://github.com/acme/app.git", pr(7), [], null],
    ["git@github.com:Acme/App.git", pr(7), [], null],
    ["https://github.com/acme/other.git", pr(7), [], /no clone of acme\/app/],
    [null, pr(7), [], /no clone of acme\/app/],
    [null, pr(7), "clone", null],
    ["https://git.example.com/acme/app.git", elsewhere, [], /isn't on github\.com/],
  ]) {
    const { home, store } = setup({ remote });
    const at = { roots: roots === "clone" ? [setup().folder] : roots };
    request(store, 1, 7, { review: { pr: link, commit: COMMIT, kind: "request" } });
    const said = whyNotTmux(store, link, at);
    if (why) assert.match(said, why);
    else assert.equal(said, null);
    const now = Date.now();
    assert.equal(asksHere(store, now, at).length, why ? 0 : 1);
    assert.equal(runsToStart(store, now, at), !why);
    assert.equal(Boolean(takeReview(store, now, at)), !why);
    assert.equal(reviewAsksWaiting(store).length, why ? 1 : 0, "left for a session to wake for");
    assert.equal(runs(home).length, why ? 0 : 1);
  }
  // A folder inside the checkout is the checkout's.
  const { folder, home } = setup();
  const sub = path.join(folder, "packages", "web");
  fs.mkdirSync(sub, { recursive: true });
  assert.equal(whyNotTmux(new Store(home, sub), pr(7), none), null);
});

test("an environment file no session read is deleted", () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  const file = envFileFor(home, run);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "export TOKEN='x'\n");
  cleanUpRuns(home, { tmux: fakeTmux().runner });
  assert.equal(fs.existsSync(file), true, "one just written is about to be read");
  cleanUpRuns(home, { now: Date.now() + 2 * 60_000, tmux: fakeTmux().runner });
  assert.equal(fs.existsSync(file), false);
});

test("tmux is never asked while the runs lock is held", () => {
  const { home, store } = setup();
  request(store, 1, 1);
  takeReview(store);
  const run = updateRun(home, reviewKey(pr(1), COMMIT), { state: "posted" });
  const tmux = fakeTmux();
  tmux.add(run.session, run.sessionId);
  const lock = path.join(home, "review-runs.lock");
  cleanUpRuns(home, { tmux: (...a) => (assert.equal(fs.existsSync(lock), false, a[1].join(" ")), tmux.runner(...a)) });
  assert.deepEqual(tmux.killed(), [run.session]);
});

test("in manual for this asker nothing is taken", () => {
  const { home, store } = setup({ mode: "manual" });
  request(store, 1);
  assert.equal(takeReview(store), null);
  assert.deepEqual(runs(home), []);
});

test("a request asked in words is taken only once its head commit is known", () => {
  const { home, store } = setup();
  request(store, 1, 7, { review: undefined, askedReview: { kind: "request", pr: pr(7) } });
  assert.equal(takeReview(store), null);
  assert.deepEqual(runs(home), []);
  const run = takeReview(store, Date.now(), { heads: new Map([[1, COMMIT_B]]) });
  assert.equal(run.key, reviewKey(pr(7), COMMIT_B));
});

test("at most two run at once", () => {
  const { home, store } = setup();
  for (const seq of [1, 2, 3]) request(store, seq);
  assert.equal(takeReview(store).seq, 1);
  assert.equal(takeReview(store).seq, 2);
  assert.equal(takeReview(store), null);
  assert.deepEqual(runs(home).map((r) => [r.seq, r.state]), [[1, "running"], [2, "running"], [3, "queued"]]);
});

test("a lock whose holder is alive is not taken over, however old", () => {
  const home = tmp("coffeehouse-runs-lock-");
  const lock = path.join(home, "x.lock");
  fs.writeFileSync(lock, String(process.pid));
  const old = new Date(Date.now() - 60_000);
  fs.utimesSync(lock, old, old);
  assert.throws(() => withHomeLock(home, "x.lock", () => "in"), /timed out waiting/);
  assert.equal(fs.readFileSync(lock, "utf8"), String(process.pid), "left as it was");
  // A holder that died: taken at once, whatever its age.
  fs.writeFileSync(lock, String(spawnSync(process.execPath, ["-e", ""]).pid));
  assert.equal(withHomeLock(home, "x.lock", () => fs.readFileSync(lock, "utf8")), String(process.pid), "the holder's pid is written");
  assert.equal(fs.existsSync(lock), false, "and removed after");
  // No pid in it: the age rule, as before.
  fs.writeFileSync(lock, "");
  fs.utimesSync(lock, old, old);
  assert.equal(withHomeLock(home, "x.lock", () => "in"), "in");
  // A live pid on a lock older than the ceiling: its holder was killed and
  // the pid went to another process. Taken over.
  fs.writeFileSync(lock, String(process.pid));
  const ancient = new Date(Date.now() - 11 * 60_000);
  fs.utimesSync(lock, ancient, ancient);
  assert.equal(withHomeLock(home, "x.lock", () => "in"), "in");
});

test("a lock taken over meanwhile is not removed by the one it was taken from", () => {
  const home = tmp("coffeehouse-runs-lock-");
  const lock = path.join(home, "x.lock");
  withHomeLock(home, "x.lock", () => fs.writeFileSync(lock, "1"));
  assert.equal(fs.readFileSync(lock, "utf8"), "1");
});

test("a re-ask for a commit whose review is under way is answered by that run, not reviewed again", () => {
  for (const state of ["queued", "running", "stuck", "needs-trust", "drafted", "held", "posted"]) {
    const { home, store } = setup();
    request(store, 1, 7);
    const run = takeReview(store);
    updateRun(home, run.key, { state, runner: process.pid });
    request(store, 2, 7);
    takeReview(store);
    assert.equal(memberWakeFired(home, wakeClaimRoom(store), 2), true, `${state}: no wake left for #2`);
    assert.deepEqual(reviewAsksWaiting(store), [], state);
    assert.deepEqual(noAt(runFor(home, run.key).alsoAnswers), [{ room: "r1", rid: null, seq: 2 }], state);
    assert.equal(runs(home).length, 1, `${state}: one run`);
  }
  // A failed run's requests are the sessions'.
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  failRun(home, run.key, "x");
  request(store, 2, 7);
  takeReview(store);
  assert.equal(memberWakeFired(home, wakeClaimRoom(store), 2), false);
});

test("a failed run gives back every request it answered, once, and never a claim taken since", () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  request(store, 2, 7);
  takeReview(store);
  failRun(home, run.key, "x");
  assert.equal(runFor(home, run.key).handedBack, true);
  assert.equal(memberWakeFired(home, wakeClaimRoom(store), 1), false);
  assert.equal(memberWakeFired(home, wakeClaimRoom(store), 2), false);
  // A session takes #1 now; the other ways a run is given back don't undo it.
  claimMemberWake(home, wakeClaimRoom(store), 1);
  failRun(home, run.key, "again");
  takeReview(store);
  assert.equal(memberWakeFired(home, wakeClaimRoom(store), 1), true);
});

test("a run marked failed but not given back is given back by the next look, once", () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  updateRun(home, run.key, { state: "failed", why: "x" });
  assert.equal(runsToStart(store), true);
  takeReview(store);
  assert.equal(memberWakeFired(home, wakeClaimRoom(store), 1), false);
  assert.equal(runFor(home, run.key).handedBack, true);
  claimMemberWake(home, wakeClaimRoom(store), 1);
  takeReview(store);
  assert.equal(memberWakeFired(home, wakeClaimRoom(store), 1), true, "a fresh claim is kept");
});

test("every orphaned run is given to a runner, once", () => {
  const { home, store } = setup();
  for (const seq of [1, 2]) request(store, seq, seq);
  const a = takeReview(store);
  const b = takeReview(store);
  for (const r of [a, b]) updateRun(home, r.key, { runner: dead(), launched: true, takenAt: Date.now() - 5 * 60_000 });
  const { start, orphans } = takeReviews(store);
  assert.equal(start, null);
  assert.deepEqual(orphans.map((r) => r.key).sort(), [a.key, b.key].sort());
  assert.deepEqual(takeReviews(store).orphans, [], "not again while their new runners start");
  updateRun(home, a.key, { runner: process.pid });
  assert.deepEqual(takeReviews(store, Date.now() + 2 * 60_000).orphans.map((r) => r.key), [b.key]);
});

test("a run put off for another home's review waits its time", () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  updateRun(home, run.key, { state: "queued", runner: null, notBefore: Date.now() + 60_000 });
  assert.equal(runsToStart(store), false);
  assert.equal(takeReview(store), null);
  assert.equal(takeReview(store, Date.now() + 61_000)?.key, run.key);
});

test("finished and day-old sessions are cleaned up, and nothing else", () => {
  const { home, store } = setup();
  const now = Date.now();
  for (const seq of [1, 2, 3, 4, 5]) request(store, seq, seq);
  takeReview(store, now);
  takeReview(store, now);
  updateRun(home, reviewKey(pr(1), COMMIT), { state: "posted", stateAt: now });
  updateRun(home, reviewKey(pr(2), COMMIT), { runner: process.pid });
  takeReview(store, now);
  // #3 has been stuck a day; #4 only an hour; #5 is posted but its session
  // by that name is another home's.
  updateRun(home, reviewKey(pr(3), COMMIT), { state: "stuck", runner: process.pid, stateAt: now - 25 * 60 * 60_000 });
  updateRun(home, reviewKey(pr(4), COMMIT), { state: "stuck", runner: process.pid, startedAt: now, stateAt: now - 60 * 60_000 });
  updateRun(home, reviewKey(pr(5), COMMIT), { state: "posted", stateAt: now });
  const all = runs(home);
  const tmux = fakeTmux();
  for (const n of [1, 2, 3, 4]) tmux.add(sessionName(pr(n)), all.find((r) => r.key === reviewKey(pr(n), COMMIT)).sessionId);
  tmux.add(sessionName(pr(5)), "another-home's-id");
  tmux.add("work", "x");
  tmux.add("coffeehouse-review-other-9", "y");
  cleanUpRuns(home, { now, tmux: tmux.runner });
  assert.deepEqual(tmux.killed().sort(), [sessionName(pr(1)), sessionName(pr(3))].sort());
  for (const t of tmux.kills()) assert.match(t, /^\$\d+$/, "by tmux's id for it");
  assert.equal(tmux.sessions.has(sessionName(pr(5))), true);
});

test("run records older than 30 days are dropped, live ones kept", () => {
  const { home, store } = setup();
  request(store, 1, 7);
  request(store, 2, 8);
  const old = Date.now() - 31 * 24 * 60 * 60_000;
  const a = takeReview(store);
  const b = takeReview(store);
  updateRun(home, a.key, { state: "posted", stateAt: old });
  store.appendMessage({ seq: 10, ts: Date.now(), from: "Sam", kind: "answer", reply_to: 1, body: "Posted." });
  updateRun(home, b.key, { runner: process.pid, startedAt: old, takenAt: old });
  takeReview(store);
  assert.deepEqual(runs(home).map((r) => r.key), [b.key]);
});

test("a request asked in words gets its head commit first", async () => {
  const { home, store } = setup();
  request(store, 1, 7, { review: undefined, askedReview: { kind: "request", pr: pr(7) } });
  assert.deepEqual(needsHead(store).map((m) => m.seq), [1]);
  const heads = await headsFor(store, fakeGh({ head: COMMIT_B }).runner);
  assert.deepEqual([...heads], [[1, COMMIT_B]]);
  const run = takeReview(store, Date.now(), { heads });
  assert.equal(run.key, reviewKey(pr(7), COMMIT_B));
  assert.deepEqual(needsHead(store), [], "asked once");
  assert.ok(runFor(home, run.key));
});

test("runsToStart says when a session should call takeReview", () => {
  const { home, store } = setup();
  assert.equal(runsToStart(store), false);
  request(store, 1, 7);
  assert.equal(runsToStart(store), true, "a request to queue");
  const run = takeReview(store);
  updateRun(home, run.key, { runner: process.pid });
  assert.equal(runsToStart(store), false, "running, with its runner");
  updateRun(home, run.key, { runner: dead(), takenAt: Date.now() - 5 * 60_000 });
  assert.equal(runsToStart(store), true, "an orphan");
});

test("runsByRequest finds the run each request of this room is answered by", () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  assert.equal(runsByRequest(store).get(1)?.key, run.key);
  updateRun(home, run.key, { state: "posted", alsoAnswers: [{ room: "r1", rid: null, seq: 4 }, { room: "r1", rid: "x".repeat(22), seq: 5 }] });
  assert.deepEqual([...runsByRequest(store).keys()].sort(), [1, 4]);
  updateRun(home, run.key, { state: "failed" });
  assert.equal(runsByRequest(store).size, 0, "given back");
});

test("a request a session already woke for is left to it", () => {
  const { home, store } = setup();
  request(store, 1, 7);
  claimMemberWake(home, wakeClaimRoom(store), 1);
  assert.equal(runsToStart(store), false);
  assert.equal(takeReview(store), null);
  assert.deepEqual(runs(home), []);
});

// --- The room's one line (src/review-announce.mjs) ---

// A connection that records what it is asked to send and answers with a
// number, as the relay does once the message is stored.
const fakeConn = (store, { seq = 50, roomsSupported = false } = {}) => {
  const sends = [];
  return { store, room: store.room(), roomsSupported, sends, send: async (msg) => (sends.push(msg), seq + sends.length) };
};
const postedRun = (home, store, extra = {}) => {
  request(store, 1, 7);
  const run = takeReview(store);
  return updateRun(home, run.key, { state: "posted", posted: { commit: COMMIT, reviewId: 9, url: "https://github.com/acme/app/pull/7#pullrequestreview-9" }, stateAt: Date.now(), ...extra });
};

test("a posted run is announced once, even from two servers", async () => {
  const a = setup();
  const b = setup({ home: a.home });
  const run = postedRun(a.home, a.store);
  const one = fakeConn(a.store);
  const two = fakeConn(b.store);
  await Promise.all([announceRuns(one), announceRuns(two)]);
  assert.equal(one.sends.length, 1);
  assert.equal(two.sends.length, 1);
  assert.equal(one.sends[0].id, two.sends[0].id, "the relay keeps one message per id");
  assert.match(one.sends[0].id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  assert.deepEqual(one.sends[0], {
    kind: "answer",
    reply_to: 1,
    to: ["Anay"],
    review: { pr: pr(7), commit: COMMIT, kind: "posted" },
    body: "Review of #7 posted on GitHub: https://github.com/acme/app/pull/7#pullrequestreview-9",
    sentBy: "automatic",
    room: null,
    id: one.sends[0].id,
  });
  assert.equal(runFor(a.home, run.key).announced, true);
  // Counted among what was answered for the person.
  assert.deepEqual(a.store.readJson("answered.json", []).map((x) => x.replyTo), [1]);
  await announceRuns(one);
  assert.equal(one.sends.length, 1, "never again once announced");
});

test("a request answered from the key gets its own line", async () => {
  const { home, store } = setup();
  const run = postedRun(home, store, { alsoAnswers: [{ room: "r1", rid: null, seq: 3 }] });
  request(store, 3, 7);
  const conn = fakeConn(store);
  await announceRuns(conn);
  assert.deepEqual(conn.sends.map((m) => m.reply_to), [1, 3]);
  assert.notEqual(conn.sends[0].id, conn.sends[1].id);
  assert.deepEqual(runFor(home, run.key).alsoAnswers, [{ room: "r1", rid: null, seq: 3, announced: true }]);
});

test("a request in a room inside the coffeehouse is answered there, once the relay keeps rooms", async () => {
  const { home, store } = setup();
  const rid = "c".repeat(22);
  store.writeJson("rooms.json", { supported: true, list: [{ id: rid, name: "pricing", visibility: "open", joined: true, members: ["Sam"] }] });
  const run = postedRun(home, store, { alsoAnswers: [{ room: "r1", rid, seq: 1 }] });
  request(store.inner(rid), 1, 7);
  const before = fakeConn(store);
  await announceRuns(before);
  assert.deepEqual(before.sends.map((m) => m.room), [null], "not before the relay says it keeps rooms");
  const conn = fakeConn(store, { roomsSupported: true });
  await announceRuns(conn);
  assert.equal(conn.sends.length, 1);
  assert.equal(conn.sends[0].room, rid);
  assert.equal(conn.sends[0].reply_to, 1);
  assert.notEqual(conn.sends[0].id, before.sends[0].id, "inner #1 isn't main #1");
  assert.equal(runFor(home, run.key).alsoAnswers[0].announced, true);
});

test("only a posted run of this coffeehouse is announced, and only once the relay took it", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  const conn = fakeConn(store);
  for (const state of ["running", "drafted", "held", "failed", "stuck", "needs-trust"]) {
    updateRun(home, run.key, { state });
    await announceRuns(conn);
  }
  assert.equal(conn.sends.length, 0);
  updateRun(home, run.key, { state: "posted", posted: { commit: COMMIT, reviewId: 9, url: "https://github.com/x" }, stateAt: Date.now() });
  const other = setup({ home });
  other.store.saveRoom({ ...other.store.room(), room: "r2" });
  await announceRuns(fakeConn(other.store));
  assert.equal(runFor(home, run.key).announced, undefined, "another coffeehouse's server doesn't announce it");
  const offline = { ...fakeConn(store), send: async () => null };
  await announceRuns(offline);
  assert.equal(runFor(home, run.key).announced, undefined, "not until the relay gives it a number");
  await announceRuns(conn);
  assert.equal(runFor(home, run.key).announced, true);
});

test("the line says the verdict in words, never the review", () => {
  const run = { pr: pr(226), posted: { url: "https://u" } };
  assert.equal(announceBody(run), "Review of #226 posted on GitHub: https://u");
  assert.equal(announceBody({ ...run, verdict: "Request changes" }), "Review of #226 posted on GitHub: https://u, and it asks for changes");
  assert.equal(announceBody({ ...run, verdict: "changes requested" }), "Review of #226 posted on GitHub: https://u, and it asks for changes");
  assert.equal(announceBody({ ...run, verdict: "LGTM" }), "Review of #226 posted on GitHub: https://u, and the review says it looks good");
  assert.equal(announceBody({ ...run, verdict: "approve" }), "Review of #226 posted on GitHub: https://u, and the review says it looks good");
  assert.equal(announceBody({ ...run, verdict: "comment" }), "Review of #226 posted on GitHub: https://u");
  assert.equal(announceId("k", 1), announceId("k", 1));
  assert.notEqual(announceId("k", 1), announceId("k", 2));
});

test("the relay gets the line with its own id, sealed with the posted kind, on connecting and each ping", async () => {
  const { home, store } = setup();
  const run = postedRun(home, store);
  let lives = 0;
  const conn = new RelayConnection({ store, room: store.room(), noCount: true, onLive: (c) => (lives++, announceRuns(c)) });
  const frames = [];
  conn.ws = { readyState: 1, send: (wire) => frames.push(JSON.parse(wire)) };
  conn.live();
  assert.equal(lives, 1);
  for (let i = 0; i < 500 && !frames.some((f) => f.type === "send"); i++) await new Promise((r) => setTimeout(r, 10));
  const [frame] = frames.filter((f) => f.type === "send");
  assert.equal(frame.id, announceId(`${run.key}|r1|`, 1));
  const sealed = await decrypt(store.room().key, frame.payload, "r1");
  assert.equal(sealed.id, frame.id);
  assert.deepEqual(sealed.review, { pr: pr(7), commit: COMMIT, kind: "posted" });
  assert.equal(sealed.kind, "answer");
  assert.equal(sealed.reply_to, 1);
  conn.closed = true;
  for (const w of conn.pending.values()) w.resolve(null);
});

test("the reviewer's line lists this coffeehouse's reviews of the last day, a posted one until seen", () => {
  const { home, store } = setup();
  const run = postedRun(home, store);
  const now = Date.now();
  assert.deepEqual(reviewLines(home, "r1", now), [{ pr: "#7", state: "posted", url: run.posted.url }], "its session is closed");
  assert.deepEqual(reviewLines(home, "r2", now), [], "another coffeehouse's");
  assert.deepEqual(reviewLines(home, "r1", now + 25 * 60 * 60 * 1000), [], "a day old");
  clearAnswered(store);
  assert.deepEqual(reviewLines(home, "r1", now), [], "seen");
  updateRun(home, run.key, { state: "failed", why: "gh said no", kept: run.resultFile, stateAt: now });
  assert.deepEqual(reviewLines(home, "r1", now), [{ pr: "#7", state: "failed", why: "gh said no", kept: run.resultFile }]);
  updateRun(home, run.key, { state: "posting" });
  assert.deepEqual(reviewLines(home, "r1", now), [{ pr: "#7", state: "posting", for: run.asker, tmux: run.session }]);
  updateRun(home, run.key, { state: "outdated" });
  assert.deepEqual(reviewLines(home, "r1", now), []);
});

test("a review going on shows in every coffeehouse of the person's, with its repository and who asked", () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  const now = run.stateAt;
  assert.deepEqual(reviewLines(home, "r1", now), [{ pr: "#7", state: "running", for: "Anay", tmux: run.session }]);
  for (const elsewhere of ["r2", null]) assert.deepEqual(reviewLines(home, elsewhere, now), [{ pr: "app#7", state: "running", for: "Anay", tmux: run.session }]);
  updateRun(home, run.key, { state: "needs-trust" });
  assert.equal(reviewLines(home, "r2", now)[0].state, "needs-trust", "it waits on the person wherever they are");
  // What came of it is said in its own coffeehouse only.
  for (const state of ["drafted", "held", "posted", "failed", "queued"]) {
    updateRun(home, run.key, { state });
    assert.deepEqual(reviewLines(home, "r2", now), [], state);
  }
  // In a session of theirs: said too, but not for long, as nothing watches it.
  updateRun(home, run.key, { state: "running", inSession: true, stateAt: now });
  assert.deepEqual(reviewLines(home, "r1", now), [{ pr: "#7", state: "running", for: "Anay", inSession: true }]);
  assert.deepEqual(reviewLines(home, "r1", now + STUCK_MS + 1), []);
  // A name that isn't a plain one is left out.
  updateRun(home, run.key, { asker: "x\u001b[31m", inSession: false });
  assert.equal(reviewLines(home, "r1", now)[0].for, undefined);
});

test("the line goes only to someone the person answers without them", async () => {
  const { home, store } = setup();
  const run = postedRun(home, store);
  store.appendMessage({ seq: 3, ts: Date.now(), from: "Bob", kind: "ask", body: "Please review 7", to: ["Sam"], review: { pr: pr(7), commit: COMMIT, kind: "request" } });
  updateRun(home, run.key, { alsoAnswers: [{ room: "r1", rid: null, seq: 3 }] });
  updateSettings(home, { mode: "manual", modeAt: 2, autoAnswer: false, answerFor: [{ name: "Anay", house: houseKey(store.room()) }] });
  const conn = fakeConn(store);
  await announceRuns(conn);
  assert.deepEqual(conn.sends.map((m) => m.to), [["Anay"]], "not Bob, whom the person didn't name");
  assert.equal(runFor(home, run.key).alsoAnswers[0].announced, undefined);
  updateSettings(home, { answerFor: [] });
  await announceRuns(conn);
  assert.equal(conn.sends.length, 1, "in manual, nobody");
});

test("a review the person said to post gets its line to the request it answered, and no later asker", async () => {
  const { home, store } = setup();
  const run = postedRun(home, store, { personPosted: true });
  // Bob asked for the same review later: the person's post wasn't a yes to him.
  store.appendMessage({ seq: 3, ts: Date.now(), from: "Bob", kind: "ask", body: "Please review 7", to: ["Sam"], review: { pr: pr(7), commit: COMMIT, kind: "request" } });
  updateRun(home, run.key, { alsoAnswers: [{ room: "r1", rid: null, seq: 3 }] });
  updateSettings(home, { mode: "manual", modeAt: 2, autoAnswer: false });
  const conn = fakeConn(store);
  await announceRuns(conn);
  assert.deepEqual(conn.sends.map((m) => m.to), [["Anay"]], "the request it was the review of, not Bob's");
  assert.equal(runFor(home, run.key).alsoAnswers[0].announced, undefined);
  updateRun(home, run.key, { personPosted: undefined, announced: undefined });
  const other = fakeConn(store);
  await announceRuns(other);
  assert.equal(other.sends.length, 0, "without their word, manual sends nothing");
});

test("a re-ask days after the review was posted still gets its line", async () => {
  const { home, store } = setup();
  const twoDays = Date.now() - 2 * 24 * 60 * 60 * 1000;
  const run = postedRun(home, store, { stateAt: twoDays });
  updateRun(home, run.key, { announced: true });
  request(store, 3, 7);
  takeReview(store);
  assert.equal(runFor(home, run.key).alsoAnswers[0].seq, 3);
  const conn = fakeConn(store);
  await announceRuns(conn);
  assert.deepEqual(conn.sends.map((m) => m.reply_to), [3]);
});

test("a line someone else stored under the same id is sent again under a new one", async () => {
  const { home, store } = setup();
  const run = postedRun(home, store);
  const sends = [];
  const logs = [];
  const conn = {
    store,
    room: store.room(),
    roomsSupported: false,
    log: (line) => logs.push(line),
    send: async (msg) => {
      sends.push(msg);
      const seq = 60 + sends.length;
      // The first time, a teammate had already sent a message with that id.
      store.appendMessage({ seq, ts: Date.now(), from: sends.length === 1 ? "Mallory" : "Sam", kind: "answer", reply_to: 1, body: msg.body });
      return seq;
    },
  };
  await announceRuns(conn);
  assert.equal(sends.length, 2);
  assert.notEqual(sends[1].id, sends[0].id);
  assert.equal(runFor(home, run.key).announced, true);
  assert.equal(logs.length, 1, "said in the log");
});

test("an error announcing is logged, not swallowed", async () => {
  const { home, store } = setup();
  postedRun(home, store);
  const logs = [];
  await announceRuns({ store, room: store.room(), roomsSupported: false, log: (l) => logs.push(l), send: async () => { throw new Error("boom"); } });
  assert.match(logs.join("\n"), /boom/);
});

test("a verdict that says it doesn't approve is not read as approving", () => {
  const run = { pr: pr(226), posted: { url: "https://u" } };
  const plain = "Review of #226 posted on GitHub: https://u";
  for (const verdict of ["can't approve", "not approved", "doesn't look good", "not lgtm", "Cannot approve yet", "no changes requested", "doesn't request changes"]) assert.equal(announceBody({ ...run, verdict }), plain, verdict);
  assert.equal(announceBody({ ...run, verdict: "Approve, no changes requested" }), `${plain}, and the review says it looks good`);
  assert.equal(announceBody({ ...run, verdict: "Not approved: requested changes" }), `${plain}, and it asks for changes`);
});

test("reviews waiting for the person don't hold the places of others", () => {
  const { home, store } = setup();
  for (const n of [1, 2, 3, 4]) request(store, n, n);
  const a = takeReview(store);
  const b = takeReview(store);
  assert.equal(takeReview(store), null, "two at once");
  updateRun(home, a.key, { state: "needs-trust" });
  updateRun(home, b.key, { state: "stuck" });
  const c = takeReview(store);
  assert.ok(c, "a third starts");
  const d = takeReview(store);
  assert.ok(d, "and a fourth");
  assert.equal(takeReview(store), null);
  // Each keeps its own pull request's turn.
  request(store, 5, 1, { review: { pr: pr(1), commit: COMMIT_B, kind: "request" } });
  updateRun(home, c.key, { state: "posted" });
  assert.equal(takeReview(store), null, "#1 waits for its first review");
});

test("a runner recorded before the computer last started counts as gone, even if its number is in use", () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  const beforeBoot = Date.now() - os.uptime() * 1000 - 60_000;
  // A live process with that number now: this one.
  updateRun(home, run.key, { runner: process.pid, runnerAt: beforeBoot, takenAt: beforeBoot, launched: true });
  assert.deepEqual(takeReviews(store).orphans.map((r) => r.key), [run.key]);
  updateRun(home, run.key, { runner: process.pid, runnerAt: Date.now(), takenAt: beforeBoot });
  assert.deepEqual(takeReviews(store, Date.now() + 2 * 60_000).orphans, [], "one recorded since is left to it");
});

test("a queued review whose request was closed meanwhile is dropped, not started", () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const a = takeReview(store);
  outdateRun(home, a.key, COMMIT_B);
  // The person answered the request (said no) before the new head's review started.
  store.appendMessage({ seq: 2, ts: Date.now(), from: "Sam", kind: "chat", body: "Not reviewing this one, sorry", reply_to: 1 });
  assert.equal(takeReview(store), null);
  const next = runFor(home, reviewKey(pr(7), COMMIT_B));
  assert.equal(next.state, "failed");
  assert.equal(next.closed, true);
  assert.equal(memberWakeFired(home, wakeClaimRoom(store), 1), true, "nothing given back");
  assert.deepEqual(reviewLines(home, "r1"), [], "and no line");
});
