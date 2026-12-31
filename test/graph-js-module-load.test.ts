import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { buildGraph } from "../src/graph/build.js";
import { readGraph } from "../src/graph/write.js";
import type { GraphV1 } from "../src/graph/types.js";

async function withGraph(
  files: Record<string, string>,
  check: (graph: GraphV1) => void,
): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), "graft-js-module-load-"));
  try {
    for (const [path, contents] of Object.entries(files)) {
      const abs = join(root, ...path.split("/"));
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, contents);
    }
    const result = await buildGraph(root, { graphOnly: true, reuse: false });
    const graph = readGraph(result.graphPath);
    assert.ok(graph, "buildGraph writes a readable graph");
    check(graph);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function importTargets(graph: GraphV1, source: string): string[] {
  return graph.edges
    .filter((edge) => edge.relation === "imports" && edge.source === source)
    .map((edge) => edge.target)
    .sort();
}

const PAGE = "export default function Page() { return 1; }\n";

test("a dynamic import() inside a lazy callback gives the file an imports edge", async () => {
  await withGraph({
    "src/Page.tsx": PAGE,
    "src/App.tsx": "const LazyPage = lazy(() => import('./Page'));\nexport function App() { return LazyPage; }\n",
  }, (graph) => {
    assert.deepEqual(importTargets(graph, "src/App.tsx"), ["src/Page.tsx"]);
  });
});

test("an awaited import() inside a function is followed", async () => {
  await withGraph({
    "src/Hook.ts": "export function useThing() { return 1; }\n",
    "src/App.ts": "export async function load() { const { useThing } = await import('./Hook'); return useThing(); }\n",
  }, (graph) => {
    assert.deepEqual(importTargets(graph, "src/App.ts"), ["src/Hook.ts"]);
  });
});

test("a CommonJS require() gives the file an imports edge, like the ESM import", async () => {
  await withGraph({
    "lib/config.js": "module.exports = { port: 3000 };\n",
    "cjs.js": "const cfg = require('./lib/config');\nfunction listen() { return cfg.port; }\nmodule.exports = { listen };\n",
    "esm.js": "import cfg from './lib/config';\nexport function listen() { return cfg.port; }\n",
  }, (graph) => {
    assert.deepEqual(importTargets(graph, "cjs.js"), ["lib/config.js"]);
    assert.deepEqual(importTargets(graph, "esm.js"), ["lib/config.js"]);
  });
});

test("require() and import() work from every JS and TS extension", async () => {
  const files: Record<string, string> = { "dep.js": "module.exports = 1;\n" };
  const exts = ["js", "cjs", "mjs", "jsx", "ts", "tsx", "mts", "cts"];
  for (const ext of exts) files[`from-${ext}.${ext}`] = "const a = require('./dep');\nconst b = () => import('./dep');\n";
  await withGraph(files, (graph) => {
    for (const ext of exts) assert.deepEqual(importTargets(graph, `from-${ext}.${ext}`), ["dep.js"], ext);
  });
});

test("a template literal without substitutions names the module", async () => {
  await withGraph({
    "src/Page.tsx": PAGE,
    "src/App.tsx": "export const load = () => import(`./Page`);\nexport const req = require(`./Page`);\n",
  }, (graph) => {
    assert.deepEqual(importTargets(graph, "src/App.tsx"), ["src/Page.tsx"]);
  });
});

test("a comment or import attributes beside the specifier do not hide it", async () => {
  await withGraph({
    "src/Page.tsx": PAGE,
    "src/data.js": "module.exports = 1;\n",
    "src/App.tsx": [
      "export const a = () => import(/* webpackChunkName: \"page\" */ './Page');",
      "export const b = () => import('./data.js', { with: { type: 'json' } });",
      "export const c = require(/* inline */ './data.js');",
    ].join("\n"),
  }, (graph) => {
    assert.deepEqual(importTargets(graph, "src/App.tsx"), ["src/Page.tsx", "src/data.js"]);
  });
});

test("a tsconfig path alias resolves through import() and require()", async () => {
  await withGraph({
    "tsconfig.json": JSON.stringify({ compilerOptions: { paths: { "@/*": ["./src/*"] } } }),
    "src/Page.tsx": PAGE,
    "src/util.ts": "export const x = 1;\n",
    "src/App.tsx": "export const load = () => import('@/Page');\nexport const u = require('@/util');\n",
  }, (graph) => {
    assert.deepEqual(importTargets(graph, "src/App.tsx"), ["src/Page.tsx", "src/util.ts"]);
  });
});

test("an index file and an extensionless path resolve like an ESM import", async () => {
  await withGraph({
    "lib/index.js": "module.exports = 1;\n",
    "a.js": "require('./lib');\n",
    "b.js": "import './lib';\n",
  }, (graph) => {
    assert.deepEqual(importTargets(graph, "a.js"), ["lib/index.js"]);
    assert.deepEqual(importTargets(graph, "b.js"), ["lib/index.js"]);
  });
});

test("a bare package specifier is kept as it is for an ESM import", async () => {
  await withGraph({
    "a.js": "const x = require('lodash');\nconst y = () => import('react');\n",
    "b.js": "import 'lodash';\nimport 'react';\n",
  }, (graph) => {
    assert.deepEqual(importTargets(graph, "a.js"), importTargets(graph, "b.js"));
    assert.deepEqual(importTargets(graph, "a.js"), ["lodash", "react"]);
  });
});

test("the same file loaded several ways yields one edge", async () => {
  await withGraph({
    "dep.js": "module.exports = 1;\n",
    "a.js": "import './dep';\nconst x = require('./dep');\nconst y = require('./dep.js');\nconst z = () => import('./dep');\n",
  }, (graph) => {
    assert.deepEqual(importTargets(graph, "a.js"), ["dep.js"]);
  });
});

test("a type-position import() and a TypeScript import-equals require are followed", async () => {
  await withGraph({
    "src/types.ts": "export interface Foo { a: number }\n",
    "src/req.ts": "export const r = 1;\n",
    "src/a.ts": "type A = import('./types').Foo;\nimport Req = require('./req');\nexport const a: A | undefined = Req.r as never;\n",
  }, (graph) => {
    assert.deepEqual(importTargets(graph, "src/a.ts"), ["src/req.ts", "src/types.ts"]);
  });
});

test("a load nested in a class method, a callback and a then chain is found, and the code around it keeps its edges", async () => {
  await withGraph({
    "dep.js": "module.exports = 1;\n",
    "other.js": "module.exports = 2;\n",
    "a.js": [
      "function helper() { return 1; }",
      "class K { m() { return require('./dep'); } }",
      "export function run() { return import('./other').then(() => helper()); }",
    ].join("\n"),
  }, (graph) => {
    assert.deepEqual(importTargets(graph, "a.js"), ["dep.js", "other.js"]);
    assert.ok(graph.edges.some((e) => e.relation === "calls" && e.source === "a.js#run" && e.target === "a.js#helper"),
      "calls inside the import() callback are still extracted");
  });
});

test("calls that are not a static module load make no imports edge", async () => {
  await withGraph({
    "dep.js": "module.exports = 1;\n",
    "a.js": [
      "const name = './dep';",
      "require(name);",
      "import(name);",
      "require('./' + 'dep');",
      "import(`./${name}`);",
      "require();",
      "import();",
      "require('./dep', 'extra');",
      "require(['./dep'], () => {});",
      "require(...[name]);",
      "require.resolve('./dep');",
      "module.require('./dep');",
      "obj.require('./dep');",
      "obj.import('./dep');",
      "other('./dep');",
      "require('./dep\\u0041');",
      "require('');",
    ].join("\n"),
  }, (graph) => {
    assert.deepEqual(importTargets(graph, "a.js"), []);
  });
});

test("a require that the file declares itself is not a module load", async () => {
  const cases: Record<string, string> = {
    param: "export function f(require) { return require('./dep'); }",
    arrowParam: "export const f = (require) => require('./dep');",
    arrowBare: "export const f = require => require('./dep');",
    callbackParam: "define(function (require, exports, module) { const d = require('./dep'); });",
    local: "const require = makeRequire();\nexport const d = require('./dep');",
    declared: "function require(x) { return x; }\nrequire('./dep');",
    destructured: "const { require } = helpers;\nrequire('./dep');",
    arrayDestructured: "const [require] = helpers;\nrequire('./dep');",
    imported: "import { require } from './shim';\nrequire('./dep');",
    importedAlias: "import { load as require } from './shim';\nrequire('./dep');",
    defaultImported: "import require from './shim';\nrequire('./dep');",
    namespaceImported: "import * as require from './shim';\nrequire('./dep');",
    catchParam: "try { f(); } catch (require) { require('./dep'); }",
    classNamed: "class require {}\nnew require();\nrequire('./dep');",
  };
  const files: Record<string, string> = { "dep.js": "module.exports = 1;\n", "shim.js": "export const require = 1;\n" };
  for (const [name, source] of Object.entries(cases)) files[`${name}.js`] = source;
  await withGraph(files, (graph) => {
    for (const name of Object.keys(cases)) {
      assert.deepEqual(importTargets(graph, `${name}.js`).filter((t) => t === "dep.js"), [], name);
    }
  });
});

test("a name that only contains require does not count as a declaration", async () => {
  await withGraph({
    "dep.js": "module.exports = 1;\n",
    "a.js": "const requireX = 1;\nfunction requires(a) { return a; }\nconst o = { require: 1 };\nconst d = require('./dep');\n",
  }, (graph) => {
    assert.deepEqual(importTargets(graph, "a.js"), ["dep.js"]);
  });
});

test("a shadowed import-looking call in one file does not affect another", async () => {
  await withGraph({
    "dep.js": "module.exports = 1;\n",
    "a.js": "export function f(require) { return require('./dep'); }\n",
    "b.js": "module.exports = require('./dep');\n",
  }, (graph) => {
    assert.deepEqual(importTargets(graph, "a.js"), []);
    assert.deepEqual(importTargets(graph, "b.js"), ["dep.js"]);
  });
});

test("an R require() call is still an R import, and a Python import is untouched", async () => {
  await withGraph({
    "a.R": "require(dplyr)\nlibrary('purrr')\n",
    "b.py": "import os\nrequire = 1\n",
  }, (graph) => {
    assert.deepEqual(importTargets(graph, "a.R"), ["dplyr", "purrr"]);
    assert.deepEqual(importTargets(graph, "b.py"), ["os"]);
  });
});
