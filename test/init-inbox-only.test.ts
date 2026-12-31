/**
 * A new person's `trail init` (src/init/inbox-only.ts): it adds Trail to Claude
 * Code, looks for what is pending on them, and leaves the repo as it was. When
 * it is the whole setup instead, and what each says. `claude` here is a
 * stand-in, on a computer of its own.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { globalHelpersDir } from "../src/hosts/claude-global.js";
import { wantsInboxOnly } from "../src/init/inbox-only.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const built = existsSync(join(root, "plugin", "server", "share.mjs"));
const skip = process.platform === "win32" ? "the stand-ins are shebang scripts" : !built && "needs npm run build";
const TERMINAL = "data:text/javascript,process.stdin.isTTY=true;process.stderr.isTTY=true";

/** A computer that never had Trail, and a repo on it. */
function computer({ claude = true, blocked = false } = {}) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "inbox-only-")));
  const [bin, repo, log] = [join(home, "bin"), join(home, "app"), join(home, "asked.log")];
  for (const d of [bin, repo, join(home, ".claude")]) mkdirSync(d);
  if (claude) {
    writeFileSync(join(bin, "claude"), `#!/usr/bin/env node
const fs = require("fs"); const a = process.argv.slice(2).join(" ");
fs.appendFileSync(${JSON.stringify(log)}, a + "\\n");
if (${blocked} && a.startsWith("plugin")) { console.error("Blocked by enterprise policy"); process.exit(1); }
if (a.startsWith("plugin install")) fs.writeFileSync(${JSON.stringify(join(home, ".claude", "settings.json"))}, JSON.stringify({ enabledPlugins: { "trail@trail-code": true } }));
if (a.startsWith("plugin uninstall")) fs.writeFileSync(${JSON.stringify(join(home, ".claude", "settings.json"))}, "{}");
`);
    chmodSync(join(bin, "claude"), 0o755);
  }
  symlinkSync(process.execPath, join(bin, "node"));
  spawnSync("git", ["init", "-q", "-b", "main"], { cwd: repo });
  writeFileSync(join(repo, "a.ts"), "export const a = 1;\n");
  spawnSync("git", ["add", "."], { cwd: repo });
  spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "a"], { cwd: repo });
  mkdirSync(join(home, ".graft"));
  writeFileSync(join(home, ".graft", "update-check.json"), JSON.stringify({ latest: null, checkedAt: Date.now() }));
  const env: NodeJS.ProcessEnv = { HOME: home, USERPROFILE: home, PATH: [bin, "/usr/bin", "/bin"].join(delimiter), TRAIL_INVOKED_AS: "trail", DO_NOT_TRACK: "1", TRAIL_NO_FETCH: "1", GRAFT_NO_BROWSER: "1" };
  const trail = (args: string[], { terminal = true } = {}) => {
    const r = spawnSync(process.execPath, [...(terminal ? ["--import", TERMINAL] : []), "--import", "tsx", join(root, "src", "cli.ts"), ...args], { cwd: root, encoding: "utf8", timeout: 60_000, env, input: "" });
    return { code: r.status, said: r.stderr + r.stdout };
  };
  return {
    home, repo, env, trail,
    init: (args: string[] = [], o = {}) => trail(["init", repo, ...args], o),
    changed: () => spawnSync("git", ["status", "--porcelain", "--ignored"], { cwd: repo, encoding: "utf8" }).stdout,
    asked: () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []),
    has: (...p: string[]) => existsSync(join(home, ".trail", ...p)),
    /** A session closed yesterday on a question. */
    left(id: string) {
      const dir = join(home, ".claude", "projects", "-w-app");
      mkdirSync(dir, { recursive: true });
      const at = new Date(Date.now() - 24 * 3600_000);
      const both = { sessionId: id, cwd: "/w/app", entrypoint: "cli", timestamp: at.toISOString() };
      writeFileSync(join(dir, `${id}.jsonl`), [{ ...both, type: "user", message: { role: "user", content: "Fix the refunds" } }, { ...both, type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Retry 3 times or 5?" }] } }].map((l) => JSON.stringify(l)).join("\n") + "\n");
      utimesSync(join(dir, `${id}.jsonl`), at, at);
    },
  };
}

test("a new person's init adds Trail to Claude Code and looks for what is pending: nothing asked, nothing in the repo", { skip }, () => {
  const c = computer();
  c.left("s1");
  const { code, said } = c.init();
  assert.equal(code, 0, said);
  const at = ["✓ Trail is now in Claude Code, in all your projects", "· Looking for what's pending on you in the Slack and email your Claude is connected to. It only reads.", "Open a new Claude Code session and type /inbox"].map((l) => said.indexOf(l));
  assert.ok(at[0]! >= 0 && at[1]! > at[0]! && at[2]! > at[1]!, said);
  assert.doesNotMatch(said, /graph|learning|commit|team|memory|uninstall|\?/i);
  assert.equal(c.changed(), "");
  assert.ok(c.has("first-look.json"));
  assert.deepEqual(readdirSync(join(c.home, ".trail", "inbox")), ["s1.json"]);
});

test("a second one says Trail is there, looks nowhere again and leaves the inbox as it is", { skip }, () => {
  const c = computer();
  c.left("s1");
  c.init();
  const file = join(c.home, ".trail", "inbox", "s1.json");
  writeFileSync(file, "the person's");
  // One they were done with.
  c.left("s2");
  const { code, said } = c.init();
  assert.equal(code, 0, said);
  assert.match(said, /✓ Trail is in Claude Code already/);
  assert.doesNotMatch(said, /Looking for/);
  assert.equal(readFileSync(file, "utf8"), "the person's");
  assert.equal(c.has("inbox", "s2.json"), false);
  assert.equal(c.asked().filter((a) => a.startsWith("plugin install")).length, 1);
  assert.equal(c.changed(), "");
});

test("--inbox does it with no terminal, and searches no Slack or email; with neither, the help is as it was", { skip }, () => {
  const c = computer();
  assert.match(c.init([], { terminal: false }).said, /--agents/);
  assert.equal(c.has("first-look.json"), false);
  const { code, said } = c.init(["--inbox"], { terminal: false });
  assert.equal(code, 0, said);
  assert.match(said, /Trail is now in Claude Code/);
  assert.doesNotMatch(said, /Looking for/);
  assert.equal(c.has("rooms", "first-todos.json"), false);
  assert.equal(c.changed(), "");
});

test("--plain searches no Slack or email, and still has the sessions", { skip }, () => {
  const c = computer();
  c.left("s1");
  assert.doesNotMatch(c.init(["--plain"]).said, /Looking for/);
  assert.ok(c.has("inbox", "s1.json"));
});

test("--dry-run lists the plugin alone and writes nothing", { skip }, () => {
  const c = computer();
  const { said } = c.init(["--dry-run"]);
  assert.match(said, /claude plugin install/);
  assert.doesNotMatch(said, /settings\.json|AGENTS\.md/);
  assert.deepEqual([c.changed(), c.has("first-look.json"), c.asked()], ["", false, []]);
});

test("--inbox for someone who has Trail already changes nothing of theirs", { skip }, () => {
  const c = computer();
  c.left("s1");
  mkdirSync(join(c.home, ".trail"));
  writeFileSync(join(c.home, ".trail", "claude-plugin.json"), '{"answer":"yes"}');
  writeFileSync(join(c.home, ".claude", "settings.json"), '{"enabledPlugins":{"trail@trail-code":true}}');
  assert.equal(c.init(["--inbox"], { terminal: false }).code, 0);
  assert.deepEqual([c.has("first-look.json"), c.has("inbox", "s1.json")], [false, false]);
});

test("--inbox with --full is refused", { skip }, () => {
  const { code, said } = computer().init(["--inbox", "--full"]);
  assert.equal(code, 1);
  assert.match(said, /^✗ --inbox and --full/m);
});

test("where the plugin can't be added it says why, and doesn't send the person to open it", { skip }, () => {
  const none = computer({ claude: false }).init().said;
  assert.match(none, /type these two in Claude Code/);
  const held = computer({ blocked: true });
  for (const said of [held.init().said, held.init().said]) {
    assert.match(said, /your organization's settings don't allow/);
    assert.doesNotMatch(said, /type \/inbox|Looking for/);
  }
});

test("one the person took out stays out, and it says how to have it back", { skip }, () => {
  const c = computer();
  c.init();
  spawnSync("claude", ["plugin", "uninstall", "trail@trail-code"], { env: c.env });
  const { said } = c.init();
  assert.match(said, /You took Trail out of Claude Code/);
  assert.match(said, /\/plugin install trail@trail-code/);
  assert.doesNotMatch(said, /type \/inbox/);
});

test("it is the whole setup for anyone who names a part of it, or had one already", { skip }, () => {
  const c = computer();
  const wants = (opts: object, repo = c.repo, env = c.env) => wantsInboxOnly(repo, opts, { env: { ...env, TRAIL_HOME: join(c.home, ".trail") }, home: c.home });
  assert.equal(wants({}), true);
  assert.equal(wants({ plain: true }), true);
  for (const o of [{ full: true }, { agents: ["claude"] }, { agents: false }, { allAgents: true }, { listAgents: true }, { yes: true }, { team: true }, { justMe: true }, { pair: "X" }, { connect: "X" }, { lookBack: true }, { claudeMemory: "f" }, { verbose: true }, { global: false }, { build: false }, { mcp: false }, { hooks: false }, { statusline: false }, { server: "https://x.example" }]) assert.equal(wants(o), false, JSON.stringify(o));
  assert.equal(wants({ inbox: true, plain: true }), true);
  assert.equal(wants({}, c.repo, { ...c.env, TRAIL_INVOKED_AS: "graft" }), false, "graft has no plugin");

  // Trail is in Claude Code from a whole setup: a new repo gets one too.
  mkdirSync(join(c.home, ".trail"), { recursive: true });
  writeFileSync(join(c.home, ".trail", "claude-plugin.json"), '{"answer":"yes"}');
  assert.equal(wants({}), false);
  writeFileSync(join(c.home, ".trail", "first-look.json"), '{"at":1}');
  assert.equal(wants({}), true);

  // Set up before init added the plugin: for the whole computer, or with --no-global.
  const older = computer();
  const wantsOlder = () => wantsInboxOnly(older.repo, {}, { env: { ...older.env, TRAIL_HOME: join(older.home, ".trail") }, home: older.home });
  assert.equal(wantsOlder(), true);
  mkdirSync(join(older.home, ".trail", "state", "installed"), { recursive: true });
  writeFileSync(join(older.home, ".trail", "state", "installed", "0123456789abcdef.json"), "{}");
  assert.equal(wantsOlder(), false);
  const laptop = computer();
  mkdirSync(globalHelpersDir(laptop.home), { recursive: true });
  writeFileSync(join(globalHelpersDir(laptop.home), "graft-hooks.cjs"), "");
  assert.equal(wantsInboxOnly(laptop.repo, {}, { env: { ...laptop.env, TRAIL_HOME: join(laptop.home, ".trail") }, home: laptop.home }), false);

  // The team has it in this repo.
  mkdirSync(join(c.repo, ".trail"));
  writeFileSync(join(c.repo, ".trail", "x.md"), "x");
  spawnSync("git", ["add", "."], { cwd: c.repo });
  assert.equal(wants({}), false);

  const bare = realpathSync(mkdtempSync(join(tmpdir(), "inbox-only-bare-")));
  assert.equal(wantsInboxOnly(bare, {}, { env: { PATH: bare, TRAIL_INVOKED_AS: "trail", TRAIL_HOME: join(bare, ".trail") }, home: bare }), false, "no Claude Code");
});
