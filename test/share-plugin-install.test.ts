/**
 * Trail's Claude Code plugin on a person's computer: added by init with no
 * question, once, so one they took out stays out; kept at the CLI's version,
 * and taken out whole. `claude` here is a stand-in that notes what it was
 * asked, and writes what the real one does in its settings.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { addPlugin, compareReleases, currentCopy, installPlugin, keepPluginCurrent, pluginHome, pluginTargets, pluginThere, refreshCopy, removePlugin } from "../src/claude/share-plugin.js";
import { GOOD_CODE, startFakeTrail } from "./fake-trail-server.js";

const source = fileURLToPath(new URL("../plugin", import.meta.url));

/** The plugin as a package of this version holds it, with a stand-in for the bundled server. */
function packaged(version: string, server = `// ${version}`) {
  const dir = join(mkdtempSync(join(tmpdir(), "trail-pkg-")), "plugin");
  cpSync(source, dir, { recursive: true, filter: (f) => !/[\\/](?:server|types)(?:[\\/]|$)/.test(f.slice(source.length)) });
  mkdirSync(join(dir, "server"));
  writeFileSync(join(dir, "server", "share.mjs"), server);
  return { dir, version };
}
/** A computer of its own, with a `claude` or without. `fails`: the command it refuses, until allowed. */
function computer({ claude = true, fails = "", why = "policy says no" } = {}) {
  const root = mkdtempSync(join(tmpdir(), "trail-computer-"));
  const bin = join(root, "bin");
  mkdirSync(bin);
  const log = join(root, "asked.log");
  const allow = join(root, "allowed");
  const settings = join(root, ".claude", "settings.json");
  if (claude) {
    writeFileSync(
      join(bin, "claude.cjs"),
      `const fs = require("fs");
const a = process.argv.slice(2).join(" ");
fs.appendFileSync(${JSON.stringify(log)}, a + "\\n");
if (${JSON.stringify(fails)} && !fs.existsSync(${JSON.stringify(allow)}) && a.includes(${JSON.stringify(fails)})) { console.log("Adding marketplace…"); console.error(${JSON.stringify(why)}); process.exit(1); }
if (a.includes("list")) console.log("[]");
const file = ${JSON.stringify(settings)};
const on = /^plugin (un)?install /.exec(a);
if (on) {
  const s = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  s.enabledPlugins = on[1] ? {} : { "trail@trail-code": true };
  fs.mkdirSync(require("path").dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(s));
}
`,
    );
    writeFileSync(join(bin, "claude"), `#!/bin/sh\nexec "${process.execPath}" "${join(bin, "claude.cjs")}" "$@"\n`);
    chmodSync(join(bin, "claude"), 0o755);
    writeFileSync(join(bin, "claude.cmd"), `@"${process.execPath}" "${join(bin, "claude.cjs")}" %*\r\n`);
  }
  const system = process.platform === "win32" ? [dirname(process.env.ComSpec ?? "C:\\Windows\\System32\\cmd.exe")] : [];
  const env: NodeJS.ProcessEnv = { TRAIL_HOME: join(root, "trail"), HOME: root, PATH: [bin, ...system].join(delimiter), TRAIL_INVOKED_AS: "trail", ...(process.platform === "win32" && { ComSpec: process.env.ComSpec, SystemRoot: process.env.SystemRoot, PATHEXT: process.env.PATHEXT }) };
  return { env, allow: () => writeFileSync(allow, ""), asked: () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((l) => l.replaceAll('"', "")) : []) };
}
/** The person types a `claude` command of their own. */
const types = (env: NodeJS.ProcessEnv, ...args: string[]) => assert.equal(spawnSync("claude", args, { env, shell: process.platform === "win32" }).status, 0);

test("it is copied whole, at the CLI's version, and added to Claude Code with no question", () => {
  const c = computer();
  const did = addPlugin({ env: c.env, from: packaged("0.32.0") });
  assert.equal(did.on, true);
  const home = pluginHome(c.env);
  const { folder } = currentCopy(c.env)!;
  assert.equal(JSON.parse(readFileSync(join(home, folder, ".claude-plugin", "plugin.json"), "utf8")).version, "0.32.0");
  for (const f of ["hooks/register.ts", "scripts/node.sh", "server/share.mjs", "skills/share-session/SKILL.md"]) assert.ok(existsSync(join(home, folder, f)), f);
  assert.deepEqual(c.asked(), [`plugin marketplace add ${home}`, "plugin install trail@trail-code"]);
  assert.equal(did.lines.length, 1);
  // No command to take it out: an agent asked to follow what setup printed runs it.
  assert.deepEqual(did.lines, ["✓ Trail is now in Claude Code, in all your projects"]);
  const { description } = JSON.parse(readFileSync(join(source, ".claude-plugin", "plugin.json"), "utf8"));
  assert.equal(JSON.parse(readFileSync(join(home, ".claude-plugin", "marketplace.json"), "utf8")).plugins[0].description, description);
});

test("there already, it is only brought up to date, and nothing is said", () => {
  const c = computer();
  addPlugin({ env: c.env, from: packaged("0.32.0") });
  const asked = c.asked().length;
  assert.deepEqual(addPlugin({ env: c.env, from: packaged("0.33.0") }), { on: true, lines: [] });
  assert.equal(currentCopy(c.env)!.version, "0.33.0");
  assert.equal(c.asked().length, asked);
});

test("one the person took out in Claude Code stays out", () => {
  const c = computer();
  addPlugin({ env: c.env, from: packaged("0.32.0") });
  types(c.env, "plugin", "uninstall", "trail@trail-code");
  const asked = c.asked().length;
  assert.deepEqual(addPlugin({ env: c.env, from: packaged("0.33.0") }), { on: false, lines: [] });
  assert.deepEqual(pluginTargets(c.env, packaged("0.33.0")), []);
  assert.equal(c.asked().length, asked);
});

test("someone who answered no, when it was asked, isn't given it", () => {
  const c = computer();
  mkdirSync(c.env.TRAIL_HOME!, { recursive: true });
  writeFileSync(join(c.env.TRAIL_HOME!, "claude-plugin.json"), JSON.stringify({ answer: "no" }));
  assert.deepEqual(addPlugin({ env: c.env, from: packaged("0.32.0") }), { on: false, lines: [] });
  assert.deepEqual(pluginTargets(c.env, packaged("0.32.0")), []);
  assert.deepEqual([c.asked(), existsSync(pluginHome(c.env))], [[], false]);
});

test("not in CI, not as graft, and not from a checkout with no build: nothing is added or said", () => {
  const c = computer();
  const from = packaged("0.32.0");
  for (const [env, has] of [[{ ...c.env, CI: "true" }, from], [{ ...c.env, TRAIL_INVOKED_AS: "graft" }, from], [c.env, null]] as const) {
    assert.deepEqual(addPlugin({ env, from: has }), { on: false, lines: [] });
    assert.deepEqual(pluginTargets(env, has), []);
  }
  assert.deepEqual([c.asked(), pluginThere(c.env)], [[], false]);
});

test("with no claude command it says what to type, and a later init with one adds it", () => {
  const c = computer({ claude: false });
  const did = addPlugin({ env: c.env, from: packaged("0.32.0") });
  assert.equal(did.on, false);
  assert.match(did.lines.join("\n"), /\/plugin install trail@trail-code/);
  const later = computer();
  assert.equal(addPlugin({ env: { ...c.env, PATH: later.env.PATH }, from: packaged("0.32.0") }).on, true);
});

test("a copy that can't be written is said, and init goes on", () => {
  const c = computer();
  writeFileSync(c.env.TRAIL_HOME!, "a file where the folder goes");
  const did = addPlugin({ env: c.env, from: packaged("0.32.0") });
  assert.equal(did.on, false);
  assert.match(did.lines.join("\n"), /Couldn't add Trail's plugin to Claude Code/);
});

/** What an agent sets in its shell: the runs here are a person's. */
const AGENT_VARS = /^(CLAUDECODE|CLAUDE_CODE_.*|CODEX_.*|OPENCODE.*|GEMINI_CLI|CURSOR_.*|ANTIGRAVITY_AGENT|COPILOT_.*|AI_AGENT|AGENT|TERM_PROGRAM)$/;
/** Runs the real `trail init` in a new repo on this computer, and gives what it said. */
async function init(c: ReturnType<typeof computer>, ...more: string[]) {
  const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
  const repo = mkdtempSync(join(tmpdir(), "trail-repo-"));
  spawnSync("git", ["init", "-q"], { cwd: repo });
  const mine = Object.fromEntries(Object.entries(process.env).filter(([k]) => !AGENT_VARS.test(k) && k !== "CI" && k !== "CLAUDE_CONFIG_DIR"));
  const env = { ...mine, ...c.env, USERPROFILE: c.env.HOME, PATH: [c.env.PATH, process.env.PATH].join(delimiter), TRAIL_NO_LOOK_BACK: "1", DO_NOT_TRACK: "1" };
  const run = spawn(process.execPath, ["--import", import.meta.resolve("tsx"), cli, "init", repo, "--no-build", ...more], { cwd: repo, env, stdio: ["ignore", "pipe", "pipe"] });
  let said = "";
  for (const out of [run.stdout, run.stderr]) out.on("data", (d) => void (said += d));
  assert.equal(await new Promise((ok) => run.once("close", ok)), 0, said);
  return said;
}
/** A laptop with Claude Code on it. */
function withClaude() {
  const c = computer();
  mkdirSync(join(c.env.HOME!, ".claude"));
  return c;
}
const skip = !existsSync(join(source, "server", "share.mjs")) && "needs npm run build";
const NEXT = /\n\nNext: start a new Claude Code session here\.\n {2}Type \/inbox in it to open Trail: your todos, your decisions and your rooms\.\n/;

test("trail init adds it wherever it sets up Claude Code, and ends with what to do next", { skip }, async () => {
  for (const how of [["--yes"], ["--agents", "claude", "--just-me"], ["--agents", "auto", "--session-sharing"]]) {
    const c = withClaude();
    const said = await init(c, ...how);
    assert.ok(c.asked().includes("plugin install trail@trail-code"), how.join(" "));
    assert.match(said, /✓ Trail is now in Claude Code, in all your projects$/m);
    assert.match(said, new RegExp(`${NEXT.source}$`));
    assert.doesNotMatch(said, /restart your agents/);
  }
});

test("the commands Trail's own pages give add it too", { skip }, async () => {
  const trail = await startFakeTrail();
  // The page that gave the pair code: it hears of the run, and nobody connects.
  const page = createServer((req, res) => {
    req.resume();
    const at = { "/api/cli/handoffs": 201, "/api/cli/handoffs/progress": 202 }[req.url ?? ""] ?? 410;
    res.writeHead(at, { "content-type": "application/json" }).end(JSON.stringify({ url: "http://127.0.0.1/connect?state=s" }));
  });
  await new Promise<void>((ok) => page.listen(0, "127.0.0.1", ok));
  try {
    const paired = withClaude();
    const said = await init(paired, "--agents", "auto", "--pair", "X4GM5OQU4NIA65ZR", "--server", `http://127.0.0.1:${(page.address() as AddressInfo).port}`);
    assert.ok(paired.asked().includes("plugin install trail@trail-code"));
    assert.match(said, new RegExp(`review it in the browser: \\S+${NEXT.source}\\[trail\\] Tell the user, .* then start a new Claude Code session in this repo`));
    const connected = withClaude();
    assert.match(await init(connected, "--connect", GOOD_CODE, "--server", trail.url), NEXT);
    assert.ok(connected.asked().includes("plugin install trail@trail-code"));
  } finally {
    page.close();
    await trail.close();
  }
});

test("with no Claude Code on the laptop, another agent alone, --no-global or --dry-run nothing is added; --dry-run lists it", { skip }, async () => {
  const c = computer();
  mkdirSync(join(c.env.HOME!, ".cursor"));
  for (const how of [["--agents", "auto"], ["--agents", "cursor"], ["--yes", "--no-global"], ["--dry-run", "--no-global"]]) assert.doesNotMatch(await init(c, ...how), /plugin|Next: start/, how.join(" "));
  assert.match(await init(c, "--dry-run"), /affects ALL repos:[\s\S]*claude-plugin +Trail's Claude Code plugin/);
  assert.deepEqual([c.asked(), pluginThere(c.env)], [[], false]);
});

test("with no claude command, or one that refuses, it says what to type in Claude Code", () => {
  for (const c of [computer({ claude: false }), computer({ fails: "install", why: "✘ Failed to install: disk full" })]) {
    const { ok, lines } = installPlugin(packaged("0.32.0"), c.env);
    assert.equal(ok, false);
    assert.ok(lines.join("\n").includes(`/plugin marketplace add ${pluginHome(c.env)}`));
    assert.ok(lines.join("\n").includes("/plugin install trail@trail-code"));
    assert.ok(currentCopy(c.env), "the copy those commands name is there");
  }
});

test("Claude Code's own reason is shown, not its progress line", () => {
  const c = computer({ fails: "marketplace add", why: "✘ Failed to add marketplace: disk full" });
  assert.match(installPlugin(packaged("0.32.0"), c.env).lines[0]!, /: Failed to add marketplace: disk full$/);
});

test("where an organization's settings block it, it says so once, leaves nothing, and a later init adds it", () => {
  const why = "✘ Failed to add marketplace: Marketplace source 'dir:/x' is blocked by enterprise policy. No external marketplaces are allowed.";
  const c = computer({ fails: "marketplace add", why });
  const add = () => addPlugin({ env: c.env, from: packaged("0.32.0") });
  const first = add();
  assert.equal(first.on, false);
  assert.match(first.lines.join("\n"), /your organization's settings don't allow/);
  assert.match(first.lines.join("\n"), /blocked by enterprise policy/);
  assert.doesNotMatch(first.lines.join("\n"), /\/plugin marketplace add/, "typing it is refused too");
  assert.equal(existsSync(pluginHome(c.env)), false);
  assert.deepEqual(add(), { on: false, lines: [] }, "still blocked: nothing new to say");
  c.allow();
  assert.match(add().lines.join("\n"), /Trail is now in Claude Code/);
  assert.deepEqual(add(), { on: true, lines: [] });
});

test("a newer CLI brings its plugin, an older one never does, and open sessions keep their folder", () => {
  const { env } = computer();
  refreshCopy(packaged("0.32.0"), { env });
  const first = currentCopy(env)!.folder;
  keepPluginCurrent(env, packaged("0.33.0"));
  assert.equal(currentCopy(env)!.version, "0.33.0");
  assert.ok(existsSync(join(pluginHome(env), first, "server", "share.mjs")), "a session open on it still runs");
  keepPluginCurrent(env, packaged("0.32.1"));
  assert.equal(currentCopy(env)!.version, "0.33.0");
  assert.equal(refreshCopy(packaged("0.32.9"), { env, same: true }), "kept", "not from init either");
});

test("upkeep never installs the plugin", () => {
  const { env } = computer();
  keepPluginCurrent(env, packaged("0.33.0"));
  assert.equal(pluginThere(env), false);
});

test("the same version built again replaces the copy only when someone runs init or upgrade", () => {
  const { env } = computer();
  refreshCopy(packaged("0.32.0", "// one"), { env });
  const rebuilt = packaged("0.32.0", "// two");
  assert.equal(refreshCopy(rebuilt, { env }), "kept");
  assert.equal(refreshCopy(rebuilt, { env, same: true }), "written");
  assert.equal(readFileSync(join(pluginHome(env), currentCopy(env)!.folder, "server", "share.mjs"), "utf8"), "// two");
  assert.equal(refreshCopy(rebuilt, { env, same: true }), "kept");
});

test("a copy that fails half way leaves the one in use, and nothing behind", () => {
  const { env } = computer();
  refreshCopy(packaged("0.32.0"), { env });
  const before = currentCopy(env);
  const broken = packaged("0.33.0");
  writeFileSync(join(broken.dir, ".claude-plugin", "plugin.json"), "{ half");
  assert.throws(() => refreshCopy(broken, { env }));
  assert.deepEqual(currentCopy(env), before);
  assert.deepEqual(readdirSync(pluginHome(env)).filter((f) => f.startsWith(".new")), []);
});

test("a folder no version names is dropped a month later", () => {
  const { env } = computer();
  const now = Date.now();
  refreshCopy(packaged("0.32.0"), { env, now });
  const first = currentCopy(env)!.folder;
  refreshCopy(packaged("0.33.0"), { env, now });
  const mark = join(pluginHome(env), `.${first}.replaced`);
  utimesSync(mark, new Date(now - 31 * 86_400_000), new Date(now - 31 * 86_400_000));
  refreshCopy(packaged("0.34.0"), { env, now });
  assert.equal(existsSync(join(pluginHome(env), first)), false);
  assert.equal(existsSync(mark), false);
});

test("removing takes out the plugin, its marketplace, the copy and what was kept, so a new init adds it again", () => {
  const c = computer();
  const add = () => addPlugin({ env: c.env, from: packaged("0.32.0") });
  add();
  assert.equal(removePlugin(c.env).ok, true);
  assert.deepEqual(c.asked().slice(2, 4), ["plugin uninstall trail@trail-code -y", "plugin marketplace remove trail-code"]);
  assert.equal(pluginThere(c.env), false);
  assert.equal(add().lines.length, 1);
});

test("without claude to ask, removing says what to type and leaves the copy Claude Code points at", () => {
  const { env } = computer({ claude: false });
  refreshCopy(packaged("0.32.0"), { env });
  const { ok, lines } = removePlugin(env);
  assert.equal(ok, false);
  assert.match(lines.join("\n"), /\/plugin uninstall trail@trail-code/);
  assert.ok(currentCopy(env));
});

test("a prerelease comes before its release, and after the release before it", () => {
  const order = ["0.31.0", "0.32.0-test.1", "0.32.0-test.2", "0.32.0-test.10", "0.32.0", "0.32.1", "0.100.0"];
  for (let i = 1; i < order.length; i++) assert.ok(compareReleases(order[i - 1]!, order[i]!) < 0, `${order[i - 1]} < ${order[i]}`);
  assert.equal(compareReleases("0.32.0", "0.32.0"), 0);
});

test("the launcher says what to do when Node is missing or too old", { skip: process.platform === "win32" }, () => {
  const bin = mkdtempSync(join(tmpdir(), "trail-node-"));
  const run = () => spawnSync("/bin/sh", [join(source, "scripts", "node.sh"), "x.mjs"], { env: { PATH: bin }, encoding: "utf8" });
  assert.equal(run().status, 127);
  assert.match(run().stderr, /couldn't find it/);
  writeFileSync(join(bin, "node"), "#!/bin/sh\necho v18.2.0\n");
  chmodSync(join(bin, "node"), 0o755);
  assert.equal(run().status, 127);
  assert.match(run().stderr, /found Node 18\.2\.0/);
});

test("a switch can put an older plugin back, and a session's start can't", () => {
  const { env } = computer();
  refreshCopy(packaged("0.35.1-test.2"), { env });
  const older = packaged("0.35.0");
  keepPluginCurrent(env, older);
  assert.equal(currentCopy(env)?.version, "0.35.1-test.2", "not at a session's start");
  assert.equal(refreshCopy(older, { env }), "kept");
  assert.equal(refreshCopy(older, { env, back: true }), "written");
  assert.equal(currentCopy(env)?.version, "0.35.0");
});
