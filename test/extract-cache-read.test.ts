/**
 * The extract cache is read without holding the whole file as one string: V8 caps a
 * string at ~512 MiB, and a large repo's cache is bigger, so the old
 * `JSON.parse(readFileSync(...))` failed and every build started cold. The reader
 * walks the top-level object itself and parses each file's entry on its own; these
 * tests hold it to JSON.parse's answer on input built to trip a hand-written walker.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { emptyExtractCache, extractCachePath, readCacheFile, readExtractCache, writeExtractCache, type ExtractCache } from "../src/graph/extract-cache.js";

/** What the reader returns for a cache too big for one string: the byte walk, forced. */
const walked = (path: string) => readCacheFile(path, 0);
import type { NodeV1 } from "../src/graph/types.js";

/** Bodies that a value-end scan could misread: quotes, backslash runs before a
 * quote, brackets inside strings, raw and escaped non-ASCII. */
const NASTY = [
  'say("hi")',
  "ends in a backslash \\",
  'escaped \\" quote and \\\\" pair',
  "brackets } ] { [ inside a string",
  "naïve — ✓ 😀   \u0000",
  "",
];

function cacheWith(bodies: string[]): ExtractCache {
  const files: ExtractCache["files"] = {};
  bodies.forEach((body, i) => {
    const node = { id: `src/f${i}.ts#x`, name: "x", path: `src/f${i}.ts`, body_text: body } as unknown as NodeV1;
    files[`src/f${i}.ts`] = { size: i, mtimeMs: i + 0.5, hash: `h${i}`, nodes: [node], rawEdges: [] };
  });
  files["src/{weird} \"name\".ts"] = { size: 1, mtimeMs: 1, hash: "w", nodes: [], rawEdges: [], error: "x\\" };
  return { ...emptyExtractCache(), files };
}

function outDir(): string {
  return mkdtempSync(join(tmpdir(), "graft-extract-read-"));
}

test("the cache reads back exactly what was written, awkward strings included", (t) => {
  const out = outDir();
  if (extractCachePath(out) === null) return t.skip("no extractor identity here: nothing is cached");
  const cache = cacheWith(NASTY);
  assert.equal(writeExtractCache(out, cache), true);
  assert.deepEqual(readExtractCache(out), cache);
  assert.deepEqual(walked(extractCachePath(out)!), cache, "the byte walk agrees");
});

test("pretty-printed or raw-UTF-8 JSON reads the same as JSON.parse would", (t) => {
  const out = outDir();
  const path = extractCachePath(out);
  if (path === null) return t.skip("no extractor identity here: nothing is cached");
  const cache = cacheWith(NASTY);
  writeExtractCache(out, cache); // creates .cache/
  for (const text of [JSON.stringify(cache, null, 2), JSON.stringify(cache), ` \n${JSON.stringify(cache)}\t\n`]) {
    writeFileSync(path, text);
    assert.deepEqual(walked(path), JSON.parse(text));
  }
});

test("a __proto__ path stays an ordinary entry", (t) => {
  const out = outDir();
  const path = extractCachePath(out);
  if (path === null) return t.skip("no extractor identity here: nothing is cached");
  const cache = cacheWith([]);
  writeExtractCache(out, cache);
  const text = JSON.stringify(cache).replace('"files":{', '"files":{"__proto__":{"size":1,"mtimeMs":1,"hash":"p","nodes":[],"rawEdges":[]},');
  writeFileSync(path, text);
  const files = walked(path)!.files;
  assert.ok(Object.prototype.hasOwnProperty.call(files, "__proto__"), "own property, as in JSON.parse");
  assert.equal(Object.getPrototypeOf(files), Object.prototype, "the prototype is untouched");
});

test("a damaged file reads as no cache, never as a partial one", (t) => {
  const out = outDir();
  const path = extractCachePath(out);
  if (path === null) return t.skip("no extractor identity here: nothing is cached");
  const text = JSON.stringify(cacheWith(NASTY));
  writeExtractCache(out, cacheWith(NASTY));
  for (const bad of [text.slice(0, -1), text.slice(0, text.length / 2), `${text}x`, text.replace('"files":{', '"files":{,'), "", "[]", "null"]) {
    writeFileSync(path, bad);
    assert.deepEqual(readExtractCache(out).files, {}, `should be empty for: ${bad.slice(0, 40)}…`);
    const w = walked(path);
    assert.ok(w === null || typeof w !== "object" || !("files" in w), `the walk must not return a partial cache for: ${bad.slice(0, 40)}…`);
  }
});
