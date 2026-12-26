import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { ask, skeleton } from "../src/ask/ask.js";
import { CODE_EXTENSIONS } from "../src/context/build.js";
import { buildGraph } from "../src/graph/build.js";
import { checkGraph } from "../src/graph/check.js";
import { extractGeneric, genericLangOf, isWarm, warmGenericGrammars } from "../src/graph/generic.js";
import { checkGraphInvariants } from "../src/graph/invariants.js";
import { resolveEdges } from "../src/graph/resolve.js";
import { unsupportedExtensions } from "../src/graph/source-files.js";
import { callersOf, resolveSymbol } from "../src/graph/traverse.js";
import { readGraph } from "../src/graph/write.js";
import { grepGraph } from "../src/search/grep.js";
import { tmpRepo } from "./helpers.js";

const BASIC = `namespace Demo.Arithmetic
/- Nested /- def bogus := 1 -/ comment -/
section Facts
def successor (n : Nat) := n + 1
@[simp]
theorem successor_zero :
    successor 0 = 1 := by
  rfl
private theorem hidden : True := trivial
end Facts
abbrev Count := Nat
structure Box where
  value : Count
class Measure (α : Type) where
  measure : α → Nat
instance instMeasure : Measure Count where
  measure n := n
instance (priority := low) : Inhabited Box := ⟨⟨0⟩⟩
inductive Choice where
  | yes
  | no
def Choice.flip : Choice → Choice
  | .yes => .no
  | .no => .yes
axiom assumed : True
opaque unknown : Nat
def «quoted.name» := "theorem inString : True := trivial"
end Demo.Arithmetic
def α₁' := 1
`;

test("Lean 4 extracts qualified declarations, multiline headers, equations and Unicode names", async () => {
  assert.equal(genericLangOf("Proof.LEAN")?.name, "lean");
  assert.deepEqual(unsupportedExtensions(["lean", ".lean"]), []);
  assert.ok(CODE_EXTENSIONS.includes(".lean"));
  await warmGenericGrammars(["lean"]);
  assert.ok(isWarm("lean"));
  const { nodes } = extractGeneric("Demo/Basic.lean", BASIC, "lean");
  const prefix = "Demo/Basic.lean#Demo.Arithmetic.";
  assert.deepEqual(nodes.slice(1).map((n) => [n.name, n.kind]), [
    ["Arithmetic", "module"], ["successor", "function"], ["successor_zero", "function"],
    ["hidden", "function"], ["Count", "type"], ["Box", "struct"], ["value", "variable"],
    ["Measure", "class"], ["measure", "variable"], ["instMeasure", "constant"],
    ["instance", "constant"], ["Choice", "type"], ["yes", "constant"], ["no", "constant"], ["flip", "function"],
    ["assumed", "constant"], ["unknown", "constant"], ["«quoted.name»", "function"], ["α₁'", "function"],
  ]);
  const theorem = nodes.find((n) => n.id === prefix + "successor_zero")!;
  assert.equal(theorem.span, "L5-L8");
  assert.equal(theorem.signature, "@[simp] theorem successor_zero : successor 0 = 1");
  assert.equal(nodes.find((n) => n.name === "hidden")?.exported, false);
  assert.equal(nodes.find((n) => n.name === "instance")?.signature, "instance (priority := low) : Inhabited Box");
  assert.equal(nodes.find((n) => n.id === prefix + "Choice.flip")?.span, "L22-L24");
  assert.equal(nodes.find((n) => n.id === prefix + "Choice.yes")?.span, "L20-L20");
  assert.equal(nodes.find((n) => n.id === prefix + "Box.value")?.signature, "value : Count");
  assert.equal(nodes.at(-1)?.id, "Demo/Basic.lean#α₁'");
});

test("a broken command does not conceal the next theorem or expose examples inside text", async () => {
  await warmGenericGrammars(["lean"]);
  const { nodes } = extractGeneric("Partial.lean", `namespace Partial
/-!
def inDoc := 1
-/
def text := "example
theorem inString : False := sorry
"
def unfinished := (

lemma recovered : True := by trivial
end Partial
`, "lean");
  assert.equal(nodes.find((n) => n.fqn === "Partial.recovered")?.span, "L10-L10");
  assert.ok(!nodes.some((n) => ["inDoc", "inString"].includes(n.name)));
});

test("a recovered do block keeps its header and cannot shift the enclosing namespace", async () => {
  await warmGenericGrammars(["lean"]);
  const { nodes } = extractGeneric("Partial.lean", `namespace Outer.Inner
set_option autoImplicit false in
/-- sample -/
@[inline]
def firstGreater (xs : Array Nat) (limit : Nat) : IO (Option Nat) := do
  for n in xs do
    if n > limit then
      return some n
  return none

def pending := (

end Inner
theorem outside : True := by trivial
end Outer
`, "lean");
  const first = nodes.find((n) => n.fqn === "Outer.Inner.firstGreater")!;
  assert.equal(first.span, "L4-L9");
  assert.equal(first.signature, "@[inline] def firstGreater (xs : Array Nat) (limit : Nat) : IO (Option Nat)");
  assert.equal(nodes.at(-1)?.fqn, "Outer.outside");
});

test("Lean resolves lexical namespaces and opened names, dropping ambiguous and shadowed references", async () => {
  await warmGenericGrammars(["lean"]);
  const { nodes, rawEdges } = extractGeneric("Names.lean", `namespace First
def helper (n : Nat) := n
end First
namespace Second
def helper (n : Nat) := n + 1
def localUse := helper 0
end Second
open First in
def opened := helper 0
def outside := helper 0
open First Second
def ambiguous := helper 0
def qualified := Second.helper 0
def shadow (helper : Nat → Nat) := helper 0
def quoted := "First.helper"
-- First.helper
`, "lean");
  const links = resolveEdges(nodes, rawEdges).filter((e) => e.relation !== "contains");
  assert.deepEqual(links.map((e) => [e.source, e.target, e.relation]), [
    ["Names.lean#Second.localUse", "Names.lean#Second.helper", "calls"],
    ["Names.lean#opened", "Names.lean#First.helper", "calls"],
    ["Names.lean#qualified", "Names.lean#Second.helper", "calls"],
  ]);
});

test("imports disambiguate Lake source roots and exclude private or unreachable names", async () => {
  await warmGenericGrammars(["lean"]);
  const defs = "def shared := 1\nprivate def hidden := 2\n";
  const files = [
    ["packages/one/Lib/Core.lean", defs],
    ["packages/two/Lib/Core.lean", defs],
    ["packages/one/Facade.lean", "import Lib.Core\n"],
    ["packages/one/Unrelated.lean", "def orphan := 3\n"],
    ["packages/one/Use.lean", "import Facade\ndef useAll := shared + hidden + orphan\n"],
    ["packages/three/Use.lean", "import Lib.Core\ndef ambiguous := shared\n"],
  ].map(([file, text]) => extractGeneric(file, text, "lean"));
  const links = resolveEdges(files.flatMap((f) => f.nodes), files.flatMap((f) => f.rawEdges));
  assert.deepEqual(links.filter((e) => e.relation === "references").map((e) => e.target), ["packages/one/Lib/Core.lean#shared"]);
  assert.deepEqual(links.filter((e) => e.relation === "imports").map((e) => e.target), [
    "packages/one/Lib/Core.lean", "packages/one/Facade.lean", "Lib.Core",
  ]);
});

test("Lean proofs are searchable across modules and refresh after a dependency changes", async (t) => {
  const root = tmpRepo("lean");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const lib = join(root, "packages", "lib");
  const app = join(root, "packages", "app");
  mkdirSync(join(lib, "Demo"), { recursive: true });
  mkdirSync(app, { recursive: true });
  writeFileSync(join(lib, "lakefile.toml"), 'name = "Demo"\n');
  writeFileSync(join(lib, "Demo/Basic.lean"), BASIC);
  writeFileSync(join(app, "Other.ts"), "function successor_zero() {}\n");
  writeFileSync(join(app, "Main.lean"), `import Demo.Basic
open Demo.Arithmetic
theorem successorSanityCheck : successor 0 = 1 := by
  exact successor_zero
`);
  const built = await buildGraph(root);
  assert.deepEqual(built.errors, []);
  assert.deepEqual(built.languages.sort(), ["lean", "typescript"]);
  const graph = readGraph(built.graphPath)!;
  assert.deepEqual(checkGraphInvariants(graph).problems, []);
  assert.ok(graph.meta.scopes?.some((s) => s.label === "packages/lib" && s.markers.includes("lakefile.toml")));
  const main = "packages/app/Main.lean";
  const [subject] = resolveSymbol(graph, "Demo.Arithmetic.successor_zero");
  assert.equal(subject.path, "packages/lib/Demo/Basic.lean");
  assert.deepEqual(callersOf(graph, subject).map((e) => e.id), [main + "#successorSanityCheck"]);
  assert.equal(grepGraph(graph, root, "exact successor_zero").groups[0].symbol?.name, "successorSanityCheck");
  assert.match(ask(root, "successorSanityCheck", { source: true }).hits[0].code!, /exact successor_zero/);
  assert.equal(skeleton(root, main).entries[0].signature, "theorem successorSanityCheck : successor 0 = 1");
  assert.ok((await checkGraph(root)).ok);
  const bytes = readFileSync(built.graphPath, "utf8");
  assert.equal((await buildGraph(root)).reused, built.files);
  assert.equal(readFileSync(built.graphPath, "utf8"), bytes);

  writeFileSync(join(lib, "Demo/Basic.lean"), BASIC.replace("successor_zero", "renamed"));
  assert.ok((await checkGraph(root)).removed.includes(subject.id));
  const updated = await buildGraph(root, { extensions: [".lean"] });
  assert.deepEqual(updated.languages, ["lean"]);
  assert.equal(updated.reused, 1);
  assert.ok(!readGraph(updated.graphPath)!.edges.some((e) => e.target === subject.id));
  assert.ok((await checkGraph(root)).ok);
});
