// The runner of a review (review-runs.mjs keeps the runs and the queue):
// checks the commit out, starts the review's tmux session, watches it, and
// posts or settles what it leaves. One runner per run, in a process of its
// own (check-inbox review-run), apart from the session that took it.
//
// Only Node built-ins, as the hooks import it.

import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { postsReviewFor } from "./people.mjs";
import { reviewAsksOpen } from "./review.mjs";
import { checkoutTrusted, claudeConfigFile, recordTrust } from "./claude-trust.mjs";
import { checkoutOf, checkoutReview, reviewSearchRoots } from "./review-copy.mjs";
import { headOfPr, postResult, postedAlready, readResult } from "./review-post.mjs";
import { reviewArgv, reviewPrompt, userOnlyReviewSkill } from "./review-prompt.mjs";
import { LIVE, STUCK_MS, TRUST_WAIT_MS, changeRuns, envFileFor, failRun, newRun, outdateRun, previousFor, reviewKey, runFor, runnerAlive, runs, runsSession, sessionHome, settleRun, stillRunning, storeFor, updateRun } from "./review-runs.mjs";
import { REVIEW_SESSION_ENV } from "./review-session.mjs";
import { settings } from "./store.mjs";
import { asksTrust, killSessionById, paneText, sessionWith, startSession } from "./tmux.mjs";

// How long a review waits when another home's review of the same pull request
// holds the session name.
const PUT_OFF_MS = 2 * 60 * 1000;

// What a pull request's own files could use to run code on the reviewer's
// computer, or steer the session, once Claude Code starts in its copy: in
// every `.claude` folder of the copy, at the top or deeper (Claude Code reads
// nested ones too), its settings (hooks, permissions), hooks, skills,
// commands and agents; and every `.mcp.json` (MCP servers). The pull
// request's own versions stay readable in the diff. The session is also told to
// load no project's settings (reviewArgv); this holds without that.
const STEERING_IN_CLAUDE = new Set(["hooks", "skills", "commands", "agents"]);
const isSettings = (name) => /^settings.*\.json$/.test(name);

// A name as a disk that ignores case reads it (a Mac's, Windows'): there
// `.Claude` is `.claude`, and so is a letter Unicode folds to the same one,
// such as the long s. Compared this way on every disk: elsewhere such a file
// is never read, and nothing is lost by its going.
const folded = (name) => name.normalize("NFKC").toUpperCase().toLowerCase();
// The paths Claude Code opens in a folder, to check that none is left.
const OPENED = [".mcp.json", ...["settings.json", "settings.local.json", ...STEERING_IN_CLAUDE].map((n) => path.join(".claude", n))];

// Each such path in `dir`, relative to it. A `.claude` that isn't a folder
// (a link) is listed whole. Links are never followed, so nothing outside the
// copy is looked at, and `.git` is skipped.
function steeringIn(dir) {
  const found = [];
  const walk = (rel) => {
    let entries;
    try {
      entries = fs.readdirSync(path.join(dir, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const at = rel ? path.join(rel, e.name) : e.name;
      const name = folded(e.name);
      if (name === ".git") continue;
      if (name === ".mcp.json") {
        found.push(at);
        continue;
      }
      if (name === ".claude") {
        if (!e.isDirectory()) {
          found.push(at);
          continue;
        }
        let inner = [];
        try {
          inner = fs.readdirSync(path.join(dir, at), { withFileTypes: true });
        } catch {}
        for (const i of inner) if (STEERING_IN_CLAUDE.has(folded(i.name)) || isSettings(folded(i.name))) found.push(path.join(at, i.name));
      }
      if (e.isDirectory()) walk(at);
    }
  };
  walk("");
  return found;
}

// The first path Claude Code would still open in `dir` or a folder in it, or
// null. Asked of the disk by the name Claude Code uses, so a spelling of it
// that `folded` doesn't know is found too.
function stillOpened(dir) {
  const there = (p) => fs.lstatSync(p, { throwIfNoEntry: false }) !== undefined;
  const look = (rel) => {
    for (const p of OPENED) if (there(path.join(dir, rel, p))) return path.join(rel, p);
    for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      if (!e.isDirectory() || folded(e.name) === ".git") continue;
      const left = look(path.join(rel, e.name));
      if (left) return left;
    }
    return null;
  };
  return look("");
}

// Removes those from a copy. A link goes as a link: nothing it points at,
// which may be outside the copy, is touched. Files the commit tracks are
// marked skip-worktree first, so the review's own git status and diff don't
// show them as deleted. Throws when one is still there after: no session is
// started in such a copy.
export function disarmCopy(dir) {
  const steering = steeringIn(dir);
  const git = (args) => spawnSync("git", ["-C", dir, ...args], { encoding: "utf8", timeout: 10_000 });
  for (let i = 0; i < steering.length; i += 200) {
    const batch = steering.slice(i, i + 200);
    const tracked = git(["ls-files", "-z", "--", ...batch.map((p) => `:(literal,icase)${p}`)]);
    const files = tracked.status === 0 ? tracked.stdout.split("\0").filter(Boolean) : [];
    for (let j = 0; j < files.length; j += 200) git(["update-index", "--skip-worktree", "--", ...files.slice(j, j + 200)]);
  }
  for (const p of steering) fs.rmSync(path.join(dir, p), { recursive: true, force: true });
  const left = stillOpened(dir);
  if (left) throw new Error(`the pull request's own ${left} couldn't be taken out of the review's copy`);
}

// A copy of a repository the person already trusts in Claude Code is
// trusted too, so its session doesn't stop at Claude Code's question with
// nobody there to answer it: their yes for the repository, given in the
// checkout this request came to, holds for the same repository at the pull
// request's commit, once disarmCopy has taken out what could run code as
// Claude Code starts there. Only that checkout counts, and only when it is a
// clone of the pull request's repository. Anything else is left to the
// question, as before, and so is a config file that couldn't be written.
export function trustLikeOwn(dir, run, file) {
  try {
    const own = run.dir && checkoutOf(run.dir, run.pr);
    if (!own || !checkoutTrusted(own, { file })) return false;
    return recordTrust(dir, { file });
  } catch {
    return false;
  }
}

// Trail's plugin folder, whether run from src/ or from the bundle in dist/.
const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

// The environment for a runner, without what ties it to the session that
// started it, as the review must not look like that session's child. Every
// Claude Code variable goes but those a person sets themselves to say where
// its settings are, who it signs in as and through which provider (names
// from Claude Code's docs, checked against 2.1.352): without them a review
// would run signed out, or on another account. Not the ones naming an open
// file or a socket of that session, which are no use outside it. Also left
// out: the IDE's, tmux's, and the project folder Coffeehouse was told.
const ITS_OWN = /^(?:CLAUDE|ENABLE_IDE_INTEGRATION$|TMUX$|TMUX_PANE$|(?:COFFEEHOUSE|UNPAIR)_PROJECT_DIR$)/;
const PERSONS = new RegExp(
  "^CLAUDE_(?:" +
    [
      "CONFIG_DIR",
      "SECURESTORAGE_CONFIG_DIR",
      "CODE_USE_(?:BEDROCK|VERTEX|FOUNDRY|MANTLE|ANTHROPIC_AWS)",
      "CODE_SKIP_(?:BEDROCK|VERTEX|FOUNDRY|MANTLE|ANTHROPIC_AWS)_AUTH",
      "CODE_OAUTH_(?:TOKEN|REFRESH_TOKEN|SCOPES)",
      "CODE_CUSTOM_OAUTH_URL",
      "CODE_API_KEY_HELPER_TTL_MS",
      "CODE_CLIENT_(?:CERT|KEY|KEY_PASSPHRASE)",
      "CODE_CERT_STORE",
      "CODE_AWS_CHAIN_RESOLVE_TIMEOUT_MS",
      "CODE_SUBAGENT_MODEL",
      "CODE_EFFORT_LEVEL",
    ].join("|") +
    ")$",
);
export const runnerEnv = (env = process.env) => Object.fromEntries(Object.entries(env).filter(([k]) => PERSONS.test(k) || !ITS_OWN.test(k)));

// The whole environment of a review's session: the person's, as their own
// session had it, with `own` set. Not what tmux sets for its window, nor any
// Coffeehouse variable, which does nothing there.
const NOT_PASSED = /^(?:TERM|TERM_PROGRAM|TERM_PROGRAM_VERSION|COLUMNS|LINES|PWD|OLDPWD|SHLVL|_|(?:COFFEEHOUSE|UNPAIR|TRAIL_ROOMS)_.*)$/;
export const sessionEnv = (own, env = process.env) => ({ ...Object.fromEntries(Object.entries(runnerEnv(env)).filter(([k]) => !NOT_PASSED.test(k))), ...own });

// The Claude Code this session runs, so the review's is the same one even
// where there is no `claude` on the PATH (the desktop app carries its own):
// the nearest process above this one that is it. Else the one on the PATH.
export function claudeHere(from = process.ppid) {
  let pid = from;
  for (let up = 0; up < 5 && pid > 1; up++) {
    try {
      const [, parent, command] = /^\s*(\d+)\s+(.*\S)\s*$/.exec(execFileSync("ps", ["-o", "ppid=,comm=", "-p", String(pid)], { encoding: "utf8", timeout: 2000 })) ?? [];
      if (path.isAbsolute(command ?? "") && /^claude(?:\.exe)?$/.test(path.basename(command)) && fs.existsSync(command)) return command;
      pid = Number(parent);
    } catch {
      break;
    }
  }
  return "claude";
}

// The run for request `seq` of this room at `commit`, for a review done in
// one of the person's own sessions where there is no tmux: that session
// writes the result file, and finishRun posts it. By the run's state:
// none, queued, or failed (given back to the sessions): made or taken up as
// `running` in that session; live and taken by a tmux review (started, or
// its runner alive), or already the session's: left as it is; live with
// nobody on it: taken up; posted, drafted, held or outdated: left as it is
// (the person decides, or a newer run has it). Returns the run as it then
// is, or null when there is no such request.
// `chat`: the desktop app's id of that session, for the pane to open it.
export function startRunFor(store, seq, commit, now = Date.now(), { chat = null } = {}) {
  const room = store.room();
  const m = room && reviewAsksOpen(store, now).find((x) => x.seq === seq);
  if (!m?.review?.pr) return null;
  const run = changeRuns(store.home, (all) => {
    const key = reviewKey(m.review.pr, commit);
    let r = all.find((x) => x.key === key);
    const on = chat ? { chat } : {};
    const take = () => Object.assign(r, { state: "running", inSession: true, stateAt: now, startedAt: r.startedAt ?? now, ...on });
    if (!r) all.push((r = { ...newRun(store, m, m.review.pr, commit, now, "running"), inSession: true, startedAt: now, ...on }));
    else if (r.state === "queued" || r.state === "failed") take();
    else if (LIVE.has(r.state) && !r.inSession && !r.launched && !runnerAlive(r, now)) take();
    return { ...r };
  });
  fs.mkdirSync(path.dirname(run.resultFile), { recursive: true, mode: 0o700 });
  return run;
}

// The states finishRun posts from: a review going on, a draft the person
// said to post, a held one they looked at. `posting` only when whoever was
// posting it died. On the person's own word also a review that was written
// and kept when posting it failed (failRun's `kept`).
const FINISHABLE = new Set([...LIVE, "drafted", "held"]);
const finishable = (r, personSaid, now) => Boolean(r) && (FINISHABLE.has(r.state) || (personSaid && r.state === "failed" && Boolean(r.kept))) && !(r.state === "posting" && stillRunning(r.postingBy, r.stateAt, now));

// Takes the run's post for this caller, under the lock: null when it is
// posted, or another caller that is alive is posting it.
function beginPost(home, key, now, personSaid) {
  return changeRuns(home, (all) => {
    const r = all.find((x) => x.key === key);
    // Settled meanwhile (failed, outdated, posted): never posted from here.
    if (!finishable(r, personSaid, now)) return null;
    return { ...Object.assign(r, { state: "posting", postingBy: process.pid, stateAt: now }) };
  });
}

// With the review's verdict, when it is known, for the room's one line
// (review-announce.mjs): kept short, as only a few words of it are read.
// `personSaid`: posted on the person's own word (finishRun), which is their
// yes to the room's line about it too (review-announce.mjs).
const postedAs = (run, there, result = null, personSaid = false) => ({
  state: "posted",
  posted: { commit: run.commit, reviewId: there.reviewId ?? null, url: there.url },
  ...(typeof result?.verdict === "string" && { verdict: result.verdict.slice(0, 100) }),
  ...(personSaid && { personPosted: true }),
});

// Posts a run's finished review (its result file), once, as a comment, where
// the person answers its asker without them; else keeps it as a draft for
// them. In order: the result is read; the pull request's head is checked, and
// a review of a commit it has moved past isn't posted (the new head is queued
// instead), but one whose head can't be read is (the marker names the
// commit); GitHub is asked whether this review is already there (from a
// retry, or another computer of the person's); the post is taken, so only
// one caller makes it; then it is posted, unless it may hold a key. `gh`
// runs the GitHub CLI (for tests). A run in no state to post is returned
// as it is. `personSaid`: the person said post, in a turn they typed (the
// review tool's post): their yes, so it is posted whoever asked, and a
// review kept after posting it failed may be posted again.
// `keep`: the person started this review from the pane, to post it themselves:
// kept for their yes whoever asked.
export async function finishRun(home, key, { gh, now = Date.now, personSaid = false, keep = false } = {}) {
  const run = runFor(home, key);
  if (!finishable(run, personSaid, now())) return run;
  const read = readResult(run.resultFile);
  if (!read.ok) return failRun(home, key, read.why, now());
  const { result } = read;
  if (result.commit !== run.commit.toLowerCase()) return failRun(home, key, `the review is of commit ${result.commit.slice(0, 7)}, not ${run.commit.slice(0, 7)}`, now(), { kept: run.resultFile });
  const store = storeFor(home, run);
  const asked = store.messages().find((m) => m.seq === run.seq) ?? { from: run.asker };
  if (!personSaid && (keep || !postsReviewFor(settings(home), store, asked))) return settleRun(home, key, { state: "drafted", draft: run.resultFile, ...(typeof result.verdict === "string" && { verdict: result.verdict.slice(0, 100) }) }, now());
  const head = await headOfPr(run.pr, gh);
  if (typeof head.commit === "string" && head.commit && head.commit.toLowerCase() !== run.commit.toLowerCase()) return outdateRun(home, key, head.commit.toLowerCase(), now());
  const there = await postedAlready({ pr: run.pr, commit: run.commit, key }, gh);
  if (there?.why) return failRun(home, key, there.why, now(), { kept: run.resultFile });
  if (there?.url) return settleRun(home, key, postedAs(run, there, result, personSaid), now());
  if (!beginPost(home, key, now(), personSaid)) return runFor(home, key);
  const sent = await postResult({ pr: run.pr, commit: run.commit, key, result }, gh);
  if (sent.posted) return settleRun(home, key, postedAs(run, sent, result, personSaid), now());
  if (sent.held) return settleRun(home, key, { state: "held", why: String(sent.why) }, now());
  return failRun(home, key, sent.why, now(), { kept: run.resultFile });
}

// A session that ended with no result: if GitHub has this review anyway (it
// was posted, and the record of it lost), that is the result; else the
// request goes back to the person's sessions.
async function endedEmpty(home, key, { gh, now }) {
  const run = runFor(home, key);
  const there = await postedAlready({ pr: run.pr, commit: run.commit, key }, gh);
  if (there?.url) return settleRun(home, key, postedAs(run, there), now());
  return failRun(home, key, "the review session ended without writing a review", now());
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const defaultConfigDir = () => process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude");

// Runs the review `key` to its end. One runner per run: a run whose runner
// is alive is left to it. A run whose session was started already (by a
// runner that died) is watched, never started again.
// `onBusy` is called when the runs lock was busy too long while starting,
// before the run is put off (for tests).
export async function runReview(home, key, { claude, tmux, gh, now = Date.now, pollMs = 3000, checkout = checkoutReview, roots, configDir = defaultConfigDir(), claudeConfig = claudeConfigFile(), onBusy = () => {} } = {}) {
  const taken = changeRuns(home, (all) => {
    const r = all.find((x) => x.key === key);
    if (!r || !LIVE.has(r.state) || r.inSession || (r.runner && r.runner !== process.pid && runnerAlive(r))) return { mine: false, run: r ? { ...r } : null };
    return { mine: true, run: { ...Object.assign(r, { runner: process.pid, runnerAt: Date.now() }) } };
  });
  if (!taken.mine) return taken.run;
  try {
    if (!taken.run.launched) {
      const started = await launch(home, taken.run, { claude, tmux, gh, checkout, roots, configDir, claudeConfig, now, onBusy });
      if (started === "later" || started === "settled") return runFor(home, key);
      if (started !== true) return failRun(home, key, started, now());
    }
    return await watch(home, key, { tmux, now, pollMs, deps: { gh, now } });
  } finally {
    // The session deletes it as it starts; one that never did leaves it.
    fs.rmSync(envFileFor(home, taken.run), { force: true });
  }
}

// Whose the session by this run's name is, if there is one: "mine" (this
// run's id), "left" (one of this home's runs that is over, such as a draft
// left open), "other" (another home's), or null when there is none; with
// tmux's id for it, to close that one and no other.
function holder(all, run, tmux) {
  const found = sessionWith(run.session, REVIEW_SESSION_ENV, tmux);
  if (!found) return { whose: null };
  if (found.value && found.value === run.sessionId) return { whose: "mine", sid: found.sid };
  const left = found.value && all.some((r) => r.key !== run.key && r.session === run.session && r.sessionId === found.value && !LIVE.has(r.state) && r.state !== "queued");
  return { whose: left ? "left" : "other", sid: found.sid };
}

// Changes the run with `fn` while it is live and this runner's, under the
// lock; false when it isn't any more.
const stillMine = (home, run, fn = () => {}) =>
  changeRuns(home, (all) => {
    const r = all.find((x) => x.key === run.key);
    if (!r || !LIVE.has(r.state) || r.runner !== process.pid) return false;
    fn(r);
    return true;
  });

// Put off: back in the queue for a while, the runner let go.
const putOff = (r, now) => Object.assign(r, { state: "queued", runner: null, notBefore: now + PUT_OFF_MS, stateAt: now });

// The runs lock couldn't be had in time (withLockFile).
const LOCK_TIMEOUT = /timed out waiting for/;

// Checks the copy out, makes it safe to start in, and starts the session.
// True; "later" (another home's review of the pull request holds the name,
// or the runs lock was busy too long: tried again later, never handed back);
// "settled" (GitHub already has this review, as from another home of the
// person's, or the pull request has moved on, and its new head is queued);
// or why it couldn't. tmux is never asked under the runs lock, which every
// session of the person's waits for: what it said is acted on by tmux's own
// id for a session, and the run is looked at again under the lock before and
// after its session starts.
async function launch(home, run, { claude, tmux, gh, checkout, roots, configDir, claudeConfig, now, onBusy }) {
  try {
    // Before the work of a checkout and the cost of a review: a name held by
    // another home's review, a commit the pull request has moved past (one
    // whose head can't be read is reviewed), or one already reviewed on GitHub.
    const before = holder(runs(home), run, tmux).whose;
    if (before === "other") return (stillMine(home, run, (r) => putOff(r, now())), "later");
    // Started by a runner that died before it wrote that down: left as it is.
    if (before === "mine") return stillMine(home, run, (r) => Object.assign(r, { launched: true })) ? true : "settled";
    const head = await headOfPr(run.pr, gh);
    if (typeof head.commit === "string" && head.commit && head.commit.toLowerCase() !== run.commit.toLowerCase()) {
      outdateRun(home, run.key, head.commit.toLowerCase(), now());
      return "settled";
    }
    const there = await postedAlready({ pr: run.pr, commit: run.commit, key: run.key }, gh);
    if (there?.url) {
      settleRun(home, run.key, postedAs(run, there), now());
      return "settled";
    }
    const store = storeFor(home, run);
    const s = settings(home);
    const { dir } = await checkout(store, { pr: run.pr, commit: run.commit }, { roots: roots ?? reviewSearchRoots({ settings: s }) });
    disarmCopy(dir);
    trustLikeOwn(dir, run, claudeConfig);
    const ownHome = sessionHome(home, run);
    fs.rmSync(ownHome, { recursive: true, force: true });
    fs.mkdirSync(ownHome, { recursive: true, mode: 0o700 });
    fs.mkdirSync(path.dirname(run.resultFile), { recursive: true, mode: 0o700 });
    // Claude Code asks about every folder a session is given, this one too.
    // Trusted whoever's the repository is: it was just made, empty, and the
    // pull request has nothing in it. If that can't be recorded, the question
    // is asked, and the person told (watch).
    recordTrust(fs.realpathSync(path.dirname(run.resultFile)), { file: claudeConfig });
    fs.rmSync(run.resultFile, { force: true });
    const override = typeof s.reviewSkill === "string" && s.reviewSkill.trim() ? s.reviewSkill : null;
    const typed = override ? null : userOnlyReviewSkill({ configDir });
    const request = store.messages().find((m) => m.seq === run.seq)?.body ?? "";
    const prompt = reviewPrompt({ pr: run.pr, commit: run.commit, request, resultFile: run.resultFile, previous: previousFor(home, run), override, typed });
    const env = { [REVIEW_SESSION_ENV]: run.sessionId, TRAIL_ROOMS_HOME: ownHome };
    const session = {
      name: run.session,
      cwd: dir,
      argv: reviewArgv({ claude, prompt, resultDir: path.dirname(run.resultFile), pluginDir: PLUGIN_ROOT }),
      env,
      fileEnv: { file: envFileFor(home, run), vars: sessionEnv(env) },
    };
    if (!stillMine(home, run)) return "settled";
    const { whose, sid } = holder(runs(home), run, tmux);
    if (whose === "other") return (stillMine(home, run, (r) => putOff(r, now())), "later");
    if (whose === "left") killSessionById(sid, tmux);
    const said = startSession(session, tmux);
    // Lost a race with another home for the name.
    if (said === "exists") return (stillMine(home, run, (r) => putOff(r, now())), "later");
    if (said !== "started") return `its tmux session couldn't be started: ${said.error}`;
    if (stillMine(home, run, (r) => Object.assign(r, { launched: true, copy: dir }))) return true;
    // Settled as it started: nobody would watch it.
    const ours = runsSession(run, tmux);
    if (ours) killSessionById(ours, tmux);
    return "settled";
  } catch (err) {
    if (!LOCK_TIMEOUT.test(String(err?.message))) return err?.message ?? String(err);
    onBusy();
    // Put off if the lock can be had now; else this runner ends with the run
    // still taken, and the next look gives it to a new runner (orphaned).
    try {
      changeRuns(home, (all) => {
        const r = all.find((x) => x.key === run.key);
        if (r && LIVE.has(r.state) && r.runner === process.pid && !r.launched) putOff(r, now());
      });
    } catch {}
    return "later";
  }
}

// Watches the session until it writes its result or ends. Only this run's
// session counts (runsSession): another by the same name is not it.
async function watch(home, key, { tmux, now, pollMs, deps }) {
  for (;;) {
    const run = runFor(home, key);
    // Settled meanwhile, as by a review posted from a session of the person's.
    if (!run || !LIVE.has(run.state)) return run;
    const ready = () => readResult(run.resultFile).ok;
    const alive = runsSession(run, tmux);
    if (ready()) {
      const done = await finishRun(home, key, deps);
      const sid = done?.state !== "drafted" && runsSession(run, tmux);
      if (sid) killSessionById(sid, tmux);
      return done;
    }
    if (!alive) return endedEmpty(home, key, deps);
    const t = now();
    // Asking to trust its folder for too long: nobody is there to answer, so
    // the session is closed and the request given back, saying why.
    if (run.state === "needs-trust" && t - (run.stateAt ?? t) > TRUST_WAIT_MS) {
      killSessionById(alive, tmux);
      return failRun(home, key, "Claude Code asked whether to trust the review's folder and nobody answered, so it was handed back", t);
    }
    const asking = asksTrust(paneText(alive, tmux));
    if (asking && run.state !== "needs-trust") updateRun(home, key, { state: "needs-trust", stateAt: t, trustAt: run.trustAt ?? t });
    else if (!asking && run.state === "needs-trust") updateRun(home, key, { state: t - run.startedAt > STUCK_MS ? "stuck" : "running", stateAt: t });
    else if (run.state === "running" && t - (run.startedAt ?? t) > STUCK_MS) updateRun(home, key, { state: "stuck", stateAt: t });
    await sleep(pollMs);
  }
}
