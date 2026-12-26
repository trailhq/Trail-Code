/**
 * Kotlin member calls as call edges (#431).
 *
 * A Kotlin service reaches its collaborators through a constructor property
 * (`class Bar(private val foo: FooService)`), a function parameter, a typed or
 * constructed local, an object/companion (`Utils.helper()`), or just its own
 * members (`other()`). None of those had a receiver type or an enclosing owner, so
 * `callers FooService.handle` reported nothing while the Java twin found them all.
 *
 * What these pin: each receiver shape lands on the owning type's method; a bare
 * call to a top-level function still resolves as a function; and a name that is no
 * member of the receiver's type resolves to nothing rather than to a lookalike.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { buildGraph } from "../src/graph/build.js";
import { readGraph, wiringPath } from "../src/graph/write.js";
import { tmpRepo } from "./helpers.js";
import type { GraphV1 } from "../src/graph/types.js";

async function buildKotlin(files: Record<string, string>): Promise<GraphV1> {
  const root = tmpRepo("kotlin-members-");
  for (const [rel, src] of Object.entries(files)) {
    const file = join(root, rel);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, src);
  }
  await buildGraph(root, { reuse: false });
  return readGraph(wiringPath(join(root, "graft")))!;
}

const calls = (g: GraphV1, source: string) =>
  g.edges.filter((e) => e.relation === "calls" && e.source === source).map((e) => e.target).sort();

const FOO_KT = `package app

class FooService {
    fun handle(x: Int): Int = x
    fun audit() {}
}

class Other {
    fun handle(x: Int): Int = x
}

object Utils {
    fun helper(x: Int): Int = x
}

class Registry {
    companion object {
        fun create(): Registry = Registry()
    }
}

fun topLevel() {}
`;

const BAR_KT = `package app

class Bar(private val foo: FooService, val other: Other, plain: FooService) {
    private val made = FooService()
    private val typed: FooService? = null
    private val unknown = build()

    fun viaProperty() { foo.handle(1) }
    fun viaThis() { this.foo.handle(2) }
    fun viaField() { made.audit(); typed?.audit() }
    fun viaParam(p: FooService) { p.handle(3) }
    fun viaLocal() {
        val local = FooService()
        local.handle(4)
        val declared: Other = build()
        declared.handle(5)
    }
    fun viaObject() { Utils.helper(6); Registry.create() }
    fun implicitThis() { sibling(); topLevel() }
    fun sibling() {}
    fun nonMember() { foo.nope(); unknown.handle(7); plain.handle(8) }
}
`;

test("kotlin members: property, parameter, local, object and implicit-this calls resolve to the owner's method", async () => {
  const g = await buildKotlin({ "Foo.kt": FOO_KT, "Bar.kt": BAR_KT });
  assert.deepEqual(calls(g, "Bar.kt#Bar.viaProperty"), ["Foo.kt#FooService.handle"]);
  assert.deepEqual(calls(g, "Bar.kt#Bar.viaThis"), ["Foo.kt#FooService.handle"]);
  assert.deepEqual(calls(g, "Bar.kt#Bar.viaField"), ["Foo.kt#FooService.audit"]);
  assert.deepEqual(calls(g, "Bar.kt#Bar.viaParam"), ["Foo.kt#FooService.handle"]);
  assert.deepEqual(calls(g, "Bar.kt#Bar.viaLocal"), ["Foo.kt#FooService", "Foo.kt#FooService.handle", "Foo.kt#Other.handle"]);
  assert.deepEqual(calls(g, "Bar.kt#Bar.viaObject"), ["Foo.kt#Registry.create", "Foo.kt#Utils.helper"]);
  assert.deepEqual(calls(g, "Bar.kt#Bar.implicitThis"), ["Bar.kt#Bar.sibling", "Foo.kt#topLevel"]);
});

test("kotlin members: an unknown member, an unbound receiver and a plain constructor parameter resolve to nothing", async () => {
  const g = await buildKotlin({ "Foo.kt": FOO_KT, "Bar.kt": BAR_KT });
  assert.deepEqual(calls(g, "Bar.kt#Bar.nonMember"), []);
});

const SHADOW_KT = `package app

class Shadow(private val foo: FooService, private val other: Other) {
    fun lambdaParam(xs: List<Other>) { xs.forEach { foo -> foo.handle(1) } }
    fun untypedLocal() {
        val foo = build()
        foo.handle(2)
    }
    fun forVariable(xs: List<Other>) { for (foo in xs) foo.handle(3) }
    fun destructured(pair: Pair<Other, Other>) {
        val (foo, _) = pair
        foo.handle(4)
    }
    fun opaqueParam(foo: (Int) -> Int) { foo.handle(5) }
    fun typedLambdaParam(xs: List<Other>) { xs.forEach { foo: Other -> foo.handle(6) } }
    fun stillTheField() { foo.handle(7); other.handle(8) }
    fun viaThis(xs: List<Other>) { xs.forEach { foo -> this.foo.handle(9) } }
}
`;

test("kotlin members: a lambda parameter, an untyped local, a loop variable or a destructured name hides the field of that name", async () => {
  const g = await buildKotlin({ "Foo.kt": FOO_KT, "Shadow.kt": SHADOW_KT });
  assert.deepEqual(calls(g, "Shadow.kt#Shadow.lambdaParam"), []);
  assert.deepEqual(calls(g, "Shadow.kt#Shadow.untypedLocal"), []);
  assert.deepEqual(calls(g, "Shadow.kt#Shadow.forVariable"), []);
  assert.deepEqual(calls(g, "Shadow.kt#Shadow.destructured"), []);
  assert.deepEqual(calls(g, "Shadow.kt#Shadow.opaqueParam"), []);
  assert.deepEqual(calls(g, "Shadow.kt#Shadow.typedLambdaParam"), ["Foo.kt#Other.handle"]);
  assert.deepEqual(calls(g, "Shadow.kt#Shadow.stillTheField"), ["Foo.kt#FooService.handle", "Foo.kt#Other.handle"]);
  assert.deepEqual(calls(g, "Shadow.kt#Shadow.viaThis"), ["Foo.kt#FooService.handle"]);
});

test("kotlin members: a bare call inside another object's receiver lambda is not the enclosing class's member", async () => {
  const g = await buildKotlin({
    "Cart.kt": `package app

class Cart {
    fun add(x: Int) {}
    fun viaApply() { mutableListOf<Int>().apply { add(1) } }
    fun viaWith(sb: StringBuilder) { with(sb) { add(2) } }
    fun viaBuilder() = buildList<Int> { add(3) }
    fun viaForEach(xs: List<Int>) { xs.forEach { add(it) } }
}
`,
  });
  assert.deepEqual(calls(g, "Cart.kt#Cart.viaApply"), []);
  assert.deepEqual(calls(g, "Cart.kt#Cart.viaWith"), []);
  assert.deepEqual(calls(g, "Cart.kt#Cart.viaBuilder"), []);
  assert.deepEqual(calls(g, "Cart.kt#Cart.viaForEach"), ["Cart.kt#Cart.add"]);
});

test("kotlin members: this@Outer reaches the outer class, not the inner one", async () => {
  const g = await buildKotlin({
    "Outer.kt": `package app

class Outer {
    fun save() {}
    inner class Inner {
        fun save() {}
        fun viaOuter() { this@Outer.save() }
        fun viaSelf() { this.save() }
    }
}
`,
  });
  assert.deepEqual(calls(g, "Outer.kt#Outer.Inner.viaOuter"), ["Outer.kt#Outer.save"]);
  assert.deepEqual(calls(g, "Outer.kt#Outer.Inner.viaSelf"), ["Outer.kt#Outer.Inner.save"]);
});

const OVERLOAD_KT = `package app

class Repo {
    fun lookup(id: Int): Int = id
    fun lookup(name: String): Int = name.length
    fun size(): Int = 0
    fun implicitThis() { lookup("alice") }
    fun viaThis() { this.lookup("alice") }
    fun viaSibling() { size() }
}

open class Parent {
    fun lookup(id: Int): Int = id
    fun lookup(name: String): Int = name.length
}

class Child : Parent() {
    fun inherited() { lookup("alice") }
}

object Pick {
    fun of(id: Int): Int = id
    fun of(name: String): Int = name.length
}

class Box {
    companion object {
        fun make(id: Int): Box = Box()
        fun make(name: String): Box = Box()
    }
}

fun sameFile(r: Repo) {
    r.lookup("alice")
    r.size()
}

fun viaObjects() {
    Pick.of("a")
    Box.make(1)
}
`;

test("kotlin members: a call to an overloaded member in the call's own file resolves to nothing", async () => {
  const g = await buildKotlin({ "Repo.kt": OVERLOAD_KT });
  assert.deepEqual(calls(g, "Repo.kt#sameFile"), ["Repo.kt#Repo.size"]);
  assert.deepEqual(calls(g, "Repo.kt#Repo.implicitThis"), []);
  assert.deepEqual(calls(g, "Repo.kt#Repo.viaThis"), []);
  assert.deepEqual(calls(g, "Repo.kt#Repo.viaSibling"), ["Repo.kt#Repo.size"]);
  assert.deepEqual(calls(g, "Repo.kt#Child.inherited"), []);
  assert.deepEqual(calls(g, "Repo.kt#viaObjects"), []);
});

test("kotlin members: an overloaded member called from another file resolves to nothing", async () => {
  const g = await buildKotlin({
    "Repo.kt": OVERLOAD_KT,
    "Uses.kt": `package app

class Uses(private val repo: Repo) {
    fun go() { repo.lookup("alice"); repo.size() }
}
`,
  });
  assert.deepEqual(calls(g, "Uses.kt#Uses.go"), ["Repo.kt#Repo.size"]);
});

test("kotlin members: the caller's own file settles a name that is declared once there and elsewhere", async () => {
  const g = await buildKotlin({
    "A.kt": `package a

class Foo {
    fun handle(): Int = 1
    fun go(f: Foo) { f.handle() }
}
`,
    "B.kt": `package b

class Foo {
    fun handle(id: Int): Int = id
    fun handle(name: String): Int = name.length
}
`,
    "C.kt": `package c

class Foo {
    fun handle(): Int = 3
}
`,
  });
  assert.deepEqual(calls(g, "A.kt#Foo.go"), ["A.kt#Foo.handle"]);
});

const HIDDEN_KT = `package app

class HiddenField {
    private val Utils = build()
    fun viaField() { Utils.helper(1) }
}

class Hidden {
    fun untyped() {
        val Utils = makeOther()
        Utils.helper(1)
    }
    fun lambdaParam(xs: List<Other>) { xs.forEach { Utils -> Utils.helper(1) } }
    fun forVariable(xs: List<Other>) { for (Utils in xs) Utils.helper(1) }
    fun destructured(pair: Pair<Other, Other>) {
        val (Utils, _) = pair
        Utils.helper(1)
    }
    fun opaqueParam(Utils: (Int) -> Int) { Utils.helper(1) }
    fun typedLocal() {
        val Utils: Other = build()
        Utils.handle(1)
    }
    fun notHidden() { Utils.helper(2); Registry.create() }
}
`;

test("kotlin members: a name declared with a type we cannot read is not read as the type of that name", async () => {
  const g = await buildKotlin({ "Foo.kt": FOO_KT, "Hidden.kt": HIDDEN_KT });
  assert.deepEqual(calls(g, "Hidden.kt#HiddenField.viaField"), []);
  assert.deepEqual(calls(g, "Hidden.kt#Hidden.untyped"), []);
  assert.deepEqual(calls(g, "Hidden.kt#Hidden.lambdaParam"), []);
  assert.deepEqual(calls(g, "Hidden.kt#Hidden.forVariable"), []);
  assert.deepEqual(calls(g, "Hidden.kt#Hidden.destructured"), []);
  assert.deepEqual(calls(g, "Hidden.kt#Hidden.opaqueParam"), []);
});

test("kotlin members: a typed local named like a type binds to its declared type, and a hidden name does not leak into other functions", async () => {
  const g = await buildKotlin({ "Foo.kt": FOO_KT, "Hidden.kt": HIDDEN_KT });
  assert.deepEqual(calls(g, "Hidden.kt#Hidden.typedLocal"), ["Foo.kt#Other.handle"]);
  assert.deepEqual(calls(g, "Hidden.kt#Hidden.notHidden"), ["Foo.kt#Registry.create", "Foo.kt#Utils.helper"]);
});

const LOCAL_KT = `package app

val handle = { x: Int -> x }

class Runner {
    private val field = 1
    fun handle(x: Int): Int = x
    fun __proto__(x: Int): Int = x
    fun localLambda() {
        val handle = { x: Int -> x }
        handle(8)
    }
    fun parameter(handle: (Int) -> Int) { handle(8) }
    fun lambdaParam(fns: List<(Int) -> Int>) { fns.forEach { handle -> handle(8) } }
    fun forVariable(fns: List<(Int) -> Int>) { for (handle in fns) handle(8) }
    fun destructured(pair: Pair<(Int) -> Int, Int>) {
        val (handle, _) = pair
        handle(8)
    }
    fun typedLocal() {
        val handle: Callback = build()
        handle(8)
    }
    fun protoLocal() {
        val __proto__ = { x: Int -> x }
        __proto__(8)
    }
    fun declaresElsewhere() { val handle = { x: Int -> x } }
    fun noLocal() { handle(8); __proto__(8) }
    fun nameInsideAType(cb: (handle: Int) -> Unit) { handle(8) }
}

class FieldLambda {
    private val handle = { x: Int -> x }
    fun handle(x: Int): Int = x
    fun go() { handle(8) }
}

class Visibility {
    fun handle(x: Int): Int = x
    fun size(): Int = 0
    fun ownInitializer() { val size = size() }
    fun beforeLocal() { handle(1); val handle = { x: Int -> x } }
    fun afterLambda(fns: List<(Int) -> Int>) { fns.forEach { handle -> handle(1) }; handle(2) }
    fun sameName(handle: (Int) -> Int) { handle(1) }
    fun sameName() { handle(3) }
}

class InitializerLambda {
    private val twice = { handle: Int -> handle * 2 }
    fun handle(x: Int): Int = x
    fun go() { handle(8) }
}
`;

test("kotlin members: a local or parameter named like a member is not the member", async () => {
  const g = await buildKotlin({ "Runner.kt": LOCAL_KT });
  for (const fn of ["localLambda", "parameter", "lambdaParam", "forVariable", "destructured", "typedLocal", "protoLocal"]) {
    assert.deepEqual(calls(g, `Runner.kt#Runner.${fn}`), [], fn);
  }
});

test("kotlin members: a name that is a member, a field or a top-level value, not a local, still reads as the member", async () => {
  const g = await buildKotlin({ "Runner.kt": LOCAL_KT });
  assert.deepEqual(calls(g, "Runner.kt#Runner.noLocal"), ["Runner.kt#Runner.__proto__", "Runner.kt#Runner.handle"]);
  assert.deepEqual(calls(g, "Runner.kt#Runner.nameInsideAType"), ["Runner.kt#Runner.handle"]);
  assert.deepEqual(calls(g, "Runner.kt#FieldLambda.go"), ["Runner.kt#FieldLambda.handle"]);
  assert.deepEqual(calls(g, "Runner.kt#InitializerLambda.go"), ["Runner.kt#InitializerLambda.handle"]);
});

test("kotlin members: a local is only in sight after its declaration and inside its own block, lambda or function", async () => {
  const g = await buildKotlin({ "Runner.kt": LOCAL_KT });
  assert.deepEqual(calls(g, "Runner.kt#Visibility.ownInitializer"), ["Runner.kt#Visibility.size"]);
  assert.deepEqual(calls(g, "Runner.kt#Visibility.beforeLocal"), ["Runner.kt#Visibility.handle"]);
  assert.deepEqual(calls(g, "Runner.kt#Visibility.afterLambda"), ["Runner.kt#Visibility.handle"]);
  assert.deepEqual(calls(g, "Runner.kt#Visibility.sameName"), []);
  assert.deepEqual(calls(g, "Runner.kt#Visibility.sameName~2"), ["Runner.kt#Visibility.handle"]);
});

const EXTRA_LOCALS_KT = `package app

class Extras {
    fun handle(): Int = 1
    val mapped = listOf(1).map { handle: Int -> handle() }
    init { listOf(1).forEach { handle -> handle() } }
    fun loopIterable() { for (handle in handle()) {} }
    fun destructureInitializer() { val (a, handle) = handle() }
    fun afterInit() { handle() }
}
`;

const LOCAL_FUN_KT = `package app

class LocalFun {
    fun handle(): Int = 1
    fun localFun() {
        fun handle() {}
        handle()
    }
}
`;

test("kotlin members: a local function is the callee of its own bare call, not the member", async () => {
  const g = await buildKotlin({ "LocalFun.kt": LOCAL_FUN_KT });
  assert.deepEqual(calls(g, "LocalFun.kt#LocalFun.localFun"), ["LocalFun.kt#LocalFun.localFun.handle"]);
});

test("kotlin members: a lambda parameter in a property initializer or init block is not the member", async () => {
  const g = await buildKotlin({ "Extras.kt": EXTRA_LOCALS_KT });
  assert.deepEqual(calls(g, "Extras.kt#Extras"), []);
  assert.deepEqual(calls(g, "Extras.kt#Extras.afterInit"), ["Extras.kt#Extras.handle"]);
});

test("kotlin members: a loop or destructured name is not in sight in its own iterable or initializer", async () => {
  const g = await buildKotlin({ "Extras.kt": EXTRA_LOCALS_KT });
  assert.deepEqual(calls(g, "Extras.kt#Extras.loopIterable"), ["Extras.kt#Extras.handle"]);
  assert.deepEqual(calls(g, "Extras.kt#Extras.destructureInitializer"), ["Extras.kt#Extras.handle"]);
});
