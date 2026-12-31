/**
 * A plain `trail init` at a terminal where Claude Code is found: nothing to
 * pick. It sets Claude Code up, names the other agents on the computer with
 * the command that adds them, says what usage stats are collected, and takes
 * out nothing an earlier init set up.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { claudeFound } from "../src/init/no-questions.js";
import { CI_ENV_VARS } from "../src/telemetry/gate.js";
import { readStamp, stampPath, wiringOpts } from "../src/upkeep.js";
import { tmpRepo } from "./helpers.js";

/** Variables an agent sets: the run under test must not inherit the runner's. */
const AGENT_VARS = /^(CLAUDECODE|CLAUDE_CODE_.*|CODEX_.*|OPENCODE.*|GEMINI_CLI|CURSOR_.*|ANTIGRAVITY_AGENT|COPILOT_.*|AI_AGENT|AGENT|TERM_PROGRAM)$/;
/** The runner's PATH, without any folder that has Claude Code in it. */
const NO_CLAUDE = (process.env.PATH ?? "").split(delimiter).filter((d) => !["claude", "claude.cmd", "claude.exe"].some((n) => existsSync(join(d, n)))).join(delimiter);
/** Makes the run believe it is at a terminal. */
const TERMINAL = "data:text/javascript,process.stdin.isTTY=true;process.stderr.isTTY=true";

function init(repo: string, home: string, args: string[] = [], extra: Record<string, string | undefined> = {}, input = "") {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) if (!AGENT_VARS.test(k)) env[k] = v;
  Object.assign(env, { PATH: NO_CLAUDE, HOME: home, USERPROFILE: home, TRAIL_INVOKED_AS: "trail", CI: "1", DO_NOT_TRACK: "1", GRAFT_MCP_NPX: "1", TRAIL_NO_LOOK_BACK: "1", TRAIL_NO_FETCH: "1" }, extra);
  for (const [k, v] of Object.entries(extra)) if (v === undefined) delete env[k];
  const r = spawnSync(process.execPath, ["--import", TERMINAL, "--import", "tsx", "src/cli.ts", "init", repo, "--no-build", "--team", ...args], { encoding: "utf8", timeout: 120_000, env, input });
  assert.equal(r.status, 0, r.stderr);
  return r.stderr;
}

/** A home with these agents' folders in it, and a git repo. */
function laptop(...dirs: string[]): { home: string; repo: string } {
  const home = tmpRepo("no-questions-home");
  for (const d of dirs) mkdirSync(join(home, d), { recursive: true });
  const repo = tmpRepo("no-questions");
  spawnSync("git", ["init", "-q", "-b", "main"], { cwd: repo });
  return { home, repo };
}
const WINDSURF = join(".codeium", "windsurf");
const PICKER = /pick the agents your team uses/;

test("with Claude Code here nothing is asked: it is set up, and the others are named with the command that adds them", () => {
  const { home, repo } = laptop(".claude", WINDSURF);
  const said = init(repo, home);
  assert.doesNotMatch(said, PICKER);
  assert.ok(existsSync(join(repo, ".claude", "settings.json")), said);
  assert.ok(!existsSync(join(repo, ".windsurf")), "Windsurf being on the laptop isn't a yes to it");
  assert.match(said, /^· Windsurf is on this computer too\. To add it: trail init --agents claude windsurf$/m);
  assert.deepEqual(readStamp(repo)?.hosts, ["claude"]);

  // The command it names does that, and the next plain init keeps both.
  init(repo, home, ["--agents", "claude", "windsurf"]);
  const rule = join(repo, ".windsurf", "rules", "trail.md");
  assert.ok(existsSync(rule));
  const again = init(repo, home);
  assert.ok(existsSync(rule), again);
  assert.doesNotMatch(again, /removed|on this computer too/);
  assert.deepEqual(readStamp(repo)?.hosts, ["claude", "windsurf"]);
});

test("a second init takes out nothing: not this repo's agents, a teammate's committed files, or another repo's files in the home folder", () => {
  const { home, repo } = laptop(".claude", ".codex", ".cursor");
  // A teammate's: on disk, and in no record of this clone's.
  init(repo, home, ["--agents", "cursor"]);
  rmSync(stampPath(repo));
  const other = tmpRepo("no-questions-other");
  spawnSync("git", ["init", "-q", "-b", "main"], { cwd: other });
  init(other, home, ["--agents", "claude", "codex"]);
  const codex = join(home, ".codex", "hooks.json");
  const was = readFileSync(codex, "utf8");
  const fresh = tmpRepo("no-questions-fresh");
  spawnSync("git", ["init", "-q", "-b", "main"], { cwd: fresh });
  for (const r of [repo, fresh]) assert.doesNotMatch(init(r, home), /removed/);
  assert.equal(readFileSync(codex, "utf8"), was, "Codex still works in the other repo");
  assert.ok(existsSync(join(repo, ".cursor", "rules", "trail.mdc")));
});

test("the command that adds an agent also names what is set up, since --agents takes out the rest", () => {
  const { home, repo } = laptop(".claude", ".codex", ".cursor", WINDSURF);
  init(repo, home, ["--agents", "claude", "codex"]);
  assert.match(init(repo, home), /^· Cursor and Windsurf are on this computer too\. To add them: trail init --agents claude codex cursor windsurf$/m);
});

test("an init that kept to the agents installed here still does", () => {
  const { home, repo } = laptop(".claude");
  init(repo, home, ["--agents", "auto"]);
  init(repo, home);
  assert.ok(existsSync(join(repo, "AGENTS.md")));
  assert.ok(!existsSync(join(home, ".codex")), "no settings for an agent that isn't here");
  assert.deepEqual(wiringOpts(readStamp(repo)).laptop, ["claude"]);
});

test("with no picker the usage stats are still said, with how to turn them off, on every init and once in each", () => {
  const { home, repo } = laptop(".claude");
  // On, with nowhere to send to: a published build's key and a dead address.
  const on: Record<string, string | undefined> = { GRAFT_POSTHOG_KEY: "phc_test", GRAFT_POSTHOG_HOST: "http://127.0.0.1:9", DO_NOT_TRACK: undefined };
  for (const v of CI_ENV_VARS) on[v] = undefined;
  // Looked up a moment ago, so no run asks npm for the latest version.
  mkdirSync(join(home, ".graft"));
  writeFileSync(join(home, ".graft", "update-check.json"), JSON.stringify({ latest: null, checkedAt: Date.now() }));
  // `--no-global` keeps `claude plugin` out of a run that isn't in CI.
  const times = (out: string) => out.split("collects anonymous usage stats (no code, no file paths, no queries)").length - 1;
  for (const run of ["first", "second"]) {
    const said = init(repo, home, ["--no-global"], on);
    assert.equal(times(said), 1, `${run}\n${said}`);
    assert.match(said, /Turn it off with `trail telemetry disable`/);
  }
  assert.equal(times(init(repo, home, ["--no-global"], { ...on, DO_NOT_TRACK: "1" })), 0, "nothing is collected, so there is nothing to say");
});

test("--dry-run lists what plain init would write, and --yes with it every agent found", () => {
  const { home, repo } = laptop(".claude", ".cursor");
  const plain = init(repo, home, ["--dry-run"]);
  assert.match(plain, /\.claude/);
  assert.doesNotMatch(plain, /\.cursor/);
  assert.match(plain, /Cursor is on this computer too/);
  assert.match(init(repo, home, ["--dry-run", "--yes"]), /\.cursor/);
  assert.ok(!existsSync(join(repo, ".claude")));
});

test("where Claude Code isn't found it still asks", () => {
  const { home, repo } = laptop(".cursor");
  const said = init(repo, home, [], {}, "\x1b");
  assert.match(said, PICKER);
  assert.match(said, /cancelled, nothing written/);
  assert.ok(!existsSync(join(repo, ".claude")));
});

test("Claude Code is found by its folder, its command, or by running init", () => {
  const { home } = laptop();
  const env = { PATH: join(home, "bin") };
  assert.equal(claudeFound(home, env), false);
  assert.equal(claudeFound(home, { ...env, CLAUDECODE: "1" }), true);
  assert.equal(claudeFound(laptop(".claude").home, env), true);
});
