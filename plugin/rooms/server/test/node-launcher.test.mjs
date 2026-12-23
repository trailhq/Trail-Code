// scripts/node.sh starts the room's server and hooks. An agent opened from the
// Dock often has no `node` on its PATH though the person's terminal does, and
// a bare `node` then failed with "ENOENT". The launcher checks first, and
// when there is no Node it can use, says what went wrong and the steps to fix
// it. These run it against stand-in Nodes: programs that answer --version and
// otherwise say which one ran.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const pluginRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const LAUNCHER = path.join(pluginRoot, "scripts", "node.sh");
const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
// Windows has no sh outside Git Bash; the launcher is not what runs there.
const opts = { skip: process.platform === "win32" };
const INSTALL = process.platform === "darwin" ? "with `brew install node`, or from https://nodejs.org" : "from https://nodejs.org";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-node-"));

// A stand-in Node of the given version at dir/node.
function fakeNode(dir, version) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "node"), `#!/bin/sh\n[ "$1" = --version ] && { echo v${version}; exit 0; }\necho "node ${version} ran: $*"\n`, { mode: 0o755 });
  return dir;
}

// The few programs the launcher calls, in a folder of their own: a PATH of
// /usr/bin would find the Node some machines keep there.
const TOOLS = tmp();
if (!opts.skip) {
  for (const tool of ["uname", "sed", "awk"]) {
    const at = ["/usr/bin", "/bin"].map((dir) => path.join(dir, tool)).find((file) => fs.existsSync(file));
    fs.symlinkSync(at, path.join(TOOLS, tool));
  }
}

// Runs the launcher as an agent would, with only the PATH the test names, so
// the machine's own Node is never found.
function launch(args, { pathDirs = [], env = {} } = {}) {
  const ran = spawnSync("/bin/sh", [LAUNCHER, ...args], {
    env: { PATH: [...pathDirs, TOOLS].join(":"), HOME: tmp(), ...env },
    encoding: "utf8",
  });
  return { code: ran.status, out: ran.stdout, err: ran.stderr };
}

// What a person reads when there is no Node at all.
const noNode = (app = "Claude Code", run = "claude", again = "run /coffeehouse:start again") =>
  `Coffeehouse couldn't start: it needs Node 18 or later and couldn't find it.
To fix it:
1. In a terminal, run \`node --version\`.
2. If it says "command not found", install Node ${INSTALL}.
3. If it prints a version, Node is only set up in your terminal. Start ${app} from that terminal with \`${run}\`.
4. Restart ${app} and ${again}.`;

test("it runs the script with the Node on the PATH", opts, () => {
  const bin = fakeNode(path.join(tmp(), "bin"), "20.1.0");
  const ran = launch(["/plugin/server.mjs", "a b", "c"], { pathDirs: [bin] });
  assert.deepEqual(ran, { code: 0, out: "node 20.1.0 ran: /plugin/server.mjs a b c\n", err: "" });
});

test("Node 18 is new enough", opts, () => {
  assert.equal(launch(["x.mjs"], { pathDirs: [fakeNode(path.join(tmp(), "bin"), "18.0.0")] }).out, "node 18.0.0 ran: x.mjs\n");
});

test("with no Node on the PATH, the server fails with what went wrong and the steps to fix it", opts, () => {
  const server = launch(["/plugin/server/dist/server.mjs"]);
  assert.equal(server.code, 127);
  assert.equal(server.out, "", "nothing on stdout, where the agent reads the server");
  assert.equal(server.err, `${noNode()}\n`);
  // Both causes are covered: Node isn't installed, or only the terminal has it.
  assert.match(server.err, /^2\. If it says "command not found", install Node /m);
  assert.match(server.err, /^3\. If it prints a version, .* Start Claude Code from that terminal with `claude`\.$/m);
});

test("it looks nowhere but the PATH: a Node elsewhere on the machine is not used", opts, () => {
  const home = tmp();
  fakeNode(path.join(home, ".volta", "bin"), "22.0.0");
  fakeNode(path.join(home, ".nvm", "versions", "node", "v22.0.0", "bin"), "22.0.0");
  assert.equal(launch(["x.mjs"], { env: { HOME: home } }).err, `${noNode()}\n`);
});

test("with a Node too old, it says the version it found, where, and the steps", opts, () => {
  const old = fakeNode(path.join(tmp(), "bin"), "16.20.2");
  const ran = launch(["/plugin/server/dist/server.mjs"], { pathDirs: [old] });
  assert.equal(ran.code, 127);
  assert.equal(ran.out, "");
  assert.equal(
    ran.err,
    `Coffeehouse couldn't start: it needs Node 18 or later, and Claude Code found Node 16.20.2 (${old}/node).
To fix it:
1. In a terminal, run \`node --version\`.
2. If it prints a version older than 18, install a newer Node ${INSTALL}.
3. If it prints 18 or later, your terminal has a newer Node than Claude Code sees. Start Claude Code from that terminal with \`claude\`.
4. Restart Claude Code and run /coffeehouse:start again.
`,
  );
});

test("a node that can't say its version counts as none", opts, () => {
  const dir = path.join(tmp(), "bin");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "node"), "#!/bin/sh\necho 'No version is set for command node' >&2\nexit 126\n", { mode: 0o755 });
  assert.equal(launch(["x.mjs"], { pathDirs: [dir] }).err, `${noNode()}\n`);
});

test("with no Node, every hook but the session's fails with the same message, naming the agent", opts, () => {
  // A hook that can't run fails, as a missing `node` always made it: the
  // check that holds a woken turn to Coffeehouse's tools is never passed
  // by default.
  for (const step of ["prompt", "pretool", "tool", "stop", "end", "status"]) {
    assert.deepEqual(launch(["/plugin/hooks/check-inbox.mjs", step, "--features=commands,wake"]), { code: 127, out: "", err: `${noNode()}\n` }, step);
  }
  // An agent with no slash commands is told to ask, and how to start it.
  assert.equal(launch(["/plugin/hooks/check-inbox.mjs", "prompt", "--agent=codex", "--features=wake"]).err, `${noNode("Codex", "codex", "ask for the room again")}\n`);
  assert.equal(launch(["/plugin/server/dist/server.mjs"], { env: { COFFEEHOUSE_AGENT: "grok" } }).err, `${noNode("Grok Build", "grok", "ask for the room again")}\n`);
});

// The session hook is where an agent shows a person something and tells the
// model something, and it reads both only from a hook that exits 0.
test("with no Node, the session hook shows the person the message and gives the agent the same steps", opts, () => {
  const ran = launch(["/plugin/hooks/check-inbox.mjs", "session", "--features=commands,wake"]);
  assert.equal(ran.code, 0);
  assert.equal(ran.err, "");
  const said = JSON.parse(ran.out);
  assert.equal(said.systemMessage, noNode());
  assert.equal(said.hookSpecificOutput.hookEventName, "SessionStart");
  assert.ok(said.hookSpecificOutput.additionalContext.endsWith(noNode()), "so asking for the room gets the steps, not a guess");
  // A path with a quote in it still makes JSON.
  const odd = fakeNode(path.join(tmp(), 'a "b" \\c'), "12.0.0");
  const quoted = JSON.parse(launch(["/plugin/hooks/check-inbox.mjs", "session"], { pathDirs: [odd] }).out);
  assert.ok(quoted.systemMessage.startsWith(`Coffeehouse couldn't start: it needs Node 18 or later, and Claude Code found Node 12.0.0 (${odd}/node).\nTo fix it:\n1. `));
});

test("Codex and Grok start their server and each hook through the launcher, never a bare node", () => {
  for (const adapter of ["codex", "grok"]) {
    const server = readJson(path.join(pluginRoot, "adapters", adapter, "mcp.json")).mcpServers.coffeehouse;
    assert.equal(server.command, "sh", adapter);
    assert.match(server.args[0], /(^\.|^\$\{CLAUDE_PLUGIN_ROOT\})\/scripts\/node\.sh$/, adapter);
    assert.match(server.args[1], /\/server\/dist\/server\.mjs$/, adapter);
    const hooks = readJson(path.join(pluginRoot, "adapters", adapter, "hooks.json")).hooks;
    for (const [event, groups] of Object.entries(hooks)) {
      for (const hook of groups.flatMap((g) => g.hooks)) {
        assert.match(hook.command, /^sh "\$\{CLAUDE_PLUGIN_ROOT\}\/scripts\/node\.sh" "\$\{CLAUDE_PLUGIN_ROOT\}\/hooks\/check-inbox\.mjs" \w+ /, `${adapter} ${event}`);
      }
    }
  }
});

// Claude Code's plugin directory refuses a command it can't follow, and it
// follows a shell script only when the script has no variable of its own and
// no command substitution; the launcher needs both to find Node. So Claude
// Code starts node itself. There the hooks module runs the launcher instead
// (runNode), and the line above the prompt says when there is no Node; the
// start skill has the steps.
test("Claude Code starts its server and each hook with node itself, which its plugin directory can follow", () => {
  const server = readJson(path.join(pluginRoot, "adapters", "claude-code", "mcp.json")).mcpServers.coffeehouse;
  assert.equal(server.command, "node");
  // The supervisor, which runs server/dist/server.mjs behind it and moves it
  // to a newer version mid-session (swap.test.mjs).
  assert.deepEqual(server.args, ["${CLAUDE_PLUGIN_ROOT}/server/dist/supervisor.mjs"]);
  const hooks = readJson(path.join(pluginRoot, "adapters", "claude-code", "hooks.json")).hooks;
  for (const [event, groups] of Object.entries(hooks)) {
    for (const hook of groups.flatMap((g) => g.hooks)) {
      assert.match(hook.command, /^node "\$\{CLAUDE_PLUGIN_ROOT\}\/hooks\/check-inbox\.mjs" \w+ /, event);
    }
  }
  const skill = fs.readFileSync(path.join(pluginRoot, "skills", "start", "SKILL.md"), "utf8");
  assert.match(skill, /If Coffeehouse.s `start` tool is missing/, "the line above the prompt sends a person with no Node here");
  assert.match(skill, /Node 18 or later/);
});

test("the real thing: the launcher starts this Node on a script", opts, () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, "hi.mjs"), "console.log(process.versions.node, process.argv.slice(2).join('|'));\n");
  const ran = launch([path.join(dir, "hi.mjs"), "one two", "three"], { pathDirs: [path.dirname(process.execPath)] });
  assert.equal(ran.out, `${process.versions.node} one two|three\n`);
});

// claude.ai refuses a plugin with a top-level bin/ folder, whether an
// organization uploads its zip or syncs it from GitHub, so the launcher lives
// in scripts/ and nothing may bring a bin/ back.
test("the plugin has no top-level bin/ folder, which claude.ai refuses", () => {
  assert.equal(fs.existsSync(path.join(pluginRoot, "bin")), false);
});
