// The Claude Code sessions that were open before Trail was set up, as Claude
// Code's own files tell them. Every home here is a temporary one, and the
// sessions "run" as this test's own process.

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { endOf, liveSessions, noteSetup, openSessions } from "../src/open-sessions.mjs";

const NOW = Date.parse("2026-12-31T12:00:00Z");
const at = (min) => new Date(NOW - min * 60_000).toISOString();
const BEFORE = NOW - 3 * 3600_000;

// When this process started, as Claude Code writes it: in UTC, as ps says it.
const startOf = (pid) => {
  if (process.platform === "win32") return undefined;
  const said = execFileSync("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8", env: { ...process.env, LC_ALL: "C", TZ: "UTC" } });
  return said.trim();
};
const ME = startOf(process.pid);

const says = (text, min = 10) => ({ type: "assistant", timestamp: at(min), message: { content: [{ type: "text", text }] } });
const typed = (text, min = 20) => ({ type: "user", timestamp: at(min), message: { content: text } });
const calls = (name, input = {}, min = 10) => ({ type: "assistant", timestamp: at(min), message: { content: [{ type: "tool_use", id: "t1", name, input }] } });

function computer({ setup = NOW - 60_000 } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "open-sessions-"));
  const [claudeDir, trailHome] = [path.join(home, ".claude"), path.join(home, ".trail")];
  fs.mkdirSync(path.join(claudeDir, "sessions"), { recursive: true });
  fs.mkdirSync(trailHome);
  if (setup) noteSetup(trailHome, setup);
  let n = 0;
  return {
    claudeDir,
    trailHome,
    // Its file is named by a number of its own, as one process stands in for all.
    session(id, status, entries, more = {}) {
      fs.writeFileSync(path.join(claudeDir, "sessions", `${++n}.json`), JSON.stringify({ pid: process.pid, procStart: ME, sessionId: id, cwd: "/w/app", name: `About ${id}`, kind: "interactive", entrypoint: "cli", startedAt: BEFORE, updatedAt: NOW - n, status, ...more }));
      if (!entries) return;
      const dir = path.join(claudeDir, "projects", "-w-app");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `${id}.jsonl`), entries.map((e) => JSON.stringify(e)).join("\n") + "\n");
    },
    open() {
      return openSessions({ claudeDir, trailHome, now: NOW });
    },
  };
}
const states = (list) => Object.fromEntries(list.map((s) => [s.session, s.state]));

test("a session says whether it runs, asked something, waits, or stopped part way; a finished one isn't there", () => {
  const c = computer();
  c.session("runs", "busy", [typed("go")]);
  c.session("asks", "idle", [typed("go"), says("Both work.\n\nRetry 3 times or 5?")]);
  c.session("waits", "waiting", [typed("go"), calls("Bash", { command: "rm x" })]);
  c.session("stops", "idle", [typed("go"), calls("Bash")]);
  c.session("done", "idle", [typed("go"), says("All done.")]);
  const got = c.open();
  assert.deepEqual(states(got), { runs: "running", asks: "asked", waits: "waiting", stops: "stopped" });
  const asks = got.find((s) => s.session === "asks");
  assert.equal(asks.ask, "Retry 3 times or 5?");
  assert.equal(asks.title, "About asks");
  assert.equal(asks.folder, "/w/app");
  assert.equal(asks.at, NOW - 10 * 60_000);
});

test("a question put with choices says the question itself", () => {
  const c = computer();
  c.session("s", "waiting", [typed("go"), calls("AskUserQuestion", { questions: [{ question: "Which region?", options: [{ label: "EU" }, { label: "US" }] }] })]);
  const [s] = c.open();
  assert.equal(s.ask, "Which region?");
  assert.deepEqual(s.options, ["EU", "US"]);
});

test("once the person has answered, the question is over", () => {
  const c = computer();
  c.session("s", "busy", [says("Retry 3 times or 5?", 20), typed("3", 5)]);
  assert.deepEqual(states(c.open()), { s: "running" });
});

test("what Claude Code writes in the person's place, and a helper's own lines, don't count as the end", () => {
  const c = computer();
  c.session("s", "idle", [says("Retry 3 times or 5?"), { ...typed("a note"), isMeta: true }, typed("<command-name>/model</command-name>"), { ...says("I looked."), isSidechain: true }]);
  assert.deepEqual(states(c.open()), { s: "asked" });
});

test("a session whose process is gone, or whose number another process has now, isn't open", { skip: process.platform === "win32" }, () => {
  const c = computer();
  const gone = spawnSync(process.execPath, ["-e", ""]).pid;
  c.session("gone", "busy", [typed("go")], { pid: gone });
  c.session("other", "busy", [typed("go")], { procStart: "Tue Dec 22 22:38:14 2020" });
  assert.deepEqual(c.open(), []);
  assert.equal(liveSessions(c.claudeDir).size, 0);
});

test("only sessions from before setup, and only for someone set up this way", () => {
  const never = computer({ setup: null });
  never.session("s", "busy", [typed("go")]);
  assert.deepEqual(never.open(), []);
  const c = computer();
  c.session("later", "busy", [typed("go")], { startedAt: NOW - 1000 });
  assert.deepEqual(c.open(), []);
});

test("setup is noted once: a second one leaves the first's time", () => {
  const c = computer({ setup: 5 });
  assert.equal(noteSetup(c.trailHome, 9), false);
  assert.equal(JSON.parse(fs.readFileSync(path.join(c.trailHome, "first-look.json"), "utf8")).at, 5);
});

// Its process ends: Claude Code takes its file away.
const closes = (c, id) => {
  const dir = path.join(c.claudeDir, "sessions");
  for (const f of fs.readdirSync(dir)) if (JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")).sessionId === id) fs.rmSync(path.join(dir, f));
};
const keptOf = (c, id) => {
  const file = path.join(c.trailHome, "inbox", `${id}.json`);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null;
};

test("a question an open session waited on is kept when that session closes, once", () => {
  const c = computer();
  c.session("asks", "idle", [typed("Fix the refunds"), says("Both work.\n\nRetry 3 times or 5?")], { hostSessionId: "local_a1" });
  c.session("done", "idle", [typed("go"), says("All done.")]);
  c.session("old", "idle", [typed("go", 3700), says("Ship it?", 3600)]);
  c.open();
  assert.equal(keptOf(c, "asks"), null);
  for (const id of ["asks", "done", "old"]) closes(c, id);
  assert.deepEqual(c.open(), []);
  const kept = keptOf(c, "asks");
  assert.deepEqual([kept.v, kept.session, kept.folder, kept.title, kept.chat, kept.you, kept.seenAt], [1, "asks", "/w/app", "About asks", "local_a1", "Fix the refunds", 0]);
  assert.deepEqual([kept.asked.length, kept.asked[0].id, kept.asked[0].ask, kept.asked[0].at], [1, "before-trail", "Retry 3 times or 5?", Date.parse(at(10))]);
  assert.equal(kept.transcript, path.join(c.claudeDir, "projects", "-w-app", "asks.jsonl"));
  assert.deepEqual([keptOf(c, "done"), keptOf(c, "old")], [null, null]);
  // Put away by the person, it stays away.
  fs.rmSync(path.join(c.trailHome, "inbox", "asks.json"));
  c.open();
  assert.equal(keptOf(c, "asks"), null);
});

test("one kept as closed that is open again, and answered there, isn't left behind", () => {
  const c = computer();
  c.session("asks", "idle", [says("Retry 3 times or 5?")]);
  c.open();
  closes(c, "asks");
  c.open();
  assert.ok(keptOf(c, "asks"));
  c.session("asks", "idle", [says("Retry 3 times or 5?"), typed("3", 5), says("Done.", 4)]);
  assert.deepEqual(c.open(), []);
  assert.equal(keptOf(c, "asks"), null);
  closes(c, "asks");
  c.open();
  assert.equal(keptOf(c, "asks"), null);
});

test("a session that came to speak for itself keeps its own questions", () => {
  const c = computer();
  c.session("s", "idle", [says("Retry 3 times or 5?")]);
  c.open();
  const on = path.join(c.trailHome, "inbox", ".on");
  fs.mkdirSync(on, { recursive: true });
  fs.writeFileSync(path.join(on, "s"), "");
  c.open();
  closes(c, "s");
  c.open();
  assert.equal(keptOf(c, "s"), null);
});

test("a key in what it asked isn't written down", () => {
  const c = computer();
  c.session("s", "idle", [says(`Shall I use ghp_${"a1B2".repeat(9)}?`)]);
  c.open();
  closes(c, "s");
  c.open();
  assert.equal(keptOf(c, "s"), null);
});

test("a start that isn't written as ps writes it says nothing about whose process it is", () => {
  const c = computer();
  c.session("linux", "busy", [typed("go")], { procStart: "123456" });
  assert.deepEqual([...liveSessions(c.claudeDir).keys()], ["linux"]);
});

test("a session that has Trail by now speaks for itself, and the mark of one that is gone is cleared", () => {
  const c = computer();
  c.session("s", "idle", [says("Retry 3 times or 5?")]);
  const on = path.join(c.trailHome, "inbox", ".on");
  fs.mkdirSync(on, { recursive: true });
  fs.writeFileSync(path.join(on, "s"), "");
  fs.writeFileSync(path.join(on, "gone"), "");
  assert.deepEqual(c.open(), []);
  assert.deepEqual(fs.readdirSync(on), ["s"]);
});

test("a run by a script isn't one of the person's sessions", () => {
  const c = computer();
  c.session("s", "busy", [typed("go")], { entrypoint: "sdk-cli" });
  assert.deepEqual(c.open(), []);
});

test("only the desktop app's own kind of id is taken for a chat to open", () => {
  const c = computer();
  c.session("a", "busy", null, { hostSessionId: "local_abc-1" });
  c.session("b", "busy", null, { hostSessionId: "https://x.example" });
  const got = c.open();
  assert.equal(got.find((s) => s.session === "a").chat, "local_abc-1");
  assert.equal("chat" in got.find((s) => s.session === "b"), false);
});

test("files that are missing, broken or shaped otherwise leave a row out and stop nothing", () => {
  const c = computer();
  fs.writeFileSync(path.join(c.claudeDir, "sessions", "900.json"), "{");
  fs.writeFileSync(path.join(c.claudeDir, "sessions", "901.json"), "null");
  fs.writeFileSync(path.join(c.claudeDir, "sessions", "902.json"), JSON.stringify({ pid: process.pid, sessionId: "../../x", cwd: "/w", startedAt: BEFORE, status: "idle" }));
  c.session("no-transcript", "idle");
  assert.deepEqual(c.open(), []);
  assert.deepEqual(openSessions({ claudeDir: "/nowhere", trailHome: c.trailHome, now: NOW }), []);
  assert.equal(endOf("/nowhere/x.jsonl"), null);
});

test("a long conversation is read from its end alone", () => {
  const c = computer();
  c.session("s", "idle", [says("x".repeat(400_000), 30), says("Retry 3 times or 5?")]);
  assert.deepEqual(states(c.open()), { s: "asked" });
});

const HOOK = fileURLToPath(new URL("../../hooks/check-inbox.mjs", import.meta.url));
const status = (c) => {
  const dir = path.join(c.trailHome, "..", "work");
  fs.mkdirSync(dir, { recursive: true });
  return JSON.parse(execFileSync(process.execPath, [HOOK, "status"], { cwd: dir, encoding: "utf8", input: "", env: { ...process.env, CLAUDE_PROJECT_DIR: dir, CLAUDE_CONFIG_DIR: c.claudeDir, TRAIL_HOME: c.trailHome } }));
};

test("the pane's status carries them, an empty list where nothing is open, and nothing for anyone set up another way", () => {
  const c = computer();
  assert.deepEqual(status(c).openSessions, []);
  c.session("s", "idle", [says("Retry 3 times or 5?")]);
  assert.deepEqual(states(status(c).openSessions), { s: "asked" });
  const never = computer({ setup: null });
  never.session("s", "idle", [says("Retry 3 times or 5?")]);
  assert.equal("openSessions" in status(never), false);
});
