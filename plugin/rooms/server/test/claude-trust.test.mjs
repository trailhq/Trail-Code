// Claude Code's record of trusted folders (src/claude-trust.mjs), and a
// review copy trusted like the checkout its request came to.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { checkoutTrusted, claudeConfigFile, recordTrust } from "../src/claude-trust.mjs";
import { runReview } from "../src/review-runner.mjs";
import { sessionHome } from "../src/review-runs.mjs";
import { deps, fakeGh, fakeTmux, request, setup, takeReview, tmp, writeResult } from "./review-fakes.mjs";

const config = (projects, extra = { numStartups: 3 }) => {
  const file = path.join(tmp("coffeehouse-trust-"), ".claude.json");
  fs.writeFileSync(file, JSON.stringify({ ...extra, projects }, null, 2), { mode: 0o600 });
  return file;
};
const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const repo = () => {
  const dir = tmp("coffeehouse-trust-repo-");
  execFileSync("git", ["init", "-q", dir]);
  execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "x"]);
  return dir;
};

test("the config file is where Claude Code keeps it", () => {
  assert.equal(claudeConfigFile({}, "/home/sam"), "/home/sam/.claude.json");
  assert.equal(claudeConfigFile({ CLAUDE_CONFIG_DIR: "/cfg" }, "/home/sam"), "/cfg/.claude.json");
});

test("a checkout is trusted when it or a folder above it is, short of home", () => {
  const dir = repo();
  const home = path.dirname(path.dirname(dir));
  assert.equal(checkoutTrusted(dir, { file: config({ [dir]: { hasTrustDialogAccepted: true } }), home }), true);
  assert.equal(checkoutTrusted(path.join(dir), { file: config({ [path.dirname(dir)]: { hasTrustDialogAccepted: true } }), home }), true, "a folder above");
  assert.equal(checkoutTrusted(dir, { file: config({ [home]: { hasTrustDialogAccepted: true } }), home }), false, "home's answer is never recorded");
  assert.equal(checkoutTrusted(dir, { file: config({ [dir]: { hasTrustDialogAccepted: false } }), home }), false);
  assert.equal(checkoutTrusted(dir, { file: config({}), home }), false);
  assert.equal(checkoutTrusted(dir, { file: path.join(tmp("coffeehouse-trust-none-"), ".claude.json"), home }), false, "no config file");
  assert.equal(checkoutTrusted(tmp("coffeehouse-trust-plain-"), { file: config({}), home: "/" }), false, "not a checkout");
});

test("a linked worktree is trusted when its repository's main folder is", () => {
  const main = repo();
  const linked = path.join(tmp("coffeehouse-trust-wt-"), "wt");
  execFileSync("git", ["-C", main, "worktree", "add", "-q", "--detach", linked]);
  const file = config({ [main]: { hasTrustDialogAccepted: true } });
  assert.equal(checkoutTrusted(fs.realpathSync(linked), { file, home: "/nowhere" }), true);
});

test("recording trust keeps the rest of the file and its mode", () => {
  const copy = tmp("coffeehouse-trust-copy-");
  const file = config({ "/other": { hasTrustDialogAccepted: true, allowedTools: ["x"] }, [copy]: { lastCost: 2 } });
  assert.equal(recordTrust(copy, { file }), true);
  const after = read(file);
  assert.equal(after.numStartups, 3);
  assert.deepEqual(after.projects["/other"], { hasTrustDialogAccepted: true, allowedTools: ["x"] });
  assert.deepEqual(after.projects[copy], { lastCost: 2, hasTrustDialogAccepted: true });
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), [".claude.json"], "nothing left beside it");
  assert.equal(recordTrust(copy, { file }), true, "again: already there");
});

test("nothing is recorded in a config file that is missing or isn't Claude Code's", () => {
  const copy = tmp("coffeehouse-trust-copy-");
  const missing = path.join(tmp("coffeehouse-trust-none-"), ".claude.json");
  assert.equal(recordTrust(copy, { file: missing }), false);
  assert.equal(fs.existsSync(missing), false, "not made");
  const broken = path.join(tmp("coffeehouse-trust-bad-"), ".claude.json");
  fs.writeFileSync(broken, "{ not json");
  assert.equal(recordTrust(copy, { file: broken }), false);
  assert.equal(fs.readFileSync(broken, "utf8"), "{ not json", "left as it was");
});

// The runner: the copy's folder is trusted when the checkout the request came
// to is, and left to Claude Code's question otherwise.
async function launchWith(projectsFor) {
  const { home, folder, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  const file = config(projectsFor(fs.realpathSync(folder)));
  const copy = tmp("coffeehouse-runs-copy-");
  const tmux = fakeTmux((name, polls) => polls === 1 && writeResult(run));
  await runReview(home, run.key, deps(tmux, fakeGh(), { claudeConfig: file, checkout: async () => ({ dir: copy, from: "f".repeat(40), files: "" }) }));
  const { projects } = read(file);
  return { copy: projects[copy], results: projects[fs.realpathSync(sessionHome(home, run))] };
}

test("a review copy is trusted when the person's own checkout is", async () => {
  assert.deepEqual((await launchWith((own) => ({ [own]: { hasTrustDialogAccepted: true } }))).copy, { hasTrustDialogAccepted: true });
});

test("a review copy of a checkout nobody trusted is left to Claude Code's question", async () => {
  assert.equal((await launchWith(() => ({}))).copy, undefined);
  assert.equal((await launchWith((own) => ({ [own]: { hasTrustDialogAccepted: false } }))).copy, undefined);
});

// Coffeehouse makes it, empty, so it holds nothing of the pull request's,
// whoever's the repository is.
test("the folder a review is written in is always trusted", async () => {
  assert.deepEqual((await launchWith((own) => ({ [own]: { hasTrustDialogAccepted: true } }))).results, { hasTrustDialogAccepted: true });
  assert.deepEqual((await launchWith(() => ({}))).results, { hasTrustDialogAccepted: true });
});

test("a trusted checkout of another repository doesn't make a copy trusted", async () => {
  const { home, folder, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  // Taken as a checkout of acme/app; by the time it starts, it is another's.
  fs.writeFileSync(path.join(folder, ".git", "config"), `[core]\n\trepositoryformatversion = 0\n[remote "origin"]\n\turl = https://github.com/someone/else.git\n`);
  const file = config({ [fs.realpathSync(folder)]: { hasTrustDialogAccepted: true } });
  const copy = tmp("coffeehouse-runs-copy-");
  const tmux = fakeTmux((name, polls) => polls === 1 && writeResult(run));
  await runReview(home, run.key, deps(tmux, fakeGh(), { claudeConfig: file, checkout: async () => ({ dir: copy, from: "f".repeat(40), files: "" }) }));
  assert.equal(read(file).projects[copy], undefined);
});
