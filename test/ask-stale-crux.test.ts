import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { buildGraph } from "../src/graph/build.js";
import { ask } from "../src/ask/ask.js";

function makeFixture(): string {
  const dir = mkdtempSync(join(tmpdir(), "graft-ask-stale-crux-"));
  writeFileSync(
    join(dir, "math.ts"),
    "export function addNumbers(a: number, b: number): number {\n" +
      "  return a + b;\n" +
      "}\n",
  );
  return dir;
}

function stampSummaryAndCrux(
  dir: string,
  summaryState: "ready" | "stale",
  summary: string,
  cruxCode: string,
): void {
  const path = join(dir, "graft", ".graph", "wiring.json");
  const graph = JSON.parse(readFileSync(path, "utf8"));
  const node = graph.nodes.find((n: any) => n.name === "addNumbers");
  node.summary_state = summaryState;
  node.summary = summary;
  node.crux = { code: cruxCode, span: "L2-L2" };
  writeFileSync(path, JSON.stringify(graph));
}

test("ask --source uses current source and labels a stale summary instead of its crux", async () => {
  const dir = makeFixture();
  try {
    await buildGraph(dir);
    stampSummaryAndCrux(dir, "stale", "addNumbers uses current values.", "return staleStoredCode;");

    const result = ask(dir, "addNumbers", { source: true });
    const hit = result.hits.find((h) => h.title.startsWith("addNumbers"))!;
    assert.match(hit.code!, /export function addNumbers/, "current definition is inlined");
    assert.doesNotMatch(hit.code!, /staleStoredCode/, "stale crux is not inlined");
    assert.equal(hit.snippet, "(summary may be out of date) addNumbers uses current values.");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ask --source retains a ready crux and unmarked ready summary", async () => {
  const dir = makeFixture();
  try {
    await buildGraph(dir);
    stampSummaryAndCrux(dir, "ready", "addNumbers has a trusted summary.", "return readyCruxCode;");

    const result = ask(dir, "addNumbers", { source: true });
    const hit = result.hits.find((h) => h.title.startsWith("addNumbers"))!;
    assert.match(hit.code!, /^return readyCruxCode;/, "ready crux is inlined");
    assert.match(hit.code!, /… \(crux — full definition at math\.ts:L\d+-L\d+; rerun with --full\)/);
    assert.equal(hit.snippet, "addNumbers has a trusted summary.");
    assert.doesNotMatch(hit.snippet, /^\(summary may be out of date\)/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
