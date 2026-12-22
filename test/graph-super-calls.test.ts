/**
 * `super.method()` (TS, JS, Java, Kotlin) and `super().method()` (Python) as call edges.
 *
 * The resolver already knows how to start a typed call at the PARENT class (R6's `super$`
 * and Swift's `super.` use it), but nothing handed it a parent for these languages, so an
 * override that delegated to its base reported the base method as having no callers.
 * What these pin: the edge lands on the parent's method even when the child overrides it,
 * the walk climbs past a parent that lacks the method, and every spelling that does not
 * name this class's superclass (`Iface.super.m()`, `super<I>.m()`, `super(Other, self)`, a
 * class with no base, an anonymous class's own `super`) makes no edge rather than a wrong one.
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
  const root = tmpRepo("super-");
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

test("TS super.method(): an override reaches the base method, not itself", async () => {
  const g = await build({
    "a.ts": `export class Base { init(): number { return 1; } }
export class Child extends Base {
  init(): number { return super.init() + 1; }
}
`,
  });
  assert.deepEqual(calls(g), ["Child.init -> Base.init"]);
});

test("TS super.method(): reaches a base declared in another file, a grandparent, and a base from a JS file", async () => {
  const g = await build({
    "base.ts": `export class Base { init(): number { return 1; } }\n`,
    "mid.ts": `import { Base } from "./base";\nexport class Mid extends Base {}\n`,
    "leaf.ts": `import { Mid } from "./mid";
export class Leaf extends Mid {
  init(): number { return super.init(); }
}
`,
    "legacy.js": `class Svc { run() {} }\nclass Sub extends Svc { run() { super.run(); } }\nmodule.exports = Sub;\n`,
  });
  assert.deepEqual(calls(g), ["Leaf.init -> Base.init", "Sub.run -> Svc.run"]);
});

test("TS super.method(): a class with no base, a mixin call base and a nested class's own base stay exact", async () => {
  const g = await build({
    "a.ts": `export class A { go() {} }
export class Plain { go() { super.go(); } }
export class Mixed extends mix(A) { go() { super.go(); } }
export class Outer extends A {
  go() {
    class Inner { go() { super.go(); } }
    return new Inner();
  }
}
`,
  });
  assert.deepEqual(calls(g), []);
});

test("Java super.method(): an override reaches the superclass method, picking the overload by argument count", async () => {
  const g = await build({
    "Base.java": `public class Base { public int init() { return 1; } public int init(int n) { return n; } }\n`,
    "Child.java": `public class Child extends Base {
  @Override public int init() { return super.init() + 1; }
  public int twice() { return super.init(2); }
}
`,
  });
  assert.deepEqual(calls(g), ["Child.init -> Base.init", "Child.twice -> Base.init"]);
  const target = g.edges.find((e) => e.relation === "calls" && e.source.endsWith("Child.twice"))!.target;
  assert.equal(g.nodes.find((n) => n.id === target)?.arity, 1);
});

test("Java super.method(): Iface.super.m() keeps reaching the interface, and an anonymous class's super and a class with no superclass make no edge", async () => {
  const g = await build({
    "Base.java": `public class Base { public int init() { return 1; } }\n`,
    "Iface.java": `public interface Iface { default int init() { return 2; } }\n`,
    "Child.java": `public class Child extends Base implements Iface {
  public int viaIface() { return Iface.super.init(); }
  public Object anon() { return new Object() { public int init() { return super.init(); } }; }
}
`,
    "Lone.java": `public class Lone { public int init() { return super.init(); } }\n`,
  });
  assert.deepEqual(calls(g), ["Child.viaIface -> Iface.init"]);
});

test("Python super().method(): reaches the base method, including super(Class, self) and a keyword argument after the base", async () => {
  const g = await build({
    "a.py": `class Base:
    def __init__(self):
        self.n = 1

    def init(self):
        return 1


class Child(Base, metaclass=Meta):
    def __init__(self):
        super().__init__()

    def init(self):
        return super(Child, self).init() + 1
`,
  });
  assert.deepEqual(calls(g), ["Child.__init__ -> Base.__init__", "Child.init -> Base.init"]);
});

test("Python super().method(): another class named in super(), a qualified first base and a class with no base make no edge", async () => {
  const g = await build({
    "a.py": `class Base:
    def init(self):
        return 1


class Other(Base):
    def init(self):
        return 2


class Skip(Other):
    def init(self):
        return super(Base, self).init()


class Qualified(mod.Base, Base):
    def init(self):
        return super().init()


class Bare:
    def init(self):
        return super().init()
`,
  });
  assert.deepEqual(calls(g), []);
});

test("Kotlin super.method(): the constructed superclass wins over an interface listed first, and a lone interface is the supertype", async () => {
  const g = await build({
    "A.kt": `package p
interface Greeter { fun greet(): String = "hi" }
open class Base { open fun init(): Int = 1 }
class Child : Greeter, Base() {
  override fun init(): Int = super.init() + 1
}
class Solo : Greeter {
  override fun greet(): String = super.greet()
}
`,
  });
  assert.deepEqual(calls(g), ["Child.init -> Base.init", "Solo.greet -> Greeter.greet"]);
});

test("Kotlin super.method(): super<I>.m(), two interfaces without a superclass and a qualified superclass make no edge", async () => {
  const g = await build({
    "A.kt": `package p
interface I { fun f(): Int = 1 }
interface J { fun f(): Int = 2 }
open class Base { open fun f(): Int = 3 }
class Qualified : Base(), I {
  override fun f(): Int = super<I>.f()
}
class Two : I, J {
  override fun f(): Int = super.f()
}
open class pkg { open fun f(): Int = 9 }
class Spaced : pkg.Base() {
  override fun f(): Int = super.f()
}
`,
  });
  assert.deepEqual(calls(g), []);
});

test("TS super.method(): follows a renamed relative import, and never binds an external base to a same-named repo class", async () => {
  const g = await build({
    "base.ts": `export class Base { init(): number { return 1; } }\n`,
    "renamed.ts": `import { Base as Root } from "./base";
export class Renamed extends Root { init() { return super.init(); } }
`,
    "external.ts": `import { Base } from "some-lib";
export class External extends Base { init() { return super.init(); } }
`,
  });
  assert.deepEqual(calls(g), ["Renamed.init -> Base.init"]);
});

test("TS super.method(): a namespaced base is not read as the same-named class declared beside it", async () => {
  const g = await build({
    "spaced.ts": `import * as ns from "./other";
class Base { init() {} }
export class Spaced extends ns.Base { init() { return super.init(); } }
`,
  });
  assert.deepEqual(calls(g), []);
});

test("Java super.method(): a superclass imported from outside the repo is not bound to a same-named repo class", async () => {
  const g = await build({
    "app/Base.java": `package app;\npublic class Base { public int init() { return 1; } }\n`,
    "other/Child.java": `package other;
import org.lib.Base;
public class Child extends Base { public int init() { return super.init(); } }
`,
    "app/Near.java": `package app;
public class Near extends Base { public int init() { return super.init(); } }
`,
  });
  assert.deepEqual(calls(g), ["Near.init -> Base.init"]);
});
