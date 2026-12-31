/**
 * A C/C++ function declared in a header and defined in a source file is one function
 * with two nodes. The unique-name rule counted them as rivals and dropped the calls
 * to it from other files.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { contextDirFor } from "../src/context/node-file.js";
import { buildGraph } from "../src/graph/build.js";
import { looseNoteFor } from "../src/graph/traverse-cli.js";
import type { NodeV1 } from "../src/graph/types.js";
import { readGraph, wiringPath } from "../src/graph/write.js";

async function callsIn(files: Record<string, string>): Promise<string[]> {
  const root = mkdtempSync(join(tmpdir(), "graft-c-proto-"));
  try {
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, rel)), { recursive: true });
      writeFileSync(join(root, rel), text);
    }
    await buildGraph(root, { reuse: false });
    const graph = readGraph(wiringPath(contextDirFor(root)))!;
    return graph.edges.filter((e) => e.relation === "calls").map((e) => `${e.source} -> ${e.target}`).sort();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("a cross-file C++ call binds to the definition, not to its header prototype", async () => {
  const calls = await callsIn({
    "ui/text.hpp": "#pragma once\nnamespace ui {\nfloat text_size(const char* s);\ntemplate <class T> T widen(T v);\n}\n",
    "ui/text.cpp":
      '#include "text.hpp"\nnamespace ui {\nfloat text_size(const char* s) {\n  return s ? 1.0f : 0.0f;\n}\n' +
      "template <class T> T widen(T v) {\n  return v;\n}\n}\n",
    "app/menu.cpp": '#include "../ui/text.hpp"\nfloat menu_w() {\n  return ui::text_size("a") + ui::widen(1.0f);\n}\n',
  });
  assert.deepEqual(calls, [
    "app/menu.cpp#menu_w -> ui/text.cpp#text_size",
    "app/menu.cpp#menu_w -> ui/text.cpp#widen",
  ]);
});

test("a forward declaration in the caller's own file still leads to the definition", async () => {
  const calls = await callsIn({
    "a.c": "int work(int n);\nint run(void) {\n  return work(1);\n}\n",
    "b.c": "int work(int n) {\n  return n;\n}\n",
  });
  assert.deepEqual(calls, ["a.c#run -> b.c#work"]);
});

test("two definitions of one name are still dropped, whatever the headers declare", async () => {
  const calls = await callsIn({
    "x.hpp": "void drop(int v);\n",
    "x.cpp": "void drop(int v) {\n}\n",
    "y.cpp": "static void drop(long v) {\n}\n",
    "z.cpp": '#include "x.hpp"\nvoid go() {\n  drop(1);\n}\n',
  });
  assert.deepEqual(calls, []);
});

test("a prototype whose body is outside the repo keeps its callers", async () => {
  const calls = await callsIn({
    "sdk.h": "int sdk_open(int id);\n",
    "use.c": '#include "sdk.h"\nint start(void) {\n  return sdk_open(3);\n}\n',
  });
  assert.deepEqual(calls, ["use.c#start -> sdk.h#sdk_open"]);
});

test("the no-callers note does not count a prototype as a second definition", () => {
  const node = (id: string, prototype?: boolean) => ({ id, name: "f", prototype }) as NodeV1;
  assert.doesNotMatch(looseNoteFor("in", "f", [node("a.c#f"), node("a.h#f", true)]), /share the name/);
  assert.match(looseNoteFor("in", "f", [node("a.c#f"), node("b.c#f")]), /2 definitions share the name/);
});
