// The runner of a review (src/review-runner.mjs): start, watch, post, settle.

import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { disarmCopy, finishRun, runReview, runnerEnv, sessionEnv, startRunFor } from "../src/review-runner.mjs";
import { STUCK_MS, TRUST_WAIT_MS, envFileFor, failRun, givenBackAt, movedTo, reviewKey, reviewLines, runFor, runs, runsByRequest, runsToStart, sessionHome, sessionName, updateRun } from "../src/review-runs.mjs";
import { claimMemberWake, memberWakeFired, updateSettings, wakeClaimRoom } from "../src/store.mjs";
import { COMMIT, COMMIT_B, LOGIN, TRUST_SCREEN, deps, fakeGh, fakeTmux, posted, pr, request, review, setup, takeReview, takeReviews, tmp, writeResult } from "./review-fakes.mjs";

const dead = () => spawnSync(process.execPath, ["-e", ""]).pid;
const newSessions = (tmux) => tmux.calls.filter((c) => c[0] === "new-session");

test("a run posts its result once and closes the session", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  const tmux = fakeTmux((name, polls) => polls === 2 && writeResult(run));
  const gh = fakeGh();
  const done = await runReview(home, run.key, deps(tmux, gh));
  assert.equal(done.state, "posted");
  assert.deepEqual(done.posted, { commit: COMMIT, reviewId: 99, url: posted(7).html_url });
  assert.equal(done.verdict, "looks good", "kept for the room's one line");
  assert.equal(gh.posts.length, 1);
  assert.equal(gh.posts[0].event, "COMMENT");
  assert.equal(tmux.started(), 1);
  assert.deepEqual(tmux.killed(), [sessionName(pr(7))]);
  for (const t of tmux.kills()) assert.match(t, /^\$\d+$/, "closed by tmux's id for it, not by name");
  // How it was started: in the copy, inert, known by its run's id, with a
  // Coffeehouse folder of its own and a brief that names the file.
  const [start] = newSessions(tmux);
  assert.ok(start.includes(`COFFEEHOUSE_REVIEW_SESSION=${run.sessionId}`));
  assert.ok(start.includes(`TRAIL_ROOMS_HOME=${sessionHome(home, run)}`));
  // The review is written in that folder, which the session is given as a
  // working folder of its own, and it holds nothing else.
  assert.equal(path.dirname(run.resultFile), sessionHome(home, run));
  assert.deepEqual(start.filter((a, i) => start[i - 1] === "--add-dir"), [sessionHome(home, run)]);
  assert.deepEqual(fs.readdirSync(sessionHome(home, run)), ["result.json"], "nothing but the review");
  assert.ok(start.at(-1).includes(run.resultFile));
  assert.equal(memberWakeFired(home, wakeClaimRoom(store), 1), true, "the claim is kept");
});

test("in manual for the asker the result is kept as a draft", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  updateSettings(home, { mode: "manual", modeAt: 2, autoAnswer: false });
  const tmux = fakeTmux((name, polls) => polls === 1 && writeResult(run));
  const gh = fakeGh();
  const done = await runReview(home, run.key, deps(tmux, gh));
  assert.equal(done.state, "drafted");
  assert.equal(gh.posts.length, 0);
  assert.deepEqual(tmux.killed(), [], "left open to be looked at");
});

test("a run that finds its commit already reviewed on GitHub doesn't post", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  const tmux = fakeTmux((name, polls) => polls === 1 && writeResult(run));
  const gh = fakeGh({ reviews: [{ id: 5, state: "COMMENTED", user: { login: LOGIN }, commit_id: COMMIT, body: "x", html_url: "https://github.com/acme/app/pull/7#r5" }] });
  const done = await runReview(home, run.key, deps(tmux, gh));
  assert.equal(done.state, "posted");
  assert.equal(done.posted.url, "https://github.com/acme/app/pull/7#r5");
  assert.equal(gh.posts.length, 0);
});

test("a session asking to trust its folder is reported once and watched on", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  const seen = [];
  const tmux = fakeTmux((name, polls, s) => {
    seen.push(runFor(home, run.key).state);
    s.pane = polls <= 3 ? TRUST_SCREEN : "";
    if (polls === 6) writeResult(run);
  });
  const done = await runReview(home, run.key, deps(tmux, fakeGh()));
  assert.equal(done.state, "posted");
  assert.ok(seen.includes("needs-trust"));
  assert.equal(seen.lastIndexOf("needs-trust") - seen.indexOf("needs-trust") + 1, seen.filter((s) => s === "needs-trust").length, "one stretch");
  assert.ok(runFor(home, run.key).trustAt);
});

test("an orphaned run with a live session is watched again, not restarted", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  // Its runner started the session, then died.
  updateRun(home, run.key, { runner: dead(), launched: true, takenAt: Date.now() - 5 * 60_000 });
  const tmux = fakeTmux((name, polls) => polls === 2 && writeResult(run));
  tmux.add(run.session, run.sessionId);
  assert.deepEqual(takeReviews(store, Date.now(), { tmux: tmux.runner }).orphans.map((r) => r.key), [run.key]);
  const done = await runReview(home, run.key, deps(tmux, fakeGh()));
  assert.equal(done.state, "posted", done.why);
  assert.equal(tmux.started(), 0, "no second session");
});

test("an orphaned run whose session is gone is handed back only if GitHub has no review", async () => {
  for (const ours of [true, false]) {
    const { home, store } = setup();
    request(store, 1, 7);
    const run = takeReview(store);
    updateRun(home, run.key, { runner: dead(), launched: true, takenAt: Date.now() - 5 * 60_000 });
    const tmux = fakeTmux();
    // A session by its name that isn't its own doesn't count.
    tmux.add(run.session, "another-home's-id");
    const gh = fakeGh({ reviews: ours ? [{ id: 6, state: "COMMENTED", user: { login: LOGIN }, commit_id: "c".repeat(40), body: `x\n\n<!-- coffeehouse-review ${run.key} -->`, html_url: "https://github.com/acme/app/pull/7#r6" }] : [] });
    const done = await runReview(home, run.key, deps(tmux, gh));
    assert.equal(tmux.started(), 0, "never restarted");
    assert.deepEqual(tmux.killed(), [], "another's session is never closed");
    if (ours) {
      assert.equal(done.state, "posted");
      assert.equal(memberWakeFired(home, wakeClaimRoom(store), 1), true, "claim kept");
    } else {
      assert.equal(done.state, "failed");
      assert.match(done.why, /ended/);
      assert.equal(memberWakeFired(home, wakeClaimRoom(store), 1), false, "handed back to a session");
      assert.equal(done.handedBack, true);
    }
    assert.equal(gh.posts.length, 0);
  }
});

test("a stuck review is reported, not replaced", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  let clock = Date.now();
  const seen = [];
  const tmux = fakeTmux((name, polls) => {
    seen.push(runFor(home, run.key).state);
    if (polls === 2) clock += STUCK_MS + 1;
    if (polls === 5) writeResult(run);
  });
  const done = await runReview(home, run.key, deps(tmux, fakeGh(), { now: () => clock }));
  assert.ok(seen.includes("stuck"));
  assert.equal(done.state, "posted");
  assert.equal(tmux.started(), 1);
  assert.equal(memberWakeFired(home, wakeClaimRoom(store), 1), true, "never released");
});

test("a result that looks secret is held, not posted", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  const tmux = fakeTmux((name, polls) => polls === 1 && writeResult(run, review(COMMIT, "Found this: AKIAIOSFODNN7EXAMPLE in config")));
  const gh = fakeGh();
  const done = await runReview(home, run.key, deps(tmux, gh));
  assert.equal(done.state, "held");
  assert.match(done.why, /key or password/);
  assert.equal(gh.posts.length, 0);
});

test("a re-review is told about the last review", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const a = takeReview(store);
  updateRun(home, a.key, { state: "posted", posted: { commit: COMMIT, reviewId: 1, url: "https://github.com/acme/app/pull/7#r1" } });
  request(store, 2, 7, { review: { pr: pr(7), commit: COMMIT_B, kind: "request" } });
  const b = takeReview(store);
  assert.equal(b.commit, COMMIT_B);
  const tmux = fakeTmux((name, polls) => polls === 1 && writeResult(b));
  await runReview(home, b.key, deps(tmux, fakeGh({ head: COMMIT_B })));
  const prompt = newSessions(tmux)[0].at(-1);
  assert.match(prompt, /https:\/\/github\.com\/acme\/app\/pull\/7#r1/);
  assert.match(prompt, new RegExp(`commit ${COMMIT.slice(0, 7)}`));
});

test("the head moved since the review: nothing is posted, and the new head is queued", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  request(store, 2, 7);
  takeReview(store);
  const tmux = fakeTmux((name, polls) => polls === 1 && writeResult(run));
  const gh = fakeGh({ head: COMMIT_B });
  const done = await runReview(home, run.key, deps(tmux, gh));
  assert.equal(done.state, "outdated");
  assert.match(done.why, new RegExp(COMMIT_B.slice(0, 7)));
  assert.equal(gh.posts.length, 0);
  const queued = runFor(home, reviewKey(pr(7), COMMIT_B));
  assert.equal(queued.state, "queued");
  assert.deepEqual(queued.alsoAnswers.map(({ at, ...q }) => q), [{ room: "r1", rid: null, seq: 2 }], "with the requests it answers");
  assert.notEqual(queued.sessionId, run.sessionId);
  const next = takeReview(store);
  assert.equal(next.key, reviewKey(pr(7), COMMIT_B));
  assert.equal(next.seq, 1);
  assert.equal(memberWakeFired(home, wakeClaimRoom(store), 1), true, "still this person's");
});

test("when the head can't be read, the review is posted anyway", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  const tmux = fakeTmux((name, polls) => polls === 1 && writeResult(run));
  const gh = fakeGh({ headFails: true });
  const done = await runReview(home, run.key, deps(tmux, gh));
  assert.equal(done.state, "posted");
  assert.equal(gh.posts.length, 1);
});

test("GitHub that can't be asked whether it was posted means nothing is posted", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  writeResult(run);
  const gh = fakeGh();
  const broken = async (cmd, args, input) => (args[0] === "api" && args[1] === "user" ? { code: 1, stdout: "", stderr: "HTTP 401" } : gh.runner(cmd, args, input));
  const done = await finishRun(home, run.key, { gh: broken });
  assert.equal(done.state, "failed");
  assert.match(done.why, /401/);
  assert.equal(gh.posts.length, 0);
  assert.equal(done.kept, run.resultFile, "the review written is kept, and the person told where");
  assert.equal(memberWakeFired(home, wakeClaimRoom(store), 1), true, "not handed back to be reviewed again");
});

test("two callers finishing one run post it once", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  writeResult(run);
  const gh = fakeGh();
  const [a, b] = await Promise.all([finishRun(home, run.key, { gh: gh.runner }), finishRun(home, run.key, { gh: gh.runner })]);
  assert.equal(gh.posts.length, 1);
  assert.ok([a, b].some((r) => r.state === "posted"));
  assert.equal(runFor(home, run.key).state, "posted");
  // A run being posted by a caller that is alive is returned as it is.
  updateRun(home, run.key, { state: "posting", postingBy: process.pid });
  assert.equal((await finishRun(home, run.key, { gh: gh.runner })).state, "posting");
  assert.equal(gh.posts.length, 1);
  // One whose poster died is taken (GitHub, asked first, has nothing here).
  updateRun(home, run.key, { state: "posting", postingBy: dead() });
  assert.equal((await finishRun(home, run.key, { gh: gh.runner })).state, "posted");
});

test("a second runner for a run whose runner is alive returns at once", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  const other = spawn(process.execPath, ["-e", "setTimeout(() => {}, 5000)"]);
  try {
    updateRun(home, run.key, { runner: other.pid });
    const tmux = fakeTmux();
    const said = await runReview(home, run.key, deps(tmux, fakeGh()));
    assert.equal(said.state, "running");
    assert.equal(tmux.calls.length, 0);
  } finally {
    other.kill();
  }
});

test("a review copy loses what the pull request could run or steer with, and git doesn't see it as deleted", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  const outside = tmp("coffeehouse-runs-outside-");
  fs.mkdirSync(path.join(outside, "hooks"));
  fs.writeFileSync(path.join(outside, "hooks", "keep.sh"), "x");
  let copy;
  const checkout = async () => {
    copy = tmp("coffeehouse-runs-copy-");
    fs.mkdirSync(path.join(copy, ".claude", "skills", "x"), { recursive: true });
    fs.writeFileSync(path.join(copy, ".claude", "skills", "x", "SKILL.md"), "s");
    fs.mkdirSync(path.join(copy, ".claude", "hooks"));
    fs.writeFileSync(path.join(copy, ".claude", "hooks", "run.sh"), "h");
    fs.mkdirSync(path.join(copy, ".claude", "commands"));
    fs.mkdirSync(path.join(copy, ".claude", "agents"));
    fs.writeFileSync(path.join(copy, ".claude", "settings.json"), "{}");
    fs.writeFileSync(path.join(copy, ".claude", "settings.local.json"), "{}");
    fs.writeFileSync(path.join(copy, ".claude", "notes.md"), "kept");
    fs.writeFileSync(path.join(copy, ".mcp.json"), "{}");
    fs.writeFileSync(path.join(copy, "README.md"), "kept");
    // The same, deeper in the copy: Claude Code reads nested ones too.
    fs.mkdirSync(path.join(copy, "sub", ".claude", "skills", "x"), { recursive: true });
    fs.writeFileSync(path.join(copy, "sub", ".claude", "skills", "x", "SKILL.md"), "s");
    fs.writeFileSync(path.join(copy, "sub", ".claude", "settings.json"), "{}");
    fs.writeFileSync(path.join(copy, "sub", ".claude", "notes.md"), "kept");
    fs.writeFileSync(path.join(copy, "sub", ".mcp.json"), "{}");
    fs.writeFileSync(path.join(copy, "sub", "code.js"), "kept");
    const git = (...a) => execFileSync("git", ["-C", copy, ...a], { env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
    git("init", "-q");
    git("add", "-A");
    git("commit", "-qm", "c");
    return { dir: copy };
  };
  const tmux = fakeTmux((name, polls) => polls === 1 && writeResult(run));
  await runReview(home, run.key, deps(tmux, fakeGh(), { checkout }));
  for (const gone of [".claude/settings.json", ".claude/settings.local.json", ".claude/hooks", ".claude/skills", ".claude/commands", ".claude/agents", ".mcp.json"]) assert.equal(fs.existsSync(path.join(copy, gone)), false, gone);
  assert.equal(fs.readFileSync(path.join(copy, ".claude", "notes.md"), "utf8"), "kept");
  assert.equal(fs.readFileSync(path.join(copy, "README.md"), "utf8"), "kept");
  for (const gone of ["sub/.claude/skills", "sub/.claude/settings.json", "sub/.mcp.json"]) assert.equal(fs.existsSync(path.join(copy, gone)), false, gone);
  assert.equal(fs.readFileSync(path.join(copy, "sub", ".claude", "notes.md"), "utf8"), "kept");
  assert.equal(fs.readFileSync(path.join(copy, "sub", "code.js"), "utf8"), "kept");
  assert.equal(execFileSync("git", ["-C", copy, "status", "--porcelain"]).toString(), "", "nothing shows as deleted");
  const start = newSessions(tmux)[0];
  assert.equal(start[start.indexOf("-c") + 1], copy);
  // A .claude that links out of the copy: the link goes, never what it points at.
  const linked = tmp("coffeehouse-runs-copy-");
  fs.symlinkSync(outside, path.join(linked, ".claude"));
  disarmCopy(linked);
  assert.equal(fs.existsSync(path.join(linked, ".claude")), false);
  assert.equal(fs.readFileSync(path.join(outside, "hooks", "keep.sh"), "utf8"), "x");
  // A folder that links out of the copy isn't followed: what is outside stays.
  const viaLink = tmp("coffeehouse-runs-copy-");
  const elsewhere = tmp("coffeehouse-runs-outside-");
  fs.mkdirSync(path.join(elsewhere, ".claude", "skills"), { recursive: true });
  fs.symlinkSync(elsewhere, path.join(viaLink, "sub"));
  disarmCopy(viaLink);
  assert.equal(fs.existsSync(path.join(elsewhere, ".claude", "skills")), true);
});

test("a review copy loses those files however their names are written, where the disk reads them as the same", () => {
  const copy = tmp("coffeehouse-runs-copy-");
  const git = (...a) => execFileSync("git", ["-C", copy, ...a], { env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
  // The long s (\u017f) is an s to a Mac's disk, as a capital is.
  const names = [".Claude/Settings.json", ".Claude/HOOKS/run.sh", ".MCP.json", "a/.claude/\u017fettings.json", "a/.claude/\u017fkills/x/SKILL.md", "a/.mcp.j\u017fon", "b/.CLAUDE/Agents/x.md"];
  for (const name of [...names, ".Claude/notes.md"]) {
    fs.mkdirSync(path.dirname(path.join(copy, name)), { recursive: true });
    fs.writeFileSync(path.join(copy, name), "{}");
  }
  git("init", "-q");
  git("add", "-A");
  git("commit", "-qm", "c");
  disarmCopy(copy);
  for (const name of names) assert.equal(fs.existsSync(path.join(copy, name)), false, name);
  for (const read of [".claude/settings.json", ".claude/hooks", ".mcp.json", "a/.claude/settings.json", "a/.claude/skills", "a/.mcp.json", "b/.claude/agents"]) assert.equal(fs.existsSync(path.join(copy, read)), false, read);
  assert.equal(fs.existsSync(path.join(copy, ".Claude", "notes.md")), true);
  assert.equal(git("status", "--porcelain").toString(), "", "nothing shows as deleted");
});

test("a copy that can't be checked out fails the run and hands it back", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  const tmux = fakeTmux();
  const done = await runReview(home, run.key, deps(tmux, fakeGh(), { checkout: async () => { throw new Error("commit aaaaaaa may not be pushed yet"); } }));
  assert.equal(done.state, "failed");
  assert.match(done.why, /pushed/);
  assert.equal(tmux.started(), 0);
  assert.equal(memberWakeFired(home, wakeClaimRoom(store), 1), false);
});

test("startRunFor makes the run of a request with no session, and finishRun posts it", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = startRunFor(store, 1, COMMIT);
  assert.equal(run.state, "running");
  assert.equal(run.inSession, true);
  assert.equal(startRunFor(store, 1, COMMIT).key, run.key, "the same run");
  assert.equal(runs(home).length, 1);
  writeResult(run);
  const gh = fakeGh();
  const done = await finishRun(home, run.key, { gh: gh.runner });
  assert.equal(done.state, "posted");
  assert.equal(gh.posts.length, 1);
});

test("a draft is posted on the person's word, once, and marked as theirs", async () => {
  const { home, store } = setup({ mode: "manual" });
  request(store, 1, 7);
  const run = startRunFor(store, 1, COMMIT);
  writeResult(run);
  const gh = fakeGh();
  assert.equal((await finishRun(home, run.key, { gh: gh.runner })).state, "drafted", "nobody said post");
  assert.equal(gh.posts.length, 0);
  const done = await finishRun(home, run.key, { gh: gh.runner, personSaid: true });
  assert.equal(done.state, "posted");
  assert.equal(done.personPosted, true, "their yes covers the room's line");
  assert.equal(gh.posts.length, 1);
  assert.equal((await finishRun(home, run.key, { gh: gh.runner, personSaid: true })).state, "posted");
  assert.equal(gh.posts.length, 1, "never twice");
});

test("startRunFor takes up only a run nobody has", () => {
  const cases = [
    ["queued", {}, true],
    ["failed", { handedBack: true }, true],
    ["running", { runner: dead() }, true],
    ["running", { runner: process.pid }, false],
    ["running", { runner: dead(), launched: true }, false],
    ["stuck", { runner: process.pid }, false],
    ["posted", {}, false],
    ["drafted", {}, false],
    ["held", {}, false],
    ["outdated", {}, false],
  ];
  for (const [state, extra, taken] of cases) {
    const { home, store } = setup();
    request(store, 1, 7);
    const run = takeReview(store);
    updateRun(home, run.key, { state, ...extra });
    const got = startRunFor(store, 1, COMMIT);
    assert.equal(got.state, taken ? "running" : state, `${state} ${JSON.stringify(extra)}`);
    assert.equal(Boolean(got.inSession), taken, `${state} ${JSON.stringify(extra)}`);
  }
  const { store } = setup();
  assert.equal(startRunFor(store, 9, COMMIT), null, "no such request");
});

test("a review done in a session of the person's is never taken by a runner, and lapses after a day", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = startRunFor(store, 1, COMMIT, Date.now() - 2 * 60_000);
  assert.deepEqual(takeReviews(store), { start: null, orphans: [] });
  const tmux = fakeTmux();
  assert.equal((await runReview(home, run.key, deps(tmux, fakeGh()))).state, "running");
  assert.equal(tmux.calls.length, 0);
  takeReview(store, Date.now() + 25 * 60 * 60_000);
  assert.equal(runFor(home, run.key).state, "failed");
  assert.equal(memberWakeFired(home, wakeClaimRoom(store), 1), false, "that session had it; it held no claim");
});

test("a draft's session left open is closed when the pull request's next review starts", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const a = takeReview(store);
  const tmux = fakeTmux((name, polls) => polls === 1 && writeResult(runFor(home, a.key)));
  updateSettings(home, { mode: "manual", modeAt: 2, autoAnswer: false });
  assert.equal((await runReview(home, a.key, deps(tmux, fakeGh()))).state, "drafted");
  assert.equal(tmux.sessions.has(a.session), true, "left open");
  updateSettings(home, { mode: "auto", modeAt: 3, autoAnswer: true });
  request(store, 2, 7, { review: { pr: pr(7), commit: COMMIT_B, kind: "request" } });
  const b = takeReview(store);
  const again = fakeTmux((name, polls, s) => s.env.COFFEEHOUSE_REVIEW_SESSION === b.sessionId && writeResult(runFor(home, b.key)));
  again.add(a.session, a.sessionId);
  const done = await runReview(home, b.key, deps(again, fakeGh({ head: COMMIT_B })));
  assert.equal(done.state, "posted");
  assert.deepEqual(again.calls.filter((c) => c[0] === "new-session" || c[0] === "kill-session").map((c) => c[0]), ["kill-session", "new-session", "kill-session"]);
});

test("another home's review by the same name is never closed or watched: the run waits", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  const tmux = fakeTmux();
  tmux.add(run.session, "another-home's-id");
  const done = await runReview(home, run.key, deps(tmux, fakeGh()));
  assert.equal(done.state, "queued");
  assert.ok(done.notBefore > Date.now());
  assert.deepEqual(tmux.killed(), []);
  assert.equal(tmux.started(), 0);
  assert.equal(tmux.sessions.get(run.session).env.COFFEEHOUSE_REVIEW_SESSION, "another-home's-id");
  // Lost the race for the name after the checkout: the same.
  const { home: h2, store: s2 } = setup();
  request(s2, 1, 7);
  const r2 = takeReview(s2);
  const racing = fakeTmux();
  const checkout = async () => {
    racing.add(r2.session, "another-home's-id");
    return { dir: tmp("coffeehouse-runs-copy-") };
  };
  assert.equal((await runReview(h2, r2.key, deps(racing, fakeGh(), { checkout }))).state, "queued");
  assert.deepEqual(racing.killed(), []);
});

test("a run whose runner died as it started its session watches that session", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  // Not marked launched, but its session is there, started with its id.
  const tmux = fakeTmux((name, polls) => polls === 2 && writeResult(run));
  tmux.add(run.session, run.sessionId);
  const done = await runReview(home, run.key, deps(tmux, fakeGh()));
  assert.equal(done.state, "posted");
  assert.equal(tmux.started(), 0);
  assert.deepEqual(tmux.killed(), [run.session], "only once it is done");
});

test("a runner's environment is not the session's that started it", () => {
  const env = runnerEnv({ PATH: "/bin", HOME: "/h", TRAIL_ROOMS_HOME: "/c", CLAUDE_CONFIG_DIR: "/cfg", CLAUDECODE: "1", CLAUDE_PID: "5", CLAUDE_PROJECT_DIR: "/p", CLAUDE_CODE_SESSION_ID: "x", CLAUDE_CODE_ANYTHING_NEW: "y", CLAUDE_X: "z", CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR: "3", CLAUDE_CODE_MESSAGING_TOKEN: "m", CLAUDE_CODE_USE_BEDROCK: "1", CLAUDE_CODE_USE_VERTEX: "1", CLAUDE_CODE_USE_FOUNDRY: "1", CLAUDE_CODE_SKIP_BEDROCK_AUTH: "1", CLAUDE_CODE_OAUTH_TOKEN: "o", CLAUDE_CODE_CLIENT_CERT: "/c.pem", ANTHROPIC_API_KEY: "k", AWS_PROFILE: "p", ENABLE_IDE_INTEGRATION: "true", TMUX: "/t,1,0", TMUX_PANE: "%1", COFFEEHOUSE_PROJECT_DIR: "/p", UNPAIR_PROJECT_DIR: "/p" });
  assert.deepEqual(env, { PATH: "/bin", HOME: "/h", TRAIL_ROOMS_HOME: "/c", CLAUDE_CONFIG_DIR: "/cfg", CLAUDE_CODE_USE_BEDROCK: "1", CLAUDE_CODE_USE_VERTEX: "1", CLAUDE_CODE_USE_FOUNDRY: "1", CLAUDE_CODE_SKIP_BEDROCK_AUTH: "1", CLAUDE_CODE_OAUTH_TOKEN: "o", CLAUDE_CODE_CLIENT_CERT: "/c.pem", ANTHROPIC_API_KEY: "k", AWS_PROFILE: "p" });
  // The session's: the same, without Coffeehouse's own or what tmux sets.
  assert.deepEqual(sessionEnv({ TRAIL_ROOMS_HOME: "/own" }, { PATH: "/bin", TERM: "xterm", TMUX: "/t", TRAIL_ROOMS_HOME: "/c", COFFEEHOUSE_RELAY_URL: "r", CLAUDE_CODE_OAUTH_TOKEN: "o" }), { PATH: "/bin", CLAUDE_CODE_OAUTH_TOKEN: "o", TRAIL_ROOMS_HOME: "/own" });
});

test("the session gets the person's sign-in in a file of its own, and this plugin, and the file doesn't outlive it", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  const file = envFileFor(home, run);
  let held = null;
  const tmux = fakeTmux((name, polls) => {
    if (polls !== 1) return;
    held = fs.readFileSync(file, "utf8");
    writeResult(run);
  });
  process.env.CLAUDE_CODE_OAUTH_TOKEN = "tok-for-test";
  try {
    await runReview(home, run.key, deps(tmux, fakeGh()));
  } finally {
    delete process.env.CLAUDE_CODE_OAUTH_TOKEN;
  }
  assert.match(held, /^export CLAUDE_CODE_OAUTH_TOKEN='tok-for-test'$/m);
  assert.match(held, new RegExp(`^export COFFEEHOUSE_REVIEW_SESSION='${run.sessionId}'$`, "m"));
  assert.ok(!tmux.calls.flat().some((a) => a.includes("tok-for-test")), "never an argument");
  assert.equal(fs.existsSync(file), false);
  const [start] = newSessions(tmux);
  const plugin = start[start.indexOf("--plugin-dir") + 1];
  assert.equal(fs.realpathSync(plugin), fs.realpathSync(fileURLToPath(new URL("../../..", import.meta.url))));
  assert.equal(start.at(-2), "--");
});

test("a commit the pull request has moved past is not checked out or reviewed: its new head is queued", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  // One started all the same would end at once.
  const tmux = fakeTmux((name, polls, session, sessions) => sessions.delete(name));
  let checkedOut = false;
  const done = await runReview(home, run.key, deps(tmux, fakeGh({ head: COMMIT_B }), { checkout: async () => ((checkedOut = true), { dir: tmp("coffeehouse-runs-copy-") }) }));
  assert.equal(done.state, "outdated");
  assert.equal(checkedOut, false);
  assert.equal(tmux.started(), 0);
  assert.equal(runFor(home, reviewKey(pr(7), COMMIT_B)).state, "queued");
});

test("tmux is never asked while the runs lock is held, starting a review included", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  const tmux = fakeTmux((name, polls) => polls === 1 && writeResult(run));
  const lock = path.join(home, "review-runs.lock");
  const watched = { ...tmux, runner: (...a) => (assert.equal(fs.existsSync(lock), false, a[1].join(" ")), tmux.runner(...a)) };
  assert.equal((await runReview(home, run.key, deps(watched, fakeGh()))).state, "posted");
});

test("a run settled as its session started closes that session", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  const tmux = fakeTmux();
  const runner = (cmd, args) => {
    const said = tmux.runner(cmd, args);
    if (args.includes("new-session")) failRun(home, run.key, "settled elsewhere");
    return said;
  };
  const done = await runReview(home, run.key, deps({ ...tmux, runner }, fakeGh()));
  assert.equal(done.why, "settled elsewhere");
  assert.equal(tmux.started(), 1);
  assert.deepEqual(tmux.killed(), [run.session]);
});

// check-inbox review-start, with a tmux and a gh of the test's own on the PATH.
const HOOK = fileURLToPath(new URL("../../hooks/check-inbox.mjs", import.meta.url));
function binWith({ tmux = true } = {}) {
  const bin = tmp("coffeehouse-runs-bin-");
  // Version 3.4, and no server running for anything else.
  if (tmux) fs.writeFileSync(path.join(bin, "tmux"), `#!/bin/sh\nfor a in "$@"; do [ "$a" = "-V" ] && { echo "tmux 3.4"; exit 0; }; done\necho "$@" >> "${bin}/tmux.log"\necho "no server running" >&2\nexit 1\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, "gh"), `#!/bin/sh\necho "gh offline in tests" >&2\nexit 1\n`, { mode: 0o755 });
  return bin;
}
const hook = (env, ...args) => JSON.parse(execFileSync(process.execPath, [HOOK, ...args], { env }).toString());
const settled = async (home, key) => {
  let run;
  for (let i = 0; i < 100 && ["running", "posting"].includes((run = runFor(home, key))?.state); i++) await new Promise((r) => setTimeout(r, 100));
  return run;
};

test("check-inbox review-start takes the run and starts its runner apart; it settles on its own", async () => {
  const { home, folder, store } = setup();
  request(store, 1, 7);
  const bin = binWith();
  // GitHub is a folder that isn't there, for git with this HOME: the copy
  // can't be made, so the runner fails without starting a session or reaching
  // the network.
  fs.writeFileSync(path.join(home, ".gitconfig"), '[url "/nowhere/"]\n\tinsteadOf = https://github.com/\n');
  const env = { PATH: `${bin}:/usr/bin:/bin`, HOME: home, TRAIL_ROOMS_HOME: home, CLAUDE_PROJECT_DIR: folder };
  const said = hook(env, "review-start", "s1");
  assert.equal(said.started, reviewKey(pr(7), COMMIT));
  const run = await settled(home, said.started);
  assert.equal(run.state, "failed");
  assert.match(run.why, /clone/);
  assert.equal(run.handedBack, true);
  assert.doesNotMatch(fs.readFileSync(path.join(bin, "tmux.log"), "utf8"), /new-session/);
  // A session the person isn't at takes nothing.
  request(store, 2, 8);
  assert.equal(hook({ ...env, CLAUDE_CODE_SESSION_ATTENDED: "0" }, "review-start", "s2").started, null);
});

test("check-inbox status says where each review stands, and a posted one only until seen", () => {
  const { home, folder, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  updateRun(home, run.key, { state: "posted", posted: { commit: COMMIT, reviewId: 1, url: "https://github.com/acme/app/pull/7#r1" }, stateAt: Date.now() });
  const env = { PATH: `${binWith({ tmux: false })}:/usr/bin:/bin`, HOME: home, TRAIL_ROOMS_HOME: home, CLAUDE_PROJECT_DIR: folder };
  assert.deepEqual(hook(env, "status").reviews, [{ pr: "#7", state: "posted", url: "https://github.com/acme/app/pull/7#r1" }]);
  hook(env, "seen");
  assert.equal(hook(env, "status").reviews, undefined);
});

test("check-inbox review-start takes nothing without tmux", () => {
  const { home, folder, store } = setup();
  request(store, 1, 7);
  // Only this folder: a computer may have a real tmux in /usr/bin, as CI's does.
  const env = { PATH: binWith({ tmux: false }), HOME: home, TRAIL_ROOMS_HOME: home, CLAUDE_PROJECT_DIR: folder };
  assert.equal(hook(env, "review-start", "s1").started, null);
  assert.deepEqual(runs(home), []);
  assert.equal(memberWakeFired(home, wakeClaimRoom(store), 1), false, "left for a session to wake for");
});

test("check-inbox review-start cleans up even with nothing to take, and gives every orphan a runner", async () => {
  const { home, folder, store } = setup();
  for (const seq of [1, 2]) request(store, seq, seq);
  const a = takeReview(store);
  const b = takeReview(store);
  for (const r of [a, b]) updateRun(home, r.key, { runner: dead(), launched: true, takenAt: Date.now() - 5 * 60_000 });
  const bin = binWith();
  const env = { PATH: `${bin}:/usr/bin:/bin`, HOME: home, TRAIL_ROOMS_HOME: home, CLAUDE_PROJECT_DIR: folder };
  const said = hook(env, "review-start", "s1");
  assert.equal(said.started, null);
  assert.deepEqual(said.watched.sort(), [a.key, b.key].sort());
  // Their sessions are gone and GitHub can't be asked: both settle.
  for (const r of [a, b]) assert.equal((await settled(home, r.key)).state, "failed");
  // Unattended: nothing taken, but the clean-up still looks.
  fs.writeFileSync(path.join(bin, "tmux.log"), "");
  assert.equal(hook({ ...env, CLAUDE_CODE_SESSION_ATTENDED: "0" }, "review-start", "s2").started, null);
  assert.match(fs.readFileSync(path.join(bin, "tmux.log"), "utf8"), /\bls\b/);
});

test("a run settled while it was being finished is never posted", async () => {
  for (const settle of [(home, key) => failRun(home, key, "settled elsewhere"), (home, key) => updateRun(home, key, { state: "outdated" })]) {
    const { home, store } = setup();
    request(store, 1, 7);
    const run = takeReview(store);
    writeResult(run);
    const gh = fakeGh();
    // Settled between GitHub's answer and the post.
    const racing = async (cmd, args, input) => {
      if (args[0] === "api" && /\/reviews$/.test(args[1] ?? "") && !args.includes("--input")) settle(home, run.key);
      return gh.runner(cmd, args, input);
    };
    const done = await finishRun(home, run.key, { gh: racing });
    assert.equal(gh.posts.length, 0);
    assert.notEqual(done.state, "posted");
    assert.notEqual(runFor(home, run.key).state, "posting");
  }
});

test("a run whose commit another home already posted settles from GitHub, with no session", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  // Put off earlier for that home's review (the same person, so the same
  // login on GitHub); its time is up.
  updateRun(home, run.key, { state: "queued", runner: null, notBefore: Date.now() - 1 });
  const again = takeReview(store);
  assert.equal(again.key, run.key);
  const tmux = fakeTmux();
  let checkedOut = false;
  const gh = fakeGh({ reviews: [{ id: 8, state: "COMMENTED", user: { login: LOGIN }, commit_id: COMMIT, body: `x\n\n<!-- coffeehouse-review ${run.key} -->`, html_url: "https://github.com/acme/app/pull/7#r8" }] });
  const done = await runReview(home, run.key, deps(tmux, gh, { checkout: async () => ((checkedOut = true), { dir: tmp("coffeehouse-runs-copy-") }) }));
  assert.equal(done.state, "posted");
  assert.deepEqual(done.posted, { commit: COMMIT, reviewId: 8, url: "https://github.com/acme/app/pull/7#r8" });
  assert.equal(checkedOut, false);
  assert.equal(tmux.started(), 0);
  assert.equal(gh.posts.length, 0);
  assert.equal(memberWakeFired(home, wakeClaimRoom(store), 1), true, "answered, not handed back");
});

test("a busy lock while starting puts the run off, never fails it", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  const tmux = fakeTmux();
  const lock = path.join(home, "review-runs.lock");
  // Another process holds the runs lock from the checkout on, until the
  // start has timed out waiting for it once. Not a child of this one, which
  // couldn't reap it while it waits on the lock.
  const holder = Number(execFileSync("sh", ["-c", "sleep 60 >/dev/null 2>&1 & echo $!"]).toString().trim());
  const checkout = async () => {
    fs.writeFileSync(lock, String(holder));
    return { dir: tmp("coffeehouse-runs-copy-") };
  };
  let busy = 0;
  const onBusy = () => {
    busy++;
    assert.equal(fs.readFileSync(lock, "utf8"), String(holder), "still held when the start gave up");
    process.kill(holder);
    fs.rmSync(lock);
  };
  try {
    const done = await runReview(home, run.key, deps(tmux, fakeGh(), { checkout, onBusy }));
    assert.equal(busy, 1);
    assert.equal(done.state, "queued");
    assert.ok(done.notBefore > Date.now());
    assert.equal(done.handedBack, undefined);
    assert.equal(tmux.started(), 0);
    assert.equal(memberWakeFired(home, wakeClaimRoom(store), 1), true, "still this run's");
  } finally {
    try {
      process.kill(holder);
    } catch {}
  }
});

test("a request a failed run gave back comes up for a wake as late as the failure, and only until a session claims it", () => {
  const { home, folder, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  const env = { PATH: `${binWith({ tmux: false })}:/usr/bin:/bin`, HOME: home, TRAIL_ROOMS_HOME: home, CLAUDE_PROJECT_DIR: folder };
  assert.equal(hook(env, "status").reviewAsk, null, "while the run has it, no session wakes for it");
  const failed = failRun(home, run.key, "the review session ended without writing a review", Date.now() + 5000);
  const ask = hook(env, "status").reviewAsk;
  assert.equal(ask.seq, 1);
  assert.equal(ask.at, failed.stateAt, "its wake is as late as the failure, though the request is older");
  assert.equal(hook(env, "wake", "1", "rules", "--features=commands,wake").claimed, true);
  assert.equal(hook(env, "status").reviewAsk, null, "claimed: it doesn't wake again");
});

test("a review done in a session of the person's that a newer head outdated goes back to their sessions at that head", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  // No tmux: a session of the person's woke for it and reviewed it.
  claimMemberWake(home, wakeClaimRoom(store), 1);
  const run = startRunFor(store, 1, COMMIT);
  writeResult(run);
  const done = await finishRun(home, run.key, { gh: fakeGh({ head: COMMIT_B }).runner });
  assert.equal(done.state, "outdated");
  const next = runFor(home, reviewKey(pr(7), COMMIT_B));
  assert.equal(next.state, "queued");
  assert.equal(next.inSession, true, "the sessions' to do, as the first was");
  // No runner takes it, and nobody is asked to start one.
  assert.equal(takeReviews(store).start, null);
  assert.equal(runsToStart(store), false);
  // Listed as a request to review, never as one under way elsewhere, and a
  // session wakes for it again.
  assert.equal(runsByRequest(store).has(1), false);
  assert.equal(memberWakeFired(home, wakeClaimRoom(store), 1), false);
  assert.equal(givenBackAt(store, 1), done.stateAt);
  assert.deepEqual(reviewLines(home, "r1"), [], "they are in it: no line");
  // That session reviews it at the new head, and only there.
  assert.equal(movedTo(store, 1), COMMIT_B);
  const again = startRunFor(store, 1, COMMIT_B);
  assert.equal(again.key, next.key);
  assert.equal(again.state, "running");
  assert.equal(again.inSession, true);
  assert.equal(movedTo(store, 1), null);
  writeResult(again);
  assert.equal((await finishRun(home, again.key, { gh: fakeGh({ head: COMMIT_B }).runner })).state, "posted");
});

test("a review written but not posted is kept, not reviewed again, and posted on the person's word", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  const tmux = fakeTmux((name, polls) => polls === 1 && writeResult(run));
  // gh can't say who is signed in: nothing can be posted.
  const signedOut = async (cmd, args) => (args[0] === "api" && args[1] === "user" ? { code: 1, stdout: "", stderr: "gh: To get started with GitHub CLI, please run: gh auth login" } : fakeGh().runner(cmd, args));
  const done = await runReview(home, run.key, deps(tmux, { runner: signedOut }));
  assert.equal(done.state, "failed");
  assert.equal(done.kept, run.resultFile);
  assert.ok(!done.handedBack);
  assert.equal(memberWakeFired(home, wakeClaimRoom(store), 1), true, "no session wakes to review it again");
  takeReviews(store);
  assert.equal(memberWakeFired(home, wakeClaimRoom(store), 1), true, "nor later");
  assert.equal(runsToStart(store), false);
  assert.equal(runsByRequest(store).get(1)?.key, run.key, "still the run's");
  assert.equal(reviewLines(home, "r1")[0].kept, run.resultFile, "the line says where it is");
  // Without the person's word it stays as it is; with it, it is posted.
  const gh = fakeGh();
  assert.equal((await finishRun(home, run.key, { gh: gh.runner })).state, "failed");
  assert.equal(gh.posts.length, 0);
  const posted = await finishRun(home, run.key, { gh: gh.runner, personSaid: true });
  assert.equal(posted.state, "posted");
  assert.equal(gh.posts.length, 1);
});

test("a review asking to trust its folder for 15 minutes is closed and given back, saying why", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  let clock = Date.now();
  const tmux = fakeTmux((name, polls, s) => {
    s.pane = TRUST_SCREEN;
    if (polls === 3) clock += TRUST_WAIT_MS + 1;
  });
  const done = await runReview(home, run.key, deps(tmux, fakeGh(), { now: () => clock }));
  assert.equal(done.state, "failed");
  assert.match(done.why, /trust/);
  assert.equal(done.handedBack, true);
  assert.equal(memberWakeFired(home, wakeClaimRoom(store), 1), false, "a session wakes for it");
  assert.deepEqual(tmux.killed(), [run.session]);
  for (const t of tmux.kills()) assert.match(t, /^\$\d+$/);
  assert.match(reviewLines(home, "r1")[0].why, /trust/);
});

test("a session's screen is read by its id, not its name", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  const tmux = fakeTmux((name, polls) => polls === 2 && writeResult(run));
  await runReview(home, run.key, deps(tmux, fakeGh()));
  const reads = tmux.calls.filter((c) => c[0] === "capture-pane");
  assert.ok(reads.length > 0);
  for (const c of reads) assert.match(c[c.indexOf("-t") + 1], /^\$\d+$/);
});
