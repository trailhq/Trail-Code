// The person's own sessions that wait on them (server/src/waiting.mjs), for
// the room pane's Decisions: Claude Code's Notification hook notes one, the
// session's next prompt, tool or stop takes it off, and status lists them
// with the rules that answer for the person, which the pane can turn on and
// off through check-inbox.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { newKey } from "../src/crypto.mjs";
import { Store, settings } from "../src/store.mjs";
import { WAITING_MS, clearWaiting, noteWaiting, waitingKind, waitingSessions } from "../src/waiting.mjs";

const HOOK = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "..", "hooks", "check-inbox.mjs");
const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const alive = () => true;

function joined(home, folder, { id = "r1", name = "Me" } = {}) {
  fs.mkdirSync(folder, { recursive: true });
  const store = new Store(home, folder);
  store.saveRoom({ relayUrl: "https://relay.example", room: id, token: "t", key: newKey(), name, member: "m" });
  return store;
}
function hook(home, folder, args, input = {}, env = {}) {
  const all = { PATH: process.env.PATH, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR, TRAIL_ROOMS_HOME: home, COFFEEHOUSE_PROJECT_DIR: folder, ...env };
  const out = execFileSync(process.execPath, [HOOK, ...args], { env: all, input: JSON.stringify(input) }).toString();
  try {
    return JSON.parse(out || "{}");
  } catch {
    return out;
  }
}

test("a notification asks for a permission or a choice; idle and sign-in ask nothing", () => {
  assert.equal(waitingKind("permission_prompt", "Claude needs your permission to use Bash"), "permission");
  assert.equal(waitingKind("elicitation_dialog", "Pick one"), "question");
  assert.equal(waitingKind("idle_prompt", "Claude is waiting for your input"), null);
  assert.equal(waitingKind("auth_success", "Signed in"), null);
  // An older Claude Code sends no type: its permission message still counts.
  assert.equal(waitingKind(undefined, "Claude needs your permission to use Edit"), "permission");
  assert.equal(waitingKind(undefined, "Claude is waiting for your input"), null);
});

test("each session that waits is kept once, the longest waiting first, with its folder as the pane shows it, until it moves on", () => {
  const home = tmp("coffeehouse-waiting-");
  const user = "/home/someone";
  assert.equal(noteWaiting(home, { session: "s-1", kind: "permission", message: "Claude needs your\npermission to use Bash\u0007", folder: `${user}/code/web`, chat: "local_abc-1", pid: "4242" }, 1000), true);
  noteWaiting(home, { session: "s-2", kind: "question", message: "Pick a database", folder: "/srv/api" }, 2000);
  // The same session again: one entry, the newest.
  noteWaiting(home, { session: "s-1", kind: "permission", message: "Claude needs your permission to use Edit", folder: `${user}/code/web` }, 3000);
  const got = waitingSessions(home, 4000, alive, user);
  assert.deepEqual(got, [
    { session: "s-2", kind: "question", message: "Pick a database", folder: "api", path: "/srv/api", at: 2000 },
    { session: "s-1", kind: "permission", message: "Claude needs your permission to use Edit", folder: "web", path: "~/code/web", at: 3000 },
  ]);
  assert.equal(clearWaiting(home, "s-2"), true);
  assert.equal(clearWaiting(home, "s-2"), false);
  assert.deepEqual(waitingSessions(home, 4000, alive, user).map((w) => w.session), ["s-1"]);
  // Kept for the person alone.
  assert.equal(fs.statSync(path.join(home, "waiting-sessions.json")).mode & 0o077, 0);
});

test("a tool that ran beside the prompt leaves the session waiting; the tool it asked for, or any tool where the message names none, takes it off", () => {
  const home = tmp("coffeehouse-waiting-");
  noteWaiting(home, { session: "s-1", kind: "permission", message: "Claude needs your permission to use Bash" }, 1000);
  noteWaiting(home, { session: "s-2", kind: "permission", message: "Claude needs your permission to use mcp__github__create_issue" }, 2000);
  noteWaiting(home, { session: "s-3", kind: "permission", message: "Claude needs your permission to use create_issue (github)" }, 3000);
  noteWaiting(home, { session: "s-4", kind: "question", message: "Which one to use here?" }, 4000);
  noteWaiting(home, { session: "s-5", kind: "permission", message: "" }, 5000);
  const waits = () => waitingSessions(home, 6000).map((w) => w.session);
  // Another tool, and one whose name only starts the same.
  assert.equal(clearWaiting(home, "s-1", { tool: "Read" }), false);
  assert.equal(clearWaiting(home, "s-1", { tool: "BashOutput" }), false);
  assert.equal(clearWaiting(home, "s-2", { tool: "mcp__github__list_issues" }), false);
  assert.equal(clearWaiting(home, "s-3", { tool: "Bash" }), false);
  assert.deepEqual(waits(), ["s-1", "s-2", "s-3", "s-4", "s-5"]);
  // The tool it asked for, an MCP tool by its whole name or its last part.
  assert.equal(clearWaiting(home, "s-1", { tool: "Bash" }), true);
  assert.equal(clearWaiting(home, "s-2", { tool: "mcp__github__create_issue" }), true);
  assert.equal(clearWaiting(home, "s-3", { tool: "mcp__github__create_issue" }), true);
  // A question, and a message that names no tool: any tool.
  assert.equal(clearWaiting(home, "s-4", { tool: "Read" }), true);
  assert.equal(clearWaiting(home, "s-5", { tool: "Read" }), true);
  assert.deepEqual(waits(), []);
  // A prompt, the end of a turn or a new start names no tool, and always does.
  noteWaiting(home, { session: "s-1", kind: "permission", message: "Claude needs your permission to use Bash" }, 1000);
  assert.equal(clearWaiting(home, "s-1"), true);
});

test("what can't be told plainly isn't kept: a bad session id, an unknown kind, a link that isn't the app's", () => {
  const home = tmp("coffeehouse-waiting-");
  assert.equal(noteWaiting(home, { session: "../x", kind: "permission", message: "m" }), false);
  assert.equal(noteWaiting(home, { session: "ok", kind: "idle", message: "m" }), false);
  noteWaiting(home, { session: "ok", kind: "permission", message: "", folder: "relative/folder", chat: "claude://code/x", pid: "12; rm" }, 10);
  const [w] = waitingSessions(home, 20, alive);
  assert.deepEqual(w, { session: "ok", kind: "permission", message: "Claude needs your permission", at: 10 });
});

test("a session closed while it waited goes: its process is gone, or it has waited past the time", () => {
  const home = tmp("coffeehouse-waiting-");
  noteWaiting(home, { session: "gone", kind: "permission", message: "m", pid: "99999" }, 10);
  noteWaiting(home, { session: "old", kind: "question", message: "m" }, 10);
  noteWaiting(home, { session: "here", kind: "question", message: "m" }, WAITING_MS);
  assert.deepEqual(waitingSessions(home, WAITING_MS + 20, (pid) => pid !== 99999).map((w) => w.session), ["here"]);
});

test("Claude Code's notification notes the session in or out of a coffeehouse, status lists it for the pane, and the tool it asked for takes it off when it runs", () => {
  const home = tmp("coffeehouse-waiting-home-");
  const top = tmp("coffeehouse-waiting-");
  const here = joined(home, path.join(top, "todos"));
  here.updateState({ members: ["Me", "Prats"], presenceKnown: true });
  const elsewhere = path.join(top, "scratch");
  fs.mkdirSync(elsewhere, { recursive: true });
  // A session in a folder with no coffeehouse asks for a permission.
  hook(home, elsewhere, ["notify", "--features=commands,wake"], { session_id: "sess-a", notification_type: "permission_prompt", message: "Claude needs your permission to use Bash" }, { CLAUDE_CODE_HOST_SESSION_ID: "local_def-456" });
  // Idle asks nothing.
  hook(home, elsewhere, ["notify", "--features=commands,wake"], { session_id: "sess-b", notification_type: "idle_prompt", message: "Claude is waiting for your input" });
  const status = hook(home, here.projectDir, ["status", "--pane"]);
  assert.equal(status.agentsWaiting.length, 1);
  assert.deepEqual({ ...status.agentsWaiting[0], ago: undefined, at: undefined, minutes: undefined }, { session: "sess-a", kind: "permission", message: "Claude needs your permission to use Bash", folder: "scratch", path: status.agentsWaiting[0].path, chat: "local_def-456", ago: undefined, at: undefined, minutes: undefined });
  assert.equal(typeof status.agentsWaiting[0].ago, "string");
  // Another tool ends while the prompt is still up (a parallel call, a
  // subagent's): it still waits.
  hook(home, elsewhere, ["tool", "--features=commands,wake"], { session_id: "sess-a", tool_name: "Read" });
  assert.equal(hook(home, here.projectDir, ["status", "--pane"]).agentsWaiting.length, 1);
  // The permission is answered and the tool runs: off the list.
  hook(home, elsewhere, ["tool", "--features=commands,wake"], { session_id: "sess-a", tool_name: "Bash" });
  assert.equal(hook(home, here.projectDir, ["status", "--pane"]).agentsWaiting, undefined);
});

test("status says what answers for the person here, and the pane's Rules turn a teammate on and off and the mode with them", () => {
  const home = tmp("coffeehouse-waiting-home-");
  const here = joined(home, path.join(tmp("coffeehouse-waiting-"), "todos"));
  here.updateState({ members: ["Me", "Prats", "Anay"], presenceKnown: true });
  const rules = () => hook(home, here.projectDir, ["status", "--pane"]).rules;
  assert.deepEqual(rules(), { people: [], nameable: ["Prats", "Anay"], published: false });
  assert.deepEqual(hook(home, here.projectDir, ["answer-for", JSON.stringify(["Prats"])]), { ok: true });
  assert.deepEqual(rules().people, [{ name: "Prats" }]);
  assert.deepEqual(hook(home, here.projectDir, ["stop-answer-for", "Prats"]), { ok: true });
  assert.deepEqual(rules().people, []);
  assert.deepEqual(settings(home).answerFor ?? [], []);
  // Someone who isn't on the list, or isn't a plain name, changes nothing.
  assert.deepEqual(hook(home, here.projectDir, ["stop-answer-for", "Prats"]), { ok: false });
  assert.deepEqual(hook(home, here.projectDir, ["stop-answer-for", "../x"]), { ok: false });
  assert.deepEqual(hook(home, here.projectDir, ["mode", "auto"]), { ok: true });
  assert.equal(hook(home, here.projectDir, ["status", "--pane"]).mode, "auto");
  assert.deepEqual(hook(home, here.projectDir, ["mode", "manual"]), { ok: true });
  assert.equal(hook(home, here.projectDir, ["status", "--pane"]).mode, "manual");
});
