import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { emptyExtractCache, extractCachePath, readExtractCache, writeExtractCache, type ExtractEntry } from "../src/graph/extract-cache.js";
import { readGraph, wiringPath, writeGraph } from "../src/graph/write.js";
import { askIndexPath, readAskIndex, writeAskIndex, type AskIndex } from "../src/ask/index-file.js";
import type { GraphV1, NodeV1 } from "../src/graph/types.js";

/** Every artifact is read one of two ways: whole, or line by line when the file is
 * over V8's string cap. A cap of 1 byte forces the second. */
const STREAMED = { maxStringLength: 1 };

const tmp = (tag: string): string => mkdtempSync(join(tmpdir(), `graft-${tag}-`));
const toCRLF = (path: string): void => writeFileSync(path, readFileSync(path, "utf8").replace(/\n/g, "\r\n"));

const FILES: Record<string, ExtractEntry> = {
  "src/a.ts": { size: 3, mtimeMs: 1, hash: "h1", nodes: [], rawEdges: [] },
  "src/b.rs": { size: 4, mtimeMs: 2, hash: "", nodes: [], rawEdges: [], error: "src/b.rs: nope" },
  "z/\"quoted\"\n.c": { size: 5, mtimeMs: 3, hash: "h3", nodes: [], rawEdges: [{ source: "z", relation: "calls", target: "q" } as never] },
};

test("extract cache round-trips its entries, including none and a path with quotes and a newline", () => {
  for (const files of [{}, FILES]) {
    const d = tmp("ndjson");
    assert.ok(writeExtractCache(d, { ...emptyExtractCache(), files }));
    assert.deepEqual({ ...readExtractCache(d).files }, files);
  }
});

test("extract cache: a rel of __proto__ is an ordinary key, not the prototype setter", () => {
  const d = tmp("ndjson");
  writeExtractCache(d, emptyExtractCache());
  const p = extractCachePath(d)!;
  const e: ExtractEntry = { size: 1, mtimeMs: 1, hash: "hp", nodes: [], rawEdges: [] };
  writeFileSync(p, readFileSync(p, "utf8") + JSON.stringify({ rel: "__proto__", e }) + "\n");
  const files = readExtractCache(d).files;
  assert.ok(Object.prototype.hasOwnProperty.call(files, "__proto__"), "stored as its own key");
  assert.deepEqual({ ...files["__proto__"] }, e);
  assert.equal(files["toString"], undefined, "an inherited name is not a cache hit");
});

test("extract cache: a damaged file is an empty cache, never a throw and never a partial one", () => {
  const damage: Array<[string, (text: string) => string]> = [
    ["blank header", (t) => ["", ...t.split("\n").slice(1)].join("\n")],
    ["wrong version", (t) => t.replace(/"version":\d+/, '"version":-1')],
    ["stale extractor", (t) => t.replace(/"extractor":"[^"]*"/, '"extractor":"other"')],
    ["corrupt line", (t) => t + "{not json\n"],
    ["entry without a path", (t) => t + '{"e":{}}\n'],
  ];
  for (const [why, mutate] of damage) {
    const d = tmp("ndjson");
    writeExtractCache(d, { ...emptyExtractCache(), files: FILES });
    const p = extractCachePath(d)!;
    writeFileSync(p, mutate(readFileSync(p, "utf8")));
    assert.deepEqual({ ...readExtractCache(d).files }, {}, why);
  }
});

function node(id: string, extra: Partial<NodeV1> = {}): NodeV1 {
  return { id, name: id, kind: "function", path: "a.ts", span: "L1-L2", signature: null, exported: true, origin: "ast", body_hash: "h", chars: 10, summary_state: "pending", summary: null, crux: null, ...extra };
}
const GRAPH: GraphV1 = {
  meta: { version: 1, nodeCount: 2, edgeCount: 1, languages: ["typescript"], scopes: [{ prefix: "", label: "", markers: [] }] },
  nodes: [node("b", { body_text: "dropped on disk" }), node("a")],
  edges: [{ source: "b", relation: "calls", target: "a" } as never],
};

test("writeGraph then readGraph gives the graph sorted by id, without body_text", () => {
  const d = tmp("wiring");
  writeGraph(GRAPH, d);
  const { body_text: _dropped, ...b } = GRAPH.nodes[0];
  assert.deepEqual(readGraph(wiringPath(d)), { ...GRAPH, nodes: [GRAPH.nodes[1], b] });
});

test("readGraph reads the same graph whole or streamed, LF or CRLF, empty or not", () => {
  for (const g of [GRAPH, { ...GRAPH, nodes: [], edges: [] }]) {
    for (const crlf of [false, true]) {
      const d = tmp("wiring");
      writeGraph(g, d);
      const whole = readGraph(wiringPath(d));
      if (crlf) toCRLF(wiringPath(d));
      assert.ok(whole);
      assert.deepEqual(readGraph(wiringPath(d), STREAMED), whole, `${g.nodes.length} nodes, crlf=${crlf}`);
    }
  }
});

test("readGraph streamed refuses a file that is not in writeGraph's line shape", () => {
  for (const text of ['{"meta":{},"nodes":[{"id":"a"}],"edges":[]}\n', "garbage\n", ""]) {
    const d = tmp("wiring");
    writeGraph(GRAPH, d);
    writeFileSync(wiringPath(d), text);
    assert.equal(readGraph(wiringPath(d), STREAMED), null, JSON.stringify(text));
  }
});

/** The AskIndex GRAPH must produce, written out by hand: one-letter names and the
 * "a" of "a.ts" are dropped by tokenize, as is "on" (a stop word). */
const GRAPH_ASK_INDEX: AskIndex = {
  version: 2,
  avgBodyLen: 1,
  df: [["ts", 2], ["dropped", 1], ["disk", 1]],
  docCount: 2,
  docs: [
    { id: "a", name: [], path: [["ts", 1]], body: [] },
    { id: "b", name: [], path: [["ts", 1]], body: [["dropped", 1], ["disk", 1]] },
  ],
};
/** `df` is a bag of document frequencies; its order is not part of the contract. */
const bagged = (idx: AskIndex | null) => idx && { ...idx, df: new Map(idx.df) };

test("writeAskIndex then readAskIndex gives the index the graph should build", () => {
  const d = tmp("askidx");
  writeAskIndex(d, GRAPH);
  assert.deepEqual(bagged(readAskIndex(d)), bagged(GRAPH_ASK_INDEX));
});

test("readAskIndex reads the same index whole or streamed, LF or CRLF", () => {
  for (const crlf of [false, true]) {
    const d = tmp("askidx");
    writeAskIndex(d, GRAPH);
    const whole = readAskIndex(d);
    if (crlf) toCRLF(askIndexPath(d));
    assert.ok(whole);
    assert.deepEqual(readAskIndex(d, STREAMED), whole, `crlf=${crlf}`);
  }
});
