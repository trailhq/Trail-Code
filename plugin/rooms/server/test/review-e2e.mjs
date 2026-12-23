// End-to-end check of a review against a running relay (npm run dev in
// relay/): an author and a reviewer, each with the bundled server in a clone
// of the same repository. The author asks for a review; the reviewer's
// session takes it, its runner checks the commit out and starts the review's
// tmux session, which writes its review; Coffeehouse posts it on the pull
// request as a comment, tells the room in one line, and the author's agent
// reads the review back with feedback. Nothing leaves this machine: the
// repository's remote is a folder, tmux and gh are stand-ins on the PATH,
// and the review session is the stand-in tmux writing the result file.
//
// Usage: node test/review-e2e.mjs [relayUrl]

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { inviteIn } from "./invite-of.mjs";
import { fakeGhBin } from "./review-fakes.mjs";

// Made-up people, new on every run: kept out of the relay's usage counts.
process.env.COFFEEHOUSE_NO_COUNT = "1";

const relay = process.argv[2] || "http://localhost:8787";
const here = path.dirname(fileURLToPath(import.meta.url));
const serverJs = path.join(here, "../dist/server.mjs");
const hookJs = path.join(here, "../../hooks/check-inbox.mjs");
delete process.env.CLAUDE_PLUGIN_DATA;
const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
const git = (cwd, ...args) => execFileSync("git", ["-C", cwd, "-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8" }).trim();
const plain = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE_|COFFEEHOUSE_|UNPAIR_|TMUX)/.test(k)));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, fn, ms = 30_000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(200)) {
    const got = await fn();
    if (got) return got;
  }
  throw new Error(`timed out waiting for ${what}`);
}

// The repository: main, and a pull request's branch one commit ahead, on a
// bare origin that stands in for github.com/acme/app.
const origin = tmp("review-e2e-origin-");
git(origin, "init", "-q", "--bare", "-b", "main");
const authorDir = tmp("review-e2e-author-");
execFileSync("git", ["clone", "-q", origin, authorDir], { stdio: "ignore" });
fs.writeFileSync(path.join(authorDir, "app.js"), "export const greet = () => 'hi';\n");
git(authorDir, "add", ".");
git(authorDir, "commit", "-q", "-m", "start");
git(authorDir, "push", "-q", "origin", "HEAD:main");
git(authorDir, "checkout", "-q", "-b", "fix/greeting");
fs.writeFileSync(path.join(authorDir, "app.js"), "export const greet = (name) => `hi ${name}`;\n");
git(authorDir, "commit", "-q", "-am", "greet by name");
git(authorDir, "push", "-q", "origin", "fix/greeting");
const commit = git(authorDir, "rev-parse", "HEAD");
const reviewerDir = tmp("review-e2e-reviewer-");
execFileSync("git", ["clone", "-q", origin, reviewerDir], { stdio: "ignore" });
// The reviewer's clone as on a real machine: its remote is GitHub, which git
// reaches (with this HOME only) at the bare origin.
git(reviewerDir, "remote", "set-url", "origin", "https://github.com/acme/app.git");
const userHome = tmp("review-e2e-user-");
fs.writeFileSync(path.join(userHome, ".gitconfig"), `[url "${origin}"]\n\tinsteadOf = https://github.com/acme/app.git\n`);

const homes = { author: tmp("review-e2e-home-a-"), reviewer: tmp("review-e2e-home-r-") };
// The reviewer answers whoever asks without them: their review is posted with
// nobody there to say yes.
fs.writeFileSync(path.join(homes.reviewer, "settings.json"), JSON.stringify({ mode: "auto", modeAt: 1, autoAnswer: true }));

// gh for each side: the reviewer's posts the review, the author's reads it.
const reviewerGh = fakeGhBin({ head: commit });
const authorGh = fakeGhBin({ head: commit });

// tmux: a stand-in that keeps its sessions in a file. Starting a review's
// session is the review: it writes the result file the run names, as the
// reviewer's own Claude Code would once its skill is done.
const tmuxBin = tmp("review-e2e-tmux-");
fs.writeFileSync(
  path.join(tmuxBin, "tmux"),
  `#!${process.execPath}
const fs = require("fs");
const path = require("path");
const file = ${JSON.stringify(path.join(tmuxBin, "sessions.json"))};
const log = ${JSON.stringify(path.join(tmuxBin, "tmux.log"))};
const args = process.argv.slice(2);
fs.appendFileSync(log, args.join(" ") + "\\n");
if (args.includes("-V")) { console.log("tmux 3.4"); process.exit(0); }
const a = args[0] === "-L" ? args.slice(2) : args;
const s = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : { next: 0, sessions: {} };
const save = () => fs.writeFileSync(file, JSON.stringify(s));
const t = a[a.indexOf("-t") + 1] || "";
const name = t.startsWith("$") ? Object.keys(s.sessions).find((n) => s.sessions[n].sid === t) : t.replace(/^=/, "").replace(/:$/, "");
if (a[0] === "new-session") {
  const n = a[a.indexOf("-s") + 1];
  if (s.sessions[n]) { console.error("duplicate session: " + n); process.exit(1); }
  const env = {};
  a.forEach((x, i) => { if (a[i - 1] === "-e") env[x.slice(0, x.indexOf("="))] = x.slice(x.indexOf("=") + 1); });
  s.sessions[n] = { sid: "$" + s.next++, env, cwd: a[a.indexOf("-c") + 1] };
  save();
  const run = JSON.parse(fs.readFileSync(path.join(process.env.COFFEEHOUSE_HOME, "review-runs.json"), "utf8")).find((r) => r.session === n);
  fs.mkdirSync(path.dirname(run.resultFile), { recursive: true });
  fs.writeFileSync(run.resultFile, JSON.stringify({
    skill: "e2e-review",
    verdict: "looks good",
    body: "Greets by name now. One thing: with no name it says 'hi undefined'.",
    comments: [{ path: "app.js", line: 1, body: "Default the name, so greet() still says hi." }],
    commit: run.commit,
  }));
  process.exit(0);
}
if (a[0] === "display-message") { console.log(s.sessions[name] ? s.sessions[name].sid : ""); process.exit(0); }
if (a[0] === "show-environment") {
  const v = s.sessions[name] && s.sessions[name].env[a[a.length - 1]];
  if (v === undefined) { console.error("unknown variable"); process.exit(1); }
  console.log(a[a.length - 1] + "=" + v);
  process.exit(0);
}
if (a[0] === "capture-pane") { if (!s.sessions[name]) process.exit(1); process.exit(0); }
if (a[0] === "kill-session") { delete s.sessions[name]; save(); process.exit(0); }
if (a[0] === "ls") { console.log(Object.keys(s.sessions).join("\\n")); process.exit(Object.keys(s.sessions).length ? 0 : 1); }
console.error("unknown");
process.exit(1);
`,
  { mode: 0o755 },
);

const env = (home, dir, gh) => ({ ...plain, HOME: userHome, PATH: `${gh.bin}:${tmuxBin}:${process.env.PATH}`, COFFEEHOUSE_NO_COUNT: "1", COFFEEHOUSE_HOME: home, COFFEEHOUSE_PROJECT_DIR: dir });

async function session(projectDir, home, gh) {
  const client = new Client({ name: "claude-code", version: "2.1.337" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [serverJs],
      cwd: projectDir,
      env: { ...env(home, projectDir, gh), COFFEEHOUSE_RELAY_URL: relay, COFFEEHOUSE_CLIENT_FEATURES: "commands,wake" },
      stderr: "ignore",
    }),
  );
  return {
    client,
    call: async (name, args = {}) => {
      const res = await client.callTool({ name, arguments: args });
      const out = res.content.map((c) => c.text).join("\n");
      if (res.isError) throw new Error(`${name} failed: ${out}`);
      return out;
    },
  };
}
const hook = (dir, home, gh, ...args) => {
  const { COFFEEHOUSE_PROJECT_DIR: _, ...rest } = env(home, dir, gh);
  return JSON.parse(execFileSync(process.execPath, [hookJs, ...args, "--features=commands,wake"], { env: { ...rest, CLAUDE_PROJECT_DIR: dir } }).toString());
};
const seqOf = (sent) => Number(sent.match(/Sent as #(\d+)/)[1]);

const author = await session(authorDir, homes.author, authorGh);
let reviewer = await session(reviewerDir, homes.reviewer, reviewerGh);
const invite = inviteIn(await author.call("start", { name: "Rushabh" }));
await reviewer.call("join", { invite, name: "Saxena" });
await wait(500);

// 1. Asking.
const pr = "https://github.com/acme/app/pull/12";
const request = seqOf(await author.call("send", { kind: "ask", to: ["Saxena"], body: "Please review PR 12: greet by name.", review: { pr, commit, branch: "fix/greeting", base: "main", kind: "request" } }));
await until("the request to reach the reviewer", () => hook(reviewerDir, homes.reviewer, reviewerGh, "status").reviewsToStart);
console.log("ask ok: the request reached the reviewer, and waits for a session of theirs to start its review");

// 2. Run: the reviewer's open session starts it; the review runs apart.
const started = hook(reviewerDir, homes.reviewer, reviewerGh, "review-start", "e2e-session");
assert.equal(started.started, `github.com/acme/app#12@${commit}`);
const posted = await until("the review to be posted", () => hook(reviewerDir, homes.reviewer, reviewerGh, "status").reviews?.find((r) => r.state === "posted"));
assert.equal(posted.pr, "#12");
assert.match(posted.url, /^https:\/\/github\.com\/acme\/app\/pull\/12#pullrequestreview-\d+$/);
assert.equal(git(reviewerDir, "rev-parse", "--abbrev-ref", "HEAD"), "main", "the reviewer's checkout is untouched");
assert.equal(git(reviewerDir, "status", "--porcelain"), "");
const tmuxLog = fs.readFileSync(path.join(tmuxBin, "tmux.log"), "utf8");
assert.match(tmuxLog, /-L coffeehouse new-session -d -s coffeehouse-review-acme-app-12 /, "one session, on Coffeehouse's own tmux server");
assert.equal(tmuxLog.match(/new-session/g).length, 1);
console.log("run ok: checked out apart from the reviewer's work, reviewed in a tmux session of its own");

// 3. Post: once, as a comment, never an approval.
const onGitHub = reviewerGh.posts();
assert.equal(onGitHub.length, 1);
assert.equal(onGitHub[0].state, "COMMENTED");
assert.equal(onGitHub[0].commit_id, commit);
assert.match(onGitHub[0].body, /Greets by name now/);
const sent = reviewerGh.calls().find((c) => c.includes("--input"));
assert.ok(sent.join(" ").includes("repos/acme/app/pulls/12/reviews"), sent.join(" "));
console.log(`post ok: on the pull request as a comment, ${posted.url}`);

// 4. The room's line: any of the reviewer's servers that connects sends it.
await reviewer.client.close();
reviewer = await session(reviewerDir, homes.reviewer, reviewerGh);
const line = await until("the room's line about the review", async () => {
  const said = await author.call("history", { limit: 10 });
  return said.includes("[review posted:") && said;
});
assert.match(line, new RegExp(`ANSWER from Saxena[^\\n]*to Rushabh[^\\n]*\\n\\[review posted: ${pr} at commit ${commit}[^\\]]*\\]\\nReview of #12 posted on GitHub: ${posted.url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}, and the review says it looks good`));
const lineSeq = Number(line.match(/#(\d+) [^\n]*ANSWER from Saxena/)?.[1] ?? line.match(/#(\d+)[^\n]*\n\[review posted/)?.[1]);
assert.ok(Number.isInteger(lineSeq), "the line has a number");
assert.equal(hook(reviewerDir, homes.reviewer, reviewerGh, "status").reviewAsks, 0, "the request is answered");
console.log(`room ok: one line, #${lineSeq}, answering #${request}`);

// 5. The author's agent reads the review back from GitHub with their gh.
const state = path.join(authorGh.bin, "state.json");
fs.writeFileSync(state, JSON.stringify({ ...JSON.parse(fs.readFileSync(state, "utf8")), got: onGitHub[0], gotComments: [{ path: "app.js", line: 1, body: "Default the name, so greet() still says hi.", user: { login: "sam" } }] }));
const feedback = await author.call("review", { action: "feedback", seq: lineSeq });
assert.match(feedback, /Greets by name now/);
assert.match(feedback, /app\.js/);
assert.match(feedback, /whether to fix it, push back[\s\S]*Change nothing/);
assert.ok(authorGh.calls().some((c) => c.join(" ").includes(`repos/acme/app/pulls/12/reviews/${onGitHub[0].id}`)), "read through the author's own gh");
console.log("feedback ok: the author's agent read the review, to suggest what to do with each point");

await author.client.close();
await reviewer.client.close();
console.log("\nREVIEW E2E PASS");
process.exit(0);
