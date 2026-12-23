/**
 * Trail's Claude Code plugin on a person's computer: offered once, put in
 * Claude Code only on a yes, kept at the CLI's version, and taken out whole.
 * It isn't offered yet: the offer's own tests turn it on.
 * `claude` here is a stand-in that notes what it was asked.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import { addPlugin, compareReleases, currentCopy, installPlugin, keepPluginCurrent, offerPlugin, OFFER_SESSION_SHARING, pluginAnswer, pluginHome, pluginThere, refreshCopy, removePlugin } from "../src/claude/share-plugin.js";

const source = fileURLToPath(new URL("../plugin", import.meta.url));

/** The plugin as a package of this version holds it, with a stand-in for the bundled server. */
function packaged(version: string, server = `// ${version}`) {
  const dir = join(mkdtempSync(join(tmpdir(), "trail-pkg-")), "plugin");
  cpSync(source, dir, { recursive: true, filter: (f) => !/[\\/](?:server|types)(?:[\\/]|$)/.test(f.slice(source.length)) });
  mkdirSync(join(dir, "server"));
  writeFileSync(join(dir, "server", "share.mjs"), server);
  return { dir, version };
}
/** A computer of its own, with a `claude` or without. */
function computer({ claude = true, fails = "", why = "policy says no" } = {}) {
  const root = mkdtempSync(join(tmpdir(), "trail-computer-"));
  const bin = join(root, "bin");
  mkdirSync(bin);
  const log = join(root, "asked.log");
  const allow = join(root, "allowed");
  if (claude) {
    writeFileSync(join(bin, "claude.cjs"), `const a = process.argv.slice(2).join(" ");\nrequire("fs").appendFileSync(${JSON.stringify(log)}, a + "\\n");\nif (${JSON.stringify(fails)} && !require("fs").existsSync(${JSON.stringify(allow)}) && a.includes(${JSON.stringify(fails)})) { console.log("Adding marketplace…"); console.error(${JSON.stringify(why)}); process.exit(1); }\nif (a.includes("list")) console.log("[]");\n`);
    writeFileSync(join(bin, "claude"), `#!/bin/sh\nexec "${process.execPath}" "${join(bin, "claude.cjs")}" "$@"\n`);
    chmodSync(join(bin, "claude"), 0o755);
    writeFileSync(join(bin, "claude.cmd"), `@"${process.execPath}" "${join(bin, "claude.cjs")}" %*\r\n`);
  }
  const system = process.platform === "win32" ? [dirname(process.env.ComSpec ?? "C:\\Windows\\System32\\cmd.exe")] : [];
  const env: NodeJS.ProcessEnv = { TRAIL_HOME: join(root, "trail"), HOME: root, PATH: [bin, ...system].join(delimiter), TRAIL_INVOKED_AS: "trail", ...(process.platform === "win32" && { ComSpec: process.env.ComSpec, SystemRoot: process.env.SystemRoot, PATHEXT: process.env.PATHEXT }) };
  return { env, allow: () => writeFileSync(allow, ""), asked: () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((l) => l.replaceAll('"', "")) : []) };
}
function person(answer: string | null) {
  const input = new PassThrough();
  const output = new PassThrough();
  let said = "";
  output.on("data", (d) => void (said += d));
  if (answer === null) input.end();
  else input.write(`${answer}\n`);
  return { io: { input, output }, said: () => said };
}

test("a yes copies the plugin whole, at the CLI's version, and adds it to Claude Code", async () => {
  const c = computer();
  const p = person("y");
  assert.equal(await offerPlugin({ offered: true, env: c.env, tty: true, io: p.io, from: packaged("0.32.0") }), "yes");
  const home = pluginHome(c.env);
  const { folder } = currentCopy(c.env)!;
  assert.equal(JSON.parse(readFileSync(join(home, folder, ".claude-plugin", "plugin.json"), "utf8")).version, "0.32.0");
  for (const f of ["hooks/register.ts", "scripts/node.sh", "server/share.mjs", "skills/share-session/SKILL.md"]) assert.ok(existsSync(join(home, folder, f)), f);
  assert.deepEqual(c.asked(), [`plugin marketplace add ${home}`, "plugin install trail@trail-code"]);
  assert.match(p.said(), /\/trail:share-session/);
});

test("until it is announced nobody is asked or told, and someone who has it still gets the new version", async () => {
  assert.equal(OFFER_SESSION_SHARING, false);
  const c = computer();
  const p = person("y");
  assert.equal(await offerPlugin({ env: c.env, tty: true, io: p.io, from: packaged("0.32.0") }), null);
  assert.deepEqual([p.said(), c.asked(), pluginThere(c.env)], ["", [], false]);
  addPlugin({ env: c.env, from: packaged("0.32.0") });
  const asked = c.asked().length;
  assert.equal(await offerPlugin({ env: c.env, tty: true, io: p.io, from: packaged("0.33.0") }), "yes");
  assert.equal(currentCopy(c.env)!.version, "0.33.0");
  assert.deepEqual([p.said(), c.asked().length], ["", asked]);
});

test("asked for by name it is added with no question, even after a no, and removed again", async () => {
  const c = computer();
  await offerPlugin({ offered: true, env: c.env, tty: true, io: person("n").io, from: packaged("0.32.0") });
  assert.equal(addPlugin({ env: c.env, from: packaged("0.32.0") }).ok, true);
  assert.equal(pluginAnswer(c.env), "yes");
  assert.deepEqual(c.asked(), [`plugin marketplace add ${pluginHome(c.env)}`, "plugin install trail@trail-code"]);
  assert.equal(removePlugin(c.env).ok, true);
  assert.equal(pluginThere(c.env), false);
});

test("trail init --session-sharing adds it; plain init and init's help never name it", () => {
  const c = computer();
  const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
  const init = (...more: string[]) => {
    const repo = mkdtempSync(join(tmpdir(), "trail-repo-"));
    spawnSync("git", ["init", "-q"], { cwd: repo });
    const env = { ...process.env, ...c.env, USERPROFILE: c.env.HOME, CLAUDE_CONFIG_DIR: join(c.env.HOME!, ".claude"), PATH: [c.env.PATH, process.env.PATH].join(delimiter), TRAIL_NO_LOOK_BACK: "1", DO_NOT_TRACK: "1" };
    const r = spawnSync(process.execPath, ["--import", import.meta.resolve("tsx"), cli, "init", repo, ...more], { cwd: repo, env, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout + r.stderr;
  };
  const named = /session.sharing|share-session|claude-plugin/i;
  assert.doesNotMatch(init("--help"), named);
  assert.doesNotMatch(init("--no-agents", "--no-build"), named);
  assert.match(init("--no-agents", "--no-build", "--no-global", "--session-sharing"), /not added.*--no-global/);
  assert.equal(pluginThere(c.env), false);
  assert.match(init("--no-agents", "--no-build", "--session-sharing"), /Session sharing added/);
  assert.ok(currentCopy(c.env));
  assert.ok(c.asked().includes("plugin install trail@trail-code"));
});

test("a no, or just enter, installs nothing and isn't asked again", async () => {
  for (const typed of ["n", "", "later"]) {
    const c = computer();
    assert.equal(await offerPlugin({ offered: true, env: c.env, tty: true, io: person(typed).io, from: packaged("0.32.0") }), "no");
    const again = person("y");
    assert.equal(await offerPlugin({ offered: true, env: c.env, tty: true, io: again.io, from: packaged("0.33.0") }), "no");
    assert.equal(again.said(), "");
    assert.equal(existsSync(pluginHome(c.env)), false);
    assert.deepEqual(c.asked(), []);
  }
});

test("with nobody to answer nothing is installed or decided: no terminal, CI, or the terminal closed", async () => {
  const from = packaged("0.32.0");
  for (const more of [{ tty: false }, { tty: true, ci: true }, { tty: true, answer: null }]) {
    const c = computer();
    const p = person("answer" in more ? null : "y");
    assert.equal(await offerPlugin({ offered: true, env: { ...c.env, ...("ci" in more && { CI: "1" }) }, tty: more.tty, io: p.io, from }), null);
    assert.equal(pluginThere(c.env), false);
  }
  const graft = computer();
  assert.equal(await offerPlugin({ offered: true, env: { ...graft.env, TRAIL_INVOKED_AS: "graft" }, tty: true, io: person("y").io, from }), null, "graft doesn't offer it");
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

test("where an organization's settings block it, it says so, leaves nothing, and a later init adds it without asking", async () => {
  const why = "✘ Failed to add marketplace: Marketplace source 'dir:/x' is blocked by enterprise policy. No external marketplaces are allowed.";
  const c = computer({ fails: "marketplace add", why });
  const from = packaged("0.32.0");
  const offer = async () => {
    const p = person("y");
    await offerPlugin({ offered: true, env: c.env, tty: true, io: p.io, from });
    return p.said();
  };
  const first = await offer();
  assert.match(first, /your organization's Claude Code settings don't allow/);
  assert.match(first, /blocked by enterprise policy/);
  assert.doesNotMatch(first, /\/plugin marketplace add/, "typing it is refused too");
  assert.equal(existsSync(pluginHome(c.env)), false);
  assert.equal(await offer(), "", "still blocked: nothing new to say");
  c.allow();
  const later = await offer();
  assert.match(later, /Session sharing added/);
  assert.doesNotMatch(later, /Add it\?/);
  assert.equal(await offer(), "");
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

test("upkeep never installs a plugin nobody said yes to", () => {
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

test("removing takes out the plugin, its marketplace, the copy and the answer, so init asks again", async () => {
  const c = computer();
  await offerPlugin({ offered: true, env: c.env, tty: true, io: person("yes").io, from: packaged("0.32.0") });
  assert.equal(removePlugin(c.env).ok, true);
  assert.deepEqual(c.asked().slice(2, 4), ["plugin uninstall trail@trail-code -y", "plugin marketplace remove trail-code"]);
  assert.equal(pluginThere(c.env), false);
  assert.equal(pluginAnswer(c.env), null);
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
