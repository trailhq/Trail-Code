/**
 * Decorators as call edges (Python `@deco`, TS/JS `@Deco`).
 *
 * A decorator is a function applied to the thing it decorates, so the edge belongs to
 * the DECORATED symbol, not to whatever happens to enclose it. Before, a bare `@log_call`
 * made no edge at all (an identifier that is not a call), and `@retry(3)` or `@Auth('admin')`
 * was a call made by the enclosing class, so `callers retry` named the class and not the
 * method that carries it.
 *
 * What these pin: bare, called and stacked forms; the target being a method, a function or
 * a class (including `export` placed before or after the decorator); decorators imported
 * from another file; and the shapes that must stay as they were (a field decorator, which
 * is not a node, still belongs to its class, and a decorator the repo does not define
 * makes no edge).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { buildGraph } from "../src/graph/build.js";
import { readGraph, wiringPath } from "../src/graph/write.js";
import { tmpRepo } from "./helpers.js";
import type { GraphV1 } from "../src/graph/types.js";

async function build(files: Record<string, string>): Promise<GraphV1> {
  const root = tmpRepo("decorators-");
  for (const [rel, src] of Object.entries(files)) {
    const file = join(root, rel);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, src);
  }
  await buildGraph(root, { reuse: false });
  const graph = readGraph(wiringPath(join(root, "graft")));
  assert.ok(graph, "graph built");
  return graph!;
}

/** Every call edge as `Owner.name -> Owner.name`, sorted, so one deepEqual shows the whole set. */
function calls(graph: GraphV1): string[] {
  const label = (id: string): string => {
    const n = graph.nodes.find((x) => x.id === id);
    return n?.owner ? `${n.owner}.${n.name}` : (n?.name ?? id);
  };
  return graph.edges
    .filter((e) => e.relation === "calls")
    .map((e) => `${label(e.source)} -> ${label(e.target)}`)
    .sort();
}

const PY_DECORATORS = `def log_call(fn):
    return fn


def retry(times):
    def deco(fn):
        return fn
    return deco


def audit(fn):
    return fn
`;

test("Python decorator: a bare one makes an edge from the decorated function, method and class", async () => {
  const g = await build({
    "a.py": `${PY_DECORATORS}

@log_call
def top():
    return 1


class Svc:
    @log_call
    def plain(self):
        return 2


@audit
class Audited:
    pass
`,
  });
  assert.deepEqual(calls(g), ["Audited -> audit", "Svc.plain -> log_call", "top -> log_call"]);
});

test("Python decorator: a called one belongs to the decorated method, not the class, and stacked ones each get an edge", async () => {
  const g = await build({
    "a.py": `${PY_DECORATORS}

class Svc:
    @log_call
    @retry(3)
    def flaky(self):
        return 1

    def steady(self):
        return 2
`,
  });
  assert.deepEqual(calls(g), ["Svc.flaky -> log_call", "Svc.flaky -> retry"]);
});

test("Python decorator: calls in the decorated body and in the decorator's arguments keep their own source", async () => {
  const g = await build({
    "a.py": `${PY_DECORATORS}

def times():
    return 3


def helper():
    return 4


@retry(times())
def work():
    return helper()
`,
  });
  assert.deepEqual(calls(g), ["work -> helper", "work -> retry", "work -> times"]);
});

test("Python decorator: one imported from another module resolves, and a library or dotted one makes no edge", async () => {
  const g = await build({
    "deco.py": `def cached(fn):\n    return fn\n`,
    "use.py": `import functools
from deco import cached
from lib import external


class V:
    @cached
    def a(self):
        return 1

    @external
    def b(self):
        return 2

    @property
    def c(self):
        return 3

    @functools.lru_cache(maxsize=None)
    def d(self):
        return 4
`,
  });
  assert.deepEqual(calls(g), ["V.a -> cached"]);
});

const TS_DECORATORS = `export function Log(target: any, key: string, desc: PropertyDescriptor) { return desc; }
export function Auth(role: string) { return (t: any, k: string) => {}; }
export function Entity(t: any) { return t; }
`;

test("TS decorator: a bare and a called method decorator belong to the decorated method", async () => {
  const g = await build({
    "d.ts": `${TS_DECORATORS}
export class Svc {
  @Auth('admin')
  doIt() { return 1; }
  @Log
  other() { return 2; }
  @Log @Auth('x') static both() { return 3; }
  plain() { return 4; }
}
`,
  });
  assert.deepEqual(calls(g), ["Svc.both -> Auth", "Svc.both -> Log", "Svc.doIt -> Auth", "Svc.other -> Log"]);
});

test("TS decorator: a class decorator belongs to the class, written before or after export, and in a JS file", async () => {
  const g = await build({
    "d.ts": `${TS_DECORATORS}
@Entity
export class Before {}
export @Entity class After {}
@Auth('x')
class Plain {}
`,
    "legacy.js": `function Mark(t) { return t; }\n@Mark\nclass Old {}\nmodule.exports = Old;\n`,
  });
  assert.deepEqual(calls(g), ["After -> Entity", "Before -> Entity", "Old -> Mark", "Plain -> Auth"]);
});

test("TS decorator: one imported by relative path resolves, and a library one makes no edge", async () => {
  const g = await build({
    "deco.ts": TS_DECORATORS,
    "use.ts": `import { Log, Auth as Guard } from "./deco";
import { Injectable } from "@angular/core";
@Injectable()
export class Svc {
  @Log m() {}
  @Guard('a') n() {}
}
`,
  });
  assert.deepEqual(calls(g), ["Svc.m -> Log", "Svc.n -> Auth"]);
});

test("TS decorator: a field decorator is not a node, so it stays with the class, and a comment between decorator and method does not move it", async () => {
  const g = await build({
    "d.ts": `${TS_DECORATORS}
export class Svc {
  @Auth('f') name = '';
  @Log // keep
  m() {}
}
`,
  });
  assert.deepEqual(calls(g), ["Svc -> Auth", "Svc.m -> Log"]);
});
