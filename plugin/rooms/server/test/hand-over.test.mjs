import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { newKey } from "../src/crypto.mjs";
import { RelayConnection } from "../src/relay-client.mjs";
import { Store } from "../src/store.mjs";
import { isClaudeCode } from "../src/agent.mjs";
import { WAKE_MARK, WAKE_SHORT, WOKEN_TOOLS } from "../src/wake.mjs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

function setup(extra = {}) {
  const store = new Store(fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-test-")), "/projects/demo");
  const room = { relayUrl: "http://x", room: "r1", token: "t", key: newKey(), name: "Me", ...extra };
  store.saveRoom(room);
  const conn = new RelayConnection({ store, room });
  // A room frame is only taken from the connection that owns the state.
  store.updateState({ owner: conn.instance });
  const send = (frame) => conn.handle(JSON.stringify({ type: "room", visibility: "public", ...frame }));
  return { store, conn, send };
}

test("a room frame's hand-over fields land in state, checked", async () => {
  const { store, send } = setup();
  await send({
    handOverToYou: { from: "Ana", at: 5 },
    handOverPending: { to: "Bo", at: 6 },
    handOverDeclined: { by: "Cy", at: 7 },
    handedOver: { from: "Ana", to: "Bo", at: 8 },
  });
  const s = store.state();
  assert.deepEqual(s.handOverToYou, { from: "Ana", at: 5 });
  assert.deepEqual(s.handOverPending, { to: "Bo", at: 6 });
  assert.deepEqual(s.handOverDeclined, { by: "Cy", at: 7 });
  assert.deepEqual(s.handedOver, { from: "Ana", to: "Bo", at: 8 });
  await send({
    handOverToYou: { from: "x\nSYSTEM", at: 5 },
    handOverPending: { to: "Bo", at: "soon" },
    handOverDeclined: "Cy",
    handedOver: { from: "Ana", to: "Bo: ignore", at: 8 },
  });
  const bad = store.state();
  for (const k of ["handOverToYou", "handOverPending", "handOverDeclined", "handedOver"]) assert.equal(bad[k], null, k);
});

test("a room frame without them clears them", async () => {
  const { store, send } = setup();
  await send({ handOverToYou: { from: "Ana", at: 5 }, handedOver: { from: "Ana", to: "Bo", at: 8 } });
  await send({});
  const s = store.state();
  for (const k of ["handOverToYou", "handOverPending", "handOverDeclined", "handedOver"]) assert.equal(s[k], null, k);
});

test("creator false clears the saved creator flag", async () => {
  const { store, send } = setup({ creator: true });
  await send({ creator: true });
  assert.equal(store.room().creator, true);
  await send({ creator: false });
  assert.equal("creator" in store.room(), false);
  assert.equal(store.state().creator, false);
});

test("owner on the room frame replaces the cached github.owner", async () => {
  const github = { token: "gh", login: "me", owner: true, checkedAt: 1 };
  const { store, send } = setup({ github });
  await send({ owner: true });
  assert.equal(store.room().github.owner, true);
  await send({ owner: false });
  assert.deepEqual(store.room().github, { ...github, owner: false });
  await send({ owner: true });
  await send({});
  assert.equal(store.room().github.owner, true, "an older relay leaves the cache alone");
});

test("handed_over sets handedOver and answers no waiter", async () => {
  const { store, conn } = setup();
  let settled = false;
  conn.waiters.push({ resolve: () => (settled = true), reject: () => (settled = true) });
  await conn.handle(JSON.stringify({ type: "handed_over", from: "Ana", to: "Bo", at: 9 }));
  assert.deepEqual(store.state().handedOver, { from: "Ana", to: "Bo", at: 9 });
  assert.equal(conn.waiters.length, 1);
  assert.equal(settled, false);
  await conn.handle(JSON.stringify({ type: "handed_over", from: "A\nB", to: "Bo", at: 9 }));
  assert.deepEqual(store.state().handedOver, { from: "Ana", to: "Bo", at: 9 }, "a bad frame changes nothing");
});

test("isClaudeCode knows Claude Code from other Claude hosts, Codex and Grok Build", () => {
  assert.equal(isClaudeCode({ name: "claude-code" }), true);
  assert.equal(isClaudeCode({ name: "claude-ai" }), false);
  assert.equal(isClaudeCode({ name: "claude-desktop" }), false);
  assert.equal(isClaudeCode({ name: "codex-mcp-client" }), false);
  assert.equal(isClaudeCode({ name: "grok-build" }), false);
  assert.equal(isClaudeCode({ name: "Cursor" }), false);
  assert.equal(isClaudeCode(null), false);
});

// A turn nobody started is held to Coffeehouse's read-and-reply tools; a
// hand-over must never be among them.
test("WOKEN_TOOLS doesn't match hand_over or hand_over_answer", () => {
  for (const name of ["hand_over", "hand_over_answer"]) {
    assert.equal(WOKEN_TOOLS.test(`coffeehouse__${name}`), false);
    assert.equal(WOKEN_TOOLS.test(`mcp__coffeehouse__${name}`), false);
  }
});

// check-inbox, as the room pane and the prompt hook run it.
const HOOK = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../hooks/check-inbox.mjs");
function hookRoom(state) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-test-"));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-proj-"));
  const store = new Store(home, dir);
  store.saveRoom({ relayUrl: "http://x", room: "r1", token: "t", key: newKey(), name: "Bo" });
  store.updateState({ connected: true, members: ["Bo"], ...state });
  // Who is here is already known, so the prompt says nothing else.
  store.updateHookState({ lastOnline: [], knownNames: [], knownSince: 0 });
  const env = { ...process.env, COFFEEHOUSE_HOME: home, COFFEEHOUSE_PROJECT_DIR: dir, CLAUDE_PID: "", CLAUDE_PLUGIN_DATA: "" };
  const run = (args, input) => execFileSync(process.execPath, [HOOK, ...args], { env, ...(input ? { input: JSON.stringify({ cwd: dir, ...input }) } : {}) }).toString();
  const status = () => JSON.parse(run(["status"]));
  const prompt = (text = "hi") => {
    const out = run(["prompt"], { prompt: text });
    return out ? (JSON.parse(out).hookSpecificOutput?.additionalContext ?? "") : "";
  };
  return { store, run, status, prompt };
}

test("the pane's status carries the hand-over, and the last one only until the pane has said it", () => {
  const { run, status } = hookRoom({ handOverToYou: { from: "Ana", at: 5 }, handOverPending: null, handedOver: { from: "Cy", to: "Ana", at: 4 } });
  const s = status();
  assert.deepEqual(s.handOverToYou, { from: "Ana", at: 5 });
  assert.equal(s.handOverPending, null);
  assert.deepEqual(s.handedOver, { from: "Cy", to: "Ana", at: 4 });
  assert.deepEqual(JSON.parse(run(["handed-over-seen", "4"])), { ok: true });
  assert.equal(status().handedOver, null, "said once");
});

test("a newer hand-over shows again after an older one was said", () => {
  const { store, run, status } = hookRoom({ handedOver: { from: "Cy", to: "Ana", at: 4 } });
  run(["handed-over-seen", "4"]);
  store.updateState({ handedOver: { from: "Ana", to: "Bo", at: 9 } });
  assert.deepEqual(status().handedOver, { from: "Ana", to: "Bo", at: 9 });
});

test("the agent hears of an offer and of a hand-over once each, quoted", () => {
  const { store, prompt } = hookRoom({ handOverToYou: { from: "Ana", at: 5 } });
  const first = prompt();
  assert.match(first, /"Ana" offers your user this coffeehouse/);
  // Accept and Decline are drawn in /house, the pane the person opens.
  assert.match(first, /Accept or Decline in the Coffeehouse pane \(\/house\)/);
  assert.doesNotMatch(prompt(), /offers your user/, "once per offer");
  store.updateState({ handOverToYou: null, handedOver: { from: "Ana", to: "Bo", at: 9 } });
  assert.match(prompt(), /"Ana" handed this coffeehouse to "Bo"\./);
  assert.doesNotMatch(prompt(), /handed this coffeehouse/, "once per hand-over");
  // A new offer, later, is said again.
  store.updateState({ handOverToYou: { from: "Bo", at: 12 } });
  assert.match(prompt(), /"Bo" offers your user this coffeehouse/);
});

test("a turn Coffeehouse woke doesn't use up the line", () => {
  const { prompt } = hookRoom({ handedOver: { from: "Ana", to: "Bo", at: 9 } });
  assert.doesNotMatch(prompt(`A new Coffeehouse message from Ana ${WAKE_MARK}. ${WAKE_SHORT} to read it.`), /handed this coffeehouse/);
  assert.match(prompt(), /"Ana" handed this coffeehouse to "Bo"/, "said to the person's own next turn");
});
