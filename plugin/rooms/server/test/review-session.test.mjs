// A review session (src/review-session.mjs): Coffeehouse is installed there
// but does nothing.

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { encodeInvite } from "../src/invite.mjs";
import { REVIEW_SESSION_ENV, inReviewSession } from "../src/review-session.mjs";
import { startServer } from "./session.mjs";

const HOOK = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../hooks/check-inbox.mjs");
const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
const CREDS = { relayUrl: "http://127.0.0.1:9", room: "b".repeat(24), token: "t", key: "k" };

test("only a non-empty value puts a session in review", () => {
  assert.equal(REVIEW_SESSION_ENV, "COFFEEHOUSE_REVIEW_SESSION");
  assert.equal(inReviewSession({ [REVIEW_SESSION_ENV]: "x" }), true);
  assert.equal(inReviewSession({ [REVIEW_SESSION_ENV]: "" }), false);
  assert.equal(inReviewSession({}), false);
});

function repoWithInvite() {
  const repo = tmp("coffeehouse-rs-repo-");
  fs.mkdirSync(path.join(repo, ".git"));
  fs.writeFileSync(path.join(repo, ".coffeehouse.json"), JSON.stringify({ name: "Crew", invite: encodeInvite(CREDS) }));
  return repo;
}

test("a review session's hooks neither join nor offer a room", () => {
  const home = tmp("coffeehouse-rs-home-");
  const repo = repoWithInvite();
  const run = (event, env) =>
    execFileSync(process.execPath, [HOOK, event], {
      input: JSON.stringify({ cwd: repo, prompt: "hi" }),
      env: { ...process.env, COFFEEHOUSE_HOME: home, COFFEEHOUSE_PROJECT_DIR: repo, CLAUDE_PID: "", CLAUDE_PLUGIN_DATA: "", ...env },
    }).toString();
  for (const event of ["session", "prompt", "tool", "stop"]) assert.equal(run(event, { [REVIEW_SESSION_ENV]: "x" }), "", event);
  assert.deepEqual(JSON.parse(run("status", { [REVIEW_SESSION_ENV]: "x" })), { reviewSession: true });
  assert.deepEqual(JSON.parse(run("mode", { [REVIEW_SESSION_ENV]: "x" })), {});
  // Nothing was written: no room, no note that one was joined.
  const written = fs.readdirSync(home, { recursive: true }).filter((f) => /room\.json|auto-join/.test(String(f)));
  assert.deepEqual(written, []);
  // Without the variable the same folder is offered its room, so the test above proves something.
  assert.notEqual(run("session", { [REVIEW_SESSION_ENV]: "" }), "");
});

test("a review session's server refuses every tool", async () => {
  const home = tmp("coffeehouse-rs-home-");
  const repo = repoWithInvite();
  const s = await startServer({ home, cwd: repo, env: { [REVIEW_SESSION_ENV]: "x" }, logs: true });
  try {
    for (const name of ["status", "send"]) {
      const r = await s.call(name, name === "send" ? { kind: "tell", body: "hi" } : {});
      assert.equal(r.isError, true, name);
      assert.match(r.text, /review session/, name);
    }
    assert.deepEqual((await s.client.listTools()).tools, []);
    assert.doesNotMatch(s.logs(), /connect|project/i, "no connection and no folder followed");
    assert.deepEqual(fs.readdirSync(home), [], "nothing written to the home");
  } finally {
    await s.client.close();
  }
});

test("a review session's pull request report exits without reading the store or posting", () => {
  const home = tmp("coffeehouse-rs-home-");
  const script = path.join(path.dirname(HOOK), "report-pr.mjs");
  const ran = spawnSync(process.execPath, [script, "5"], { env: { ...process.env, COFFEEHOUSE_HOME: home, COFFEEHOUSE_NO_COUNT: "0", CLAUDE_PROJECT_DIR: repoWithInvite(), [REVIEW_SESSION_ENV]: "x" }, encoding: "utf8" });
  assert.equal(ran.status, 0);
  assert.equal(ran.stdout, "");
  assert.deepEqual(fs.readdirSync(home), []);
});
