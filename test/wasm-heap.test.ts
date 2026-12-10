/**
 * web-tree-sitter's `Parser` and `Tree` live in the WASM heap, which the JS garbage
 * collector never frees. A parser per file and an undeleted tree per file grew the
 * heap with every parse until the Emscripten module aborted, and every later file in
 * the build failed with `<lang> grammar threw: Aborted()` (#569). On a large C# repo
 * that was half the files.
 *
 * Before the fix both loops below abort after ~27 MB of parsed source (about 100
 * parses of the parseWasm file, about 60 of the extractGeneric one). The loop counts
 * leave ~1.6x headroom over that, at the cost of a few seconds each.
 *
 * Kept in its own file: node --test runs each file in a fresh process, so the WASM
 * heap these tests start from doesn't depend on what other tests parsed before them.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { extractGeneric, loadWasmLanguage, parseWasm, warmGenericGrammars } from "../src/graph/generic.js";

/** ~265 KB of C#: 400 classes of 10 one-line methods. */
function manyClasses(): string {
  let src = "namespace Demo;\n";
  for (let c = 0; c < 400; c++) {
    src += `public class C${c} {\n`;
    for (let m = 0; m < 10; m++) src += `  public int M${m}(int a) { var x = a + ${m}; return Helper(x) * ${c}; }\n`;
    src += "}\n";
  }
  return src;
}

/** ~290 KB of C# that is one method of 20k statements: a big tree, few definitions,
 * so extraction stays cheap and the loop measures the parse. */
function oneHugeMethod(): string {
  return `namespace Demo;\npublic class Big {\n  public int Sum(int x) {\n${"    x = x + 1;\n".repeat(20000)}    return x;\n  }\n}\n`;
}

test("parseWasm frees each tree: 160 parses of a 265 KB file stay within the WASM heap (#569)", async () => {
  const language = await loadWasmLanguage("c_sharp");
  assert.ok(language, "tree-sitter-wasm must ship a c_sharp grammar");
  const source = manyClasses();
  for (let i = 1; i <= 160; i++) {
    const children = parseWasm(language, source, (root) => root.namedChildCount ?? 0);
    assert.ok(children, `parse ${i} failed: the WASM heap ran out`);
  }
});

test("extractGeneric frees each tree: 100 extractions of a 290 KB file all succeed (#569)", async () => {
  await warmGenericGrammars(["c_sharp"]);
  const source = oneHugeMethod();
  for (let i = 1; i <= 100; i++) {
    const { nodes } = extractGeneric("Big.cs", source, "c_sharp");
    assert.ok(nodes.some((n) => n.name === "Sum"), `extraction ${i} lost the method`);
  }
});
