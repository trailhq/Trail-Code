// Sessions nobody is at (a scheduled task, a -p run, a session an agent
// started) aren't interrupted for messages, and lose none for the person
// (server/src/attended.mjs, hooks/check-inbox.mjs).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { newKey } from "../src/crypto.mjs";
import { nobodyThere, notePrompt, noteSessionFresh } from "../src/attended.mjs";
import { Store } from "../src/store.mjs";
import { WAKE_MARK, WAKE_SHORT } from "../src/wake.mjs";

const HOOK = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../hooks/check-inbox.mjs");

function room() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-attended-"));
  const folder = path.join(home, "project");
  fs.mkdirSync(folder);
  const store = new Store(home, folder);
  store.saveRoom({ relayUrl: "http://x", room: "r1", token: "t", key: newKey(), name: "Me" });
  store.updateState({ members: ["Me", "Riley", "Sam"] });
  return { home, folder, store };
}
let seq = 0;
const send = (store, to = ["Me"]) => {
  seq += 1;
  store.appendMessage({ seq, from: "Riley", kind: "tell", body: "the build is green", to, ts: Date.now() });
  return seq;
};

// Claude Code's hooks, in a process of their own per session (CLAUDE_PID).
const SCHEDULED = { CLAUDE_CODE_SESSION_ATTENDED: "1", CLAUDE_CODE_HOST_SCHEDULED_RUN: "1", CLAUDE_CODE_ENTRYPOINT: "claude-desktop" };
const DESKTOP = { CLAUDE_CODE_SESSION_ATTENDED: "1", CLAUDE_CODE_ENTRYPOINT: "claude-desktop" };
function session(at, id, env, pid) {
  const run = (args, input) => {
    const out = execFileSync(process.execPath, [HOOK, ...args, "--features=commands,wake"], {
      input: JSON.stringify({ cwd: at.folder, session_id: id, ...input }),
      env: { PATH: process.env.PATH, HOME: at.home, COFFEEHOUSE_HOME: at.home, CLAUDE_PID: String(pid), CLAUDE_PROJECT_DIR: at.folder, ...env },
    }).toString();
    return out ? JSON.parse(out) : null;
  };
  return {
    start: (source = "startup") => run(["session"], { source }),
    prompt: (prompt) => run(["prompt"], { prompt }),
    tool: (tool_name = "Bash") => run(["tool"], { tool_name }),
    stop: () => run(["stop"], { stop_hook_active: false }),
    // What Claude Code's module says before the prompt goes on.
    heard: (kind) => run(["heard", kind, "-", id], {}),
  };
}
const said = (out) => out?.hookSpecificOutput?.additionalContext ?? "";

test("a scheduled run ends when it's done, with a message waiting for the person", () => {
  const at = room();
  const s = session(at, "s1", SCHEDULED, 101);
  s.start();
  s.heard("scheduled-trigger");
  s.prompt("<scheduled-task>");
  send(at.store);
  assert.equal(s.stop(), null, "not kept going");
});

test("a scheduled run isn't told of messages mid-turn, or as it starts", () => {
  const at = room();
  send(at.store);
  const s = session(at, "s1", SCHEDULED, 101);
  assert.doesNotMatch(said(s.start()), /unread|addressed to you/);
  s.heard("scheduled-trigger");
  assert.doesNotMatch(said(s.prompt("<scheduled-task>")), /unread|addressed to you/);
  send(at.store);
  assert.equal(s.tool(), null);
});

test("once the person types in a scheduled run's session, it behaves as any other", () => {
  const at = room();
  const s = session(at, "s1", SCHEDULED, 101);
  s.start();
  s.heard("scheduled-trigger");
  s.prompt("<scheduled-task>");
  const n = send(at.store);
  s.tool();
  s.stop();
  s.heard("composer");
  assert.match(said(s.prompt("what did you find?")), new RegExp(`addressed to you: #${n} from`));
  const later = send(at.store);
  assert.match(said(s.tool()), new RegExp(`#${later} from`));
  assert.equal(s.stop().decision, "block");
});

test("what a scheduled run passes over is still told in the person's own session", () => {
  const at = room();
  const mine = session(at, "mine", DESKTOP, 202);
  mine.start();
  mine.heard("composer");
  mine.prompt("hi");
  const readSeq = at.store.state().readSeq;
  const n = send(at.store);
  const s = session(at, "s1", SCHEDULED, 101);
  s.start();
  s.heard("scheduled-trigger");
  s.prompt("<scheduled-task>");
  s.tool();
  s.stop();
  assert.equal(at.store.state().readSeq, readSeq, "nothing was marked read");
  const out = mine.stop();
  assert.equal(out.decision, "block");
  assert.match(out.reason, new RegExp(`#${n} from`));
});

test("news said once to the person isn't used up by a scheduled run", () => {
  const at = room();
  at.store.updateHookState({ joins: [{ name: "Sam", at: Date.now() }], lastOnline: ["Riley"], knownNames: ["Riley"], knownSince: 1 });
  const s = session(at, "s1", SCHEDULED, 101);
  s.start();
  s.heard("scheduled-trigger");
  s.prompt("<scheduled-task>");
  const h = at.store.hookState();
  assert.equal(h.joins.length, 1);
  assert.deepEqual([h.lastOnline, h.knownNames], [["Riley"], ["Riley"]]);
});

test("a session the person types in is told as before: at the prompt, mid-turn and at its end", () => {
  const at = room();
  const s = session(at, "s1", DESKTOP, 101);
  const first = send(at.store);
  assert.match(said(s.start()), new RegExp(`#${first} from`));
  s.heard("composer");
  s.prompt("fix the bug");
  const n = send(at.store);
  assert.match(said(s.tool()), new RegExp(`#${n} from`));
  assert.equal(s.stop().decision, "block");
  // A background task finishing later, with nobody typing, changes nothing.
  s.heard("task-notification");
  send(at.store);
  assert.equal(s.stop().decision, "block");
});

test("a turn Coffeehouse woke is told its rules and stopped as before", () => {
  const at = room();
  const s = session(at, "s1", { CLAUDE_CODE_SESSION_ATTENDED: "1", CLAUDE_CODE_ENTRYPOINT: "cli" }, 101);
  s.start();
  s.heard("plugin");
  assert.match(said(s.prompt(`A new Coffeehouse message from Riley's Claude ${WAKE_MARK}. ${WAKE_SHORT} to read it.`)), /Read it with the inbox tool/);
  send(at.store);
  assert.equal(s.stop().decision, "block");
});

test("a -p or SDK run is left alone, and an older Claude Code that doesn't say keeps today's behaviour", () => {
  for (const [env, quiet] of [
    [{ CLAUDE_CODE_SESSION_ATTENDED: "0", CLAUDE_CODE_ENTRYPOINT: "sdk-cli" }, true],
    [{ CLAUDE_CODE_ENTRYPOINT: "sdk-cli" }, false],
  ]) {
    const at = room();
    const s = session(at, "s1", env, 101);
    s.start();
    s.heard("sdk");
    s.prompt("do it");
    send(at.store);
    assert.equal(s.stop() === null, quiet);
  }
});

test("a desktop session an agent started is left alone until the person types in it", () => {
  const at = room();
  const s = session(at, "s1", DESKTOP, 101);
  s.start();
  s.heard("sdk");
  s.prompt("the task");
  send(at.store);
  assert.equal(s.tool(), null);
  assert.equal(s.stop(), null);
  s.heard("composer");
  s.prompt("how is it going?");
  assert.equal(s.stop().decision, "block");
});

test("what can't be told apart stays as it was", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-attended-"));
  // An editor's own chat doesn't stamp what the person types.
  noteSessionFresh(home, "editor");
  notePrompt(home, "editor", "untyped", { kind: "sdk", env: { CLAUDE_CODE_ENTRYPOINT: "claude-vscode" } });
  assert.equal(nobodyThere(home, "editor", { CLAUDE_CODE_SESSION_ATTENDED: "1" }), false);
  // Resumed, or the plugin installed mid-way: it may have been typed in before.
  notePrompt(home, "resumed", "untyped", { kind: "peer", env: DESKTOP });
  assert.equal(nobodyThere(home, "resumed", DESKTOP), false);
  // Another session's message coming first is nobody typing, anywhere.
  noteSessionFresh(home, "worker");
  notePrompt(home, "worker", "untyped", { kind: "peer", env: {} });
  assert.equal(nobodyThere(home, "worker", {}), true);
  // Typed always wins, and a restart of the session keeps it.
  notePrompt(home, "worker", "typed");
  noteSessionFresh(home, "worker");
  assert.equal(nobodyThere(home, "worker", SCHEDULED), false);
});
