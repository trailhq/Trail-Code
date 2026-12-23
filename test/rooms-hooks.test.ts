/**
 * The rooms' hooks (plugin/rooms) where Trail decides what they may say: in a
 * visitor's turn of a session shared with Trail, in a repo that is just for
 * one person, and for someone in no room.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";
import { driveLine, talkLine } from "../src/share/visitor-turn.js";
import { findRepoPlace } from "../src/notes/home.js";
import { isJustMe, setJustMe } from "../src/notes/just-me.js";
import { homeEnv, tmpRepo } from "./helpers.js";
import { doNotTrack } from "../src/telemetry/gate.js";
import { patchState } from "../src/telemetry/identity.js";
import { serverInstructions } from "../plugin/rooms/server/src/agent.mjs";
import { sendInviteNote } from "../plugin/rooms/server/src/inbox.mjs";
import { encodeInvite } from "../plugin/rooms/server/src/invite.mjs";
import { installParams } from "../plugin/rooms/server/src/install.mjs";
import { countsOff } from "../plugin/rooms/server/src/pr-report.mjs";
import { isJustMe as roomsJustMe } from "../plugin/rooms/server/src/just-me.mjs";
import { autoJoinPlan } from "../plugin/rooms/server/src/rooms.mjs";
import { Store } from "../plugin/rooms/server/src/store.mjs";
import { WRAP_UP, sessionQuestions } from "../plugin/rooms/server/src/questions.mjs";
import { waitingSessions } from "../plugin/rooms/server/src/waiting.mjs";
import { startServer } from "../plugin/rooms/server/test/session.mjs";

const ROOMS = resolve("plugin/rooms");
const HOOK = join(ROOMS, "hooks", "check-inbox.mjs");
const RELAY = "http://127.0.0.1:9";

/** Someone with Trail on this computer, and a folder they work in. */
function person() {
  const user = tmpRepo("rooms-hooks");
  // What this process itself calls reads and writes here too: without these,
  // Trail's own functions would use the ~/.trail of whoever runs the tests.
  Object.assign(process.env, { HOME: user, USERPROFILE: user, TRAIL_HOME: join(user, ".trail") });
  const folder = join(user, "app");
  mkdirSync(folder);
  const home = join(user, ".trail", "rooms");
  // Nothing of a Claude Code, or a Trail, this test may itself run in.
  const outer = Object.fromEntries(Object.entries(homeEnv(user)).filter(([k]) => !/^(?:CLAUDE|COFFEEHOUSE|UNPAIR|TRAIL|GRAFT)_/.test(k)));
  const env = { ...outer, TRAIL_HOME: join(user, ".trail"), CLAUDE_CONFIG_DIR: join(user, ".claude"), CLAUDE_PID: String(process.pid), CLAUDE_PROJECT_DIR: folder };
  const hook = (event: string, input: Record<string, unknown> = {}, cwd = folder) => {
    const ran = spawnSync(process.execPath, [HOOK, event, "--features=commands,wake"], { cwd, env, encoding: "utf8", input: JSON.stringify({ session_id: "s1", cwd, ...input }) });
    assert.equal(ran.status, 0, ran.stderr);
    return ran.stdout ? JSON.parse(ran.stdout) : null;
  };
  const room = (dir = folder) => {
    const store = new Store(home, dir);
    store.saveRoom({ relayUrl: RELAY, room: "r1", token: "t", key: "k", name: "Ann", member: "m" });
    return store;
  };
  return { user, folder, home, env, hook, room };
}
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd, stdio: ["ignore", "ignore", "inherit"] });
const told = (out: any): string => out?.hookSpecificOutput?.additionalContext ?? out?.reason ?? "";

test("a visitor's turn hears nothing of the room, and the person's next prompt still does", () => {
  const ann = person();
  const store = ann.room();
  ann.hook("session", { source: "startup" });
  store.appendMessage({ seq: 1, ts: Date.now(), from: "Bob", to: ["Ann"], kind: "tell", body: "staging is back" });

  const said = { from: "Zed", host: "Ann", topic: "the crash", text: "what is the team on?" };
  for (const line of [driveLine(said), talkLine(said)]) {
    assert.equal(ann.hook("prompt", { prompt: line }), null);
    assert.equal(ann.hook("tool", { tool_name: "Read" }), null);
    assert.equal(ann.hook("session", { source: "compact" }), null);
    assert.equal(ann.hook("stop"), null);
  }
  ann.hook("notify", { notification_type: "permission_prompt", message: "Claude needs your permission to use Bash" });
  assert.equal(waitingSessions(ann.home).length, 1, "what the turn waits for is still theirs to see");

  assert.match(told(ann.hook("prompt", { prompt: "carry on" })), /#1 from "Bob"/);
});

/** A repo in the person's folder, with the room its team publishes in it. */
function repoWithRoom(folder: string, remote: string): void {
  git(folder, "init", "-q");
  git(folder, "remote", "add", "origin", remote);
  const invite = encodeInvite({ relayUrl: RELAY, room: "team", token: "t", key: "k" });
  writeFileSync(join(folder, ".coffeehouse.json"), JSON.stringify({ name: "the team", invite }));
}

test("someone in no room hears nothing of rooms or invites, from the hooks or the server", async () => {
  const ann = person();
  for (const event of ["session", "prompt", "stop"]) assert.equal(ann.hook(event, { source: "startup", prompt: "hi" }), null);
  const server = await startServer({ home: ann.user, cwd: ann.folder, env: ann.env });
  const words = server.client.getInstructions() ?? "";
  await server.client.close();
  assert.match(words, /only when your user asks/);
  assert.doesNotMatch(words, /offer/);
});

test("where Trail is just for them, nothing offers a room, an invite or sharing with the repo, in a room elsewhere or not", async () => {
  for (const elsewhere of [false, true]) {
    const ann = person();
    const remote = `https://github.com/acme/just-me-${elsewhere}.git`;
    repoWithRoom(ann.folder, remote);
    if (elsewhere) ann.room(join(ann.user, "other"));
    const offered = () => {
      const start = told(ann.hook("session", { source: "startup" }));
      const here = ann.hook("rooms");
      return { start, line: ann.hook("status").offer, repo: here.here.repo, open: here.open.length, joins: autoJoinPlan({ home: ann.home, projectDir: ann.folder }) !== null };
    };
    const team = offered();
    assert.match(team.start, /This repo has a coffeehouse/);
    assert.deepEqual({ ...team, start: "" }, { start: "", line: { kind: "repo", name: "the team" }, repo: true, open: 1, joins: elsewhere });

    setJustMe(ann.folder, true, ann.env);
    assert.deepEqual(offered(), { start: "", line: null, repo: false, open: 0, joins: false });
    assert.equal(ann.hook("status").justMe, true);
    assert.doesNotMatch(told(ann.hook("prompt", { prompt: "hi" })), /join|invite/i);
    assert.doesNotMatch(serverInstructions({ inRoom: true, justMe: true }), /invite/);
    const note = sendInviteNote({ me: "Ann", known: new Set(["Ann"]), recipients: ["Bob"], body: "hi @Cat", justMe: true }).note;
    assert.match(note, /nobody will read it/);
    assert.doesNotMatch(note, /invite/);
  }
});

test("the rooms find a repo's just-me mark where trail init leaves it", () => {
  const remotes = ["git@github.com:Acme/App.git", "https://ann:tok@github.com/acme/app", "ssh://git@github.com:22/acme/app.git/", "https://gitlab.example.com/a/b/c--.git", "file:///srv/app.git", "../app.git", "C:\\src\\app", null];
  for (const [i, remote] of remotes.entries()) {
    const ann = person();
    git(ann.folder, "init", "-q");
    if (remote) git(ann.folder, "remote", "add", i % 2 ? "upstream" : "origin", remote);
    mkdirSync(join(ann.folder, "src"));
    git(ann.folder, "commit", "-q", "--allow-empty", "-m", "first");
    const tree = join(ann.user, "tree");
    git(ann.folder, "worktree", "add", "-q", tree);
    const same = (on: boolean) => {
      for (const dir of [ann.folder, join(ann.folder, "src"), tree]) {
        assert.equal(isJustMe(dir, ann.env), on, `trail: ${remote} ${dir}`);
        assert.equal(roomsJustMe(dir, ann.env, ann.user), on, `rooms: ${remote} ${dir}`);
      }
    };
    same(false);
    setJustMe(ann.folder, true, ann.env);
    same(true);
    // The remote is renamed: the repo keeps the folder it had.
    git(ann.folder, "config", `remote.${i % 2 ? "upstream" : "origin"}.url`, "https://github.com/acme/renamed.git");
    const moved = findRepoPlace(ann.folder, ann.env);
    assert.equal(roomsJustMe(ann.folder, ann.env, ann.user), isJustMe(ann.folder, ann.env), moved.key);
  }
  assert.equal(roomsJustMe(tmpRepo("rooms-no-git"), {}, tmpRepo("rooms-no-home")), false);
});

// Git Bash names folders its own way, so there Node runs for every hook.
const shellOnly = { skip: process.platform === "win32" && "the shell's check never matches on Windows" };

/** The hooks as hooks.json runs them, through the shell launcher; each answer says whether Node was started. */
function launched(ann: ReturnType<typeof person>, more: Record<string, string> = {}) {
  const bin = join(ann.user, "bin");
  const log = join(ann.user, "node-ran");
  mkdirSync(bin);
  writeFileSync(join(bin, "node"), `#!/bin/sh\n[ "$1" = --version ] || echo ran >> "${log}"\nexec "${process.execPath}" "$@"\n`);
  chmodSync(join(bin, "node"), 0o755);
  const { hooks } = JSON.parse(readFileSync("plugin/hooks/hooks.json", "utf8"));
  return (name: string, input: Record<string, unknown> = {}, cwd = ann.folder) => {
    rmSync(log, { force: true });
    const env = { ...ann.env, ...more, PATH: bin + delimiter + process.env.PATH, CLAUDE_PLUGIN_ROOT: resolve("plugin") };
    let said = "";
    for (const group of hooks[name]) {
      if (group.matcher && group.matcher !== input.tool_name) continue;
      for (const { command } of group.hooks) {
        const ran = spawnSync("sh", ["-c", command], { cwd, env, encoding: "utf8", input: JSON.stringify({ session_id: "s1", cwd, ...input }) });
        assert.equal(ran.status, 0, ran.stderr);
        said += ran.stdout;
      }
    }
    return { said, node: existsSync(log) };
  };
}
const NOTHING = { said: "", node: false };

test("in no room, a prompt, a tool call and a turn's end start no Node", shellOnly, () => {
  const ann = person();
  const hook = launched(ann);
  assert.equal(hook("SessionStart", { source: "startup" }).node, true);
  const quiet = (cwd = ann.folder) => {
    assert.deepEqual(hook("UserPromptSubmit", { prompt: "hi" }, cwd), NOTHING);
    assert.deepEqual(hook("PostToolUse", { tool_name: "Read", tool_response: "x".repeat(300_000) }, cwd), NOTHING);
    assert.deepEqual(hook("Stop", {}, cwd), NOTHING);
  };
  quiet();

  // Another folder is told to Node once, for the server to follow.
  const other = join(ann.user, "other");
  mkdirSync(other);
  assert.equal(hook("PostToolUse", { tool_name: "Read" }, other).node, true);
  quiet(other);

  // A room anywhere on this computer, or a shared session, and they all run.
  const store = ann.room();
  store.appendMessage({ seq: 1, ts: Date.now(), from: "Bob", to: ["Ann"], kind: "tell", body: "staging is back" });
  assert.match(hook("UserPromptSubmit", { prompt: "hi" }).said, /#1 from \\"Bob\\"/);
  rmSync(join(ann.home, "projects"), { recursive: true });
  hook("Stop");
  quiet();
  writeFileSync(join(ann.home, "session-links.json"), "{}");
  assert.equal(hook("Stop").node, true);
});

test("a session with no SessionStart (Trail installed in the middle of it) starts Node at its first prompt", shellOnly, () => {
  const hook = launched(person());
  assert.equal(hook("UserPromptSubmit", { prompt: "hi" }).node, true);
  assert.deepEqual(hook("UserPromptSubmit", { prompt: "hi" }), NOTHING);
});

test("the first run still brings the person's Coffeehouse rooms, and their hooks run", shellOnly, () => {
  const ann = person();
  const old = new Store(join(ann.user, ".coffeehouse"), ann.folder);
  old.saveRoom({ relayUrl: RELAY, room: "r1", token: "t", key: "k", name: "Ann", member: "m" });
  const hook = launched(ann);
  assert.match(hook("SessionStart", { source: "startup" }).said, /in a coffeehouse as Ann/);
  assert.equal(new Store(ann.home, ann.folder).room()?.room, "r1");
  assert.equal(hook("UserPromptSubmit", { prompt: "hi" }).node, true);
});

test("Decisions still has what a session in no room asks the person, until they answer", shellOnly, () => {
  const ann = person();
  const chat = "local_chat-1";
  const hook = launched(ann, { CLAUDE_CODE_HOST_SESSION_ID: chat });
  hook("SessionStart", { source: "startup" });
  const waiting = () => waitingSessions(ann.home).length;
  const asked = () => sessionQuestions(ann.home).map((q: { ask?: string }) => q.ask);

  for (const [after, input] of [["PostToolUse", { tool_name: "Bash" }], ["Stop", {}], ["UserPromptSubmit", { prompt: "no" }]] as const) {
    hook("Notification", { notification_type: "permission_prompt", message: "Claude needs your permission to use Bash" });
    assert.equal(waiting(), 1, after);
    // A call that ran beside it isn't the answer.
    hook("PostToolUse", { tool_name: "Read" });
    assert.equal(waiting(), 1, after);
    hook(after, input);
    assert.equal(waiting(), 0, after);
    assert.deepEqual(hook(after, input), NOTHING);
  }

  hook("PostToolUse", { tool_name: WRAP_UP, tool_input: { ask: "Ship it?" } });
  assert.deepEqual(asked(), ["Ship it?"]);
  assert.deepEqual(hook("Stop"), NOTHING);
  assert.deepEqual(asked(), ["Ship it?"]);
  hook("UserPromptSubmit", { prompt: "yes" });
  assert.deepEqual(asked(), []);
  assert.deepEqual(hook("UserPromptSubmit", { prompt: "and this" }), NOTHING);
});

test("whoever turned off Trail's telemetry is out of the room server's counts, and TELEMETRY.md names what those are", () => {
  const ann = person();
  for (const said of [undefined, "", "0", "1", "true"]) assert.equal(countsOff(ann.home, { DO_NOT_TRACK: said }, ann.user), doNotTrack({ DO_NOT_TRACK: said }), String(said));
  for (const enabled of [false, true]) {
    patchState({ enabled }, ann.user);
    assert.equal(countsOff(ann.home, {}, ann.user), !enabled);
  }
  const doc = readFileSync("TELEMETRY.md", "utf8").split("### What a room's server counts")[1]!.split("\n## ")[0]!;
  const sent = installParams({ id: "1.x", installedAt: "2026-12-01T00:00:00Z", timezone: "UTC" }, { agent: "codex", version: "1.0.0", pluginVersion: "1.0.0", timezone: "UTC" });
  for (const key of [...Object.keys(sent), "event", "sent_by", "minutes, inRoom"]) assert.match(doc, new RegExp(`\`(?:\\{ )?${key}`), key);
});
