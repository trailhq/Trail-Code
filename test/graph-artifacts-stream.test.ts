import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readGraph, wiringPath, writeGraph } from "../src/graph/write.js";
import { askIndexPath, readAskIndex, writeAskIndex } from "../src/ask/index-file.js";
import type { GraphV1, NodeV1 } from "../src/graph/types.js";

function node(id: string, extra: Partial<NodeV1> = {}): NodeV1 {
  return { id, name: id, kind: "function", path: "a.ts", span: "L1-L2", signature: null, exported: true, origin: "ast", body_hash: "h", chars: 10, summary_state: "pending", summary: null, crux: null, ...extra };
}
const GRAPH: GraphV1 = {
  meta: { version: 1, nodeCount: 2, edgeCount: 1, languages: ["typescript"], scopes: [{ prefix: "", label: "", markers: [] }] },
  nodes: [node("b", { body_text: "dropped on disk" }), node("a")],
  edges: [{ source: "b", relation: "calls", target: "a" } as never],
};

test("writeGraph streams a compact document equal to JSON.stringify of the sorted, body-stripped graph", () => {
  const d = mkdtempSync(join(tmpdir(), "graft-wiring-"));
  writeGraph(GRAPH, d);
  const text = readFileSync(wiringPath(d), "utf8");
  const expected = JSON.stringify({
    ...GRAPH,
    nodes: [...GRAPH.nodes].sort((x, y) => x.id.localeCompare(y.id)).map(({ body_text: _b, ...rest }) => rest),
    edges: GRAPH.edges,
  }) + "\n";
  assert.deepEqual(JSON.parse(text), JSON.parse(expected));
  assert.deepEqual(readGraph(wiringPath(d)), JSON.parse(expected));
});

test("writeGraph with no nodes and no edges is still valid", () => {
  const d = mkdtempSync(join(tmpdir(), "graft-wiring-"));
  writeGraph({ ...GRAPH, nodes: [], edges: [] }, d);
  assert.deepEqual(readGraph(wiringPath(d))!.nodes, []);
});

test("writeAskIndex streams a document equal to the one-shot JSON.stringify", () => {
  const d = mkdtempSync(join(tmpdir(), "graft-askidx-"));
  writeAskIndex(d, GRAPH);
  const text = readFileSync(askIndexPath(d), "utf8");
  const back = readAskIndex(d)!;
  assert.deepEqual(JSON.parse(text), back);
  assert.equal(back.docCount, 2);
});

import { readGraphFromBuffer } from "../src/graph/write.js";
import { readAskIndexFromBuffer } from "../src/ask/index-file.js";

/** JSON.stringify of the graph with a newline at every node/edge boundary. */
function lineShaped(g: GraphV1): string {
  const nodes = [...g.nodes].sort((x, y) => x.id.localeCompare(y.id)).map(({ body_text: _b, ...rest }) => rest);
  const edges = [...g.edges].sort((a, b) => a.source.localeCompare(b.source) || a.relation.localeCompare(b.relation) || a.target.localeCompare(b.target));
  return `{"meta":${JSON.stringify(g.meta)},"nodes":[\n${nodes.map((n) => JSON.stringify(n)).join(",\n")}\n],"edges":[\n${edges.map((e) => JSON.stringify(e)).join(",\n")}\n]}\n`;
}

test("writeGraph writes one element per line and the file is still valid JSON", () => {
  const d = mkdtempSync(join(tmpdir(), "graft-wiring-lines-"));
  writeGraph(GRAPH, d);
  const text = readFileSync(wiringPath(d), "utf8");
  assert.equal(text, lineShaped(GRAPH));
  assert.deepEqual(JSON.parse(text), JSON.parse(lineShaped(GRAPH)));
  assert.deepEqual(readGraph(wiringPath(d)), JSON.parse(text));
});

test("readGraph streams a file over the cap and returns the same graph as JSON.parse", () => {
  const d = mkdtempSync(join(tmpdir(), "graft-wiring-stream-"));
  writeGraph(GRAPH, d);
  const text = readFileSync(wiringPath(d), "utf8");
  assert.deepEqual(readGraph(wiringPath(d), { maxStringLength: 16 }), JSON.parse(text), "forced streaming path");
  assert.deepEqual(readGraphFromBuffer(readFileSync(wiringPath(d))), JSON.parse(text));
  const empty = { ...GRAPH, nodes: [], edges: [] };
  writeGraph(empty, d);
  assert.deepEqual(readGraph(wiringPath(d), { maxStringLength: 16 }), JSON.parse(readFileSync(wiringPath(d), "utf8")));
});

test("readGraph streaming returns null on a file that is not line-shaped", () => {
  assert.equal(readGraphFromBuffer(Buffer.from('{"meta":{},"nodes":[{"id":"a"}],"edges":[]}\n')), null, "one-line JSON is not the streamed shape");
  assert.equal(readGraphFromBuffer(Buffer.from("garbage\n")), null);
});

test("writeAskIndex writes one doc per line, still valid JSON, and streams back identically", () => {
  const d = mkdtempSync(join(tmpdir(), "graft-askidx-lines-"));
  writeAskIndex(d, GRAPH);
  const text = readFileSync(askIndexPath(d), "utf8");
  const parsed = JSON.parse(text);
  assert.equal(text.split("\n").length - 1, 1 + parsed.docs.length + 1, "header line, one line per doc, closing line");
  assert.deepEqual(readAskIndex(d), parsed);
  assert.deepEqual(readAskIndex(d, { maxStringLength: 16 }), parsed, "forced streaming path");
  assert.deepEqual(readAskIndexFromBuffer(readFileSync(askIndexPath(d))), parsed);
});
