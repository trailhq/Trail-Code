/**
 * The native `tree-sitter` devDependency compiles under Node 24/26 (C++20) and
 * loads every pinned depth-tier grammar without ABI mismatches (#400).
 *
 * `tree-sitter` <= 0.22.4 hardcoded C++17 in binding.gyp, overriding Node 24+
 * headers' C++20 requirement (`#error "C++20 or later required."`) whenever a
 * source build ran (platforms without prebuilds or `--build-from-source`).
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DEPTH_WASM, setDepthParsersForTest } from "../src/graph/depth-parser.js";
import { extractFile, type Language } from "../src/graph/extract.js";
import { nativeReady } from "../src/graph/native.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(join(root, "package.json"));

const SAMPLES: Record<Language, { file: string; source: string; symbol: string }> = {
  typescript: {
    file: "sample.ts",
    source: "export function greet(name: string): string { return name; }\n",
    symbol: "greet",
  },
  tsx: {
    file: "sample.tsx",
    source: "export function Badge() { return <span>ok</span>; }\n",
    symbol: "Badge",
  },
  python: {
    file: "sample.py",
    source: "def greet(name):\n    return name\n",
    symbol: "greet",
  },
  go: {
    file: "sample.go",
    source: "package demo\nfunc Greet(name string) string { return name }\n",
    symbol: "Greet",
  },
  r: {
    file: "sample.r",
    source: "greet <- function(name) { name }\n",
    symbol: "greet",
  },
  java: {
    file: "Sample.java",
    source: "public class Greeter { public String greet(String name) { return name; } }\n",
    symbol: "Greeter",
  },
  kotlin: {
    file: "Sample.kt",
    source: "fun greet(name: String): String = name\n",
    symbol: "greet",
  },
  swift: {
    file: "Sample.swift",
    source: "func greet(name: String) -> String { return name }\n",
    symbol: "greet",
  },
  php: {
    file: "sample.php",
    source: "<?php\nfunction greet($name) { return $name; }\n",
    symbol: "greet",
  },
};

afterEach(() => {
  setDepthParsersForTest({ backend: null });
});

test("tree-sitter binding.gyp selects C++20 for Node 22/24/26 and never forces C++17 on Node 24+", () => {
  const tsDir = dirname(require.resolve("tree-sitter/package.json"));
  const gyp = readFileSync(join(tsDir, "binding.gyp"), "utf8");

  const match = /"cxxstd%"\s*:\s*"<!\(node -p \\"([^"]+)\\"\)"/.exec(gyp);
  if (match) {
    const expr = match[1]!;
    for (const target of ["22.20.0", "24.16.0", "26.0.0"]) {
      const run = spawnSync(process.execPath, ["-p", expr], {
        encoding: "utf8",
        env: { ...process.env, npm_config_target: target },
      });
      assert.equal(run.status, 0, run.stderr);
      assert.equal(run.stdout.trim(), "c++20", `Node ${target} must compile with c++20`);
    }
    const node20 = spawnSync(process.execPath, ["-p", expr], {
      encoding: "utf8",
      env: { ...process.env, npm_config_target: "20.20.0" },
    });
    assert.equal(node20.status, 0, node20.stderr);
    assert.match(node20.stdout.trim(), /^c\+\+(17|20)$/, "Node 20 must select c++17 or c++20");
  } else {
    assert.doesNotMatch(
      gyp,
      /[-/]std[:=]c\+\+17\b|CLANG_CXX_LANGUAGE_STANDARD["']?\s*:\s*["']c\+\+17/i,
      "binding.gyp must not force C++17 over Node 24/26 headers",
    );
  }
});

test("a single hoisted tree-sitter >=0.25.0 is locked and allowed in allowScripts", () => {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
    allowScripts?: Record<string, boolean>;
  };
  const lock = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8")) as {
    packages: Record<string, { version?: string }>;
  };

  const entries = Object.entries(lock.packages).filter(
    ([path]) => path === "node_modules/tree-sitter" || path.endsWith("/node_modules/tree-sitter"),
  );
  assert.equal(entries.length, 1, `expected a single hoisted tree-sitter in package-lock.json, found ${entries.map(([p]) => p).join(", ")}`);
  const [lockPath, entry] = entries[0]!;
  assert.equal(lockPath, "node_modules/tree-sitter");
  const version = entry.version ?? "";
  const [maj, min] = version.split(".").map(Number);
  assert.ok(maj! > 0 || min! >= 25, `expected tree-sitter >=0.25.0, got ${version}`);
  assert.equal(
    pkg.allowScripts?.[`tree-sitter@${version}`],
    true,
    `allowScripts must include tree-sitter@${version}`,
  );
});

test("every pinned depth-tier native grammar loads and parses under the hoisted tree-sitter runtime", () => {
  const langs = Object.keys(DEPTH_WASM) as Language[];
  assert.deepEqual(Object.keys(SAMPLES).sort(), [...langs].sort(), "every DEPTH_WASM language has a sample");

  setDepthParsersForTest({ backend: "native" });
  for (const lang of langs) {
    assert.equal(nativeReady(lang), true, `native ${lang} grammar must load under tree-sitter`);
    const { file, source, symbol } = SAMPLES[lang];
    const { nodes } = extractFile(file, source, lang);
    const extracted = nodes.find((n) => n.name === symbol && n.origin === "ast");
    assert.ok(extracted, `native ${lang} parse must extract AST symbol '${symbol}'`);
  }
});
