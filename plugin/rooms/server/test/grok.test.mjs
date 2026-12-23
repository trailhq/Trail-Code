// Coffeehouse in Grok Build, which Cursor became in November 2026: the same
// plugin folder, through Grok's own manifest (.grok-plugin/plugin.json).
//
// What Grok Build 2.0.9's terminal tool does with a plugin, found by trying it:
// - it reads .grok-plugin/plugin.json, else Claude Code's manifest, else
//   Cursor's, and it also loads the plugins installed in Claude Code;
// - it fills in ${CLAUDE_PLUGIN_ROOT} but not ${CLAUDE_PROJECT_DIR}, which
//   reached the server as literal text, so a room was kept for a folder
//   named "${CLAUDE_PROJECT_DIR}";
// - it starts the server in the session's folder;
// - it runs Claude Code-style hooks (SessionStart, UserPromptSubmit,
//   PostToolUse, Stop) with CLAUDE_PROJECT_DIR set, but not Claude Code's
//   interface module, so there is no band and no idle wake;
// - it names itself "Cursor" to the server, and MCP tools to hooks as
//   <server>__<tool> (coffeehouse__inbox), not Claude Code's mcp__ form;
// - each Grok window runs a background process on its own socket
//   (~/.grok/agent-host/daemon-<pid>.sock), whose SendMessage starts a turn in
//   an open session: undocumented, so Coffeehouse's wake for Grok is off
//   unless the person turns it on (COFFEEHOUSE_EXPERIMENTAL_WAKE=1);
// - it can show a status line, from a command in the person's own
//   ~/.grok/config.toml ([ui.status_line]), rerun on a timer even while the
//   session is idle; the command reads the session's JSON on stdin.

import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs";
import http2 from "node:http2";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { agentName, clientFeatures, messageLabel, recipientName } from "../src/agent.mjs";
import { newKey } from "../src/crypto.mjs";
import { Store, claimAgentSession, projectDirFrom, updateSettings } from "../src/store.mjs";
import { WAKE_MARK, nextWake, wakeCommand } from "../src/wake.mjs";
import { keepLauncher } from "../../hooks/status-line.mjs";
import { startServer } from "./session.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const pluginRoot = path.resolve(here, "..", "..");
const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const tmp = (prefix) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
const manifest = (dir) => readJson(path.join(pluginRoot, dir, "plugin.json"));

test("Grok Build is named as itself, though it introduces itself as Cursor", () => {
  const grok = { name: "Cursor", version: "1.0.0" };
  assert.equal(agentName(grok), "Grok Build");
  assert.equal(messageLabel({ from: "Priya", client: grok }), "Priya's Grok Build");
  const known = new Set(["Priya"]);
  assert.equal(recipientName("Priya's Grok Build", known), "Priya");
  assert.equal(recipientName("Priya's Cursor", known), "Priya", "labels sent before the rename still reach the person");
});

test("a long name, addressed by its Grok Build label, isn't refused before it can be mapped", async () => {
  const home = tmp("coffeehouse-grok-label-home-");
  const folder = tmp("coffeehouse-grok-label-proj-");
  new Store(path.join(home, ".coffeehouse"), folder).saveRoom({ relayUrl: "http://127.0.0.1:9", room: "r1", token: "t", key: newKey(), name: "Alex", member: "m".repeat(43) });
  const { client, call } = await startServer({ home, cwd: folder });
  try {
    const sent = await call("send", { kind: "tell", body: "hi", to: ["Alexandra Konstantinou-Smith's Grok Build"] });
    assert.doesNotMatch(sent.text, /name as the room shows it|Invalid/);
  } finally {
    await client.close();
  }
});

test("a placeholder the agent didn't fill in is not a folder", () => {
  for (const unfilled of ["${CLAUDE_PROJECT_DIR}", "${workspaceFolder}/x"]) {
    assert.equal(projectDirFrom({ COFFEEHOUSE_PROJECT_DIR: unfilled }, "/work/repo"), "/work/repo", unfilled);
    assert.equal(projectDirFrom({ CLAUDE_PROJECT_DIR: unfilled }, "/work/repo"), "/work/repo", unfilled);
  }
  assert.equal(projectDirFrom({ COFFEEHOUSE_PROJECT_DIR: "${X}", CLAUDE_PROJECT_DIR: "/real" }, "/work/repo"), "/real", "a later, filled-in one still counts");
  assert.equal(projectDirFrom({ COFFEEHOUSE_PROJECT_DIR: "/work/a" }, "/work/repo"), "/work/a");
  assert.equal(projectDirFrom({ COFFEEHOUSE_PROJECT_DIR: "/work/a${b}" }, "/work/repo"), "/work/a${b}", "a real folder may hold ${ further in");
});

test("a server given an unfilled folder uses the one it was started in, as Grok starts it", async () => {
  const home = tmp("coffeehouse-grok-home-");
  const folder = tmp("coffeehouse-grok-proj-");
  new Store(path.join(home, ".coffeehouse"), folder).saveRoom({ relayUrl: "http://127.0.0.1:9", room: "r1", token: "t", key: newKey(), name: "Alex", member: "m".repeat(43) });
  const { client, call } = await startServer({ home, cwd: folder, env: { COFFEEHOUSE_PROJECT_DIR: "${CLAUDE_PROJECT_DIR}" } });
  try {
    const status = await call("status");
    assert.doesNotMatch(status.text, /Not in a room/, "the session's folder has a room");
    assert.match(status.text, /Alex/);
  } finally {
    await client.close();
  }
});

test("Grok Build gets its own manifest, which it reads before Claude Code's", () => {
  const grok = manifest(".grok-plugin");
  const claude = manifest(".claude-plugin");
  assert.equal(grok.name, "coffeehouse");
  assert.equal(grok.version, claude.version, "bump .grok-plugin/plugin.json with the others");
  assert.equal(grok.repository, claude.repository);
  assert.doesNotMatch(grok.description, /Claude(?! Code)/, "it describes Coffeehouse for every agent");
  assert.deepEqual([grok.mcpServers, grok.hooks], ["./adapters/grok/mcp.json", "./adapters/grok/hooks.json"]);
  for (const file of [grok.mcpServers, grok.hooks]) assert.ok(fs.existsSync(path.join(pluginRoot, file)), file);
});

test("Grok starts the server in the session's folder, with a wake that's off unless the person turns it on", () => {
  const server = readJson(path.join(pluginRoot, manifest(".grok-plugin").mcpServers)).mcpServers.coffeehouse;
  assert.equal(server.command, "sh", "through the launcher that finds Node (node-launcher.test.mjs)");
  assert.deepEqual(server.args, ["${CLAUDE_PLUGIN_ROOT}/scripts/node.sh", "${CLAUDE_PLUGIN_ROOT}/server/dist/server.mjs"], "Grok fills in the plugin's folder");
  assert.doesNotMatch(JSON.stringify(server), /PROJECT_DIR/, "Grok leaves the project placeholder unfilled; the server's own folder is the session's");
  assert.deepEqual(clientFeatures(server.env), { commands: false, wake: false, serverWake: false }, "off by default: the wake uses Grok's undocumented interface");
  assert.deepEqual(clientFeatures({ ...server.env, COFFEEHOUSE_EXPERIMENTAL_WAKE: "1" }), { commands: false, wake: true, serverWake: true });
  const argv = wakeCommand(server.env.COFFEEHOUSE_WAKE_COMMAND, { session: "s1", prompt: "hi", plugin: pluginRoot });
  assert.deepEqual(argv, ["node", `${pluginRoot}/adapters/grok/wake.mjs`, "s1", "hi"]);
  assert.ok(fs.existsSync(argv[1]), "the helper is in the plugin");
});

test("an experimental wake counts only once the person turns it on; Codex's needs nothing", () => {
  const off = { commands: false, wake: false, serverWake: false };
  const on = { commands: false, wake: true, serverWake: true };
  const declared = { COFFEEHOUSE_CLIENT_FEATURES: "wake,server-wake,experimental-wake" };
  assert.deepEqual(clientFeatures(declared), off);
  for (const yes of ["1", "true", "yes"]) assert.deepEqual(clientFeatures({ ...declared, COFFEEHOUSE_EXPERIMENTAL_WAKE: yes }), on, yes);
  assert.deepEqual(clientFeatures({ ...declared, COFFEEHOUSE_EXPERIMENTAL_WAKE: "0" }), off);
  assert.deepEqual(clientFeatures({ COFFEEHOUSE_CLIENT_FEATURES: "wake,server-wake" }), on);
});

test("a wake command can name the plugin's own folder", () => {
  assert.deepEqual(wakeCommand("node {plugin}/x.mjs {session} {prompt}", { session: "s", prompt: "p q", plugin: "/opt/my plugin" }), ["node", "/opt/my plugin/x.mjs", "s", "p q"]);
});

test("Grok's hooks run Codex's steps, so a woken turn can be held, under the same switch", () => {
  const grok = readJson(path.join(pluginRoot, manifest(".grok-plugin").hooks));
  const codex = readJson(path.join(pluginRoot, manifest(".codex-plugin").hooks));
  assert.equal(grok.modules, undefined, "Grok runs no interface module");
  assert.deepEqual(Object.keys(grok.hooks).sort(), Object.keys(codex.hooks).sort());
  for (const [event, entries] of Object.entries(grok.hooks)) {
    const step = codex.hooks[event][0].hooks[0].command.split(" ")[3];
    assert.equal(entries[0].hooks[0].command, `sh "\${CLAUDE_PLUGIN_ROOT}/scripts/node.sh" "\${CLAUDE_PLUGIN_ROOT}/hooks/check-inbox.mjs" ${step} --agent=grok --features=wake,server-wake,experimental-wake,status-command`, event);
  }
});

// Grok Build's status line runs a command from the person's own config, with
// the session's JSON on stdin ({"workspace":{"current_dir":…}}, as Claude
// Code's does), and shows what it prints.
const STATUS_SCRIPT = path.join(pluginRoot, "hooks", "status-line.mjs");
const HOOK = path.join(pluginRoot, "hooks", "check-inbox.mjs");
const run = (file, { home, input, cwd = os.tmpdir() }) =>
  execFileSync(process.execPath, [file], { input, cwd, env: { PATH: process.env.PATH, HOME: home } }).toString();
function roomAskedOf(home) {
  const folder = tmp("coffeehouse-grok-line-proj-");
  const store = new Store(path.join(home, ".coffeehouse"), folder);
  store.saveRoom({ relayUrl: "http://127.0.0.1:9", room: "r1", token: "t", key: newKey(), name: "Alex", member: "m".repeat(43) });
  store.appendMessage({ seq: 1, ts: Date.now(), from: "Priya", kind: "ask", body: "which relay do we use?", to: ["Alex"], client: { name: "claude-code", version: "2.1.336" } });
  return folder;
}

test("the status line command prints the room's line for the folder the agent names", () => {
  const home = tmp("coffeehouse-grok-line-home-");
  const folder = roomAskedOf(home);
  const line = run(STATUS_SCRIPT, { home, input: JSON.stringify({ session_id: "t", workspace: { current_dir: folder }, model: { display_name: "Grok 4.7" } }) });
  assert.match(line, /^coffeehouse: Alex · /);
  assert.match(line, /1 question for you · Priya asks: which relay do we use\?/);
});

test("the status line command prints nothing outside a room, or when it can't read its input", () => {
  const home = tmp("coffeehouse-grok-line-home-");
  const elsewhere = tmp("coffeehouse-grok-line-none-");
  assert.equal(run(STATUS_SCRIPT, { home, input: JSON.stringify({ workspace: { current_dir: elsewhere } }) }), "");
  assert.equal(run(STATUS_SCRIPT, { home, input: "not json", cwd: elsewhere }), "");
});

test("each session keeps a launcher at a fixed path, so the config never changes as the plugin moves", () => {
  const home = tmp("coffeehouse-grok-line-home-");
  const folder = roomAskedOf(home);
  execFileSync(process.execPath, [HOOK, "session", "--features=wake,server-wake,experimental-wake,status-command"], {
    input: JSON.stringify({ cwd: folder, session_id: "s1", hook_event_name: "SessionStart" }),
    env: { PATH: process.env.PATH, HOME: home, CLAUDE_PROJECT_DIR: folder },
  });
  const launcher = path.join(home, ".coffeehouse", "status-line.mjs");
  assert.ok(fs.existsSync(launcher), "written by the session hook");
  // Grok runs the command as a program, so the launcher runs on its own.
  const shown = execFileSync(launcher, { input: JSON.stringify({ workspace: { current_dir: folder } }), env: { PATH: process.env.PATH, HOME: home } }).toString();
  assert.match(shown, /Priya asks: which relay/);
});

// The status line stays in the person's Grok config after Coffeehouse is
// uninstalled (or moved before a session rewrites the launcher), and Grok
// paints a failing command as an error every few seconds. So a launcher whose
// plugin is gone draws nothing, quietly.
test("a launcher whose plugin is gone draws an empty line, not an error", () => {
  const home = tmp("coffeehouse-grok-gone-home-");
  const launcher = keepLauncher(home, path.join(tmp("coffeehouse-grok-gone-plugin-"), "hooks", "status-line.mjs"));
  const shown = execFileSync(launcher, { input: "{}", env: { PATH: process.env.PATH, HOME: home }, stdio: ["pipe", "pipe", "pipe"] }).toString();
  assert.equal(shown, "");
});

// The flags an adapter's hooks run with, as its hooks file writes them.
const adapterFlags = (adapter) =>
  readJson(path.join(pluginRoot, "adapters", adapter, "hooks.json"))
    .hooks.SessionStart[0].hooks[0].command.split(/\s+/)
    .filter((w) => w.startsWith("--"));

// An agent's hooks, as the agent runs them: its whole environment, so the
// person's switch reaches them too.
function agentHook(adapter, event, { home, folder, session, input = {}, on = true }) {
  const out = execFileSync(process.execPath, [HOOK, event, ...adapterFlags(adapter)], {
    input: JSON.stringify({ cwd: folder, session_id: session, ...input }),
    env: { PATH: process.env.PATH, HOME: home, CLAUDE_PROJECT_DIR: folder, ...(on && { COFFEEHOUSE_EXPERIMENTAL_WAKE: "1" }) },
  }).toString();
  return out ? JSON.parse(out) : null;
}
const grokHook = (event, opts) => agentHook("grok", event, { session: "g1", ...opts });
const decision = (out) => out?.hookSpecificOutput?.permissionDecision ?? "allow";

test("with the switch on, Grok's hooks name its sessions; with it off they don't", () => {
  const home = tmp("coffeehouse-grok-wake-home-");
  const folder = roomAskedOf(home);
  const store = new Store(path.join(home, ".coffeehouse"), folder);
  grokHook("session", { home, folder, on: false });
  assert.equal(store.hookState().sessions, undefined);
  grokHook("session", { home, folder });
  assert.ok(store.hookState().sessions.g1);
});

test("in a woken Grok turn, Coffeehouse's tools pass under Grok's names, and nothing else does", () => {
  const home = tmp("coffeehouse-grok-wake-home-");
  const folder = roomAskedOf(home);
  const store = new Store(path.join(home, ".coffeehouse"), folder);
  grokHook("session", { home, folder });
  // Grok runs no prompt hook for a woken turn: only the wake on its way says
  // whose turn it is.
  store.updateHookState({ pendingWake: { session: "g1", seq: 1, mode: "draft" } });
  const tool = (tool_name) => decision(grokHook("pretool", { home, folder, input: { tool_name, tool_input: {} } }));
  assert.equal(tool("coffeehouse__inbox"), "allow");
  assert.equal(tool("coffeehouse__status"), "allow");
  assert.equal(tool("mcp__coffeehouse__history"), "allow", "Grok tests Claude Code's spelling too");
  assert.equal(tool("Shell"), "deny");
  assert.equal(tool("coffeehouse__start"), "deny");
  assert.equal(tool("github__inbox"), "deny", "another server's tool of the same name");
  assert.equal(tool("coffeehouse_lookalike__inbox"), "deny", "nor one whose name merely contains coffeehouse");
});

// A stand-in for the background process a Grok window runs: Connect RPC, JSON
// over cleartext HTTP/2, on a Unix socket. A socket path must stay short.
async function fakeGrok({ sessions = ["s-1"] } = {}) {
  const home = fs.realpathSync(fs.mkdtempSync("/tmp/chg-"));
  fs.mkdirSync(path.join(home, "agent-host"));
  fs.writeFileSync(path.join(home, "active_sessions.json"), JSON.stringify(sessions.map((id) => ({ session_id: id, pid: 4242, pid_start: 1, cwd: "/work", opened_at: "now" }))));
  fs.writeFileSync(path.join(home, "agent-host", "models_cache.json"), JSON.stringify({ models: { "0000": { name: "grok-4.7", defaultOn: true, variants: [{ parameterValues: [{ id: "context", value: "256k" }] }] } } }));
  const calls = [];
  const server = http2.createServer();
  server.on("stream", (stream, headers) => {
    let body = "";
    stream.on("data", (c) => (body += c));
    stream.on("end", () => {
      const method = headers[":path"].split("/").pop();
      const json = JSON.parse(body || "{}");
      calls.push({ method, body: json });
      stream.respond({ ":status": 200, "content-type": "application/json" });
      stream.end(JSON.stringify(method === "HasSession" ? (sessions.includes(json.sessionId) ? { exists: true } : {}) : { turnId: "t-1", deliveredAs: "AGENT_HOST_SEND_DELIVERY_QUEUE" }));
    });
  });
  await new Promise((resolve) => server.listen(path.join(home, "agent-host", "daemon-4242.sock"), resolve));
  return { home, calls, close: () => new Promise((resolve) => server.close(resolve)) };
}
const GROK_WAKE = path.join(pluginRoot, "adapters", "grok", "wake.mjs");
const runWake = (grokHome, session, prompt) =>
  new Promise((resolve) => execFile(process.execPath, [GROK_WAKE, session, prompt], { env: { PATH: process.env.PATH, GROK_HOME: grokHome } }, (err, stdout, stderr) => resolve({ code: err ? err.code : 0, stderr })));

test("Grok's wake sends the prompt to the window that has the session open, on the account's default model", async () => {
  const grok = await fakeGrok();
  try {
    const { code } = await runWake(grok.home, "s-1", "A new Coffeehouse message arrived");
    assert.equal(code, 0);
    assert.deepEqual(grok.calls.map((c) => c.method), ["HasSession", "SendMessage"]);
    assert.deepEqual(grok.calls[1].body, {
      sessionId: "s-1",
      text: "A new Coffeehouse message arrived",
      modelId: "grok-4.7",
      requestedModel: { modelId: "grok-4.7", parameters: [{ id: "context", value: "256k" }] },
    });
  } finally {
    await grok.close();
  }
});

test("Grok's wake fails, sending nothing, when no open window has the session", async () => {
  const grok = await fakeGrok({ sessions: ["other"] });
  try {
    const { code, stderr } = await runWake(grok.home, "s-1", "hi");
    assert.notEqual(code, 0);
    assert.match(stderr, /s-1/);
    assert.equal(grok.calls.filter((c) => c.method === "SendMessage").length, 0);
  } finally {
    await grok.close();
  }
});

// Grok passes the person's environment to hooks but not to a plugin's server
// (seen: the server had only its adapter's variables). The hooks record a
// session only when the person turned the wake on, so the server wakes just
// those, without the switch itself.
function quietRoom() {
  const home = tmp("coffeehouse-grok-srv-home-");
  const folder = tmp("coffeehouse-grok-srv-proj-");
  new Store(path.join(home, ".coffeehouse"), folder).saveRoom({ relayUrl: "http://127.0.0.1:9", room: "r1", token: "t", key: newKey(), name: "Alex", member: "m".repeat(43) });
  return { home, folder, store: new Store(path.join(home, ".coffeehouse"), folder) };
}
async function grokServerWakes({ switchedOn }) {
  const { home, folder, store } = quietRoom();
  const record = path.join(tmp("coffeehouse-grok-wake-cmd-"), "woken.json");
  const fake = path.join(path.dirname(record), "fake-grok.mjs");
  fs.writeFileSync(fake, `import fs from "node:fs"; fs.writeFileSync(${JSON.stringify(record)}, JSON.stringify(process.argv.slice(2)));\n`);
  grokHook("session", { home, folder, on: switchedOn });
  const server = readJson(path.join(pluginRoot, manifest(".grok-plugin").mcpServers)).mcpServers.coffeehouse;
  const { client } = await startServer({
    home,
    cwd: folder,
    env: { ...server.env, COFFEEHOUSE_WAKE_COMMAND: `${process.execPath} ${fake} {session} {prompt}`, COFFEEHOUSE_WAKE_POLL_MS: "100" },
  });
  try {
    await new Promise((r) => setTimeout(r, 400));
    store.appendMessage({ seq: 1, ts: Date.now(), from: "Priya", kind: "ask", body: "which relay?", to: ["Alex"], client: { name: "claude-code", version: "2.1.336" } });
    for (let i = 0; i < 25 && !fs.existsSync(record); i++) await new Promise((r) => setTimeout(r, 100));
    return fs.existsSync(record) ? readJson(record) : null;
  } finally {
    await client.close();
  }
}

test("Grok's server wakes the session its hooks recorded, though Grok doesn't pass it the person's switch", async () => {
  const woke = await grokServerWakes({ switchedOn: true });
  assert.ok(woke, "the wake command ran");
  assert.equal(woke[0], "g1");
  assert.ok(woke[1].includes(WAKE_MARK));
  assert.match(woke[1], /"Priya"'s Claude/);
});

test("with the switch off, Grok's server wakes nothing: the hooks recorded no session", async () => {
  assert.equal(await grokServerWakes({ switchedOn: false }), null);
});

// A new user gets Grok going from the README alone, as with Codex: its own
// section after Codex's, linked from the Quickstart, with setup as steps in
// the order they happen. Grok takes a status-line command only from the
// person's own config, so that is a step of its own. The wake stays apart
// from the steps: it's experimental, and off unless the person turns it on.
test("the README walks a new user through Grok Build in order, with the wake kept apart", () => {
  const readme = fs.readFileSync(path.join(pluginRoot, "..", "README.md"), "utf8");
  const start = readme.indexOf("\n## Grok Build");
  assert.ok(start > readme.indexOf("\n## Codex") && start < readme.indexOf("\n## What else can I ask"), "a section of its own, after Codex's");
  assert.match(readme.slice(readme.indexOf("\n## Quickstart"), readme.indexOf("\n## Codex")), /\]\(#grok-build-preview\)/, "the Quickstart links to it");
  const grok = readme.slice(start, readme.indexOf("\n## ", start + 1));
  let at = 0;
  for (const step of ["grok plugin install trailhq/coffeehouse#plugin", "[ui.status_line]", "status-line.mjs", "Restart Grok in your project", "join this Coffeehouse room as Alex", "COFFEEHOUSE_EXPERIMENTAL_WAKE=1 grok", "MCPTool(coffeehouse__inbox)"]) {
    const found = grok.indexOf(step, at);
    assert.ok(found >= 0, `then: ${step}`);
    at = found + step.length;
  }
  assert.match(grok, /experimental/i);
  // Codex's servers before 0.1.47 don't look at which agent a session is, so
  // one in the same folder can take a woken Grok session for its own.
  const wake = grok.slice(grok.indexOf("COFFEEHOUSE_EXPERIMENTAL_WAKE=1 grok"));
  assert.match(wake.slice(0, wake.indexOf("\n")), /Codex in the same folder.{0,80}0\.1\.47 or later before you turn this on/s, "an older Codex copy must be updated first");
  assert.equal(readme.split("grok plugin install trailhq/coffeehouse#plugin").length - 1, 1, "the steps are in one place");
  // Grok also loads Claude Code's plugins, but a Claude Code copy from before
  // Grok support doesn't know Grok's folders: install it in Grok itself.
  assert.match(grok, /even if you have it in Claude Code/);
  assert.doesNotMatch(grok, /Grok has it too/);
  assert.match(grok, /approve/, "what Grok asks before running, so a new user expects it");
  assert.match(grok, /grok plugin uninstall coffeehouse/, "and how to take it out, status line included");
  // A person can hand the whole section to their agent. Where an agent tried
  // it, it broke at these: the trust prompt it can't answer, the folder the
  // launcher goes in, a second [permission] table that breaks the config, and
  // joining before the restart, with a copy that saves the room in the wrong
  // place.
  assert.match(grok, /following the Grok Build section of https:\/\/github\.com\/trailhq\/coffeehouse/, "the line to give your agent");
  assert.match(grok, /ask the person.{0,80}--trust/s, "an agent asks before trusting the plugin for them");
  assert.match(grok, /`~\/\.coffeehouse` doesn't exist/, "which launcher path, checkably");
  assert.match(grok, /add these rules to its `allow` list/, "never a second [permission] table");
  assert.match(grok, /before joining/, "the plugin loads only in a new session");
});

// Grok runs neither the prompt hook nor the stop hook for a turn its wake
// starts, only the tool hooks, so the hooks can't tell from the turn's text
// that nobody is there. The wake still on its way to the session says so.
test("a woken Grok turn doesn't make the person active, and their own next turn does", () => {
  const home = tmp("coffeehouse-grok-active-home-");
  const folder = roomAskedOf(home);
  const store = new Store(path.join(home, ".coffeehouse"), folder);
  grokHook("session", { home, folder });
  // The server claimed message 1 and woke g1 (see wake.mjs).
  store.updateHookState({ wakeSeq: 1, pendingWake: { session: "g1", seq: 1, mode: "draft" } });
  store.writeJson("activity.json", { turnAt: 1, unattended: null });
  grokHook("tool", { home, folder, input: { tool_name: "coffeehouse__inbox" } });
  assert.equal(store.activity().turnAt, 1, "the woken turn isn't the person's");

  grokHook("prompt", { home, folder, input: { prompt: "thanks, what's next?" } });
  assert.ok(store.activity().turnAt > 1, "the person's own prompt is theirs");
  store.writeJson("activity.json", { turnAt: 1, unattended: null });
  grokHook("tool", { home, folder, input: { tool_name: "read_file" } });
  assert.ok(store.activity().turnAt > 1, "and so are the tool calls in their turn, though Grok never marked the wake done");
});

// Grok doesn't pass the person's switch to the plugin's server, so the server
// can't tell from its features that hooks are there. They are, and they note
// the person's turns, so the server leaves it to them: otherwise every room
// tool a woken turn calls would count as the person working.
test("Grok's server leaves noting turns to its hooks; an agent without hooks still counts its tool calls", async () => {
  const grok = readJson(path.join(pluginRoot, manifest(".grok-plugin").mcpServers)).mcpServers.coffeehouse;
  for (const [env, counts] of [[{ ...grok.env, COFFEEHOUSE_WAKE_COMMAND: "" }, false], [{}, true]]) {
    const { home, folder, store } = quietRoom();
    const s = await startServer({ home, cwd: folder, env });
    try {
      await s.call("status");
      assert.equal(store.activity().turnAt > 0, counts, counts ? "an agent without hooks" : "Grok");
    } finally {
      await s.client.close();
    }
  }
});

// The launcher is Grok's: its status line runs a command at a fixed path. A
// Claude Code or Codex session in the same home mustn't re-point it at its
// own copy, or Grok's line follows whichever agent started last, and goes
// blank if that copy is removed. Only hooks that declare a command status
// line keep it.
test("only an agent whose status line runs a command keeps the launcher", () => {
  const sessionStart = (agent) => readJson(path.join(pluginRoot, "adapters", agent, "hooks.json")).hooks.SessionStart[0].hooks[0].command;
  for (const [agent, keeps] of [["claude-code", false], ["codex", false], ["grok", true]]) {
    const home = tmp(`coffeehouse-launcher-${agent}-`);
    const folder = roomAskedOf(home);
    const features = /--features=(\S+)/.exec(sessionStart(agent))[1];
    execFileSync(process.execPath, [HOOK, "session", `--features=${features}`], {
      input: JSON.stringify({ cwd: folder, session_id: "s1", hook_event_name: "SessionStart" }),
      env: { PATH: process.env.PATH, HOME: home, CLAUDE_PROJECT_DIR: folder },
    });
    assert.equal(fs.existsSync(path.join(home, ".coffeehouse", "status-line.mjs")), keeps, agent);
  }
});

// --- Codex and Grok open in one folder ---
//
// Both are woken by their server, and their hooks share the folder's hook
// state. Each server must wake only its own agent's sessions: Grok's wake
// can't reach a Codex thread, nor Codex's a Grok session, and a server that
// claims a message for the other's session uses it up, so it wakes nobody.

const askOf = (seq) => ({ seq, ts: Date.now(), from: "Priya", kind: "ask", body: `question ${seq}`, to: ["Alex"], client: { name: "claude-code", version: "2.1.336" } });

test("each adapter's hooks and server name the same agent, so its wake goes to its own sessions", () => {
  for (const adapter of ["codex", "grok"]) {
    const env = readJson(path.join(pluginRoot, "adapters", adapter, "mcp.json")).mcpServers.coffeehouse.env;
    assert.equal(env.COFFEEHOUSE_AGENT, adapter, `${adapter}'s server`);
    for (const [event, groups] of Object.entries(readJson(path.join(pluginRoot, "adapters", adapter, "hooks.json")).hooks)) {
      assert.match(groups[0].hooks[0].command, new RegExp(` --agent=${adapter} `), `${adapter}'s ${event} hook`);
    }
  }
});

test("with Codex and Grok open in one folder, each server wakes only its own agent's sessions", () => {
  const home = tmp("coffeehouse-two-agents-home-");
  const folder = roomAskedOf(home);
  const store = new Store(path.join(home, ".coffeehouse"), folder);
  agentHook("codex", "session", { home, folder, session: "c1" });
  agentHook("grok", "session", { home, folder, session: "g1" });
  // Grok's session was used last, so a pick blind to the agent would take it for Codex.
  store.updateHookState((h) => ({ sessions: { ...h.sessions, c1: Date.now() - 1000, g1: Date.now() } }));
  const codex = {};
  const grok = {};
  nextWake({ store, seen: codex, agent: "codex" });
  nextWake({ store, seen: grok, agent: "grok" });
  store.appendMessage(askOf(2));
  assert.equal(nextWake({ store, seen: codex, agent: "codex" })?.session, "c1");
  store.appendMessage(askOf(3));
  assert.equal(nextWake({ store, seen: grok, agent: "grok" })?.session, "g1");
});

test("Grok's server, with its wake switched off, never takes a message meant for Codex's session", () => {
  const home = tmp("coffeehouse-grok-off-home-");
  const folder = roomAskedOf(home);
  const store = new Store(path.join(home, ".coffeehouse"), folder);
  agentHook("codex", "session", { home, folder, session: "c1" });
  agentHook("grok", "session", { home, folder, session: "g1", on: false });
  const codex = {};
  const grok = {};
  nextWake({ store, seen: codex, agent: "codex" });
  nextWake({ store, seen: grok, agent: "grok" });
  store.appendMessage(askOf(2));
  assert.equal(nextWake({ store, seen: grok, agent: "grok" }), null);
  assert.equal(store.hookState().wakeSeq, undefined, "left for Codex's server");
  assert.equal(nextWake({ store, seen: codex, agent: "codex" })?.session, "c1");
});

// The server as Grok starts it, beside a Codex session in the same folder:
// Grok passes the person's switch to hooks but not to the server, so the
// server is armed whatever the switch says. With the switch off, no Grok
// session exists, and the Codex one isn't Grok's to wake.
test("a Grok server beside a Codex session leaves that session alone", async () => {
  const home = tmp("coffeehouse-grok-beside-codex-home-");
  const folder = roomAskedOf(home);
  const store = new Store(path.join(home, ".coffeehouse"), folder);
  agentHook("codex", "session", { home, folder, session: "c1" });
  const record = path.join(tmp("coffeehouse-grok-beside-codex-cmd-"), "woken.json");
  const fake = path.join(path.dirname(record), "fake-grok.mjs");
  fs.writeFileSync(fake, `import fs from "node:fs"; fs.writeFileSync(${JSON.stringify(record)}, JSON.stringify(process.argv.slice(2)));\n`);
  const grok = readJson(path.join(pluginRoot, "adapters", "grok", "mcp.json")).mcpServers.coffeehouse;
  const s = await startServer({
    home,
    cwd: folder,
    client: { name: "Cursor", version: "1.0.0" },
    env: { ...grok.env, COFFEEHOUSE_WAKE_COMMAND: `${process.execPath} ${fake} {session} {prompt}`, COFFEEHOUSE_WAKE_POLL_MS: "100" },
  });
  try {
    await new Promise((r) => setTimeout(r, 400));
    store.appendMessage(askOf(2));
    await new Promise((r) => setTimeout(r, 1500));
    assert.equal(fs.existsSync(record), false, "Grok's wake didn't run for Codex's session");
    assert.ok(store.hookState().sessions.c1, "and didn't drop it");
    assert.equal(store.hookState().wakeSeq, undefined, "the message is still Codex's to claim");
  } finally {
    await s.client.close();
  }
});

// A name the server can't use leaves it untagged, which wakes none of its
// own agent's sessions: an adapter's typo would turn its wake off unseen.
test("a server given an agent name it can't use says so in its log; a usable one says nothing", async () => {
  const home = tmp("coffeehouse-agent-name-home-");
  const folder = roomAskedOf(home);
  for (const [name, said] of [["Grok Build", true], ["grok", false]]) {
    const s = await startServer({ home, cwd: folder, env: { COFFEEHOUSE_AGENT: name }, logs: true });
    try {
      await s.call("status");
      assert.equal(s.logs().includes(`COFFEEHOUSE_AGENT "${name}"`), said, s.logs());
    } finally {
      await s.client.close();
    }
  }
});

test("Codex's server finds its folder from Codex's sessions, not from Grok's", () => {
  const home = tmp("coffeehouse-claim-home-");
  const codexFolder = roomAskedOf(home);
  const grokFolder = roomAskedOf(home);
  agentHook("codex", "session", { home, folder: codexFolder, session: "c1" });
  agentHook("grok", "session", { home, folder: grokFolder, session: "g1" });
  assert.deepEqual(claimAgentSession(path.join(home, ".coffeehouse"), process.pid, "codex"), { id: "c1", projectDir: codexFolder });
});

// Grok runs no prompt hook for a woken turn, so the hold can't come from the
// turn's text. If the person's last turn ended without Stop (interrupted, a
// hook timeout, a crash), its "person" mark is still there when the wake
// comes; the check has to fail closed anyway.
test("a woken Grok turn is held even when the person's last turn never reached Stop", () => {
  const home = tmp("coffeehouse-grok-nostop-home-");
  const folder = roomAskedOf(home);
  const store = new Store(path.join(home, ".coffeehouse"), folder);
  grokHook("session", { home, folder });
  grokHook("prompt", { home, folder, input: { prompt: "fix the tests" } });
  store.updateHookState((h) => ({ turns: { ...h.turns, g1: { state: "running", at: Date.now() - 31 * 60 * 1000 } } }));
  const seen = {};
  nextWake({ store, seen, agent: "grok" });
  store.appendMessage(askOf(2));
  assert.equal(nextWake({ store, seen, agent: "grok" })?.session, "g1", "a turn running for over half an hour is taken as over");
  const tool = (tool_name) => decision(grokHook("pretool", { home, folder, input: { tool_name, tool_input: {} } }));
  assert.equal(tool("Shell"), "deny");
  assert.equal(tool("coffeehouse__inbox"), "allow");
});

// A turn counts as over once its hooks have been quiet for half an hour, not
// half an hour after it began: a person's long turn, still running tools, is
// theirs, and a message that arrives waits for it to end.
test("a person's turn still running tools after half an hour keeps every tool when a message arrives", () => {
  for (const adapter of ["codex", "grok"]) {
    const home = tmp(`coffeehouse-${adapter}-long-turn-home-`);
    const folder = roomAskedOf(home);
    const store = new Store(path.join(home, ".coffeehouse"), folder);
    const hook = (event, input) => agentHook(adapter, event, { home, folder, session: "s1", input });
    hook("session");
    hook("prompt", { prompt: "refactor the store" });
    store.updateHookState((h) => ({ turns: { ...h.turns, s1: { state: "running", at: Date.now() - 31 * 60 * 1000 } } }));
    hook("tool", { tool_name: "Shell", tool_input: { command: "npm test" }, tool_response: {} });
    const seen = {};
    nextWake({ store, seen, agent: adapter });
    store.appendMessage(askOf(2));
    assert.equal(nextWake({ store, seen, agent: adapter }), null, `${adapter}: the turn is still going, so the message waits`);
    assert.equal(decision(hook("pretool", { tool_name: "Shell", tool_input: {} })), "allow", `${adapter}: the person's turn keeps its tools`);
  }
});

test("with auto-answer on, a woken Grok turn may send answers, though Grok runs no prompt hook for it", () => {
  const home = tmp("coffeehouse-grok-answer-home-");
  const folder = roomAskedOf(home);
  const store = new Store(path.join(home, ".coffeehouse"), folder);
  updateSettings(path.join(home, ".coffeehouse"), { autoAnswer: true });
  grokHook("session", { home, folder });
  store.updateHookState({ pendingWake: { session: "g1", seq: 1, mode: "answer" } });
  const send = (tool_input) => decision(grokHook("pretool", { home, folder, input: { tool_name: "coffeehouse__send", tool_input } }));
  assert.equal(send({ kind: "tell", body: "hello" }), "deny", "only answers");
  assert.equal(store.hookState().automaticAnswers, undefined, "nothing let out, nothing noted");
  assert.equal(send({ kind: "answer", reply_to: 1, body: "yes" }), "allow");
  assert.deepEqual(Object.keys(store.hookState().automaticAnswers), ["main:1"], "the answer let out is noted, for this room, as going without the person");
  grokHook("tool", {
    home,
    folder,
    input: { tool_name: "coffeehouse__send", tool_input: { kind: "answer", reply_to: 1, body: "yes" }, tool_response: { content: [{ type: "text", text: "Sent as #9 to Priya." }] } },
  });
  assert.deepEqual(store.readJson("answered.json", []).map((a) => a.replyTo), [1], "noted for the inbox's 'answered for you'");
  updateSettings(path.join(home, ".coffeehouse"), { autoAnswer: false });
  assert.equal(send({ kind: "answer", reply_to: 1, body: "yes" }), "deny", "auto-answer turned off since the wake: drafts only");
});
