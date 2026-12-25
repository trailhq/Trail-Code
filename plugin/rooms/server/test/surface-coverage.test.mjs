// Every action works in the terminal (AGENTS.md, principle 7), and the
// tests are where that stays true. Here, in Node, because the plugin's own
// test kit (`claude plugin test`) can read no files:
//
// - a test in plugin/tests that mounts a pane only on 'desktop' tests only
//   half of it. Today's are listed in plugin/tests/surface-allowlist.ts
//   under desktopOnlyTests; a new one fails here until it also mounts on
//   'terminal', or is listed with the reason it can't. The list only shrinks:
//   an entry whose test now covers both, or is gone, fails too.
// - plugin/scripts/check-surfaces.mjs, the count of pictures, hover bars,
//   claude:// links and surface checks in plugin/hooks, is within its
//   baseline (CI runs the script too; this is so `npm test` catches it).

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { KINDS, compare, count, readBaseline } from "../../scripts/check-surfaces.mjs";

const plugin = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const tests = path.join(plugin, "tests");

// The allowlist is a .ts file (the plugin's tests can import nothing else)
// whose object is plain JSON.
export function readAllowlist() {
  const source = fs.readFileSync(path.join(tests, "surface-allowlist.ts"), "utf8");
  const body = source.slice(source.indexOf("export default"));
  return JSON.parse(body.slice(body.indexOf("{"), body.lastIndexOf("}") + 1));
}

// Each test in a file, by name, with the surfaces its mounts draw on. A
// surface given as a variable (a loop over surfaces) counts as every one.
export function mountsByTest(source) {
  const starts = [...source.matchAll(/^\s*test\(\s*(['"`])((?:\\.|(?!\1)[\s\S])*?)\1/gm)];
  return starts.map((m, i) => {
    const body = source.slice(m.index, starts[i + 1]?.index ?? source.length);
    const surfaces = new Set();
    for (const call of body.matchAll(/\$\.ui\.mount\(([\s\S]*?)\)\s*(?:as\b|;|\n)/g)) {
      const literal = /\bsurface:\s*'(\w+)'/.exec(call[1]);
      if (literal) surfaces.add(literal[1]);
      else if (/\bsurface\b/.test(call[1])) surfaces.add("any");
    }
    return { name: m[2], surfaces };
  });
}

export function desktopOnly() {
  const found = [];
  for (const file of fs.readdirSync(tests).filter((f) => /\.test\.tsx?$/.test(f)).sort()) {
    for (const t of mountsByTest(fs.readFileSync(path.join(tests, file), "utf8"))) {
      if (t.surfaces.size && [...t.surfaces].every((s) => s === "desktop")) found.push({ file, test: t.name });
    }
  }
  return found;
}

test("the scan reads a test's mounts: literal surfaces, and a variable as every surface", () => {
  const source = [
    "test('one', async ($, on) => {",
    "  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })",
    "})",
    "test(\"two\", async ($, on) => {",
    "  await $.ui.mount({ ...PANE, surface: 'desktop' })",
    "  await $.ui.mount({ ...PANE, surface: 'terminal', props: { ...PANE.props, bodyColumns: 100 } })",
    "})",
    "for (const surface of ['desktop', 'terminal'] as const) {",
    "  test(`three (${surface})`, async ($, on) => {",
    "    await $.ui.mount({ ...PANE, surface })",
    "  })",
    "}",
    "test('four', () => { expect(1).toBe(1) })",
  ].join("\n");
  assert.deepEqual(
    mountsByTest(source).map((t) => [t.name, [...t.surfaces].sort()]),
    [["one", ["desktop"]], ["two", ["desktop", "terminal"]], ["three (${surface})", ["any"]], ["four", []]],
  );
});

test("a pane test that mounts only on desktop is listed, with its reason", () => {
  const listed = readAllowlist().desktopOnlyTests;
  for (const e of listed) assert.ok(e.reason && e.reason.trim(), `desktopOnlyTests: "${e.test}" in ${e.file} has no reason`);
  const key = (e) => `${e.file} › ${e.test}`;
  const allowed = new Set(listed.map(key));
  const found = desktopOnly();
  const unlisted = found.filter((t) => !allowed.has(key(t)));
  assert.deepEqual(
    unlisted.map(key),
    [],
    "These tests mount a pane only on 'desktop'. Mount it on 'terminal' too (the same test in a loop over both, or a terminal test beside it), " +
      "or, if what it checks exists only in the app (a picture, a link only the app opens), list it in plugin/tests/surface-allowlist.ts under desktopOnlyTests with that reason.",
  );
  const now = new Set(found.map(key));
  const stale = listed.filter((e) => !now.has(key(e)));
  assert.deepEqual(stale.map(key), [], "These desktopOnlyTests entries no longer match a desktop-only test (it covers the terminal now, or was renamed or removed): take them off the list, which only shrinks.");
});

test("plugin/hooks draws no more for one surface alone than plugin/scripts/surface-baseline.json allows", () => {
  const { up, down } = compare(count(), readBaseline());
  assert.deepEqual(up, [], "Run node plugin/scripts/check-surfaces.mjs for what to do.");
  assert.deepEqual(down, [], "The count went down: lower the baseline with node plugin/scripts/check-surfaces.mjs --update.");
});

// surface.ts turns a surface's name into what it can do, so its checks are
// the allowed ones; anywhere else, asking which surface or which look counts.
test("surface checks are counted everywhere but plugin/hooks/surface.ts, and asking which look counts too", () => {
  assert.equal(count()["surface.ts"], undefined);
  const checks = (text) => (text.match(KINDS.surface) ?? []).length;
  assert.equal(checks("const graphic = can.kind === 'app'"), 1);
  assert.equal(checks("if (can.kind !== 'terminal') return"), 1);
  assert.equal(checks("if (screen.kind === 'room') return"), 0);
  assert.equal(checks("const x = e.surface === 'desktop'"), 1);
});
