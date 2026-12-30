import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { TRACE_MS, noteTrace, tracesIn } from "../src/session-traces.mjs";

const NOW = 1_800_000_000_000;
const home = () => fs.mkdtempSync(path.join(os.tmpdir(), "traces-"));
const from = (over = {}) => ({ house: "r1", room: "main", seq: 7, session: "sess-1", chat: "local_abc-1", folder: "/code/web", ...over });

test("a message is known by the session that sent it, in its own room alone", () => {
  const h = home();
  noteTrace(h, from(), NOW);
  noteTrace(h, from({ room: "pricing", session: "sess-2", chat: null }), NOW);
  assert.deepEqual(tracesIn(h, "r1", "main", NOW), [{ seq: 7, session: "sess-1", folder: "/code/web", chat: "local_abc-1" }]);
  assert.deepEqual(tracesIn(h, "r1", "pricing", NOW), [{ seq: 7, session: "sess-2", folder: "/code/web" }]);
  assert.deepEqual(tracesIn(h, "r2", "main", NOW), []);
});

test("it is let go after thirty days, the newest five hundred are kept, and only the person can read the file", () => {
  const h = home();
  noteTrace(h, from({ seq: 1 }), NOW - TRACE_MS);
  for (let seq = 2; seq <= 503; seq++) noteTrace(h, from({ seq }), NOW - 1000 + seq);
  const seqs = tracesIn(h, "r1", "main", NOW).map((t) => t.seq);
  assert.equal(seqs.length, 500);
  assert.ok(!seqs.includes(1) && !seqs.includes(3) && seqs.includes(4) && seqs.includes(503));
  if (process.platform !== "win32") assert.equal(fs.statSync(path.join(h, "session-traces.json")).mode & 0o777, 0o600);
});

test("a number, a session or a chat that isn't one is left out, and a broken file reads as none", () => {
  const h = home();
  noteTrace(h, from({ seq: 0 }), NOW);
  noteTrace(h, from({ session: "a b; rm" }), NOW);
  assert.deepEqual(tracesIn(h, "r1", "main", NOW), []);
  noteTrace(h, from({ chat: "https://example.com" }), NOW);
  assert.equal(tracesIn(h, "r1", "main", NOW)[0].chat, undefined);
  fs.writeFileSync(path.join(h, "session-traces.json"), "{");
  assert.deepEqual(tracesIn(h, "r1", "main", NOW), []);
});
