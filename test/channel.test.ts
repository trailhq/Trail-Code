/**
 * `trail use test` and `trail use latest`: the whole computer moves to the test
 * version and back. `npm` and `claude` here are stand-ins: npm "installs" a
 * package of the version its tag names, into a global folder of its own.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { channelOf, useChannel } from "../src/channel.js";
import { currentCopy } from "../src/claude/share-plugin.js";

const PKG = "@trailhq/trail-code";
const source = fileURLToPath(new URL("../plugin", import.meta.url));
const windows = process.platform === "win32";

/** A computer with trail `installed`, and npm serving `tags`. `tags: null`: npm can't be reached. */
function computer({ installed = "0.35.0", tags = { latest: "0.35.0", test: "0.35.1-test.2" } as Record<string, string> | null, failsInstall = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), "trail-channel-"));
  const bin = join(root, "bin");
  const global = join(root, "global");
  const log = join(root, "asked.log");
  const plugin = join(root, "plugin");
  mkdirSync(bin);
  mkdirSync(global);
  cpSync(source, plugin, { recursive: true, filter: (f) => !/[\\/](?:server|types|tests|node_modules)(?:[\\/]|$)/.test(f.slice(source.length)) });
  mkdirSync(join(plugin, "server"));
  const command = (name: string, body: string) => {
    writeFileSync(join(bin, `${name}.cjs`), `const fs = require("fs"), path = require("path");\nconst args = process.argv.slice(2);\nfs.appendFileSync(${JSON.stringify(log)}, [${JSON.stringify(name)}, ...args].join(" ") + "\\n");\n${body}`);
    writeFileSync(join(bin, name), `#!/bin/sh\nexec "${process.execPath}" "${join(bin, `${name}.cjs`)}" "$@"\n`);
    chmodSync(join(bin, name), 0o755);
    writeFileSync(join(bin, `${name}.cmd`), `@"${process.execPath}" "${join(bin, `${name}.cjs`)}" %*\r\n`);
  };
  const put = `const put = (version) => {
  const at = path.join(${JSON.stringify(global)}, ${JSON.stringify(PKG)});
  fs.rmSync(at, { recursive: true, force: true });
  fs.cpSync(${JSON.stringify(plugin)}, path.join(at, "plugin"), { recursive: true });
  fs.writeFileSync(path.join(at, "plugin", "server", "share.mjs"), "// " + version);
  fs.writeFileSync(path.join(at, "package.json"), JSON.stringify({ name: ${JSON.stringify(PKG)}, version }));
  if (version.includes("-test.")) { fs.mkdirSync(path.join(at, "dist")); fs.writeFileSync(path.join(at, "dist", "test-batch.json"), JSON.stringify({ version, prs: [{ number: 1058, title: "New Inbox layout", relay: false }] })); }
};
`;
  command("npm", `${put}
const tags = ${JSON.stringify(tags)};
if (args[0] === "root") console.log(${JSON.stringify(global)});
else if (args[0] === "put") put(args[1]);
else if (!tags) { console.error("npm error code ENOTFOUND"); process.exit(1); }
else if (args[0] === "view") console.log(JSON.stringify(tags));
else if (args[0] === "install") {
  if (${failsInstall}) { console.error("npm error code E500"); process.exit(1); }
  put(tags[args.at(-1).split("@").at(-1)]);
}
`);
  const settings = join(root, ".claude", "settings.json");
  command("claude", `if (args[1] === "install") { fs.mkdirSync(path.dirname(${JSON.stringify(settings)}), { recursive: true }); fs.writeFileSync(${JSON.stringify(settings)}, JSON.stringify({ enabledPlugins: { "trail@trail-code": true } })); }`);
  command("trail", `process.exit(1);`);
  const system = windows ? [dirname(process.env.ComSpec ?? "C:\\Windows\\System32\\cmd.exe")] : [];
  const env: NodeJS.ProcessEnv = { TRAIL_HOME: join(root, "trail"), HOME: root, USERPROFILE: root, PATH: [bin, ...system].join(delimiter), TRAIL_INVOKED_AS: "trail", ...(windows && { ComSpec: process.env.ComSpec, SystemRoot: process.env.SystemRoot, PATHEXT: process.env.PATHEXT }) };
  const asked = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []);
  const onDisk = () => JSON.parse(readFileSync(join(global, PKG, "package.json"), "utf8")).version as string;
  return { env, asked, onDisk, installed };
}

test("a version says which one is in use", () => {
  assert.equal(channelOf("0.35.1-test.3"), "test");
  assert.equal(channelOf("0.35.1"), "latest");
  assert.equal(channelOf("0.35.1-beta.1"), "latest");
});

test("use test installs the test version and moves the plugin", () => {
  const c = computer();
  const did = useChannel("test", { env: c.env, current: "0.35.0" });
  assert.equal(did.ok, true, did.lines.join("\n"));
  assert.equal(did.version, "0.35.1-test.2");
  assert.ok(c.asked().includes(`npm install -g ${PKG}@test`), c.asked().join("\n"));
  assert.equal(c.onDisk(), "0.35.1-test.2");
  assert.equal(currentCopy(c.env)?.version, "0.35.1-test.2");
  assert.match(did.lines.join("\n"), /#1058 New Inbox layout/, "what to try, from the version just installed");
  assert.match(did.lines.join("\n"), /Start a new Claude session to use it\. Restart any that are open\./);
});

test("use latest goes back, though that version has no use command", () => {
  const c = computer();
  assert.equal(useChannel("test", { env: c.env, current: "0.35.0" }).ok, true);
  const did = useChannel("latest", { env: c.env, current: "0.35.1-test.2" });
  assert.equal(did.ok, true, did.lines.join("\n"));
  assert.equal(c.onDisk(), "0.35.0");
  assert.equal(currentCopy(c.env)?.version, "0.35.0");
  assert.ok(!c.asked().some((l) => l.startsWith("trail")), "the version put back was never asked to do anything");
});

test("a failed install changes nothing", () => {
  const good = computer();
  assert.equal(useChannel("test", { env: good.env, current: "0.35.0" }).ok, true);
  const bad = computer({ failsInstall: true });
  const env = { ...good.env, PATH: bad.env.PATH };
  const did = useChannel("latest", { env, current: "0.35.1-test.2" });
  assert.equal(did.ok, false);
  assert.match(did.lines.join("\n"), /You're still on 0\.35\.1-test\.2\./);
  assert.equal(currentCopy(env)?.version, "0.35.1-test.2");
});

for (const [name, tags] of [["none published", { latest: "0.35.0" }], ["one older than the latest release", { latest: "0.35.1", test: "0.35.1-test.2" }]] as const) {
  test(`no test version to use: ${name}`, () => {
    const c = computer({ tags });
    const did = useChannel("test", { env: c.env, current: "0.35.0" });
    assert.deepEqual(did, { ok: false, lines: ["There is no test version right now. You're still on 0.35.0."] });
    assert.ok(!c.asked().some((l) => l.startsWith("npm install")));
  });
}

test("offline is said as that, not as no test version", () => {
  const did = useChannel("test", { env: computer({ tags: null }).env, current: "0.35.0" });
  assert.deepEqual(did, { ok: false, lines: ["Couldn't reach npm. You're still on 0.35.0."] });
});

/** `git` that clones into the folder it is given, or is refused. */
function withGit(c: ReturnType<typeof computer>, { refused = false } = {}) {
  const bin = c.env.PATH!.split(delimiter)[0]!;
  const log = join(bin, "git.log");
  writeFileSync(join(bin, "git.cjs"), `const fs = require("fs"); const a = process.argv.slice(2);\nfs.appendFileSync(${JSON.stringify(log)}, a.join(" ") + " prompt=" + process.env.GIT_TERMINAL_PROMPT + " askpass=[" + process.env.GIT_ASKPASS + "]\\n");\nif (${refused}) { console.error("fatal: repository not found"); process.exit(128); }\nfs.mkdirSync(a.at(-1));`);
  writeFileSync(join(bin, "git"), `#!/bin/sh\nexec "${process.execPath}" "${join(bin, "git.cjs")}" "$@"\n`);
  chmodSync(join(bin, "git"), 0o755);
  return { path: join(c.env.HOME!, "trail-playground"), asked: () => (existsSync(log) ? readFileSync(log, "utf8") : "") };
}
const noGitStandIn = windows && "Windows starts git.exe, which a script can't stand in for";

test("use test brings the test project, and never asks for a password", { skip: noGitStandIn }, () => {
  const c = computer();
  const git = withGit(c);
  const did = useChannel("test", { env: { ...c.env, GIT_ASKPASS: "an-editor-window" }, current: "0.35.0" });
  assert.equal(did.ok, true);
  assert.ok(existsSync(git.path));
  assert.match(git.asked(), /^clone .*https:\/\/github\.com\/trailhq\/trail-playground\.git .* prompt=0 askpass=\[\]$/m);
  assert.ok(did.lines.join("\n").includes(git.path), "says where it is");
});

test("a trail-playground folder that is there is left as it is", { skip: noGitStandIn }, () => {
  const c = computer();
  const git = withGit(c);
  mkdirSync(git.path);
  writeFileSync(join(git.path, "mine.txt"), "mine");
  assert.equal(useChannel("test", { env: c.env, current: "0.35.0" }).ok, true);
  assert.equal(git.asked(), "");
  assert.equal(readFileSync(join(git.path, "mine.txt"), "utf8"), "mine");
});

test("without access to the test project the switch still goes through", { skip: noGitStandIn }, () => {
  const c = computer();
  withGit(c, { refused: true });
  const did = useChannel("test", { env: c.env, current: "0.35.0" });
  assert.equal(did.ok, true);
  assert.match(did.lines.join("\n"), /Couldn't get trail-playground, .*Everything else works\./);
  assert.ok(did.lines.join("\n").includes("git clone https://github.com/trailhq/trail-playground.git"), "what to run once they can");
});

test("going back to latest leaves the test project alone", { skip: noGitStandIn }, () => {
  const c = computer({ installed: "0.35.1-test.2" });
  const git = withGit(c);
  assert.equal(useChannel("latest", { env: c.env, current: "0.35.1-test.2" }).ok, true);
  assert.equal(git.asked(), "");
});

test("once a release passes the test version, asking for test names the way on", () => {
  const c = computer({ tags: { latest: "0.35.1", test: "0.35.1-test.3" } });
  const did = useChannel("test", { env: c.env, current: "0.35.1-test.3" });
  assert.deepEqual(did, { ok: false, lines: ["0.35.1 is released, and newer than the test version. To move to it: trail use latest"] });
});

test("a plugin that can't be replaced is said plainly, not thrown", { skip: (windows || process.getuid?.() === 0) && "needs a folder that can't be written" }, () => {
  const c = computer();
  assert.equal(useChannel("test", { env: c.env, current: "0.35.0" }).ok, true);
  const home = join(c.env.TRAIL_HOME!, "claude-plugin");
  chmodSync(home, 0o555);
  try {
    const did = useChannel("latest", { env: c.env, current: "0.35.1-test.2" });
    assert.equal(did.ok, false);
    assert.match(did.lines.join("\n"), /The trail command is on 0\.35\.0, but Claude Code's plugin is still 0\.35\.1-test\.2 .*To try again: trail use latest/);
  } finally {
    chmodSync(home, 0o755);
  }
});

test("a trail that bun installed is switched with bun, also when npx runs this", { skip: windows && "bun.exe can't be stood in for by a script" }, () => {
  const c = computer();
  const bin = c.env.PATH!.split(delimiter)[0]!;
  const dir = join(c.env.HOME!, "bun global");
  const at = join(dir, "node_modules", PKG);
  // bun's install is the same package, in its own folder.
  writeFileSync(join(bin, "bun.cjs"), `const fs = require("fs"), path = require("path"); const a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(join(bin, "..", "asked.log"))}, ["bun", ...a].join(" ") + "\\n");
const put = (version) => { fs.rmSync(${JSON.stringify(at)}, { recursive: true, force: true }); fs.cpSync(${JSON.stringify(join(c.env.HOME!, "plugin"))}, path.join(${JSON.stringify(at)}, "plugin"), { recursive: true }); fs.writeFileSync(path.join(${JSON.stringify(at)}, "plugin", "server", "share.mjs"), "// " + version); fs.writeFileSync(path.join(${JSON.stringify(at)}, "package.json"), JSON.stringify({ version })); };
if (a[0] === "pm") console.log(${JSON.stringify(dir)} + " node_modules (1)");
if (a[0] === "put") put(a[1]);
if (a[0] === "add") put({ latest: "0.35.0", test: "0.35.1-test.2" }[a.at(-1).split("@").at(-1)]);`);
  writeFileSync(join(bin, "bun"), `#!/bin/sh\nexec "${process.execPath}" "${join(bin, "bun.cjs")}" "$@"\n`);
  chmodSync(join(bin, "bun"), 0o755);
  assert.equal(spawnSync(join(bin, "bun"), ["put", "0.35.0"]).status, 0);
  assert.equal(useChannel("test", { env: c.env, current: "0.35.0" }).version, "0.35.1-test.2");
  assert.equal(currentCopy(c.env)?.version, "0.35.1-test.2");
  assert.equal(useChannel("latest", { env: c.env, current: "0.35.1-test.2" }).version, "0.35.0");
  assert.equal(currentCopy(c.env)?.version, "0.35.0");
  assert.ok(c.asked().includes(`bun add -g ${PKG}@test`));
  assert.ok(!c.asked().some((l) => l.startsWith("npm install")), "no second copy beside bun's");
});

test("trail use is the team's own: help doesn't list it", () => {
  const entry = fileURLToPath(new URL("../src/bin/trail.ts", import.meta.url));
  const r = spawnSync(process.execPath, ["--import", "tsx", entry, "--help"], { encoding: "utf8", cwd: fileURLToPath(new URL("..", import.meta.url)), env: { ...process.env, CI: "1", DO_NOT_TRACK: "1", TRAIL_HOME: mkdtempSync(join(tmpdir(), "trail-help-")) } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^\s+upgrade\b/m);
  assert.doesNotMatch(r.stdout, /^\s+use\b/m);
});
