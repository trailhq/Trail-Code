/**
 * The questions recent closed sessions ended on, kept for a new person's Home
 * (src/init/closed-sessions.ts). Every home here is a temporary one.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inboxOf, readKept } from "../plugin/hooks/asks.js";
import { keepClosedSessions } from "../src/init/closed-sessions.js";

const NOW = Date.now();
const HOUR = 3600_000;

function computer() {
  const home = mkdtempSync(join(tmpdir(), "closed-sessions-"));
  const trailHome = join(home, ".trail");
  const projects = join(home, ".claude", "projects", "-w-app");
  mkdirSync(projects, { recursive: true });
  const inbox = join(trailHome, "inbox");
  return {
    home,
    inbox,
    session(id: string, last: string, { ago = 24 * HOUR, cwd = "/w/app", entrypoint = "cli", more = [] as object[] } = {}) {
      const at = new Date(NOW - ago).toISOString();
      const both = { sessionId: id, cwd, entrypoint, timestamp: at };
      const file = join(projects, `${id}.jsonl`);
      const lines = [{ ...both, type: "user", message: { role: "user", content: `Look at the retries for ${id}` } }, ...more, { ...both, type: "assistant", message: { role: "assistant", content: [{ type: "text", text: last }] } }];
      writeFileSync(file, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
      utimesSync(file, new Date(NOW - ago), new Date(NOW - ago));
    },
    open(id: string) {
      mkdirSync(join(home, ".claude", "sessions"), { recursive: true });
      writeFileSync(join(home, ".claude", "sessions", "1.json"), JSON.stringify({ pid: process.pid, sessionId: id, cwd: "/w/app", startedAt: NOW - HOUR, status: "idle" }));
    },
    keep: () => keepClosedSessions({ home, trailHome, now: NOW }),
    kept: () => (existsSync(inbox) ? readdirSync(inbox).sort() : []),
  };
}
const ASKS = "Both work.\n\nRetry 3 times or 5?";

test("a session closed on a question yesterday is in the inbox, as one whose pane can still answer it", async () => {
  const c = computer();
  c.session("s1", ASKS, { more: [{ type: "ai-title", aiTitle: "Retries of the\nrefund job" }] });
  assert.equal(await c.keep(), 1);
  const file = join(c.inbox, "s1.json");
  const kept = readKept(readFileSync(file, "utf8"))!;
  assert.deepEqual([kept.session, kept.folder, kept.seenAt, kept.title, kept.you], ["s1", "/w/app", 0, "Retries of the refund job", "Look at the retries for s1"]);
  // Where its conversation is: one the person deletes takes its question with it.
  assert.equal(kept.transcript, join(c.home, ".claude", "projects", "-w-app", "s1.jsonl"));
  if (process.platform !== "win32") assert.equal(statSync(file).mode & 0o777, 0o600);
  const [i, ...rest] = inboxOf({ kept: [kept], session: "me", home: c.home, now: NOW });
  assert.equal(rest.length, 0);
  assert.deepEqual([i!.kind, i!.ask, i!.open, i!.at], ["asked", "Retry 3 times or 5?", false, NOW - 24 * HOUR]);
});

test("one that is old, finished, open, a script's or in a scratch folder isn't", async () => {
  const c = computer();
  c.session("old", ASKS, { ago: 2.5 * 24 * HOUR });
  c.session("done", "All done.");
  c.session("open", ASKS);
  c.session("script", ASKS, { entrypoint: "sdk-cli" });
  c.session("scratch", ASKS, { cwd: "/w/scratchpad/try" });
  c.open("open");
  assert.equal(await c.keep(), 0);
  assert.deepEqual(c.kept(), []);
});

test("one written to in the last ten minutes may be open where Claude Code's list doesn't say", async () => {
  const c = computer();
  c.session("now", ASKS, { ago: 5 * 60_000 });
  assert.equal(await c.keep(), 0);
});

test("a session that keeps its own file has it left as it is", async () => {
  const c = computer();
  c.session("s1", ASKS);
  mkdirSync(c.inbox, { recursive: true });
  writeFileSync(join(c.inbox, "s1.json"), "its own");
  assert.equal(await c.keep(), 0);
  assert.equal(readFileSync(join(c.inbox, "s1.json"), "utf8"), "its own");
});

test("ten at most, the newest", async () => {
  const c = computer();
  for (let n = 1; n <= 12; n++) c.session(`s${String(n).padStart(2, "0")}`, ASKS, { ago: n * HOUR });
  assert.equal(await c.keep(), 10);
  assert.deepEqual([c.kept().length, c.kept().at(-1)], [10, "s10.json"]);
});

test("nothing that looks like a key is kept", async () => {
  const c = computer();
  const key = `ghp_${"a1B2".repeat(9)}`;
  c.session("s1", `The token is ${key}. Shall I use ${key}?`);
  await c.keep();
  assert.doesNotMatch(readFileSync(join(c.inbox, "s1.json"), "utf8"), /ghp_a1B2/);
});
