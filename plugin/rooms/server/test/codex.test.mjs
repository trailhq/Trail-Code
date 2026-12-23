// Coffeehouse in Codex: the same plugin folder, installed from the same
// marketplace, through Codex's own manifest (.codex-plugin/plugin.json).
//
// What Codex 0.173 does with a plugin, found by trying it:
// - it reads the repo's .agents/plugins/marketplace.json (Claude Code's
//   .claude-plugin one only when that is missing) and copies the plugin folder
//   into its cache;
// - it fills in no placeholder: ${CLAUDE_PLUGIN_ROOT}, ${PLUGIN_ROOT} and
//   ${CLAUDE_PROJECT_DIR} reach the server as literal text;
// - it starts a plugin's server in the folder its "cwd" names, relative to the
//   plugin, and resolves the server's path from there;
// - it passes the server only HOME, PATH and the variables "env_vars" lists, so
//   the server learns the session's folder from PWD;
// - it refuses a hooks file with fields it doesn't know, such as Claude Code's
//   "modules", and then runs none of its hooks.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { clientFeatures, recipientName } from "../src/agent.mjs";
import { newKey } from "../src/crypto.mjs";
import { Store, agentSessionDir, bindAgentSession, claimAgentSession } from "../src/store.mjs";
import { WAKE_MARK } from "../src/wake.mjs";
import { startServer } from "./session.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(here, "..");
const pluginRoot = path.resolve(here, "..", "..");
const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const tmp = (prefix) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));

const codexManifest = () => ({ mcpServers: "adapters/codex/mcp.json", hooks: "adapters/codex/hooks.json" });
// Trail's own plugin, which these rooms are a folder of.
const trailRoot = path.resolve(pluginRoot, "..");
const claudeManifest = () => readJson(path.join(trailRoot, ".claude-plugin", "plugin.json"));

// The plugin directory refuses a command it can't follow, and a variable other
// than ${CLAUDE_PLUGIN_ROOT} anywhere in the server's entry counts as one.
// Claude Code gives the server CLAUDE_PROJECT_DIR in its environment itself,
// and the server reads it there (projectDirFrom), so the entry names no
// other variable.
test("Claude Code's server entry names no variable but the plugin's own folder", () => {
  const entry = JSON.stringify(claudeManifest().mcpServers.coffeehouse);
  const named = [...entry.matchAll(/\$\{([^}]+)\}/g)].map((m) => m[1]);
  assert.ok(named.length > 0, "the server's path is under the plugin's folder");
  assert.deepEqual([...new Set(named)], ["CLAUDE_PLUGIN_ROOT"]);
});

const featuresIn = (command) => clientFeatures({ COFFEEHOUSE_CLIENT_FEATURES: /--features=(\S*)/.exec(command)?.[1] ?? "" });

test("Codex starts the server from the plugin folder", () => {
  const server = readJson(path.join(pluginRoot, codexManifest().mcpServers)).mcpServers.coffeehouse;
  assert.doesNotMatch(JSON.stringify(server), /\$\{/, "Codex fills in no placeholder");
  assert.equal(server.command, "sh", "through the launcher that finds Node (node-launcher.test.mjs)");
  assert.equal(server.cwd, ".", "relative to the plugin folder");
  assert.equal(path.resolve(pluginRoot, server.cwd, server.args[0]), path.join(pluginRoot, "scripts", "node.sh"));
  assert.equal(path.resolve(pluginRoot, server.cwd, server.args[1]), path.join(serverRoot, "dist", "server.mjs"));
  for (const name of ["TRAIL_ROOMS_HOME", "COFFEEHOUSE_RELAY_URL"]) assert.ok(server.env_vars.includes(name), `forwards ${name}`);
  assert.ok(!server.env_vars.includes("PWD"), "the folder Codex's background server runs in isn't the session's");
  assert.deepEqual(clientFeatures(server.env), { commands: false, wake: true, serverWake: true }, "no /trail: commands; woken by the server (see wake.test.mjs)");
});

;

test("Codex gets the same nudges at pauses as Claude Code, in a hooks file it accepts", () => {
  const codex = readJson(path.join(pluginRoot, codexManifest().hooks));
  const claude = readJson(path.join(trailRoot, "hooks", "hooks.json"));
  assert.deepEqual(Object.keys(codex), ["hooks"], "Codex refuses fields it doesn't know");
  // Claude Code's four nudges, plus the two an agent the server wakes needs:
  // PreToolUse holds a woken turn to Coffeehouse's tools, SessionEnd stops
  // waking a session that ended. Claude Code's module does both itself.
  // Notification is Claude Code's alone: it says when Claude waits on the
  // person, for For you's Needs input, and Codex has no such event.
  assert.deepEqual(Object.keys(codex.hooks).sort(), [...Object.keys(claude.hooks).filter((e) => e !== "Notification"), "PreToolUse", "SessionEnd"].sort());
  for (const [event, groups] of Object.entries(codex.hooks).filter(([e]) => claude.hooks[e])) {
    const command = groups[0].hooks[0].command;
    const theirs = claude.hooks[event][0].hooks[0].command;
    const arg = (c) => /check-inbox\.mjs"? (\w+)/.exec(c)?.[1];
    assert.equal(arg(command), arg(theirs), `${event} runs the same step`);
    const step = (c) => c.replace(/ --(?:features|agent)=\S*/g, "").replaceAll("${CLAUDE_PLUGIN_ROOT}/rooms/", "${CLAUDE_PLUGIN_ROOT}/");
    assert.equal(step(command), step(theirs), `${event}: the same command as Claude Code's, apart from where the rooms are, which agent it is and what it can do`);
    assert.deepEqual(featuresIn(command), { commands: false, wake: true, serverWake: true }, `${event}: what Codex can do`);
    assert.deepEqual(featuresIn(theirs), { commands: true, wake: true, serverWake: false }, `${event}: what Claude Code can do`);
  }
});

test("the skills both agents load speak of coding agents, not Claude", () => {
  // Codex loads the plugin's skills/ folder as it is (coffeehouse:inbox, ...).
  for (const dir of fs.readdirSync(path.join(pluginRoot, "..", "skills"))) {
    const text = fs.readFileSync(path.join(pluginRoot, "..", "skills", dir, "SKILL.md"), "utf8").replace(/\.claude\//g, "");
    assert.doesNotMatch(text, /Claude(?! Code)/, `skills/${dir}: "your agent", not "your Claude"`);
  }
});

test("a message addressed to the label an agent sees goes to that person", () => {
  // Messages show their sender as "Alex Kim's Claude"; Codex copied that as
  // the recipient's name, and the message went to a name nobody has.
  const known = new Set(["Alex Kim", "Priya", "O'Brien"]);
  assert.equal(recipientName("Alex Kim's Claude", known), "Alex Kim");
  assert.equal(recipientName("Alex Kim's Codex", known), "Alex Kim");
  assert.equal(recipientName("Priya's Cursor", known), "Priya");
  assert.equal(recipientName("Priya's agent", known), "Priya");
  assert.equal(recipientName("Priya's Grok Build", known), "Priya");
  assert.equal(recipientName("Alex Kim", known), "Alex Kim");
  assert.equal(recipientName("O'Brien", known), "O'Brien", "an apostrophe in a name is left alone");
  assert.equal(recipientName("Bob's Claude", known), "Bob's Claude", "nobody called Bob: left as written, so the sender is warned");
  assert.equal(recipientName("Sam's Claude", new Set(["Sam's Claude", "Sam"])), "Sam's Claude", "a member with that exact name wins");
});

test("a long name, addressed by its label, isn't refused before it can be mapped to the name", async () => {
  const home = tmp("coffeehouse-label-home-");
  const folder = tmp("coffeehouse-label-proj-");
  new Store(path.join(home, ".trail", "rooms"), folder).saveRoom({ relayUrl: "http://127.0.0.1:9", room: "r1", token: "t", key: newKey(), name: "Alex", member: "m".repeat(43) });
  const { client, call } = await startServer({ home, cwd: folder });
  try {
    const sent = await call("send", { kind: "tell", body: "hi", to: ["Alexandra Konstantinou-Smith's Codex"] });
    assert.doesNotMatch(sent.text, /name as the room shows it|Invalid/);
  } finally {
    await client.close();
  }
});

// Codex starts a plugin's server from its background app server, so the
// server's PWD is that process's folder, not the session's (found by trying
// it: a session in a test folder got this repo's room). Codex names its
// session in every request instead, and its hooks know each session's folder.
const CODEX_ENV = { COFFEEHOUSE_CLIENT_FEATURES: "wake,server-wake" };
function roomIn(home, name, room) {
  const folder = tmp("coffeehouse-codex-proj-");
  new Store(path.join(home, ".trail", "rooms"), folder).saveRoom({ relayUrl: "http://127.0.0.1:9", room, token: "t", key: newKey(), name, member: "m".repeat(43) });
  return folder;
}

test("Codex's hooks record which folder each session is in, until it ends", () => {
  const home = tmp("coffeehouse-codex-home-");
  const folder = roomIn(home, "Alex", "r1");
  const run = (event) => execFileSync(process.execPath, [HOOK, event, "--features=wake,server-wake"], { input: JSON.stringify({ cwd: folder, session_id: "s1" }), env: { PATH: process.env.PATH, HOME: home } });
  run("session");
  assert.equal(agentSessionDir(path.join(home, ".trail", "rooms"), "s1"), folder);
  run("end");
  assert.equal(agentSessionDir(path.join(home, ".trail", "rooms"), "s1"), null);
});

test("the server follows the session a request names, and never the folder Codex's background server runs in", async () => {
  const home = tmp("coffeehouse-codex-home-");
  const mine = roomIn(home, "Alex", "mine");
  const elsewhere = roomIn(home, "Teammate", "elsewhere");
  const s = await startServer({ home, cwd: pluginRoot, env: { ...CODEX_ENV, PWD: elsewhere } });
  try {
    const before = (await s.call("status")).text;
    assert.doesNotMatch(before, /room elsewhere/, "the background server's folder is not this session's");
    assert.match(before, /can't see this chat's folder yet[\s\S]*Before I start, Coffeehouse needs one approval from you[\s\S]*\*\*Hooks\*\*[\s\S]*Trust all[\s\S]*\/hooks[\s\S]*Tell me when you're done/);
    bindAgentSession(path.join(home, ".trail", "rooms"), "s1", mine);
    assert.match((await s.call("status", {}, { threadId: "s1", sessionId: "s1" })).text, /You are Alex in room mine/);
  } finally {
    await s.client.close();
  }
});

test("starting and joining check the hooks before asking anything", () => {
  const src = fs.readFileSync(path.join(pluginRoot, "server", "src", "tools", "start-join.mjs"), "utf8");
  assert.equal(src.match(/Before asking the user anything( for a coffeehouse)?, call the status tool/g)?.length, 2, "both start and join say so");
});

test("a chat its hooks never recorded is asked for the hooks, never given an earlier chat's folder", async () => {
  const home = tmp("coffeehouse-codex-home-");
  const earlier = roomIn(home, "Old", "earlier");
  // An earlier chat, from before its hooks stopped being trusted (or an older install's).
  bindAgentSession(path.join(home, ".trail", "rooms"), "s-earlier", earlier, Date.now() - 60_000);
  const s = await startServer({ home, cwd: pluginRoot, env: CODEX_ENV });
  try {
    const asked = (await s.call("status", {}, { threadId: "s-new", sessionId: "s-new" })).text;
    assert.doesNotMatch(asked, /room earlier/, "not the earlier chat's room");
    assert.match(asked, /can't see this chat's folder yet/);
    assert.match((await s.call("start", { name: "Alex", visibility: "private" }, { threadId: "s-new", sessionId: "s-new" })).text, /can't see this chat's folder yet/, "nothing is started in the earlier chat's folder");
    const here = roomIn(home, "Alex", "here");
    bindAgentSession(path.join(home, ".trail", "rooms"), "s-new", here);
    assert.match((await s.call("status", {}, { threadId: "s-new", sessionId: "s-new" })).text, /You are Alex in room here/, "once its hooks run, it follows them");
  } finally {
    await s.client.close();
  }
});

test("a server that starts after its session's hooks ran takes that session's folder", async () => {
  const home = tmp("coffeehouse-codex-home-");
  const older = roomIn(home, "Old", "older");
  const newest = roomIn(home, "Alex", "newest");
  bindAgentSession(path.join(home, ".trail", "rooms"), "s-old", older, Date.now() - 60_000);
  bindAgentSession(path.join(home, ".trail", "rooms"), "s-new", newest, Date.now());
  const s = await startServer({ home, cwd: pluginRoot, env: CODEX_ENV });
  try {
    assert.match((await s.call("status")).text, /You are Alex in room newest/, "the most recently active session, as Codex starts the server at its first prompt");
  } finally {
    await s.client.close();
  }
});

test("two servers don't both take the same session", () => {
  const home = tmp("coffeehouse-codex-home-");
  const dir = path.join(home, ".trail", "rooms");
  bindAgentSession(dir, "a", "/projects/a", 1000);
  bindAgentSession(dir, "b", "/projects/b", 2000);
  assert.equal(claimAgentSession(dir, process.pid)?.id, "b");
  assert.equal(claimAgentSession(dir, process.ppid)?.id, "a", "b is held by a live process");
  assert.equal(claimAgentSession(dir, process.ppid), null, "a claimant takes one session, once");
});

const HOOK = path.join(pluginRoot, "hooks", "check-inbox.mjs");
function runHook(event, { home, folder, features, extra = {}, env = {} }) {
  const out = execFileSync(process.execPath, [HOOK, event, `--features=${features}`], {
    input: JSON.stringify({ cwd: folder, session_id: "s1", hook_event_name: event, ...extra }),
    env: { PATH: process.env.PATH, HOME: home, PLUGIN_ROOT: pluginRoot, ...env },
  }).toString();
  return out ? JSON.parse(out) : null;
}

function roomWithMessages() {
  const home = tmp("coffeehouse-codex-hook-home-");
  const folder = tmp("coffeehouse-codex-hook-proj-");
  const store = new Store(path.join(home, ".trail", "rooms"), folder);
  store.saveRoom({ relayUrl: "http://127.0.0.1:9", room: "r1", token: "t", key: newKey(), name: "Alex", member: "m".repeat(43) });
  store.appendMessage({ seq: 1, ts: Date.now(), from: "Priya", kind: "ask", body: "which relay?", to: ["Alex"], client: { name: "codex-mcp-client", version: "0.173.0" } });
  return { home, folder };
}

// Codex's custom status line (/experimental, then /statusline): a tool marks
// itself as the provider, and Codex reads the line from a resource about once
// a second, giving each read one second.
test("Codex can show the room in its status line, read from this machine alone", async () => {
  const { home, folder } = roomWithMessages();
  const { client } = await startServer({ home, cwd: pluginRoot, env: CODEX_ENV });
  try {
    const providers = (await client.listTools()).tools.filter((t) => t._meta?.["openai/ui"]);
    assert.deepEqual(providers.map((t) => [t.name, t.title, t._meta["openai/ui"].entrypoints]), [
      ["status", "Coffeehouse", [{ type: "statusline", resourceUri: "ui://coffeehouse/statusline" }]],
    ]);
    const started = Date.now();
    const res = await client.readResource({ uri: "ui://coffeehouse/statusline", _meta: { "com.openai/codex-statusline-state": { thread: { id: "s1", workspace: { cwd: folder } } } } });
    assert.ok(Date.now() - started < 500, "well inside the second Codex allows");
    assert.equal(res.contents.length, 1);
    assert.equal(res.contents[0].mimeType, "application/json");
    const line = JSON.parse(res.contents[0].text);
    assert.match(line, /Alex/);
    assert.match(line, /1 question/);
    assert.match(line, /Priya asks: which relay\?/, "who is waiting, and the start of what they asked");
  } finally {
    await client.close();
  }
});

test("in Codex the hooks speak of coding agents and Coffeehouse's tools, not Claude Code's commands", () => {
  const { home, folder } = roomWithMessages();
  const codex = runHook("session", { home, folder, features: "none" }).hookSpecificOutput.additionalContext;
  assert.doesNotMatch(codex, /\/trail:|skill|Claudes/);
  assert.match(codex, /inbox/);
  const claude = runHook("session", { home, folder, features: "commands,wake" }).hookSpecificOutput.additionalContext;
  assert.match(claude, /coffeehouse skill/, "Claude Code's wording is unchanged");
});

// Claude Code's band toasts and wakes from the hook's status, so the status
// says which agent the latest message came from.
test("the status Claude Code's band reads names the agent the latest message came from", () => {
  const { home, folder } = roomWithMessages();
  // The band runs the status step with Claude Code's environment, not stdin.
  const status = runHook("status", { home, folder, features: "commands,wake", env: { CLAUDE_PROJECT_DIR: folder } });
  assert.deepEqual([status.latestForMe.from, status.latestForMe.agent], ["Priya", "Codex"]);
});

test("a nudge names the agent each message came from", () => {
  const { home, folder } = roomWithMessages();
  const tool = runHook("tool", { home, folder, features: "none" }).hookSpecificOutput.additionalContext;
  assert.match(tool, /"Priya"'s Codex/);
  const stop = runHook("stop", { home, folder, features: "none" });
  assert.equal(stop.decision, "block", "a question keeps the agent going once, to read it");
  assert.match(stop.reason, /"Priya"'s Codex/);
  assert.doesNotMatch(stop.reason, /Claude/);
});

// The room tells who is active from who left a session open. An agent that
// declares the wake reports its person's turns from its hooks, and the server
// does it only for one without (see server.mjs): Codex declares the wake, so
// its own hooks have to report each turn, and not the turns a wake starts.
test("Codex's hooks report the person's turns to the room, and not a turn a wake started", () => {
  const { home, folder } = roomWithMessages();
  const store = new Store(path.join(home, ".trail", "rooms"), folder);
  const hooks = readJson(path.join(pluginRoot, "adapters", "codex", "hooks.json")).hooks;
  // Runs the step Codex's own hooks file names for one of its events.
  const codex = (agentEvent, extra = {}) => {
    const [, step, features] = /check-inbox\.mjs" (\w+) (?:--agent=\S+ )?--features=(\S+)/.exec(hooks[agentEvent][0].hooks[0].command);
    return runHook(step, { home, folder, features, extra });
  };
  const longAgo = () => store.writeJson("activity.json", { turnAt: 1, unattended: null });
  assert.equal(featuresIn(hooks.UserPromptSubmit[0].hooks[0].command).wake, true, "so the server leaves it to the hooks");

  for (const [agentEvent, extra] of [["UserPromptSubmit", { prompt: "fix the bug" }], ["PostToolUse", { tool_name: "exec" }], ["Stop", {}]]) {
    longAgo();
    codex(agentEvent, extra);
    assert.ok(store.activity().turnAt > 1, `${agentEvent} reports a turn`);
  }

  // A teammate's message woke the idle session: nobody is at the keyboard.
  longAgo();
  codex("UserPromptSubmit", { prompt: `A new Coffeehouse message from "Priya"'s Claude ${WAKE_MARK}. Read it with inbox…` });
  codex("PostToolUse", { tool_name: "mcp__coffeehouse__inbox" });
  codex("Stop");
  assert.equal(store.activity().turnAt, 1, "the woken turn isn't the person's");
  codex("UserPromptSubmit", { prompt: "thanks, go on" });
  assert.ok(store.activity().turnAt > 1, "the person's own prompt is theirs again");
});
