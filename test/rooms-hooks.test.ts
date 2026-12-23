/**
 * The rooms' hooks (plugin/rooms) where Trail decides what they may say: in a
 * visitor's turn of a session shared with Trail, in a repo that is just for
 * one person, and for someone in no room.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { driveLine, talkLine } from "../src/share/visitor-turn.js";
import { findRepoPlace } from "../src/notes/home.js";
import { isJustMe, setJustMe } from "../src/notes/just-me.js";
import { homeEnv, tmpRepo } from "./helpers.js";
import { serverInstructions } from "../plugin/rooms/server/src/agent.mjs";
import { sendInviteNote } from "../plugin/rooms/server/src/inbox.mjs";
import { encodeInvite } from "../plugin/rooms/server/src/invite.mjs";
import { isJustMe as roomsJustMe } from "../plugin/rooms/server/src/just-me.mjs";
import { autoJoinPlan } from "../plugin/rooms/server/src/rooms.mjs";
import { Store } from "../plugin/rooms/server/src/store.mjs";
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
