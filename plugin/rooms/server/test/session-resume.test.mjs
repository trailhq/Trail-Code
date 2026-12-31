import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { chatHere } from "../src/agent.mjs";
import { resumeWith } from "../src/session-resume.mjs";

const ID = "79298e92-2d6f-4e91-8192-ae704996b607";
// A session whose last turn was in `mode`, and a Claude Code that lists `known`.
function setup({ mode = "default", known = [], start = { code: 0, out: "backgrounded · 79298e92", err: "" } } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "resume-"));
  fs.mkdirSync(path.join(dir, "projects", "-code-web"), { recursive: true });
  const turns = [{ type: "user", permissionMode: "plan" }, { type: "user", permissionMode: mode }, { type: "assistant", message: { content: '"permissionMode":"auto"' } }];
  fs.writeFileSync(path.join(dir, "projects", "-code-web", `${ID}.jsonl`), turns.map((t) => JSON.stringify(t)).join("\n"));
  const calls = [];
  const run = async (_claude, args) => (calls.push(args), args[0] === "agents" ? { code: 0, out: JSON.stringify(known), err: "" } : start);
  const go = (over = {}) => resumeWith({ session: ID, folder: dir, words: "Yes, do it", claude: "claude", configDir: dir, run, ...over });
  return { go, started: () => calls.filter((a) => a[0] === "--bg") };
}

test("a closed session goes on in the background with the words, in the mode it was in", async () => {
  for (const [mode, flag] of [["default", "manual"], ["plan", "plan"], ["auto", "auto"], ["bypassPermissions", "manual"], ["new-one", "manual"]]) {
    const { go, started } = setup({ mode });
    assert.deepEqual(await go(), { ok: true });
    assert.deepEqual(started(), [["--bg", "--resume", ID, "--permission-mode", flag, "--", "Yes, do it"]]);
  }
});

test("one that was in the background before gets no option, which would make a copy of it", async () => {
  const { go, started } = setup({ known: [{ sessionId: ID, kind: "background", state: "stopped" }] });
  assert.deepEqual(await go(), { ok: true });
  assert.deepEqual(started(), [["--bg", "--resume", ID, "--", "Yes, do it"]]);
});

test("nothing is started for a session that is open, gone or not one, or with no words", async () => {
  const open = setup({ known: [{ sessionId: ID, kind: "interactive", pid: 7 }] });
  assert.match((await open.go()).why, /open now/);
  const { go, started } = setup();
  assert.match((await go({ session: ID.replace("7", "8") })).why, /conversation/);
  assert.match((await go({ folder: "/no/such/folder" })).why, /folder is gone/);
  for (const bad of [{ session: "--help" }, { words: "  " }, { words: "x".repeat(5001) }]) assert.equal((await go(bad)).ok, false);
  assert.deepEqual([...open.started(), ...started()], []);
});

test("a start Claude Code refuses says why", async () => {
  assert.match((await setup({ start: { code: 1, out: "", err: "Workspace not trusted. Run `claude`" } }).go()).why, /trust its folder/);
  assert.match((await setup({ start: { code: 1, out: "", err: "boom" } }).go()).why, /couldn’t start/);
});

test("a session in the background doesn't take the chat it was started from for its own", () => {
  const env = { CLAUDE_CODE_HOST_SESSION_ID: "local_abc-1" };
  assert.deepEqual([chatHere(env), chatHere({ ...env, CLAUDE_CODE_SESSION_KIND: "bg" }), chatHere({ CLAUDE_CODE_HOST_SESSION_ID: "x" }), chatHere({})], ["local_abc-1", null, null, null]);
});
