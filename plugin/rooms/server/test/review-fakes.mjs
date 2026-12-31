// What the review-runs and review-runner tests share: a home in a room, review
// requests, and a tmux, gh and checkout that never leave the test.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { newKey } from "../src/crypto.mjs";
import { takeReview as take, takeReviews as takeAll } from "../src/review-runs.mjs";
import { Store, updateSettings } from "../src/store.mjs";

export const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
export const COMMIT = "a".repeat(40);
export const COMMIT_B = "b".repeat(40);
export const pr = (n) => `https://github.com/acme/app/pull/${n}`;
export const LOGIN = "sam";
// Claude Code's question whether to trust a review copy, as its screen had it.
export const TRUST_SCREEN = fs.readFileSync(new URL("./fixtures/trust-question.txt", import.meta.url), "utf8");
// The same of the folder the review is written in, given with --add-dir.
export const ADDED_FOLDER_SCREEN = fs.readFileSync(new URL("./fixtures/trust-added-folder.txt", import.meta.url), "utf8");
const ID_VAR = "COFFEEHOUSE_REVIEW_SESSION";

// The folder is a checkout of acme/app, the repository of every request here
// (`remote`: another one, or null for a plain folder).
export function setup({ mode = "auto", home = tmp("coffeehouse-runs-home-"), remote = "https://github.com/acme/app.git" } = {}) {
  const folder = tmp("coffeehouse-runs-proj-");
  if (remote) {
    for (const d of ["objects", "refs"]) fs.mkdirSync(path.join(folder, ".git", d), { recursive: true });
    fs.writeFileSync(path.join(folder, ".git", "HEAD"), "ref: refs/heads/main\n");
    fs.writeFileSync(path.join(folder, ".git", "config"), `[core]\n\trepositoryformatversion = 0\n[remote "origin"]\n\turl = ${remote}\n`);
  }
  const store = new Store(home, folder);
  store.saveRoom({ relayUrl: "http://127.0.0.1:9", room: "r1", token: "t", key: newKey(), name: "Sam", member: "m".repeat(43) });
  updateSettings(home, { mode, modeAt: 1, autoAnswer: mode === "auto" });
  return { home, folder, store };
}
export const request = (store, seq, n = seq, extra = {}) =>
  store.appendMessage({ seq, ts: Date.now() - 60_000 + seq, from: "Anay", kind: "ask", body: `Please review ${n}`, to: ["Sam"], review: { pr: pr(n), commit: COMMIT, kind: "request" }, ...extra });

// Never the real tmux: clean-up lists and kills sessions through this.
export const noTmux = () => ({ code: 1, stdout: "", stderr: "no server running" });
export const takeReview = (store, now = Date.now(), opts = {}) => take(store, now, { tmux: noTmux, ...opts });
export const takeReviews = (store, now = Date.now(), opts = {}) => takeAll(store, now, { tmux: noTmux, ...opts });

export const posted = (n, id = 99) => ({ html_url: `https://github.com/acme/app/pull/${n}#pullrequestreview-${id}`, id });
export const review = (commit = COMMIT, body = "Looks fine to me.") => JSON.stringify({ skill: "my-review", verdict: "looks good", body, comments: [], commit });

// A tmux that keeps sessions in memory. `script(name, polls, session)` runs
// each time a session's id is read (what the runner does once a poll), so a
// test can write the result file, change the pane or end the session after
// so many polls.
export function fakeTmux(script = () => {}, { list = null } = {}) {
  const sessions = new Map();
  const calls = [];
  const killedNames = [];
  let next = 0;
  // A target by exact name (=name, =name:) or by tmux's id ($N).
  const nameOf = (t) => (t.startsWith("$") ? [...sessions].find(([, s]) => s.sid === t)?.[0] : t.replace(/^=/, "").replace(/:$/, ""));
  const runner = (cmd, args) => {
    const a = args.slice(2);
    calls.push(a);
    const target = nameOf(a[a.indexOf("-t") + 1] ?? "");
    if (a[0] === "new-session") {
      const name = a[a.indexOf("-s") + 1];
      if (sessions.has(name)) return { code: 1, stdout: "", stderr: `duplicate session: ${name}` };
      const env = Object.fromEntries(a.filter((x, i) => a[i - 1] === "-e").map((e) => [e.slice(0, e.indexOf("=")), e.slice(e.indexOf("=") + 1)]));
      sessions.set(name, { sid: `$${next++}`, polls: 0, pane: "", argv: a.slice(a.indexOf("--") + 1), cwd: a[a.indexOf("-c") + 1], env });
      return { code: 0, stdout: "", stderr: "" };
    }
    if (a[0] === "has-session") return { code: sessions.has(target) ? 0 : 1, stdout: "", stderr: "" };
    // As tmux does: nothing printed, and success, for a name it doesn't have.
    if (a[0] === "display-message") return { code: 0, stdout: `${sessions.get(target)?.sid ?? ""}\n`, stderr: "" };
    if (a[0] === "show-environment") {
      const s = sessions.get(target);
      if (!s) return { code: 1, stdout: "", stderr: "no such session" };
      s.polls++;
      script(target, s.polls, s, sessions);
      const v = sessions.get(target)?.env?.[a.at(-1)];
      return v === undefined ? { code: 1, stdout: "", stderr: "unknown variable" } : { code: 0, stdout: `${a.at(-1)}=${v}\n`, stderr: "" };
    }
    if (a[0] === "capture-pane") return sessions.has(target) ? { code: 0, stdout: sessions.get(target).pane, stderr: "" } : { code: 1, stdout: "", stderr: "" };
    if (a[0] === "kill-session") {
      if (target) killedNames.push(target);
      sessions.delete(target);
      return { code: 0, stdout: "", stderr: "" };
    }
    if (a[0] === "ls") return { code: 0, stdout: (list ?? [...sessions.keys()]).join("\n"), stderr: "" };
    return { code: 1, stdout: "", stderr: "unknown" };
  };
  // A session already there, started with `id` (a run's sessionId, or another's).
  const add = (name, id) => sessions.set(name, { sid: `$${next++}`, polls: 0, pane: "", env: { [ID_VAR]: id } });
  return { runner, sessions, calls, add, started: () => calls.filter((c) => c[0] === "new-session").length, killed: () => [...killedNames], kills: () => calls.filter((c) => c[0] === "kill-session").map((c) => c[c.indexOf("-t") + 1]) };
}

// A gh that answers what the runner asks: the pull request's head, who is
// signed in, its reviews, and a POST of a new one.
// `got` and `gotComments`: one review read by its number, and its comments
// (the author's feedback).
export function fakeGh({ head = COMMIT, reviews = [], headFails = false, got = null, gotComments = [] } = {}) {
  const posts = [];
  // What the pull request's head is: a list is one answer after another.
  const heads = [head].flat();
  const runner = async (cmd, args, input) => {
    if (args[0] === "api" && /\/reviews\/\d+\/comments$/.test(args[1])) return { code: 0, stdout: JSON.stringify([gotComments]), stderr: "" };
    if (args[0] === "api" && /\/reviews\/\d+$/.test(args[1])) return got ? { code: 0, stdout: JSON.stringify(got), stderr: "" } : { code: 1, stdout: "", stderr: "HTTP 404: Not Found" };
    if (args[0] === "pr" && args[1] === "view") return headFails ? { code: 1, stdout: "", stderr: "HTTP 502" } : { code: 0, stdout: JSON.stringify({ headRefOid: heads.length > 1 ? heads.shift() : heads[0], headRefName: "b", baseRefName: "main" }), stderr: "" };
    if (args[0] === "api" && args[1] === "user") return { code: 0, stdout: `${LOGIN}\n`, stderr: "" };
    if (args[0] === "api" && args.includes("--input")) {
      posts.push(JSON.parse(input));
      return { code: 0, stdout: JSON.stringify(posted(/pulls\/(\d+)/.exec(args[1])[1])), stderr: "" };
    }
    if (args[0] === "api" && /\/reviews$/.test(args[1])) return { code: 0, stdout: JSON.stringify([reviews]), stderr: "" };
    return { code: 1, stdout: "", stderr: "unexpected" };
  };
  return { runner, posts };
}

export const fakeCheckout = () => async () => ({ dir: tmp("coffeehouse-runs-copy-"), from: "f".repeat(40), files: "" });

export const deps = (tmux, gh, extra = {}) => ({ claude: "claude", tmux: tmux.runner, gh: gh.runner, checkout: fakeCheckout(), configDir: tmp("coffeehouse-runs-config-"), claudeConfig: path.join(tmp("coffeehouse-runs-claude-"), ".claude.json"), pollMs: 10, ...extra });
export const writeResult = (run, text = review(run.commit)) => {
  fs.mkdirSync(path.dirname(run.resultFile), { recursive: true });
  fs.writeFileSync(run.resultFile, text);
};

// The same gh as a program on the PATH, for a server the test starts as an
// agent would: what it was asked is kept in its folder (calls()), and a
// review it was given to post is then on the pull request.
export function fakeGhBin({ head = COMMIT, got = null, gotComments = [] } = {}) {
  const bin = tmp("coffeehouse-gh-bin-");
  const state = path.join(bin, "state.json");
  fs.writeFileSync(state, JSON.stringify({ head, got, gotComments, reviews: [], calls: [] }));
  const script = `#!${process.execPath}
const fs = require("fs");
const file = ${JSON.stringify(state)};
const s = JSON.parse(fs.readFileSync(file, "utf8"));
const args = process.argv.slice(2);
const input = args.includes("--input") ? fs.readFileSync(0, "utf8") : "";
s.calls.push(args);
const out = (x) => { fs.writeFileSync(file, JSON.stringify(s)); process.stdout.write(typeof x === "string" ? x : JSON.stringify(x)); process.exit(0); };
const path = args[1] || "";
if (args[0] === "pr" && args[1] === "view") out({ headRefOid: s.head, headRefName: "b", baseRefName: "main" });
if (args[0] === "api" && path === "user") out("${LOGIN}\\n");
if (args[0] === "api" && /\\/reviews\\/\\d+\\/comments$/.test(path)) out([s.gotComments]);
if (args[0] === "api" && /\\/reviews\\/\\d+$/.test(path)) { if (s.got) out(s.got); fs.writeFileSync(file, JSON.stringify(s)); process.stderr.write("HTTP 404"); process.exit(1); }
if (args[0] === "api" && /\\/reviews$/.test(path) && args.includes("--input")) {
  const sent = JSON.parse(input);
  const n = /pulls\\/(\\d+)/.exec(path)[1];
  const made = { id: 100 + s.reviews.length, state: "COMMENTED", user: { login: "${LOGIN}" }, commit_id: sent.commit_id, body: sent.body, html_url: "https://github.com/acme/app/pull/" + n + "#pullrequestreview-" + (100 + s.reviews.length) };
  s.reviews.push(made);
  out(made);
}
if (args[0] === "api" && /\\/reviews$/.test(path)) out([s.reviews]);
fs.writeFileSync(file, JSON.stringify(s));
process.stderr.write("unexpected");
process.exit(1);
`;
  fs.writeFileSync(path.join(bin, "gh"), script, { mode: 0o755 });
  const read = () => JSON.parse(fs.readFileSync(state, "utf8"));
  return { bin, calls: () => read().calls, posts: () => read().reviews };
}
