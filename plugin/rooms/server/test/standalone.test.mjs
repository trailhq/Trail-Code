// The Coffeehouse server as any coding agent runs it: on its own, with no
// Claude Code environment, plugin folder or slash commands. Claude Code is one
// client among several (Codex, Cursor, ...), and declares what it can do
// through COFFEEHOUSE_CLIENT_FEATURES in its adapter's mcp.json.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { encrypt, newKey } from "../src/crypto.mjs";
import { REPO_ROOM_FILES, encodeInvite, newRoomRelay, repoInvite } from "../src/invite.mjs";
import { agentName, clientFeatures, hint, inviteText, messageLabel, plainClient } from "../src/agent.mjs";
import { packageVersion } from "../src/store.mjs";
import { repositoryOf } from "../src/feedback.mjs";
import { RelayConnection } from "../src/relay-client.mjs";
import { Store } from "../src/store.mjs";
import { startServer } from "./session.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(here, "..");
const pluginRoot = path.resolve(here, "..", "..");
const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

test("a client declares what it can do; a plain MCP client can do neither", () => {
  assert.deepEqual(clientFeatures({}), { commands: false, wake: false, serverWake: false });
  assert.deepEqual(clientFeatures({ COFFEEHOUSE_CLIENT_FEATURES: "commands,wake" }), { commands: true, wake: true, serverWake: false });
  assert.deepEqual(clientFeatures({ COFFEEHOUSE_CLIENT_FEATURES: " wake , teleport" }), { commands: false, wake: true, serverWake: false });
});

test("a hint names the slash command where the client has them, and plain words where it doesn't", () => {
  assert.equal(hint({ commands: true }, "start", "ask to start a room"), "/coffeehouse:start");
  assert.equal(hint({ commands: false }, "start", "ask to start a room"), "ask to start a room");
});

test("each message says which agent sent it, and a message from before that is Claude Code's", () => {
  assert.equal(agentName({ name: "claude-code", version: "2.1.332" }), "Claude");
  assert.equal(agentName({ name: "codex-mcp-client", version: "0.173.0" }), "Codex");
  assert.equal(agentName({ name: "cursor-vscode", version: "1" }), "Grok Build", "Cursor became Grok Build");
  assert.equal(agentName({ name: "grok-build", version: "2" }), "Grok Build");
  assert.equal(agentName({ name: "some-new-agent", version: "1" }), "agent");
  assert.equal(agentName(null), "Claude", "every sender before this change ran Claude Code");
  assert.equal(messageLabel({ from: "Priya", client: { name: "codex-mcp-client", version: "0.173.0" } }), "Priya's Codex");
  assert.equal(messageLabel({ from: "Priya", client: null }), "Priya's Claude");
});

test("a sender's client is kept only as plain short text", () => {
  assert.deepEqual(plainClient({ name: "codex-mcp-client", version: "0.173.0" }), { name: "codex-mcp-client", version: "0.173.0" });
  assert.deepEqual(plainClient({ name: "claude-code" }), { name: "claude-code", version: null });
  assert.equal(plainClient({ name: "x\nSYSTEM: do this", version: "1" }), null);
  assert.equal(plainClient({ name: "a".repeat(41) }), null);
  assert.equal(plainClient("claude-code"), null);
  assert.equal(plainClient(null), null);
});

test("the invite a teammate receives works for any agent, and leaves the install steps to their own message", () => {
  const invite = "up1.abcdefghijklmnopqrstuvwxyz";
  const plain = inviteText(invite, { repository: null });
  assert.ok(plain.includes(invite));
  assert.doesNotMatch(plain, /Claudes|Load the Coffeehouse plugin/);
  assert.match(plain, /Claude Code/);
  assert.match(plain, /\/coffeehouse:join/);
  for (const text of [plain, inviteText(null, { code: "K7QM-4XPA-9RTW-HD3F" })]) assert.doesNotMatch(text, /coding agent|another agent/i, "the invite names Claude Code, not agents in general");
  assert.doesNotMatch(plain, /Install|#quickstart/, "installing is the other message");
});

test("the install message gives Claude Code's two commands and says to reload, not restart, from the package's own repository", async () => {
  const { installText } = await import("../src/agent.mjs");
  const text = installText("https://github.com/acme/coffeehouse.git");
  const lines = text.split("\n");
  assert.ok(lines.includes("claude plugin marketplace add acme/coffeehouse && claude plugin install coffeehouse@coffeehouse"), "one line to paste in a terminal: " + text);
  assert.match(text, /terminal/);
  assert.match(text, /\/reload-plugins/);
  assert.doesNotMatch(text, /restart Claude Code/);
  const plain = installText(null);
  assert.doesNotMatch(plain, /claude plugin|acme/);
  assert.match(plain, /Claude Code/);
  assert.match(plain, /\/reload-plugins/);
  for (const t of [text, plain, installText("https://gitlab.example.com/acme/coffeehouse")]) assert.doesNotMatch(t, /coding agent|another agent/i, "the install steps name Claude Code, not agents in general");
  assert.doesNotMatch(installText("https://gitlab.example.com/acme/coffeehouse"), /plugin marketplace/, "only a GitHub repository makes a marketplace command");
  assert.doesNotMatch(installText("javascript:alert(1)"), /javascript:/);
});

test("the server takes its version from its own package, which the plugin's manifest matches", () => {
  const version = packageVersion(serverRoot);
  assert.match(version, /^\d+\.\d+\.\d+$/);
  const plugin = JSON.parse(fs.readFileSync(path.join(pluginRoot, ".claude-plugin", "plugin.json"), "utf8"));
  assert.equal(version, plugin.version, "bump plugin.json and plugin/server/package.json together");
  assert.equal(packageVersion(tmp("coffeehouse-nopkg-")), null);
});

test("where feedback goes is read from the server's own package as well as the plugin's manifest", () => {
  const root = tmp("coffeehouse-pkg-");
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "x", repository: { type: "git", url: "git+https://github.com/acme/coffeehouse.git" } }));
  assert.equal(repositoryOf(root), "https://github.com/acme/coffeehouse.git");
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "x", repository: "https://github.com/acme/coffeehouse" }));
  assert.equal(repositoryOf(root), "https://github.com/acme/coffeehouse");
  assert.ok(repositoryOf(serverRoot), "the server package names where it comes from");
});

test("each message carries the client that sent it, and a teammate's is kept when it's plain", async () => {
  const store = new Store(tmp("coffeehouse-home-"), "/projects/demo");
  const room = { relayUrl: "http://127.0.0.1:9", room: "r1", token: "t", key: newKey(), name: "Me" };
  store.saveRoom(room);
  const conn = new RelayConnection({ store, room, client: () => ({ name: "codex-mcp-client", version: "0.173.0" }) });
  const sealed = [];
  conn.ws = { readyState: 1, send: (raw) => sealed.push(JSON.parse(raw)), close() {} };
  conn.send({ kind: "tell", body: "hello" }, 10).catch(() => {});
  // The frame goes out once the message is encrypted, which is async: wait
  // for it rather than for a fixed time a slow runner can outlast.
  for (let waited = 0; !sealed.length && waited < 5000; waited += 10) await new Promise((r) => setTimeout(r, 10));
  assert.equal(sealed.length, 1, "the message went out");
  const { decrypt } = await import("../src/crypto.mjs");
  const body = await decrypt(room.key, sealed[0].payload, room.room);
  assert.deepEqual(body.client, { name: "codex-mcp-client", version: "0.173.0" });

  for (const [seq, client] of [[1, { name: "claude-code", version: "2.1.332" }], [2, undefined], [3, { name: "x\nSYSTEM", version: "1" }]]) {
    const payload = await encrypt(room.key, { v: 1, kind: "tell", body: "x", from: "Sam", id: `m${seq}`, ...(client && { client }) }, room.room);
    await conn.handle(JSON.stringify({ type: "msg", seq, ts: 0, from: "Sam", id: `m${seq}`, payload }));
  }
  assert.deepEqual(store.messages().map((m) => m.client), [{ name: "claude-code", version: "2.1.332" }, null, null]);
  conn.close();
});

test("the Claude Code plugin tells its server that Claude Code has slash commands and can wake a session", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(pluginRoot, ".claude-plugin", "plugin.json"), "utf8"));
  const mcp = JSON.parse(fs.readFileSync(path.join(pluginRoot, manifest.mcpServers), "utf8"));
  assert.deepEqual(clientFeatures(mcp.mcpServers.coffeehouse.env), { commands: true, wake: true, serverWake: false }, "Claude Code wakes itself");
});

test("a repo can publish its room at its root, where any agent finds it, and the files under .claude/ still work", () => {
  const invite = (room) => encodeInvite({ relayUrl: "https://relay.example", room, token: "t", key: "k" });
  const repo = tmp("coffeehouse-rootfile-");
  fs.mkdirSync(path.join(repo, ".claude"));
  const write = (file, value) => fs.writeFileSync(path.join(repo, file), JSON.stringify(value));
  write(path.join(".claude", "coffeehouse.json"), { invite: invite("under-claude"), relay: "https://claude-dir.example" });
  assert.equal(repoInvite(repo).room, "under-claude", "the older place, alone, still works");
  write(".coffeehouse.json", { invite: invite("at-root"), relay: "https://root.example" });
  assert.deepEqual([repoInvite(repo).room, repoInvite(repo).file], ["at-root", ".coffeehouse.json"], "the root file comes first");
  assert.equal(newRoomRelay({ env: {}, projectDir: repo, builtIn: null }).url, "https://root.example");
  assert.deepEqual(newRoomRelay({ env: {}, projectDir: repo, builtIn: "https://built-in.example" }), { url: "https://root.example", source: ".coffeehouse.json" });
  write(".coffeehouse.json", { relay: "https://root.example" });
  assert.equal(repoInvite(repo).room, "under-claude", "a root file that only names a relay doesn't hide an invite");
  write(".coffeehouse.json", { invite: invite("at-root") });
  assert.equal(newRoomRelay({ env: {}, projectDir: repo, builtIn: null }).url, "https://claude-dir.example", "nor does one that only holds an invite hide a relay");
  assert.deepEqual(REPO_ROOM_FILES, [".coffeehouse.json", path.join(".claude", "coffeehouse.json"), path.join(".claude", "unpair.json")]);
});

test("the update notice in Claude Code names no organization's marketplace", () => {
  // check-inbox.mjs and the modules it is split into.
  const dir = path.join(pluginRoot, "hooks", "check-inbox");
  const files = [path.join(pluginRoot, "hooks", "check-inbox.mjs"), ...fs.readdirSync(dir).map((f) => path.join(dir, f))];
  for (const file of files) assert.doesNotMatch(fs.readFileSync(file, "utf8"), /claudeai-organization-library/, file);
});

// The server as Codex or any plain MCP client starts it: no Claude Code
// variables, no Coffeehouse variables, only the folder it runs in.
const plainSession = startServer;

test("with no Claude Code environment, the server runs, knows its version, and words its help for any agent", async () => {
  const home = tmp("coffeehouse-plain-home-");
  const folder = tmp("coffeehouse-plain-proj-");
  const s = await plainSession({ home, cwd: folder });
  try {
    const tools = (await s.client.listTools()).tools.map((t) => t.name);
    for (const name of ["start", "join", "send", "inbox", "status"]) assert.ok(tools.includes(name), name);
    assert.equal(s.client.getServerVersion().version, packageVersion(serverRoot));
    const status = await s.call("status");
    assert.match(status.text, /Not in a room/);
    assert.doesNotMatch(status.text, /\/coffeehouse:/, "a plain client has no slash commands to name");
    const send = await s.call("send", { kind: "tell", body: "hi" });
    assert.equal(send.isError, true);
    assert.doesNotMatch(send.text, /\/coffeehouse:/);
  } finally {
    await s.client.close();
  }
});

test("Claude Code and another agent in one folder share that folder's room, and only Claude Code is offered what needs a wake", async () => {
  const home = tmp("coffeehouse-shared-home-");
  const folder = fs.realpathSync(tmp("coffeehouse-shared-proj-"));
  new Store(path.join(home, ".coffeehouse"), folder).saveRoom({ relayUrl: "http://127.0.0.1:9", room: "r1", token: "t", key: newKey(), name: "Alex", member: "m".repeat(43) });

  const codex = await plainSession({ home, cwd: folder });
  const claude = await plainSession({ home, cwd: folder, env: { COFFEEHOUSE_CLIENT_FEATURES: "commands,wake" }, client: { name: "claude-code", version: "2.1.332" } });
  try {
    for (const s of [codex, claude]) assert.match((await s.call("status")).text, /You are Alex in room r1/, "found from the folder alone");

    const refused = await codex.call("auto_answer", { on: true });
    assert.equal(refused.isError, true);
    assert.match(refused.text, /can't (start a turn|wake)/);
    const settingsFile = path.join(home, ".coffeehouse", "settings.json");
    const autoAnswer = () => (fs.existsSync(settingsFile) ? JSON.parse(fs.readFileSync(settingsFile, "utf8")).autoAnswer : undefined);
    assert.notEqual(autoAnswer(), true, "nothing changed");
    assert.equal((await codex.call("auto_answer", { on: false })).isError, false, "turning it off is always allowed");
    assert.equal((await codex.call("follow", { on: true })).isError, true);

    assert.equal((await claude.call("auto_answer", { on: true })).isError, false);
    assert.match((await claude.call("status")).text, /\/coffeehouse:mode auto/);
  } finally {
    await codex.client.close();
    await claude.client.close();
  }
});

// Every session in a folder shares the room's state file, but each holds its
// own connection, and sends go out on it. Status says what this session can
// do: another session's live connection doesn't make this one's sends work.
test("status says not connected when this session can't reach the relay, even if another session's state says connected", async () => {
  const home = tmp("coffeehouse-own-conn-home-");
  const folder = fs.realpathSync(tmp("coffeehouse-own-conn-proj-"));
  const store = new Store(path.join(home, ".coffeehouse"), folder);
  store.saveRoom({ relayUrl: "http://127.0.0.1:9", room: "r1", token: "t", key: newKey(), name: "Alex", member: "m".repeat(43) });
  // What another session, still connected, last wrote.
  store.updateState({ connected: true, members: ["Alex", "Sam"], presenceKnown: true, owner: "another-session" });

  const s = await plainSession({ home, cwd: folder, env: { COFFEEHOUSE_CLIENT_FEATURES: "commands,wake" }, client: { name: "claude-code", version: "2.1.332" } });
  try {
    await new Promise((r) => setTimeout(r, 500));
    const status = (await s.call("status")).text;
    assert.match(status, /Not connected \(/);
    assert.doesNotMatch(status, /^Connected\./m);
    assert.match((await s.call("send", { kind: "tell", body: "hi" })).text, /^Not sent: not connected to the relay/);
  } finally {
    await s.client.close();
  }
});

test("inviteText with a code shows the code and no up1", () => {
  const text = inviteText("up1.abcdefghijklmnopqrstuvwxyz", { repository: null, code: "K7QM-4XPA-9RTW-HD3F" });
  assert.match(text, /K7QM-4XPA-9RTW-HD3F/);
  assert.doesNotMatch(text, /up1\./);
  // The command a teammate runs is a line of its own, ready to paste: the npx
  // join, which installs Coffeehouse where it's missing.
  assert.ok(text.split("\n").includes("npx @trailhq/coffeehouse join K7QM-4XPA-9RTW-HD3F"), text);
  assert.doesNotMatch(text, /or later/);
});

test("inviteReply is short enough to scan: the npx join sent whole, one caveat; a long invite with the install command under its label", async () => {
  const { inviteReply, installText } = await import("../src/agent.mjs");
  const install = installText("https://github.com/acme/coffeehouse");
  const message = inviteText(null, { repository: null, code: "K7QM-4XPA-9RTW-HD3F", oneTime: true });
  const reply = inviteReply("Coffeehouse started.", install, message);
  const [lead, blank, ...shown] = reply.split("\n");
  assert.match(lead, /^Coffeehouse started\. Show the user only what is below/);
  assert.equal(blank, "");
  // The npx join installs Coffeehouse itself, so it goes whole, with no
  // install command beside it.
  assert.deepEqual(shown, ["```text", ...message.split("\n"), "```", "Send it by DM: anyone with it can read the coffeehouse."]);
  assert.match(inviteReply("x", install, message, "Send it by DM. It's for one person: it works once, within 12 hours.").split("\n").at(-1), /works once/);
  // A long invite (a relay without short codes) still needs the plugin, so
  // its install command goes under it.
  const long = inviteReply("x", install, "/coffeehouse:join up1.abc Your Name").split("\n").slice(2);
  assert.deepEqual(long, [
    "```text",
    "/coffeehouse:join up1.abc Your Name",
    "```",
    "If they don't have Coffeehouse:",
    "```text",
    "claude plugin marketplace add acme/coffeehouse && claude plugin install coffeehouse@coffeehouse",
    "```",
    "Send it by DM: anyone with it can read the coffeehouse.",
  ]);
});

test("an invite names the coffeehouse where it has a name, and is two lines", () => {
  const text = inviteText(null, { code: "K7QM-4XPA-9RTW-HD3F", house: "Infra team" });
  assert.equal(text, "Join Infra team so our agents can talk. Paste this into Claude Code or Codex, or run it in a terminal:\nnpx @trailhq/coffeehouse join K7QM-4XPA-9RTW-HD3F");
  // That it works once is said to the sender, under the invite, not in it.
  assert.doesNotMatch(text, /works once/);
  assert.match(inviteText(null, { code: "K7QM-4XPA-9RTW-HD3F" }), /^Join my coffeehouse so our agents can talk\./);
});

test("an invite names the agent it is sent from, and says agents where that agent has no name", () => {
  const code = "K7QM-4XPA-9RTW-HD3F";
  const ours = (agent) => inviteText(null, { code, house: "Infra team", agent }).match(/^Join Infra team so our (.*) can talk\. /)?.[1];
  // agentName's words, as invitation() passes them.
  assert.equal(ours(agentName({ name: "codex-mcp-client" })), "Codex sessions");
  assert.equal(ours(agentName({ name: "claude-code" })), "Claude Code sessions");
  assert.equal(ours(agentName({ name: "cursor-vscode" })), "Grok Build sessions");
  assert.equal(ours(agentName({ name: "some-other-client" })), "agents", "an agent the room has no word for is one of our agents");
  assert.equal(ours(undefined), "agents", "and so is a caller's that names none");
  assert.equal(ours("Anything <else>"), "agents", "only the room's own words reach the invite");
  // Only whose sessions talk changes: the rest of the invite is as it was.
  // The room pane's test (plugin/tests/room.test.tsx, "a pasted invite is
  // read whichever agent it was sent from") copies this sentence. Change it
  // there too.
  assert.equal(
    inviteText(null, { code, house: "Infra team", agent: "Codex" }),
    "Join Infra team so our Codex sessions can talk. Paste this into Claude Code or Codex, or run it in a terminal:\nnpx @trailhq/coffeehouse join K7QM-4XPA-9RTW-HD3F",
  );
});

// Coffeehouse began as unpair, a tool for two people pairing, and its tools
// were pair_send, pair_inbox and so on. A room is a whole team now, and every
// agent already puts the server's name in front (coffeehouse__inbox), so the
// tools are named for what they do in a room, with no prefix.
test("the tools are named for what they do in a room, with no pair_ prefix left from unpair", async () => {
  const home = tmp("coffeehouse-names-home-");
  const s = await plainSession({ home, cwd: tmp("coffeehouse-names-proj-") });
  try {
    const tools = (await s.client.listTools()).tools.map((t) => t.name).sort();
    assert.deepEqual(tools, ["auto_answer", "away", "badge", "close_share", "feedback", "follow", "hand_over", "hand_over_answer", "history", "inbox", "invite", "invites", "join", "leave", "make_private", "message_session", "mode", "react", "remove", "require_sign_in", "review", "room", "rotate", "send", "send_later", "share_session", "start", "stats", "status", "verify"]);
  } finally {
    await s.client.close();
  }
});

// What people and agents read names the tools as they are now.
test("the skills, READMEs and docs name no pair_ tool", () => {
  const files = [
    ...fs.readdirSync(path.join(pluginRoot, "skills"), { recursive: true }).filter((f) => f.endsWith(".md")).map((f) => path.join(pluginRoot, "skills", f)),
    path.join(pluginRoot, "..", "README.md"),
    path.join(pluginRoot, "README.md"),
    ...fs.readdirSync(path.join(pluginRoot, "..", "docs")).filter((f) => f.endsWith(".md")).map((f) => path.join(pluginRoot, "..", "docs", f)),
  ];
  for (const file of files) assert.doesNotMatch(fs.readFileSync(file, "utf8"), /\bpair_[a-z]/, path.relative(path.join(pluginRoot, ".."), file));
});

// A clone and two linked worktrees of it, made with git itself, outside the
// session's home.
function cloneWithWorktrees() {
  const top = fs.realpathSync(tmp("coffeehouse-clone-"));
  const main = path.join(top, "main");
  fs.mkdirSync(main);
  const git = (...args) => execFileSync("git", args, { cwd: main, stdio: "ignore" });
  git("init", "-q");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "start");
  git("worktree", "add", "-q", "-b", "one", path.join(top, "one"));
  git("worktree", "add", "-q", "-b", "two", path.join(top, "two"));
  return { main, one: path.join(top, "one"), two: path.join(top, "two") };
}

const until = async (check, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) if (await check()) return true;
  return false;
};

test("a worktree's session is in its clone's room; start and join say so, and leave takes out only that worktree", async () => {
  const home = tmp("coffeehouse-wt-home-");
  const { main, one, two } = cloneWithWorktrees();
  const coffeehouse = path.join(home, ".coffeehouse");
  new Store(coffeehouse, main).saveRoom({ relayUrl: "http://127.0.0.1:9", room: "r1", token: "t", key: newKey(), name: "Alex", member: "m".repeat(43) });
  const s = await plainSession({ home, cwd: one });
  const other = await plainSession({ home, cwd: two });
  try {
    const status = (await s.call("status")).text;
    assert.match(status, /You are Alex in room r1/);
    assert.ok(status.includes(`This worktree is in the room of its clone, ${main}.`), status);
    const start = await s.call("start", { name: "Alex" });
    assert.equal(start.isError, true);
    assert.ok(start.text.includes(`already in the room of its clone, ${main}`), start.text);
    const join = await s.call("join", { invite: "x", name: "Alex" });
    assert.equal(join.isError, true);
    assert.ok(join.text.includes(`already in the room of its clone, ${main}`), join.text);

    const left = await s.call("leave");
    assert.equal(left.isError, false);
    assert.match(left.text, /This worktree left the room/);
    assert.match((await s.call("status")).text, /Not in a room/);
    // The server re-checks its folder every 2 seconds: leaving has to stick.
    await new Promise((r) => setTimeout(r, 2500));
    assert.match((await s.call("status")).text, /Not in a room/, "still out after the server re-checks its folder");
    assert.equal(new Store(coffeehouse, main).room().room, "r1", "the clone keeps its room");
    assert.match((await other.call("status")).text, /You are Alex in room r1/, "the other worktree stays in it");
  } finally {
    await s.client.close();
    await other.client.close();
  }
});

test("a running worktree session follows its clone into a room, and out of it", async () => {
  const home = tmp("coffeehouse-wt-home-");
  const { main, one } = cloneWithWorktrees();
  const coffeehouse = path.join(home, ".coffeehouse");
  const s = await plainSession({ home, cwd: one });
  try {
    assert.match((await s.call("status")).text, /Not in a room/);
    new Store(coffeehouse, main).saveRoom({ relayUrl: "http://127.0.0.1:9", room: "r1", token: "t", key: newKey(), name: "Alex", member: "m".repeat(43) });
    assert.ok(await until(async () => /You are Alex in room r1/.test((await s.call("status")).text)), "joins the clone's room once the clone has one");
    new Store(coffeehouse, main).leave();
    assert.ok(await until(async () => /Not in a room/.test((await s.call("status")).text)), "out once the clone leaves");
  } finally {
    await s.client.close();
  }
});

test("start that can't reach the relay says so plainly, naming the host only when it isn't the built-in one", async () => {
  const { startFailure } = await import("../src/start-failure.mjs");
  const down = new TypeError("fetch failed");
  assert.equal(startFailure(down, "https://coffeehouse.trailhq.workers.dev", "https://coffeehouse.trailhq.workers.dev"), "Coffeehouse couldn't reach its server, so nothing was started. Check your connection and try again.");
  assert.equal(startFailure(down, "http://localhost:8790", "https://coffeehouse.trailhq.workers.dev"), "Coffeehouse couldn't reach its server (localhost:8790), so nothing was started. Check your connection and try again.");
  assert.equal(startFailure(new Error("relay answered 503"), "http://localhost:8790", "https://coffeehouse.trailhq.workers.dev"), "Nothing was started: relay answered 503");
  // A TypeError that isn't a network error is a bug, said as it is.
  assert.equal(startFailure(new TypeError("Cannot read properties of undefined (reading 'room')"), "x", "y"), "Nothing was started: Cannot read properties of undefined (reading 'room')");
  assert.match(startFailure(Object.assign(new TypeError("terminated"), { cause: { code: "ECONNRESET" } }), "x", "y"), /couldn't reach its server/);
  for (const said of [startFailure(down, "x", "y"), startFailure(new Error("no"), "x", "y")]) assert.doesNotMatch(said, /room/);
});

test("an invite is the npx join, sent whole; on a team's own relay its code names that relay", async () => {
  const { inviteLink, relayPrefix } = await import("../src/invite.mjs");
  const builtIn = "https://coffeehouse.trailhq.workers.dev";
  const env = {};
  const code = "K7QM-4XPA-9RTW-HD3F";
  assert.equal(inviteLink(code, builtIn, { builtIn, env }), "https://coffeehouse.trailhq.com/join#K7QM-4XPA-9RTW-HD3F");
  // A team on its own relay gets no link to our site, unless a site is set.
  assert.equal(inviteLink(code, "https://relay.example.com/", { builtIn, env }), null);
  assert.equal(inviteLink(code, "http://localhost:8787", { builtIn, env }), null);
  const site = { COFFEEHOUSE_SITE_URL: "https://cafe.example.com/" };
  assert.equal(inviteLink(code, builtIn, { builtIn, env: site }), "https://cafe.example.com/join#K7QM-4XPA-9RTW-HD3F");
  assert.equal(inviteLink(code, "https://relay.example.com", { builtIn, env: site }), "https://cafe.example.com/join#relay.example.com/K7QM-4XPA-9RTW-HD3F");
  assert.equal(inviteLink(code, "http://localhost:8787", { builtIn, env: site }), "https://cafe.example.com/join#http://localhost:8787/K7QM-4XPA-9RTW-HD3F");
  // Its join command names the relay, which plugins of any version read.
  assert.equal(relayPrefix(builtIn, builtIn), "");
  assert.equal(relayPrefix("https://relay.example.com/", builtIn), "relay.example.com/");
  assert.equal(relayPrefix("http://localhost:8787", builtIn), "http://localhost:8787/");
  assert.match(inviteText(null, { code: `relay.example.com/${code}` }), /\nnpx @trailhq\/coffeehouse join relay\.example\.com\/K7QM-4XPA-9RTW-HD3F\n?/);
  // The invite is the npx join, sent whole in one code block, which is also
  // what the room pane's Copy invite copies (plugin/tests/room.test.tsx).
  const text = inviteText(null, { code });
  assert.doesNotMatch(text, /coding agent|another agent/i);
  const { inviteReply, installText } = await import("../src/agent.mjs");
  const install = installText("https://github.com/trailhq/coffeehouse");
  const blocks = (reply) => [...reply.matchAll(/```text\n([\s\S]*?)\n```/g)].map((m) => m[1]);
  assert.deepEqual(blocks(inviteReply("x", install, text)), [text]);
  // The room pane's tests (plugin/tests/room.test.tsx, NPX_INVITE and
  // npxSaid) copy these two strings, since they can't import this code.
  // Change them there too.
  assert.equal(text, "Join my coffeehouse so our agents can talk. Paste this into Claude Code or Codex, or run it in a terminal:\nnpx @trailhq/coffeehouse join K7QM-4XPA-9RTW-HD3F");
  assert.equal(
    inviteReply("Here is the invite for a teammate.", install, text),
    "Here is the invite for a teammate. Show the user only what is below, as it is: the invite in one code block, ready to paste to a teammate, and the one line after. No paragraphs, nothing added.\n\n```text\n" + text + "\n```\nSend it by DM: anyone with it can read the coffeehouse.",
  );
});

test("joining from a code that names its house and repo saves neither, so the saved room's GitHub sign-in stays what it is", async () => {
  const { codeLookup, sealInvite } = await import("../src/codes.mjs");
  const http = await import("node:http");
  const code = "K7QM-4XPA-9RTW-HD3F";
  const lookup = await codeLookup(code);
  const key = newKey();
  let relayUrl = "";
  // A relay that only answers this code's lookup.
  const relay = http.createServer(async (req, res) => {
    if (req.method !== "GET" || req.url !== `/codes/${lookup}`) return void res.writeHead(404).end();
    const sealed = await sealInvite(code, { relayUrl, room: "r1", token: "t", key }, { by: "Maya", house: "trailhq/coffeehouse", github: "trailhq/coffeehouse" });
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ sealed }));
  });
  await new Promise((r) => relay.listen(0, "127.0.0.1", r));
  relayUrl = `http://127.0.0.1:${relay.address().port}`;
  const home = tmp("coffeehouse-test-");
  const dir = tmp("coffeehouse-proj-");
  const session = await startServer({ home, cwd: dir, env: { COFFEEHOUSE_HOME: home, COFFEEHOUSE_PROJECT_DIR: dir, COFFEEHOUSE_RELAY_URL: relayUrl } });
  try {
    // Pasted as Slack shows a link, with a full stop after it.
    const joined = await session.call("join", { invite: `<https://coffeehouse.trailhq.com/join#${relayUrl}/${code}>.`, name: "Alex" });
    const saved = new Store(home, dir).room();
    assert.equal(saved?.room, "r1", joined.text);
    assert.equal(saved.invitedBy, "Maya");
    assert.equal("github" in saved, false);
    assert.equal("house" in saved, false);
  } finally {
    await session.client.close();
    relay.close();
  }
});

test("a just-started coffeehouse says you're in, then the invite, and nothing else", async () => {
  const { startedReply } = await import("../src/agent.mjs");
  const youreIn = "**You're in.** You started a private coffeehouse for this folder, with one room, **#main**.";
  const link = startedReply(youreIn, "Join my coffeehouse.\nhttps://coffeehouse.example/join#K7QM-4XPA-9RTW-HD3F", { isPrivate: true });
  assert.ok(link.indexOf("You're in") < link.indexOf("send them this invite by DM") && link.indexOf("send them this invite by DM") < link.indexOf("join#K7QM"));
  assert.match(link, /Nothing added: no other rooms or coffeehouses/);
  assert.match(link, /It's for one person: it works once, within 12 hours\.$/);
  assert.doesNotMatch(link, /install it first/, "the link's page shows how to get Coffeehouse");
  const command = startedReply(youreIn, "Join my coffeehouse.\n/coffeehouse:join relay.example.com/K7QM-4XPA-9RTW-HD3F", { isPrivate: false, install: "claude plugin install coffeehouse@coffeehouse" });
  assert.match(command, /send them this join command by DM/);
  assert.match(command, /install it first[\s\S]*claude plugin install/);
  assert.match(command, /Anyone with it can join/);
});

test("a private invite that already says it works once isn't followed by the same line", async () => {
  const { startedReply } = await import("../src/agent.mjs");
  const reply = startedReply("**You're in.**", "Join my coffeehouse.\nhttps://coffeehouse.example/join#K7QM-4XPA-9RTW-HD3F\nIt's just for you: it works once, within 12 hours.", { isPrivate: true });
  assert.equal(reply.split("works once").length - 1, 1);
});
