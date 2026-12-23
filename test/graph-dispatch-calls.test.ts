/**
 * Calls through an interface or base type reach the implementing method.
 *
 * A call on a receiver typed as an interface or an abstract base links to that type's own
 * method (#687, #768). The implementation was never linked from it, so `callers SqlRepo.find`
 * said "no indexed callers" and `blast` said "0 impacted" for a method every service calls
 * through its interface. Two gaps close here, both inside the hierarchy walk:
 *
 *  - every method `M` declared on a type gets one `calls` edge, `inferred`, to a method of
 *    the same name and arity declared by each of its subtypes, so the walk from a caller of
 *    the interface method continues into the implementations. Not for Go, whose interfaces
 *    are structural and whose embedding is not overriding, nor for constructors, `static` or
 *    `private` methods, none of which dispatch dynamically.
 *  - a call on an implementing class finds a default method the interface declares, after the
 *    class chain has been tried (a class method beats an interface default).
 *
 * TS `abstract` methods are minted as methods so there is something to link from.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { buildGraph } from "../src/graph/build.js";
import { readGraph, wiringPath } from "../src/graph/write.js";
import { impactOf, resolveSymbol } from "../src/graph/traverse.js";
import { tmpRepo } from "./helpers.js";
import type { GraphV1 } from "../src/graph/types.js";

async function build(files: Record<string, string>): Promise<GraphV1> {
  const root = tmpRepo("dispatch-");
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

const label = (graph: GraphV1, id: string): string => {
  const n = graph.nodes.find((x) => x.id === id);
  return n?.owner ? `${n.owner}.${n.name}` : (n?.name ?? id);
};

/** Every call edge as `Owner.name -> Owner.name`, sorted, so one deepEqual shows the whole set. */
function calls(graph: GraphV1): string[] {
  return graph.edges
    .filter((e) => e.relation === "calls")
    .map((e) => `${label(graph, e.source)} -> ${label(graph, e.target)}`)
    .sort();
}

test("TS: an interface method reaches its implementation, which then has the interface's callers", async () => {
  const g = await build({
    "repo.ts": `export interface Repo { find(id: number): string; }
export class SqlRepo implements Repo {
  find(id: number): string { return 'row' + id; }
}
export class MemRepo implements Repo {
  find(id: number): string { return 'mem'; }
}
`,
    "svc.ts": `import { Repo } from "./repo";
export class Svc {
  constructor(private repo: Repo) {}
  get(): string { return this.repo.find(1); }
}
export function main(svc: Svc) { return svc.get(); }
`,
  });
  assert.deepEqual(calls(g), [
    "Repo.find -> MemRepo.find",
    "Repo.find -> SqlRepo.find",
    "Svc.get -> Repo.find",
    "main -> Svc.get",
  ]);
  const dispatch = g.edges.filter((e) => label(g, e.source) === "Repo.find" && e.relation === "calls");
  assert.deepEqual(dispatch.map((e) => e.confidence), ["inferred", "inferred"]);
  const impl = resolveSymbol(g, "SqlRepo.find")[0]!;
  assert.deepEqual(
    impactOf(g, impl, 3).map((h) => label(g, h.id)).sort(),
    ["Repo.find", "Svc.get", "main"],
  );
});

test("TS: an abstract method is a node, links to the override, and a call from the base's own method reaches it", async () => {
  const g = await build({
    "base.ts": `export abstract class Base {
  abstract load(): string;
  run(): string { return this.load(); }
}
export class Impl extends Base {
  load(): string { return 'impl'; }
}
export class Other extends Base {
  load(): string { return 'other'; }
  run(): string { return 'own'; }
}
`,
  });
  assert.deepEqual(calls(g), [
    "Base.load -> Impl.load",
    "Base.load -> Other.load",
    "Base.run -> Base.load",
    "Base.run -> Other.run",
  ]);
});

test("TS: constructors, static methods and private methods do not dispatch, and a method a subtype does not declare gets no edge", async () => {
  const g = await build({
    "a.ts": `export class Base {
  constructor() {}
  static make(): Base { return new Base(); }
  private secret(): number { return 1; }
  inherited(): number { return 2; }
  open(): number { return 3; }
}
export class Child extends Base {
  constructor() { super(); }
  static make(): Child { return new Child(); }
  private secret(): number { return 4; }
  open(): number { return 5; }
}
`,
  });
  assert.deepEqual(calls(g), ["Base.open -> Child.open"]);
});

test("TS: a hierarchy is followed three levels down and no further", async () => {
  const levels = ["L0", "L1", "L2", "L3", "L4"];
  const chain = levels
    .map((name, i) => `export class ${name}${i ? ` extends ${levels[i - 1]}` : ""} { m(): number { return ${i}; } }`)
    .join("\n");
  const g = await build({ "chain.ts": chain });
  assert.deepEqual(calls(g), [
    "L0.m -> L1.m", "L0.m -> L2.m", "L0.m -> L3.m",
    "L1.m -> L2.m", "L1.m -> L3.m", "L1.m -> L4.m",
    "L2.m -> L3.m", "L2.m -> L4.m",
    "L3.m -> L4.m",
  ]);
});

test("TS: a circular hierarchy ends, linking each class to the other once", async () => {
  const g = await build({ "cycle.ts": `export class A extends B { m() {} }\nexport class B extends A { m() {} }\n` });
  assert.deepEqual(calls(g), ["A.m -> B.m", "B.m -> A.m"]);
});

test("TS: two types of the same name make the supertype unresolvable, so no dispatch edge is guessed", async () => {
  const g = await build({
    "one/store.ts": `export interface Store { get(): string; }\n`,
    "two/store.ts": `export interface Store { get(): string; }\n`,
    "impl.ts": `export class Mem implements Store { get(): string { return 'm'; } }\n`,
  });
  assert.deepEqual(calls(g), []);
});

test("Java: an interface or abstract method reaches each implementation, matched by argument count", async () => {
  const g = await build({
    "Pet.java": `public interface Pet {
  String owner();
  void feed(int amount);
  void feed(int amount, String food);
}
`,
    "Animal.java": `public abstract class Animal {
  public abstract String sound();
  public String describe() { return "animal"; }
}
`,
    "Dog.java": `public class Dog extends Animal implements Pet {
  public String sound() { return "woof"; }
  public String owner() { return "bob"; }
  public void feed(int amount) {}
  public void feed(int amount, String food) {}
  public String describe() { return "dog"; }
}
`,
  });
  assert.deepEqual(calls(g), [
    "Animal.describe -> Dog.describe",
    "Animal.sound -> Dog.sound",
    "Pet.feed -> Dog.feed",
    "Pet.feed -> Dog.feed",
    "Pet.owner -> Dog.owner",
  ]);
  const pairs = g.edges.filter((e) => e.relation === "calls" && label(g, e.source) === "Pet.feed");
  assert.deepEqual(
    pairs.map((e) => [g.nodes.find((n) => n.id === e.source)!.arity, g.nodes.find((n) => n.id === e.target)!.arity]).sort(),
    [[1, 1], [2, 2]],
  );
});

test("Java: a private or static method is skipped even when its name occurs inside a modifier", async () => {
  const g = await build({
    "Base.java": `public class Base { private int e() { return 1; } private static int r() { return 2; } public int ok() { return 3; } }\n`,
    "Child.java": `public class Child extends Base { public int e() { return 4; } public static int r() { return 5; } public int ok() { return 6; } }\n`,
  });
  assert.deepEqual(calls(g), ["Base.ok -> Child.ok"]);
});

test("Java: overloads that share an argument count are not paired, since their parameter types are not read", async () => {
  const g = await build({
    "Base.java": `public class Base { public void put(int a) {} public void put(String a) {} }\n`,
    "Child.java": `public class Child extends Base { public void put(int a) {} public void put(String a) {} }\n`,
  });
  assert.deepEqual(calls(g), []);
});

test("Java: a default method is found from a class that implements the interface, and a class method wins over it", async () => {
  const g = await build({
    "Pet.java": `public interface Pet { default String tag() { return "pet"; } default String name() { return "iface"; } }\n`,
    "Dog.java": `public class Dog implements Pet { }\n`,
    "Mid.java": `public class Mid { public String name() { return "mid"; } }\n`,
    "Leaf.java": `public class Leaf extends Mid implements Pet { }\n`,
    "Main.java": `public class Main {
  void run() { Dog d = new Dog(); d.tag(); Leaf l = new Leaf(); l.name(); }
}
`,
  });
  assert.deepEqual(calls(g), ["Main.run -> Dog", "Main.run -> Leaf", "Main.run -> Mid.name", "Main.run -> Pet.tag"]);
});

test("Kotlin: an interface function reaches the class that overrides it", async () => {
  const g = await build({
    "A.kt": `package p
interface Greeter { fun greet(): String }
open class Base { open fun id(): Int = 1; fun shared(): Int = 0 }
class Polite : Base(), Greeter {
  override fun greet(): String = "hello" + this.shared()
  override fun id(): Int = 2
}
`,
  });
  // `: Base()` is a superclass written with its constructor call, so `this.shared()` climbs to it.
  assert.deepEqual(calls(g), ["Base.id -> Polite.id", "Greeter.greet -> Polite.greet", "Polite.greet -> Base.shared"]);
});

test("Python: an abstract method reaches the override, and a base method reaches a subclass that overrides it", async () => {
  const g = await build({
    "base.py": `from abc import ABC, abstractmethod


class Handler(ABC):
    def handle(self, x):
        return self.process(self.parse(x))

    def parse(self, x):
        return x

    @abstractmethod
    def process(self, x):
        ...


class UpperHandler(Handler):
    def process(self, x):
        return x.upper()

    def parse(self, x):
        return x.strip()
`,
  });
  assert.deepEqual(calls(g), [
    "Handler.handle -> Handler.parse",
    "Handler.handle -> Handler.process",
    "Handler.parse -> UpperHandler.parse",
    "Handler.process -> UpperHandler.process",
  ]);
});

test("Go: an embedded type's method is not linked to the embedding type's method of the same name", async () => {
  const g = await build({
    "go.mod": `module example.com/zoo\n\ngo 1.22\n`,
    "a.go": `package zoo

type Base struct{}

func (b *Base) Hello() string { return "base" }

type Server struct{ Base }

func (s *Server) Hello() string { return "server" }

type Store interface{ Get(id int) string }

type SQLStore struct{}

func (s *SQLStore) Get(id int) string { return "row" }
`,
  });
  assert.deepEqual(calls(g), []);
});
