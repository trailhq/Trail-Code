/** What a test version tells the person on it: what is in it, and where to try each change. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { batchOf, changesRelay } from "../scripts/test-batch.mjs";
import { formatTestBatch, readTestBatch, sessionTestNotice } from "../src/test-batch.js";

const board = { number: 1055, title: "Shared Board in team rooms", relay: true };
const inbox = { number: 1058, title: "New Inbox layout", relay: false };

test("changes that need the staging relay are set apart from the rest", () => {
  assert.equal(
    formatTestBatch({ version: "0.35.1-test.3", prs: [inbox, board] }),
    `You're on Trail test 0.35.1-test.3

Try only in trail-playground (needs the staging relay):
  • #1055 Shared Board in team rooms

Try in any project:
  • #1058 New Inbox layout

Back to normal: trail use latest`,
  );
});

test("with nothing for the relay, any project will do", () => {
  assert.equal(
    formatTestBatch({ version: "0.35.1-test.4", prs: [inbox] }),
    `You're on Trail test 0.35.1-test.4

Plugin and package changes only. Try it in any project or room.
  • #1058 New Inbox layout

Back to normal: trail use latest`,
  );
});

test("with only relay changes there is no empty list for other projects", () => {
  assert.doesNotMatch(formatTestBatch({ version: "0.35.1-test.4", prs: [board] }), /any project/);
});

/** A package whose list is `text`. */
function packageWith(text: string | null, version = "0.35.1-test.3") {
  const root = mkdtempSync(join(tmpdir(), "trail-batch-"));
  mkdirSync(join(root, "dist"));
  writeFileSync(join(root, "package.json"), JSON.stringify({ version }));
  if (text !== null) writeFileSync(join(root, "dist", "test-batch.json"), text);
  return root;
}

test("a missing, damaged or left-over list is no list", () => {
  const good = { version: "0.35.1-test.3", prs: [board] };
  assert.deepEqual(readTestBatch(packageWith(JSON.stringify(good))), good);
  for (const text of [null, "{", "[]", JSON.stringify({ version: "0.35.1-test.3" }), JSON.stringify({ version: "0.35.1-test.3", prs: [{ number: "x" }] })]) assert.equal(readTestBatch(packageWith(text)), null, String(text));
  assert.equal(readTestBatch(packageWith(JSON.stringify(good), "0.35.1")), null, "another version's list");
});

test("a pull request's title can't write to the terminal or run on", () => {
  const prs = [{ number: 1, title: `\u001b[2JHi\nthere ${"x".repeat(200)}`, relay: false }];
  const [pr] = readTestBatch(packageWith(JSON.stringify({ version: "0.35.1-test.3", prs })))!.prs;
  assert.doesNotMatch(pr!.title, /[\u0000-\u001f\u007f-\u009f]/);
  assert.equal(pr!.title.length, 100);
});

test("only what the relay runs needs the staging relay", () => {
  assert.equal(changesRelay(["relay/src/board.js"]), true);
  assert.equal(changesRelay(["src/cli.ts", "relay/migrations/0008_x.sql"]), true);
  assert.equal(changesRelay(["relay/README.md", "relay/test/board.test.js", "relay/srcs.js"]), false);
});

test("the list is the pull requests merged into staging, each once", () => {
  const pull = (number: number, base: string, merged = true) => ({ number, title: `PR ${number}`, base: { ref: base }, merged_at: merged ? "2026-12-30T00:00:00Z" : null });
  const pulls: Record<string, unknown[]> = {
    // The pull request that takes staging to main lists every commit too.
    a: [pull(7, "staging"), pull(9, "main", false)],
    b: [pull(7, "staging")],
    c: [pull(8, "staging")],
    d: [],
  };
  const files: Record<number, string[]> = { 7: ["relay/src/index.js"], 8: ["src/cli.ts"] };
  assert.deepEqual(
    batchOf({ version: "0.35.1-test.1", commits: ["a", "b", "c", "d"], pullsOf: (sha: string) => pulls[sha]!, filesOf: (n: number) => files[n]! }),
    { version: "0.35.1-test.1", prs: [{ number: 7, title: "PR 7", relay: true }, { number: 8, title: "PR 8", relay: false }] },
  );
});

test("a new session says it, and one resumed or compacted doesn't say it again", () => {
  const root = packageWith(JSON.stringify({ version: "0.35.1-test.3", prs: [board] }));
  for (const source of ["startup", undefined]) assert.match(sessionTestNotice(source, root) ?? "", /Try only in trail-playground/);
  for (const source of ["resume", "clear", "compact"]) assert.equal(sessionTestNotice(source, root), undefined);
  assert.equal(sessionTestNotice("startup", packageWith(null)), undefined, "a release has no list");
});
