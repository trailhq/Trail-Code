// cafe/agents.mjs finds the person's open Claude Code sessions for "Visit
// your room": from the files Claude Code keeps of them, which are its own, so
// what is missing or odd in them must cost a detail and never the page. These
// read a made-up folder of it.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const { agentsNow } = await import(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "cafe", "agents.mjs"));

const userHome = fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-agents-"));
after(() => fs.rmSync(userHome, { recursive: true, force: true }));

// Claude Code's folder with these sessions open, by process: this one and
// its parent are running, and `gone` has exited.
const gone = spawnSync(process.execPath, ["-e", ""]).pid;
let folders = 0;
function claude(sessions) {
  const dir = path.join(userHome, `claude-${folders++}`);
  fs.mkdirSync(path.join(dir, "sessions"), { recursive: true });
  for (const s of sessions) fs.writeFileSync(path.join(dir, "sessions", `${s.pid}.json`), JSON.stringify(s));
  return { dir, read: (from) => agentsNow(from, { env: { CLAUDE_CONFIG_DIR: dir }, userHome }) };
}
const todo = (more) => ({ key: "k", title: "Paint the fence", subtasks: [], sessions: [], ...more });

test("a busy session says what it is doing from its transcript's end, in a few words", () => {
  const cwd = "/work/my.app";
  const { dir, read } = claude([{ pid: process.pid, sessionId: "s1", cwd, name: "Fix the gate", status: "busy", statusUpdatedAt: 5 }]);
  const project = path.join(dir, "projects", "-work-my-app");
  fs.mkdirSync(path.join(project, "s1", "subagents"), { recursive: true });
  fs.writeFileSync(path.join(project, "s1", "subagents", "agent-1.jsonl"), "{}\n");
  const call = (name, input) => JSON.stringify({ type: "assistant", timestamp: "t", message: { content: [{ type: "tool_use", name, input }] } });
  const lines = [call("Read", { file_path: "/work/my.app/a.js" }), call("Bash", { command: "cat secret.txt", description: "Run the tests" }), call("Wonder", {}), '{"type":"assistant","tool_use"'];
  fs.writeFileSync(path.join(project, "s1.jsonl"), lines.join("\n"));
  assert.deepEqual(read(), [{ id: "s1", name: "Fix the gate", busy: true, where: "my.app", since: 5, doing: { job: "mine", text: "Run the tests", at: "t" }, helpers: 1, ask: null, link: null, todo: null, why: null }]);
});

test("a session goes to the todo it is linked to, then to one of its name, then to one with its pull request", () => {
  const { read } = claude([{ pid: process.pid, sessionId: "s1", hostSessionId: "local_a", name: "Review PR 1234", status: "idle" }]);
  const linked = todo({ key: "linked", subtasks: [{ title: "Paint", done: false, session: "local_a" }] });
  const named = todo({ key: "named", title: "Review PR 1234!" });
  const pull = todo({ key: "pull", link: "https://github.com/acme/fence/pull/1234" });
  const other = todo({ key: "other", note: "1234 planks" });
  const at = (...todos) => read({ todos }).find((a) => a.id === "local_a").todo;
  assert.equal(at(other, pull, named, linked), "linked");
  assert.equal(at(other, pull, named), "named");
  assert.equal(at(other, pull), "pull");
  assert.equal(at(other), null);
});

test("what a session last asked shows while it waits, and a linked session that isn't open is asleep", () => {
  const asks = [{ chat: "local_a", ask: "Which colour?", about: "Two are left." }, { chat: "local_b", ask: "Done?" }];
  const { read } = claude([
    { pid: process.pid, sessionId: "s1", hostSessionId: "local_a", name: "A", status: "idle" },
    { pid: process.ppid, sessionId: "s2", hostSessionId: "local_b", name: "B", status: "busy" },
    { pid: gone, sessionId: "s3", hostSessionId: "local_c", name: "C", status: "busy" },
  ]);
  const agents = read({ asks, todos: [todo({ sessions: [{ id: "local_c", title: "Old C" }, { id: "local_d", title: "D", status: "done" }] })] });
  const by = Object.fromEntries(agents.map((a) => [a.id, a]));
  assert.deepEqual(Object.keys(by).sort(), ["local_a", "local_b", "local_c"]);
  assert.deepEqual(by.local_a.ask, { text: "Which colour?", about: "Two are left." });
  assert.equal(by.local_a.link, "claude://code/continue?session=local_a");
  assert.equal(by.local_b.ask, null, "at work again");
  assert.deepEqual([by.local_c.asleep, by.local_c.name, by.local_c.todo], [true, "Old C", "k"]);
});

test("with no Claude Code folder there are no agents, and a file that isn't a session is passed over", () => {
  assert.deepEqual(agentsNow({}, { env: {}, userHome: path.join(userHome, "none") }), []);
  const { dir, read } = claude([{ pid: process.pid, sessionId: "s1" }]);
  fs.writeFileSync(path.join(dir, "sessions", "12.json"), "{ half");
  fs.writeFileSync(path.join(dir, "sessions", "13.json"), "[]");
  assert.deepEqual(read().map((a) => [a.name, a.busy, a.where, a.since]), [["Claude session", false, "", null]]);
});
