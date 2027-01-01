/**
 * Python `import` statements become `imports` edges to the file they load, so
 * `blast` and `callers` see who depends on a module even when nothing calls into it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { buildGraph } from "../src/graph/build.js";
import { readGraph, wiringPath } from "../src/graph/write.js";
import { impactOfMany } from "../src/graph/traverse.js";

async function build(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "graft-pyimports-"));
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), text);
  }
  try {
    await buildGraph(dir);
    return readGraph(wiringPath(join(dir, "graft")))!;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const importsOf = (graph: Awaited<ReturnType<typeof build>>, file: string) =>
  graph.edges.filter((e) => e.relation === "imports" && e.source === file).map((e) => e.target).sort();

const PACKAGE = {
  "pkg/__init__.py": "VERSION = 1\n",
  "pkg/settings.py": "TIMEOUT = 30\n",
  "pkg/models.py": "NAMES = []\n",
  "pkg/sub/__init__.py": "",
  "pkg/sub/local.py": "FLAG = True\n",
};

test("relative imports resolve from the importer's package", async () => {
  const graph = await build({
    ...PACKAGE,
    "pkg/sub/own.py": "from .local import FLAG\n",
    "pkg/sub/parent.py": "from ..settings import TIMEOUT\n",
    "pkg/sub/submodule.py": "from .. import models, VERSION\n",
    "pkg/sub/star.py": "from ..settings import *\n",
  });
  assert.deepEqual(importsOf(graph, "pkg/sub/own.py"), ["pkg/sub/local.py"]);
  assert.deepEqual(importsOf(graph, "pkg/sub/parent.py"), ["pkg/settings.py"]);
  assert.deepEqual(importsOf(graph, "pkg/sub/submodule.py"), ["pkg/__init__.py", "pkg/models.py"]);
  assert.deepEqual(importsOf(graph, "pkg/sub/star.py"), ["pkg/settings.py"]);

  // What `blast` walks after a change to a constants-only module.
  const reached = impactOfMany(graph, [graph.nodes.find((n) => n.id === "pkg/settings.py")!], 1, "in");
  assert.deepEqual(reached.map((h) => h.id).sort(), ["pkg/sub/parent.py", "pkg/sub/star.py"]);
});

test("absolute imports resolve from the project root and src/", async () => {
  const graph = await build({
    ...PACKAGE,
    "src/lib/__init__.py": "",
    "src/lib/core.py": "LIMIT = 5\n",
    "main.py": "import pkg.settings as s, pkg.sub.local\nfrom pkg import models\nfrom lib.core import LIMIT\n",
  });
  assert.deepEqual(importsOf(graph, "main.py"), [
    "pkg/models.py",
    "pkg/settings.py",
    "pkg/sub/local.py",
    "src/lib/core.py",
  ]);
});

test("an import that is not in the repo stays external", async () => {
  const graph = await build({
    "app/__init__.py": "",
    "app/logging.py": "LEVEL = 1\n",
    // Inside a package a bare `import logging` is the standard library's.
    "app/main.py": "import logging\nfrom os import path\nfrom ...beyond import x\n",
  });
  assert.deepEqual(importsOf(graph, "app/main.py"), ["...beyond", "logging", "os"]);
});
