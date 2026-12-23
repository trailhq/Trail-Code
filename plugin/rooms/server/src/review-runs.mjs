// Reviews done in a session of their own, one per pull request and commit.
// Claude Code only.
//
// A run is the review of one commit of one pull request, kept in the home
// folder under the key `<host>/<owner>/<repo>#<n>@<commit>`, so it is the same
// whichever of the person's sessions, folders or rooms saw the request, and
// however many requests asked for it. The key is written, under the home
// lock, before any session starts: it is the one thing that decides whether a
// review starts, and a commit that was already reviewed is answered from it
// rather than reviewed again.
//
// This file keeps the runs, the queue and the clean-up; review-runner.mjs
// starts, watches and settles each one.
//
// Only where the person has chosen that whoever asked is answered without them
// (principle 3): the review goes out with nobody there to say yes.
//
// Only Node built-ins, as the hooks import it.

import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { answersAsker } from "./people.mjs";
import { REVIEW_OPEN_MS, prRef, prShort, reviewAsksOpen, reviewAsksWaiting } from "./review.mjs";
import { prRepo, reviewSearchRoots, worksOn } from "./review-copy.mjs";
import { canPostOn, headOfPr } from "./review-post.mjs";
import { REVIEW_SESSION_ENV } from "./review-session.mjs";
import { Store, claimMemberWake, isAlive, isPlainName, releaseMemberWake, settings, wakeClaimRoom, withHomeLock } from "./store.mjs";
import { killSessionById, listSessions, sessionWith } from "./tmux.mjs";

const FILE = "review-runs.json";
const LOCK = "review-runs.lock";
const MAX = 200;
// Reviews of different pull requests that may run side by side.
export const MAX_RUNNING = 2;

// `outdated`: the pull request moved on before the review was posted, so it
// wasn't, and the new head was queued instead. `posting`: being posted now,
// by one caller only.
export const RUN_STATES = ["queued", "running", "posting", "drafted", "held", "posted", "failed", "outdated", "stuck", "needs-trust"];
// A run whose session is (as far as is known) still there: it holds its pull
// request's turn.
export const LIVE = new Set(["running", "posting", "stuck", "needs-trust"]);
// The live runs that count against MAX_RUNNING. Not one waiting for the
// person (stuck, or asking to trust its folder): it keeps its pull request's
// turn, but two of them must not hold every review up for a day.
const HOLDS_SLOT = new Set(["running", "posting"]);
// Done with: its session, if still there, is closed at the next clean-up.
const FINISHED = new Set(["posted", "held", "failed", "outdated"]);
// Waiting for the person to look: its session is left open a day.
const LOOK = new Set(["stuck", "needs-trust", "drafted"]);

// A review with no result after this long is reported to the person, and
// left running: "running" means its session is there, never a clock.
export const STUCK_MS = 45 * 60 * 1000;
// A review whose session asks to trust its folder this long is ended and its
// request given back to the person's sessions, with a line saying why.
export const TRUST_WAIT_MS = 15 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const KEEP_MS = 30 * DAY_MS;
// How long a run given to a runner has to write the runner's pid down before
// it counts as orphaned.
const START_MS = 60 * 1000;
const PREFIX = "coffeehouse-review-";

export const reviewKey = (pr, commit) => `${prRef(pr)}@${commit}`;

// The tmux session a pull request's review runs in: one name per pull request,
// so starting it is the one step that finds a review of it already running.
// The repo is in it: #12 of two repos are two sessions. Every home on the
// computer shares Coffeehouse's tmux server, so the name alone doesn't say
// whose a session is: the id it was started with does (see runsSession).
export const sessionName = (pr) => `${PREFIX}${prRef(pr).replace(/^[^/]*\//, "")}`.replace(/[^A-Za-z0-9_-]/g, "-");

function readAll(home) {
  try {
    const all = JSON.parse(fs.readFileSync(path.join(home, FILE), "utf8"));
    return Array.isArray(all) ? all : [];
  } catch {
    return [];
  }
}

// Changes the list under its lock: `fn` gets it and returns what to answer.
export function changeRuns(home, fn) {
  return withHomeLock(home, LOCK, () => {
    const all = readAll(home);
    const said = fn(all);
    const file = path.join(home, FILE);
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(all.slice(-MAX), null, 2), { mode: 0o600 });
    fs.renameSync(tmp, file);
    return said;
  });
}

export const runs = (home) => readAll(home);

// Whether the process `pid`, recorded at `since`, can still be the one that
// was recorded: alive, and recorded since the computer last started (after a
// restart the same number is some other process).
export const stillRunning = (pid, since, now = Date.now()) => Boolean(pid) && isAlive(pid) && now - (since ?? 0) < os.uptime() * 1000;

// Whether a run's runner is still at it (stillRunning, from when it took the
// run; an older record without that, from when the run was taken).
export const runnerAlive = (r, now = Date.now()) => stillRunning(r.runner, r.runnerAt ?? r.takenAt ?? r.startedAt, now);
export const runFor = (home, key) => readAll(home).find((r) => r.key === key) ?? null;

// Changes the run for `key` and returns it as it now is, or null if there is none.
export function updateRun(home, key, patch) {
  return changeRuns(home, (all) => {
    const run = all.find((r) => r.key === key);
    return run ? { ...Object.assign(run, patch) } : null;
  });
}

// The session by this run's name, as tmux's id for it, when it is this run's
// (started with its id); else null.
export function runsSession(run, tmux) {
  const found = run.sessionId ? sessionWith(run.session, REVIEW_SESSION_ENV, tmux) : null;
  return found && found.value === run.sessionId ? found.sid : null;
}

// The request a run answers, told apart by coffeehouse, room and number:
// inner #N isn't main #N, nor another coffeehouse's #N.
const isRequest = (r, room, rid, seq) => r.seq === seq && (r.rid ?? null) === (rid ?? null) && r.room === room;
const answersRequest = (r, room, rid, seq) => isRequest(r, room, rid, seq) || (r.alsoAnswers ?? []).some((a) => isRequest(a, room, rid, seq));
// The wake claim a request is kept under (wakeClaimRoom).
const claimOf = (q) => q.claim ?? (q.rid ? `${q.room}/${q.rid}` : q.room);

const hashOf = (key) => createHash("sha256").update(key).digest("hex").slice(0, 16);

// A run for request `m` of `store` at `commit`.
export function newRun(store, { seq, from, ts }, pr, commit, now, state) {
  const key = reviewKey(pr, commit);
  return {
    key,
    pr,
    commit,
    room: store.room().room,
    rid: store.rid ?? null,
    seq,
    dir: store.projectDir,
    // The wake claim it holds, so it is given back by the same key.
    claim: wakeClaimRoom(store),
    asker: from,
    state,
    session: sessionName(pr),
    // What its tmux session is started with, and known by.
    sessionId: randomUUID(),
    resultFile: resultFileFor(store.home, key),
    at: ts ?? now,
    stateAt: now,
  };
}

// The Coffeehouse folder a run's session is given: its own, empty, so that
// even if the plugin did run there it would find no room.
export const sessionHome = (home, run) => path.join(home, "review-homes", hashOf(run.key));

// Where a run's session writes its review: in that same folder, which the
// session is given as a working folder of its own (reviewArgv), so auto mode
// lets it write there without asking, and nothing else of the person's is
// opened to it.
export const resultFileFor = (home, key) => path.join(sessionHome(home, { key }), "result.json");

// The environment a run's tmux session is started with (startSession's
// fileEnv), beside that folder and not in it: there only until the session
// reads it.
export const envFileFor = (home, run) => `${sessionHome(home, run)}.env`;
// One no session read (the computer went down as it started) is deleted at
// the next clean-up: it may hold a sign-in.
const ENV_FILE_MS = 60 * 1000;
function dropEnvFiles(home, now) {
  const dir = path.join(home, "review-homes");
  let names = [];
  try {
    names = fs.readdirSync(dir).filter((n) => n.endsWith(".env"));
  } catch {
    return;
  }
  for (const n of names) {
    const at = fs.statSync(path.join(dir, n), { throwIfNoEntry: false })?.mtimeMs;
    if (at !== undefined && now - at > ENV_FILE_MS) fs.rmSync(path.join(dir, n), { force: true });
  }
}

// Why a request's review isn't started in tmux, in words for the person, or
// null when it may be: only a review Coffeehouse can post, and only of a
// repository the person already works on (worksOn), as it starts a session
// of theirs on that repository's code with nobody there. Any other request
// wakes one of their sessions.
export function whyNotTmux(store, pr, { roots = reviewSearchRoots({ settings: settings(store.home) }) } = {}) {
  if (!canPostOn(pr)) return "it isn't on github.com, the only place Coffeehouse can post a review";
  if (!worksOn(store, pr, { roots })) return `you have no clone of ${prRepo(pr)?.key.replace(/^[^/]+\//, "") ?? "its repository"} where Coffeehouse looks for one`;
  return null;
}

export function storeFor(home, run) {
  const store = new Store(home, run.dir);
  return run.rid ? store.inner(run.rid) : store;
}

// The open requests this person answers without them that no session of
// theirs has woken for: the ones a run is for. One a session took (an
// earlier way of reviewing, or one handed back) stays that session's, and so
// does one that can't be done in tmux (whyNotTmux).
export function asksHere(store, now = Date.now(), { roots } = {}) {
  const mine = settings(store.home);
  return reviewAsksWaiting(store, now).filter((m) => m.review?.kind === "request" && now - (m.ts ?? 0) < REVIEW_OPEN_MS && answersAsker(mine, store, m) && !whyNotTmux(store, m.review.pr, { roots }));
}

// Gives a failed run's requests back to the person's sessions, under the
// runs lock and in the same change that marks it: one of their sessions then
// wakes for each, as before reviews ran on their own. Once marked, never
// again, so a claim a session took since is never dropped. Not a run whose
// review was written and kept (only posting it failed): reviewed again, it
// would cost a second review and likely fail to post the same way; it stays
// the run's, for the person to post (the review tool's post).
function giveBack(home, r) {
  if (r.handedBack || r.inSession || r.kept) return;
  for (const q of [r, ...(r.alsoAnswers ?? [])]) releaseMemberWake(home, claimOf(q), q.seq);
  r.handedBack = true;
}

const oneLine = (why) => String(why ?? "").replace(/\s+/g, " ").trim().slice(0, 300);

// Settles a run as failed and gives its requests back (giveBack), in one
// change. Not a run done in one of the person's sessions (startRunFor): that
// session has the request already. `kept`: where the review is, when it was
// written and only posting it failed, so the person is told it isn't lost and
// may post it; its requests then stay the run's (giveBack).
export function failRun(home, key, why, now = Date.now(), { kept = null } = {}) {
  return changeRuns(home, (all) => {
    const r = all.find((x) => x.key === key);
    if (!r) return null;
    Object.assign(r, { state: "failed", why: oneLine(why), stateAt: now, kept: kept ?? undefined });
    giveBack(home, r);
    return { ...r };
  });
}

export const settleRun = (home, key, patch, now = Date.now()) => updateRun(home, key, { ...patch, stateAt: now });

// The pull request moved on to `moved` before the review was posted: this run
// is outdated, and a run for the same requests at the new head is queued,
// holding their claims, for the next takeReview to start. Unless this one
// was done in a session of the person's (startRunFor: there is no tmux, or
// the review needed their yes): then so is the next, which no runner takes,
// and the request is given back to their sessions, to review at the new head
// (movedTo): one of them wakes for it, as for a failed run's.
export function outdateRun(home, key, moved, now = Date.now()) {
  return changeRuns(home, (all) => {
    const r = all.find((x) => x.key === key);
    if (!r) return null;
    const next = reviewKey(r.pr, moved);
    if (!all.some((x) => x.key === next)) {
      const { runner, launched, copy, trustAt, why, posted, draft, postingBy, notBefore, handedBack, inSession, startedAt, takenAt, ...request } = r;
      all.push({ ...request, key: next, commit: moved, state: "queued", sessionId: randomUUID(), resultFile: resultFileFor(home, next), stateAt: now, ...(inSession && { inSession: true }) });
    }
    Object.assign(r, { state: "outdated", why: `the pull request moved on to commit ${moved.slice(0, 7)} before the review was posted`, stateAt: now });
    if (r.inSession && !r.handedBack) {
      for (const q of [r, ...(r.alsoAnswers ?? [])]) releaseMemberWake(home, claimOf(q), q.seq);
      r.handedBack = true;
    }
    return { ...r };
  });
}

// What a session of Coffeehouse's tmux is done with: its run posted, held,
// failed or outdated, or waiting a day for the person to look.
const doneWith = (r, now) => FINISHED.has(r.state) || (LOOK.has(r.state) && now - (r.stateAt ?? r.startedAt ?? 0) > DAY_MS);

// Closes the review sessions this home is done with (doneWith). Only names
// with Coffeehouse's prefix, and only a session started with the id of one
// of this home's runs: every home on the computer shares the tmux server
// (the person's coffeehouse agent is one), and the session names are per
// pull request. tmux is asked outside the lock, which a slow tmux would keep
// from every session, and the run is looked at again under it: a session is
// closed by tmux's own id for it, which is never given to another, and the
// run whose id it was started with never comes back once done with. Also
// drops records a month old, and lapses a review left unfinished a day in one
// of the person's sessions.
export function cleanUpRuns(home, { now = Date.now(), tmux } = {}) {
  const names = listSessions(tmux).filter((n) => n.startsWith(PREFIX));
  const known = readAll(home);
  const found = names.filter((name) => known.some((r) => r.session === name && doneWith(r, now))).map((name) => ({ name, ...sessionWith(name, REVIEW_SESSION_ENV, tmux) }));
  const over = [];
  dropEnvFiles(home, now);
  changeRuns(home, (all) => {
    for (const s of found) {
      const run = s.value && all.find((r) => r.session === s.name && r.sessionId === s.value);
      if (run && doneWith(run, now)) over.push(s.sid);
    }
    // That session has the request, so nothing is handed back.
    for (const r of all) if (r.inSession && (LIVE.has(r.state) || r.state === "queued") && now - (r.stateAt ?? 0) > DAY_MS) Object.assign(r, { state: "failed", why: "the review wasn't finished within a day", stateAt: now });
    for (let i = all.length - 1; i >= 0; i--) {
      const r = all[i];
      if (LIVE.has(r.state) || r.state === "queued" || now - (r.stateAt ?? r.at ?? 0) <= KEEP_MS) continue;
      fs.rmSync(sessionHome(home, r), { recursive: true, force: true });
      all.splice(i, 1);
    }
  });
  for (const sid of over) killSessionById(sid, tmux);
}

// A live run whose runner has died (the computer slept, the process was
// killed): it is given to a new runner, which watches its session if it is
// still there and settles it if not. Never restarted while its session lives.
// A review done in one of the person's own sessions (startRunFor) has no
// runner: that session posts it.
const orphaned = (r, now) => LIVE.has(r.state) && !r.inSession && !runnerAlive(r, now) && now - (r.takenAt ?? r.startedAt ?? 0) > START_MS;

// A run that may start: queued, not put off (another home's review of the
// pull request was found running), and not one the person's sessions do
// (outdateRun).
const startable = (r, now) => r.state === "queued" && !r.inSession && !(r.notBefore > now);

// A queued run whose requests here were all closed (declined, answered, or
// left too long) before it started: nobody wants it any more. Only judged
// when every request it answers is in this room, the one looked at.
function unwanted(r, room, rid, open) {
  const asks = [r, ...(r.alsoAnswers ?? [])];
  return asks.every((q) => q.room === room && (q.rid ?? null) === (rid ?? null)) && !asks.some((q) => open.has(q.seq));
}

// Cleans up (cleanUpRuns, through `tmux`); gives back the requests of a
// failed run that weren't yet; queues the review of every open request in
// this room that the person answers without them and whose commit is known
// (`heads`: the head commit found for a request asked in words, by its
// number). A request for a commit that has a run already is answered by that
// run, not reviewed again: its wake is claimed and it is added to the run's
// alsoAnswers, unless the run failed or is outdated (then it is the
// sessions'). Returns what runners should take now: `orphans`, every
// orphaned run (see orphaned), and `start`, the oldest queued run that may
// start, or null: fewer than MAX_RUNNING are running, and none for its pull
// request. A run in `stuck` or `needs-trust` keeps its pull request's turn
// but not a place among the MAX_RUNNING. A queued run whose requests were all
// closed meanwhile is settled, not started.
export function takeReviews(store, now = Date.now(), { heads = new Map(), tmux, roots } = {}) {
  const none = { start: null, orphans: [] };
  const room = store.room();
  if (!room) return none;
  cleanUpRuns(store.home, { now, tmux });
  const asks = asksHere(store, now, { roots });
  const open = new Set(reviewAsksOpen(store, now).map((m) => m.seq));
  return changeRuns(store.home, (all) => {
    for (const r of all) if (r.state === "failed") giveBack(store.home, r);
    for (const m of asks) {
      const commit = m.review.commit ?? heads.get(m.seq);
      if (typeof commit !== "string" || !commit) continue;
      const key = reviewKey(m.review.pr, commit);
      const had = all.find((r) => r.key === key);
      if (had) {
        if (had.state !== "failed" && had.state !== "outdated" && !answersRequest(had, room.room, store.rid, m.seq)) {
          // So no session is woken to review it again.
          claimMemberWake(store.home, wakeClaimRoom(store), m.seq, now);
          // When it was answered from the run, so the room's line for it
          // goes out however long ago the run itself was posted.
          had.alsoAnswers = [...(had.alsoAnswers ?? []), { room: room.room, rid: store.rid ?? null, seq: m.seq, at: now }];
        }
        continue;
      }
      // So no session of the person's is woken for it as well.
      claimMemberWake(store.home, wakeClaimRoom(store), m.seq, now);
      all.push(newRun(store, m, m.review.pr, commit, now, "queued"));
    }
    for (const r of all) if (r.state === "queued" && !r.inSession && unwanted(r, room.room, store.rid, open)) Object.assign(r, { state: "failed", why: "the request was closed before its review started", handedBack: true, closed: true, stateAt: now });
    const orphans = all.filter((r) => orphaned(r, now)).map((r) => ({ ...Object.assign(r, { takenAt: now }) }));
    const live = all.filter((r) => LIVE.has(r.state));
    if (live.filter((r) => HOLDS_SLOT.has(r.state)).length >= MAX_RUNNING) return { start: null, orphans };
    const busy = new Set(live.map((r) => prRef(r.pr)));
    const next = all.filter((r) => startable(r, now) && !busy.has(prRef(r.pr))).sort((a, b) => a.at - b.at || a.seq - b.seq)[0];
    const start = next ? { ...Object.assign(next, { state: "running", startedAt: now, takenAt: now, stateAt: now, runner: null, notBefore: undefined }) } : null;
    return { start, orphans };
  });
}

// The run to start now (takeReviews' `start`), or null.
export const takeReview = (store, now = Date.now(), opts = {}) => takeReviews(store, now, opts).start;

// The open requests asked in words (no commit named) that have no run yet:
// their pull request's head is looked up before takeReview queues them.
export function needsHead(store, now = Date.now(), { roots } = {}) {
  const room = store.room();
  if (!room) return [];
  const all = readAll(store.home);
  return asksHere(store, now, { roots }).filter((m) => !m.review.commit && !all.some((r) => answersRequest(r, room.room, store.rid, m.seq)));
}

// The head commit of each of those, by request number, found with the
// person's gh; what it couldn't find within `withinMs` is left for later.
export async function headsFor(store, gh, { now = Date.now(), withinMs = 3000 } = {}) {
  const heads = new Map();
  const asks = needsHead(store, now);
  if (!asks.length) return heads;
  const looks = asks.map(async (m) => {
    const h = await headOfPr(m.review.pr, gh);
    if (typeof h.commit === "string" && h.commit) heads.set(m.seq, h.commit.toLowerCase());
  });
  let timer;
  await Promise.race([Promise.allSettled(looks), new Promise((r) => (timer = setTimeout(r, withinMs)))]);
  clearTimeout(timer);
  return new Map(heads);
}

// Whether a session should call takeReview: a request to queue, a run that
// may start, one orphaned, or a failed one not yet handed back. Reads only.
export function runsToStart(store, now = Date.now(), { roots } = {}) {
  const room = store.room();
  if (!room) return false;
  const all = readAll(store.home);
  if (all.some((r) => startable(r, now) || orphaned(r, now) || (r.state === "failed" && !r.handedBack && !r.inSession && !r.kept))) return true;
  return asksHere(store, now, { roots }).some((m) => !all.some((r) => answersRequest(r, room.room, store.rid, m.seq)));
}

// What a pull request's newest posted review was, at another commit than
// this run's, for the re-review's brief.
export function previousFor(home, run) {
  const last = readAll(home)
    .filter((r) => r.state === "posted" && r.posted?.url && prRef(r.pr) === prRef(run.pr) && r.commit !== run.commit)
    .sort((a, b) => (a.stateAt ?? 0) - (b.stateAt ?? 0))
    .at(-1);
  return last ? { url: last.posted.url, commit: last.commit } : null;
}

// Where each review stands, newest first, for the person's line. Of this
// coffeehouse (`room`), all of the last day: its pull request as "#226", its
// state, and what the line says with it (who asked for one still going, the
// link of a posted one, why one failed or was held, the tmux session, where a
// review that wasn't posted, or waits for the person's yes, is kept).
// Not an outdated one (a newer head's run says it), a posted one the person
// has seen (markPostedSeen), or one dropped because its request was closed.
// One in a session of theirs is said while it goes on, marked `inSession`,
// but not past STUCK_MS: no runner watches it, so one given up looks the same.
//
// Of their other coffeehouses (all of them, where `room` is null: a folder in
// none), the ones still going, with the repository ("app#226"): every session
// on the computer says what is being reviewed there. What came of one is
// said in its own coffeehouse only.
export function reviewLines(home, room, now = Date.now()) {
  const shown = (r) => {
    if (r.closed || now - (r.stateAt ?? r.at ?? 0) > DAY_MS) return false;
    if (r.inSession && (LIVE.has(r.state) || r.state === "queued")) return LIVE.has(r.state) && now - (r.stateAt ?? 0) <= STUCK_MS;
    return r.room === room ? r.state !== "outdated" && !(r.state === "posted" && r.seen) : LIVE.has(r.state);
  };
  return readAll(home)
    .filter(shown)
    .sort((a, b) => (b.stateAt ?? 0) - (a.stateAt ?? 0))
    .map((r) => ({
      pr: r.room === room ? prShort(r.pr) : prRef(r.pr).split("/").at(-1),
      state: r.state,
      ...(LIVE.has(r.state) && isPlainName(r.asker) && { for: r.asker }),
      ...(LIVE.has(r.state) && r.inSession && { inSession: true }),
      ...(r.state === "posted" && r.posted?.url && { url: r.posted.url }),
      ...((r.state === "failed" || r.state === "held") && r.why && { why: r.why }),
      // Only while its session is there: a posted, failed, held or outdated
      // run's was closed.
      ...(!r.inSession && r.session && !FINISHED.has(r.state) && { tmux: r.session }),
      ...(r.state === "failed" && r.kept && { kept: r.kept }),
      // Where a review kept for the person's yes is, for them to read first.
      ...(r.state === "drafted" && { kept: r.draft ?? r.resultFile }),
    }));
}

// The person has seen what was answered for them (clearAnswered): the line
// stops saying their reviews in this coffeehouse were posted.
export function markPostedSeen(home, room) {
  if (!readAll(home).some((r) => r.room === room && r.state === "posted" && !r.seen)) return;
  changeRuns(home, (all) => {
    for (const r of all) if (r.room === room && r.state === "posted") r.seen = true;
  });
}

// When request `seq` of this room was given back to the person's sessions
// by a run that failed, or one of theirs that a newer head outdated, or
// undefined: a session wakes for it then, however old it is.
export function givenBackAt(store, seq) {
  const room = store.room();
  if (!room) return undefined;
  return readAll(store.home).findLast((r) => (r.state === "failed" || r.state === "outdated") && r.handedBack && answersRequest(r, room.room, store.rid, seq))?.stateAt;
}

// This room's runs, by the number of the request each answers (its own, and
// those answered from it). A request given back after a failed run is the
// sessions' again, so it isn't here, nor one whose review in a session of
// theirs moved on to a new head for them to do (outdateRun, movedTo); one
// whose review was kept after it failed to post stays the run's.
export function runsByRequest(store) {
  const room = store.room();
  const found = new Map();
  if (!room) return found;
  for (const r of readAll(store.home)) {
    if ((r.state === "failed" && !r.kept) || (r.state === "outdated" && r.handedBack) || sessionsTurn(r)) continue;
    for (const q of [r, ...(r.alsoAnswers ?? [])]) if (isRequest(q, room.room, store.rid, q.seq)) found.set(q.seq, r);
  }
  return found;
}

// The newest run for request `seq` of this room, whatever came of it, for the
// pane. One waiting for a session of the person's to review the new head says
// the one before it, which the new commits outdated.
export function runAnswering(store, seq) {
  const room = store.room();
  if (!room) return null;
  return readAll(store.home).findLast((r) => !sessionsTurn(r) && !r.closed && answersRequest(r, room.room, store.rid, seq)) ?? null;
}

// A run at a pull request's new head that one of the person's sessions is to
// do (outdateRun), not yet started.
const sessionsTurn = (r) => r.state === "queued" && r.inSession;

// The commit request `seq` of this room is to be reviewed at in a session of
// the person's, when its review there was outdated by a newer head; else
// null, and the request's own commit stands.
export function movedTo(store, seq) {
  const room = store.room();
  if (!room) return null;
  return readAll(store.home).findLast((r) => sessionsTurn(r) && answersRequest(r, room.room, store.rid, seq))?.commit ?? null;
}
