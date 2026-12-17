/**
 * Core tests for `graft grep` (src/search/grep.ts).
 *
 * `heavyRarelyRepo()` builds a small real fixture repo (same `builtRepo`
 * pattern as test/mcp-tools.test.ts) and runs the actual `graft build` CLI,
 * so inDegree/innermost-symbol attribution are exercised against a genuine
 * parsed graph, not a hand-rolled one. The narrower fixed/maxHits/zero-hit
 * assertions use a hand-built GraphV1 (just enough for grepGraph's file-node
 * iteration + regex/line logic) plus real files on disk, since they don't
 * need any symbol/edge structure.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { grepGraph } from '../src/search/grep.js';
import { zeroHitNote, formatGrepResult } from '../src/search/grep-cli.js';
import { isTestPath } from '../src/search/grep.js';
import type { GrepResult } from '../src/search/grep.js';
import { WALK_RELATIONS } from '../src/graph/relations.js';
import { readGraph, wiringPath } from '../src/graph/write.js';
import type { GraphV1, NodeV1 } from '../src/graph/types.js';

function fileNode(path: string, lines: number): NodeV1 {
  return {
    id: path,
    name: path,
    kind: 'file',
    path,
    span: `L1-L${lines}`,
    signature: null,
    exported: true,
    origin: 'ast',
    body_hash: '',
    summary_state: 'pending',
    summary: null,
    crux: null,
  };
}

function graphOf(nodes: NodeV1[], edges: GraphV1['edges'] = []): GraphV1 {
  return { meta: { version: 1, nodeCount: nodes.length, edgeCount: edges.length, languages: [] }, nodes, edges };
}

/** Two TS files: `NEEDLE` appears (a) inside a heavily-called function, (b)
 * inside a rarely-called one — both in a.ts — and (c) at module level plus
 * inside a class method in b.ts (the innermost-attribution case: the hit
 * must map to `Container.method`, not `Container`). Built via the real CLI
 * so inDegree comes from genuine `calls` edges. */
function needleRepo(): string {
  const d = mkdtempSync(join(tmpdir(), 'graft-grep-'));
  mkdirSync(join(d, 'src'), { recursive: true });
  writeFileSync(
    join(d, 'src', 'a.ts'),
    [
      'export function heavilyCalled(): void {',
      '  console.log("NEEDLE hit in heavilyCalled");',
      '}',
      '',
      'export function rarelyCalled(): void {',
      '  console.log("NEEDLE hit in rarelyCalled");',
      '}',
      '',
      'export function callerOne(): void { heavilyCalled(); }',
      'export function callerTwo(): void { heavilyCalled(); }',
      'export function callerThree(): void { heavilyCalled(); }',
      '',
    ].join('\n'),
  );
  writeFileSync(
    join(d, 'src', 'b.ts'),
    [
      'console.log("NEEDLE at module level");',
      '',
      'export class Container {',
      '  method(): void {',
      '    console.log("NEEDLE inside Container.method");',
      '  }',
      '}',
      '',
    ].join('\n'),
  );
  execFileSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', 'build', d], { stdio: 'pipe' });
  return d;
}

function loadBuiltGraph(repo: string): GraphV1 {
  const g = readGraph(wiringPath(join(repo, 'graft')));
  assert.ok(g, 'expected a built graph.json');
  return g!;
}

test('WALK_RELATIONS (shared, src/graph/relations.ts): exactly the five dependency relations', () => {
  assert.deepEqual(
    [...WALK_RELATIONS].sort(),
    ['calls', 'extends', 'implements', 'imports', 'references'].sort(),
  );
  // Excluded on purpose: contains is structural (file->symbol), not dependency wiring.
  assert.equal(WALK_RELATIONS.has('contains' as never), false);
});

test('grepGraph: groups are ordered by inDegree desc, then path asc', () => {
  const repo = needleRepo();
  const graph = loadBuiltGraph(repo);
  const r = grepGraph(graph, repo, 'NEEDLE');

  assert.equal(r.pattern, 'NEEDLE');
  assert.equal(r.totalHits, 4);
  assert.equal(r.groups.length, 4);

  // heavilyCalled has 3 callers -> highest inDegree -> first.
  const first = r.groups[0];
  assert.equal(first.symbol?.kind, 'function');
  assert.match(first.symbol!.name, /heavilyCalled$/);
  assert.equal(first.inDegree, 3);

  // Every subsequent group has inDegree <= the previous (non-increasing).
  for (let i = 1; i < r.groups.length; i++) {
    assert.ok(r.groups[i].inDegree <= r.groups[i - 1].inDegree);
  }
  // Ties (inDegree 0) are ordered by path ascending.
  const zeroDegreeGroups = r.groups.filter((g) => g.inDegree === 0);
  const paths = zeroDegreeGroups.map((g) => g.path);
  assert.deepEqual(paths, [...paths].sort((a, b) => a.localeCompare(b)));
});

test('grepGraph: indexes symbol nodes once across all files', () => {
  const repo = mkdtempSync(join(tmpdir(), 'graft-grep-index-'));
  mkdirSync(join(repo, 'src'));
  const paths = ['src/a.ts', 'src/b.ts', 'src/c.ts'];
  const nodes = paths.flatMap((path) => {
    writeFileSync(join(repo, path), 'NEEDLE\n');
    return [
      fileNode(path, 1),
      { ...fileNode(path, 1), id: `${path}#match`, name: 'match', kind: 'function' as const },
    ];
  });
  const base = graphOf(nodes);
  let fullScans = 0;
  const countedNodes = new Proxy(base.nodes, {
    get(target, property, receiver) {
      if (property === Symbol.iterator) fullScans++;
      return Reflect.get(target, property, receiver);
    },
  });
  const graph = { ...base, nodes: countedNodes };

  const result = grepGraph(graph, repo, 'NEEDLE');

  assert.equal(result.totalHits, paths.length);
  // One graph pass builds the symbol index; the other is the existing token
  // savings lookup. Symbol lookup must not rescan every node for each file.
  assert.equal(fullScans, 2);
});

test('grepGraph: innermost-symbol attribution — a hit inside a class method maps to the method, not the class', () => {
  const repo = needleRepo();
  const graph = loadBuiltGraph(repo);
  const r = grepGraph(graph, repo, 'NEEDLE');

  const methodGroup = r.groups.find((g) => g.symbol?.kind === 'method');
  assert.ok(methodGroup, 'expected a group attributed to Container.method');
  assert.match(methodGroup!.symbol!.name, /Container\.method$/);
  assert.equal(methodGroup!.symbol!.path, 'src/b.ts');
  // No group should be attributed to the class itself.
  assert.equal(r.groups.some((g) => g.symbol?.kind === 'class'), false);
});

test('grepGraph: rarely-called function has inDegree 0 and is grouped separately from the heavily-called one', () => {
  const repo = needleRepo();
  const graph = loadBuiltGraph(repo);
  const r = grepGraph(graph, repo, 'NEEDLE');

  const rarelyGroup = r.groups.find((g) => g.symbol?.name.endsWith('rarelyCalled'));
  assert.ok(rarelyGroup);
  assert.equal(rarelyGroup!.inDegree, 0);
  assert.equal(rarelyGroup!.hits.length, 1);
  assert.match(rarelyGroup!.hits[0].text, /NEEDLE hit in rarelyCalled/);
});

test('grepGraph: a hit outside every symbol span groups as file-level (symbol: null, inDegree 0)', () => {
  const repo = needleRepo();
  const graph = loadBuiltGraph(repo);
  const r = grepGraph(graph, repo, 'NEEDLE');

  const moduleLevel = r.groups.find((g) => g.symbol === null);
  assert.ok(moduleLevel, 'expected a file-level (symbol: null) group');
  assert.equal(moduleLevel!.inDegree, 0);
  assert.equal(moduleLevel!.path, 'src/b.ts');
  assert.match(moduleLevel!.hits[0].text, /NEEDLE at module level/);
});

test('A3: a duplicate-named definition displays its minted ordinal in the grouped symbol name', () => {
  const d = mkdtempSync(join(tmpdir(), 'graft-grep-dup-'));
  mkdirSync(join(d, 'src'), { recursive: true });
  writeFileSync(
    join(d, 'src', 'dup.ts'),
    [
      'export function helper(): void {',
      '  console.log("NEEDLE first");',
      '}',
      '',
      'export function helper(): void {',
      '  console.log("NEEDLE second");',
      '}',
      '',
    ].join('\n'),
  );
  execFileSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', 'build', d], { stdio: 'pipe' });
  const graph = loadBuiltGraph(d);
  const r = grepGraph(graph, d, 'NEEDLE');

  const names = r.groups.map((g) => g.symbol?.name).sort();
  assert.deepEqual(names, ['helper', 'helper~2'], 'the second definition displays its minted ordinal, not a bare duplicate name');
});

test('grepGraph: `in` filter narrows to matching file paths only', () => {
  const repo = needleRepo();
  const graph = loadBuiltGraph(repo);
  const r = grepGraph(graph, repo, 'NEEDLE', { in: 'src/a.ts' });

  assert.equal(r.filesSearched, 1);
  assert.equal(r.totalHits, 2);
  assert.ok(r.groups.every((g) => g.path === 'src/a.ts'));
});

test('grepGraph: `in` is a path prefix, not a substring, and errors when it matches nothing', () => {
  const repo = needleRepo();
  const graph = loadBuiltGraph(repo);

  // A bare filename is a mid-path fragment of 'src/a.ts', not a prefix of it.
  assert.throws(() => grepGraph(graph, repo, 'NEEDLE', { in: 'a.ts' }), /nothing indexed under "a\.ts\//);

  // A directory prefix works, and either separator is accepted.
  assert.equal(grepGraph(graph, repo, 'NEEDLE', { in: 'src' }).filesSearched, 2);
  assert.equal(grepGraph(graph, repo, 'NEEDLE', { in: 'src/' }).filesSearched, 2);
  // Native separator — `src\a.ts` on Windows, where this used to match nothing.
  assert.equal(grepGraph(graph, repo, 'NEEDLE', { in: join('src', 'a.ts') }).filesSearched, 1);
});

test('grepGraph: `fixed` escapes regex metacharacters — "a.b" does not match "axb"', () => {
  const d = mkdtempSync(join(tmpdir(), 'graft-grep-fixed-'));
  writeFileSync(join(d, 'x.txt'), 'axb\na.b literal line\n');
  const graph = graphOf([fileNode('x.txt', 2)]);

  const asRegex = grepGraph(graph, d, 'a.b');
  assert.equal(asRegex.totalHits, 2); // '.' matches any char -> matches both lines

  const fixed = grepGraph(graph, d, 'a.b', { fixed: true });
  assert.equal(fixed.totalHits, 1);
  assert.match(fixed.groups[0].hits[0].text, /a\.b literal line/);
});

test('grepGraph: maxHits truncation surfaces in truncated.hits, not silently dropped', () => {
  const d = mkdtempSync(join(tmpdir(), 'graft-grep-maxhits-'));
  const lines = Array.from({ length: 10 }, (_, i) => `NEEDLE line ${i}`).join('\n') + '\n';
  writeFileSync(join(d, 'many.txt'), lines);
  const graph = graphOf([fileNode('many.txt', 10)]);

  const r = grepGraph(graph, d, 'NEEDLE', { maxHits: 5 });
  assert.equal(r.totalHits, 5);
  assert.equal(r.truncated.hits, 5);
  assert.equal(
    r.groups.reduce((n, g) => n + g.hits.length, 0),
    5,
  );
});

test('grepGraph: zero-hit result has the documented shape — empty groups, zero counts, non-silent truncated', () => {
  const d = mkdtempSync(join(tmpdir(), 'graft-grep-zero-'));
  writeFileSync(join(d, 'x.txt'), 'nothing interesting here\n');
  const graph = graphOf([fileNode('x.txt', 1)]);

  const r = grepGraph(graph, d, 'NOPE_NOT_PRESENT');
  assert.equal(r.pattern, 'NOPE_NOT_PRESENT');
  assert.equal(r.totalHits, 0);
  assert.deepEqual(r.groups, []);
  assert.equal(r.filesSearched, 1);
  assert.deepEqual(r.truncated, { files: 0, hits: 0 });
});

test('grepGraph: unreadable file is skipped and counted into truncated.files, not silently ignored', () => {
  const d = mkdtempSync(join(tmpdir(), 'graft-grep-unreadable-'));
  writeFileSync(join(d, 'real.txt'), 'NEEDLE is here\n');
  // 'missing.txt' is indexed in the graph but does not exist on disk.
  const graph = graphOf([fileNode('real.txt', 1), fileNode('missing.txt', 1)]);

  const r = grepGraph(graph, d, 'NEEDLE');
  assert.equal(r.filesSearched, 2);
  assert.equal(r.truncated.files, 1);
  assert.equal(r.totalHits, 1);
});

test('zeroHitNote (grep-cli.ts): zero hits AND unreadable indexed files mentions the unreadable count, not just the zero-hit note', () => {
  const d = mkdtempSync(join(tmpdir(), 'graft-grep-zero-unreadable-'));
  writeFileSync(join(d, 'real.txt'), 'nothing interesting here\n');
  // 'missing.txt' is indexed in the graph but does not exist on disk — the
  // graph is stale (or the root is wrong) relative to what's on disk.
  const graph = graphOf([fileNode('real.txt', 1), fileNode('missing.txt', 1)]);

  const r = grepGraph(graph, d, 'NOPE_NOT_PRESENT');
  assert.equal(r.totalHits, 0);
  assert.equal(r.truncated.files, 1);

  const note = zeroHitNote(r);
  // The plain zero-hit wording must still be there...
  assert.match(note, /no hits for "NOPE_NOT_PRESENT"/);
  // ...but truncation is never silent: 1 unreadable file must be surfaced too.
  assert.match(note, /1 indexed file.*could not be read/);
});

/*
 * Issue #425: test files flowed into `grep` unlabelled and unfilterable — in
 * the reporter's production repro ~80% of a grep answer was test lines. The
 * ask layer has had the detection and a rank penalty since #37; these tests
 * pin the search layer getting the same wiring: an `includeTests: false`
 * filter on grepGraph (excluded files are not counted as searched), and a
 * `[test]` label + production-first ordering in the text formatter.
 */
test('grepGraph with includeTests: false drops test files from groups and from filesSearched (#425)', () => {
  const d = mkdtempSync(join(tmpdir(), 'graft-grep-notests-'));
  try {
    mkdirSync(join(d, 'src'), { recursive: true });
    writeFileSync(join(d, 'src', 'service.ts'), 'export function formatName(n: string): string { return NEEDLE(n); }\n');
    writeFileSync(join(d, 'src', 'service.test.ts'), 'it("trims", () => expect(NEEDLE(" a ")).toBe("a"));\n');
    const graph = graphOf([fileNode('src/service.ts', 2), fileNode('src/service.test.ts', 2)]);

    const withTests = grepGraph(graph, d, 'NEEDLE');
    assert.deepEqual(withTests.groups.map((g) => g.path).sort(), ['src/service.test.ts', 'src/service.ts'], 'default keeps both files');
    assert.equal(withTests.filesSearched, 2);

    const noTests = grepGraph(graph, d, 'NEEDLE', { includeTests: false });
    assert.deepEqual(noTests.groups.map((g) => g.path), ['src/service.ts'], 'only production remains');
    assert.equal(noTests.filesSearched, 1, 'the excluded test file was not searched, so it is not counted');
    assert.equal(noTests.totalHits, 1);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test('formatGrepResult labels test-file groups [test] and lists them after production (#425)', () => {
  const result: GrepResult = {
    pattern: 'NEEDLE',
    filesSearched: 2,
    totalHits: 2,
    groups: [
      { symbol: null, path: 'src/service.test.ts', inDegree: 0, hits: [{ line: 1, text: 'NEEDLE inside the test' }] },
      { symbol: null, path: 'src/service.ts', inDegree: 0, hits: [{ line: 1, text: 'NEEDLE in production' }] },
    ],
    truncated: { files: 0, hits: 0 },
  };
  const out = formatGrepResult(result);
  assert.ok(/\[test\]/.test(out), 'the test group carries a [test] label');
  assert.ok(!/service\.ts.*\[test\]/.test(out), 'the production file is not labelled');
  assert.ok(out.indexOf('NEEDLE in production') < out.indexOf('NEEDLE inside the test'), 'the test group is listed after production, even though it sorted first');
});

// Issue #816: parse failures ride the result and the answers blame the index,
// not the pattern. An old graph without meta.parseFailed answers exactly as
// before — the sentence must never appear from nothing.
test('grepResult carries parseFailed; the notes say what was never searched (#816)', () => {
  const repo = needleRepo();
  const graph = loadBuiltGraph(repo);
  graph.meta.parseFailed = [
    { path: 'big/failed1.ts', error: 'big/failed1.ts: parse failed — c_sharp grammar threw: Aborted()' },
    { path: 'big/failed2.ts', error: 'big/failed2.ts: parse failed — c_sharp grammar threw: Aborted()' },
  ];
  const r = grepGraph(graph, repo, 'NEEDLE');
  assert.equal(r.parseFailed, 2, 'the count rides the result');

  const hitText = formatGrepResult(r);
  assert.match(hitText, /2 source files failed to parse and were not searched/);
  assert.match(hitText, /use rg for exhaustive search/);

  const zero = { ...r, totalHits: 0, groups: [] };
  const note = zeroHitNote(zero);
  assert.match(note, /no hits for "NEEDLE"/);
  assert.match(note, /2 source files failed to parse and were not searched/);
  assert.doesNotMatch(note, /All indexed code was searched/, 'that sentence is a lie when files failed');

  // Adversarial: an old graph (no meta.parseFailed) must answer unchanged —
  // no sentence from nothing, retry advice intact.
  const old = loadBuiltGraph(repo);
  delete old.meta.parseFailed;
  const rOld = grepGraph(old, repo, 'NOPE_NOT_PRESENT');
  assert.equal(rOld.parseFailed, 0);
  const noteOld = zeroHitNote(rOld);
  assert.doesNotMatch(noteOld, /failed to parse/);
  assert.match(noteOld, /All indexed code was searched/);
});

// Review of PR #856: the parse-failure note COMPOSES with the git-ignored
// note (only "All indexed code was searched" is replaced), the count is
// scoped like filesSearched (--in, --no-tests), the grammar handles one file,
// and the hint no longer suggests --no-reuse (a failed file is re-parsed on
// every build since #791).
test('parse-failure notes compose, scope, and decline honestly (#816 review)', () => {
  const repo = needleRepo();
  const graph = loadBuiltGraph(repo);
  graph.meta.parseFailed = [
    { path: 'src/failed1.ts', error: 'failed1.ts: parse failed' },
    { path: 'src/failed2.ts', error: 'failed2.ts: parse failed' },
    { path: 'outside/failed3.ts', error: 'outside/failed3.ts: parse failed' },
    { path: 'src/failed.test.ts', error: 'failed.test.ts: parse failed' },
  ];

  // --in scopes the count to the prefix, exactly like filesSearched.
  const scoped = grepGraph(graph, repo, 'NEEDLE', { in: 'src' });
  assert.equal(scoped.parseFailed, 3, 'outside/failed3 is out of scope under --in src');

  // --no-tests drops a test-file failure from the count as well.
  const noTests = grepGraph(graph, repo, 'NEEDLE', { in: 'src', includeTests: false });
  assert.equal(noTests.parseFailed, 2, 'the test-file failure is not the reader\'s problem under --no-tests');

  // Zero-hit with BOTH parse failures and ignored files keeps both sentences.
  const zero = { ...noTests, totalHits: 0, groups: [] };
  const note = zeroHitNote(zero, ['vendored/dep.cjs']);
  assert.match(note, /2 source files failed to parse and were not searched/);
  assert.match(note, /Git-ignored code isn't indexed and wasn't searched/);
  assert.doesNotMatch(note, /All indexed code was searched/);

  // One file: singular grammar, on both the hit path and the zero-hit path.
  const one = { ...zero, parseFailed: 1 };
  assert.match(zeroHitNote(one), /1 source file failed to parse and was not searched/);
  assert.match(formatGrepResult({ ...scoped, parseFailed: 1 }), /1 source file failed to parse and was not searched/);

  // The hint says a plain build, never --no-reuse.
  assert.doesNotMatch(note, /--no-reuse/);
  assert.doesNotMatch(formatGrepResult(scoped), /--no-reuse/);
});
