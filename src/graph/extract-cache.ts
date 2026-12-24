/**
 * Per-file memo for Tier-1 extraction — `<outDir>/.cache/extract.json`.
 *
 * `extractFile` is pure and file-local (`rel`, `source`, `lang` → `{nodes,
 * rawEdges}`), which is the whole trick: an unchanged file's parse result can be
 * replayed from disk instead of re-running tree-sitter. That turns
 * {@link buildGraph} from "always re-parse the repo" (~4.6ms/file) into "re-parse
 * only what moved", which is what makes a rebuild cheap enough to run *before*
 * every query (see `graph/refresh.ts`).
 *
 * Everything downstream of extraction (edge resolution, enrichment, the graph
 * write, the ask sidecar, cards) still runs over the whole merged node set, so no
 * other invariant changes — an incremental build must produce a byte-identical
 * `wiring.json` to a cold one.
 *
 * Crucially the cached nodes keep `body_text`: `writeGraph` strips it before
 * serializing, so `wiring.json` can never be the reuse source — the ask sidecar
 * needs a body for every node, including the ones we didn't re-parse.
 *
 * Lives under `.cache/` (gitignored, regenerate-anytime) next to `ask-index.json`
 * and `summaries.json`. Two things invalidate the whole file: a bump of
 * {@link CACHE_VERSION} for a change of on-disk shape, and a change to the
 * extraction code itself, caught by content-hashing it — see
 * {@link extractorStamp}. Neither asks anyone to remember to bump anything.
 */
import { closeSync, constants, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { constants as bufferConstants } from "node:buffer";
import { fileURLToPath } from "node:url";
import { dirname, extname, join } from "node:path";
import { CACHE_DIR } from "../context/node-file.js";
import { asciiJson } from "./write.js";
import type { RawEdge } from "./extract.js";
import type { NodeV1 } from "./types.js";

/** Bump when the on-disk shape below changes. */
const CACHE_VERSION = 1;
export const EXTRACT_CACHE_PREFIX = "extract";

export interface ExtractEntry {
  size: number;
  mtimeMs: number;
  /** sha256 of the file's bytes — the same value as its `kind:"file"` node's `body_hash`. */
  hash: string;
  nodes: NodeV1[];
  rawEdges: RawEdge[];
  /** Set when this file couldn't be read or parsed. The entry exists anyway so the
   * freshness probe doesn't flag the file as new on every query — but it is never
   * replayed as a result: {@link buildGraph} re-parses an entry carrying an error,
   * because the failure can belong to the run (a wasm grammar aborting after the
   * heap ran out) rather than to the bytes this entry is keyed on, and a cold build
   * would have re-parsed it. See #312. */
  error?: string;
  /** The breadth-tier grammar that parsed this file standing in for its depth-tier
   * one, whose grammar didn't load. Absent for every other file. The entry is
   * replayed only while the same stand-in would parse it again. */
  via?: string;
}

export interface ExtractCache {
  version: number;
  /** Identity of the extractor that produced these entries. */
  extractor: string;
  /** repo-relative source path → its last parse. */
  files: Record<string, ExtractEntry>;
}

/**
 * Where this graft's memo lives: `<outDir>/.cache/extract.<stamp>.json`.
 *
 * The stamp is in the *filename*, not just inside the file, so two grafts working
 * on one repo keep separate memos instead of evicting each other. That is the
 * default install, not an exotic case: `graft init` wires the MCP server as
 * `npx -y @nanonets/graft` (which resolves the latest published version) while the
 * Claude Code hooks run the locally installed one. The moment those two versions
 * differ, a single shared file means the prompt hook and every MCP retrieval take
 * turns rejecting each other's entries and cold-re-parsing the whole repo — the memo
 * would never help anyone.
 *
 * Null stamp → null path → no memo at all. See {@link extractorStamp}.
 */
export function extractCachePath(outDir: string): string | null {
  const stamp = extractorStamp();
  return stamp === null ? null : join(outDir, CACHE_DIR, `${EXTRACT_CACHE_PREFIX}.${stamp}.json`);
}

/** How long a scratch file must sit untouched before it counts as abandoned. A live
 * writer moves its mtime with every chunk, so it stays far inside this. */
const STALE_SCRATCH_MS = 10 * 60 * 1000;

/** Keep `.cache/` from growing a file per version forever: after writing, drop all
 * but the newest `keep` files sharing a prefix, and the `.tmp` scratch files of
 * writers killed before their rename (#958). Best-effort and never fatal — this
 * is a cache directory, and a failure here costs disk, not correctness. */
export function pruneSidecars(cacheDir: string, prefix: string, keep = 2): void {
  try {
    const mine = readdirSync(cacheDir)
      .filter((f) => f.startsWith(`${prefix}.`) && f.endsWith(".json"))
      .map((f) => {
        const full = join(cacheDir, f);
        return { full, mtimeMs: statSync(full).mtimeMs };
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const f of mine.slice(keep)) rmSync(f.full, { force: true });
  } catch {
    /* nothing here is load-bearing */
  }
  sweepScratch(cacheDir, prefix);
}

function sweepScratch(cacheDir: string, prefix: string): void {
  try {
    const cutoff = Date.now() - STALE_SCRATCH_MS;
    for (const f of readdirSync(cacheDir)) {
      if (!f.startsWith(`${prefix}.`) || !f.endsWith(".tmp")) continue;
      const full = join(cacheDir, f);
      try {
        if (statSync(full).mtimeMs < cutoff) rmSync(full, { force: true });
      } catch {
        /* its writer renamed it first */
      }
    }
  } catch {
    /* nothing here is load-bearing */
  }
}

/** Computed once per process — this can't change under a running process without
 * the module graph itself being swapped, and a long-lived MCP server holding the
 * identity of the code it actually loaded is the correct answer anyway.
 * `undefined` = not computed yet; `null` = computed, and there is no identity. */
let memoizedStamp: string | null | undefined;

/**
 * Identity of the code that produces the cached parses. Both sidecars key on it,
 * so *anything* that can change extraction output has to change this string.
 *
 * Content-hashed over every sibling module in this directory, plus the package
 * version. Two earlier instincts are deliberately rejected:
 *
 * - **Not a timestamp.** This was `mtime:size` of `extract.js` alone, which is
 *   wrong in both directions. Too loose: the parse of `db.count()` depends on
 *   `bindings.ts` deciding that `db` is a `UserRepo` (that answer is stored *in*
 *   the cached entry, as an edge's `recvType`), and fixing a binding bug leaves
 *   `extract.js`'s emitted bytes untouched — so any build that skips rewriting
 *   unchanged output keeps the old stamp and silently replays pre-fix edges. Too
 *   tight: a rebuild that rewrites identical content moves the mtime and throws
 *   away the whole memo for nothing.
 * - **Not a hand-kept list of modules.** A list is correct exactly until someone
 *   moves parse logic into a module nobody added to it, and the failure is silent.
 *
 * Hashing the directory over-invalidates a little — editing any `graph/` module
 * costs one cold rebuild — which is no more often than a version bump already
 * costs, and always in the safe direction. The package version is folded in so a
 * tree-sitter grammar upgrade (which changes parse output without changing any of
 * graft's own files) invalidates too.
 *
 * Measured at ~0.5ms for 21 files / 556KB, paid once per process.
 *
 * **Null when no identity can be established at all**, and that is deliberately not
 * a string. It used to return `"unknown"` on failure — but `"unknown"` was then
 * *written into the sidecars as a real identity*, and every later run compared equal
 * to it, so any environment where stamping fails (a `pkg`/`bun-compile` single-file
 * build, an asar-style read, a directory that can't be listed) permanently lost the
 * ability to notice an extractor change. A sentinel that doubles as a valid value
 * silently disables the whole mechanism. Null forces callers to decide instead, and
 * {@link extractCachePath} decides not to have a memo.
 */
export function extractorStamp(): string | null {
  if (memoizedStamp === undefined) memoizedStamp = computeStamp();
  return memoizedStamp;
}

function computeStamp(): string | null {
  try {
    const self = fileURLToPath(import.meta.url);
    // `.js` when running from `dist/`, `.ts` under tsx — take the extension from
    // our own filename rather than guessing which layout we're in.
    const dir = dirname(self);
    const hashed = stampDir(dir, extname(self), packageVersion(dir) ?? "");
    if (hashed) return hashed;
    // Couldn't read the modules (bundled into one file, say). The version alone is
    // a weaker identity — it can't see a local edit — but it still turns over on
    // every upgrade, which is the case that ships broken parses to users.
    const v = packageVersion(dir);
    return v ? `v${v}` : null;
  } catch {
    return null;
  }
}

/**
 * Hash every `ext` file in `dir`, plus `version`. Null when the directory holds no
 * such file. Separated from {@link extractorStamp} so a test can prove the property
 * that matters: a change to *any* module in the directory moves the stamp, not just
 * the one the old implementation happened to watch.
 */
export function stampDir(dir: string, ext: string, version = ""): string | null {
  const files = readdirSync(dir).filter((f) => f.endsWith(ext)).sort();
  if (!files.length) return null;
  const h = createHash("sha256");
  h.update(version);
  for (const f of files) {
    h.update(f); // a rename is a change, even at identical content
    h.update(readFileSync(join(dir, f)));
  }
  return h.digest("hex").slice(0, 16);
}

/** graft's own version, or null when it can't be read. */
function packageVersion(graphDir: string): string | null {
  try {
    const pkg = JSON.parse(readFileSync(join(graphDir, "..", "..", "package.json"), "utf8")) as { version?: string };
    return pkg.version ?? null;
  } catch {
    return null;
  }
}

export function emptyExtractCache(): ExtractCache {
  return { version: CACHE_VERSION, extractor: extractorStamp() ?? "", files: {} };
}

/** The cache for `outDir`, or an empty one when it's absent, unparseable, written by
 * a different cache version, or when this graft has no identity to key on (then
 * every build is cold, which is slow but never wrong). The stamp is in the filename,
 * so the `extractor` field is a second check rather than the only one. */
export function readExtractCache(outDir: string): ExtractCache {
  const path = extractCachePath(outDir);
  const stamp = extractorStamp();
  if (path === null || stamp === null) return emptyExtractCache();
  const c = readCacheFile(path);
  if (!c || c.version !== CACHE_VERSION || c.extractor !== stamp || typeof c.files !== "object") {
    return emptyExtractCache();
  }
  return { version: c.version, extractor: c.extractor, files: c.files ?? {} };
}

/**
 * Parse the cache file without ever holding it as one string.
 *
 * `JSON.parse(readFileSync(path, "utf8"))` needs the whole file as a single string,
 * and V8 caps a string at ~512 MiB (`0x1fffffe8` characters). A large repo's cache
 * passes that (a 24k-file C# repo writes ~680 MB): the read threw, `readJson`
 * swallowed it, and every build — including the refresh before every query — started
 * cold and re-parsed the whole repo.
 *
 * A file that fits in a string is still read with one `JSON.parse`, which is the
 * fastest way (the walk below is ~15% slower on a 350 MB cache). A bigger one is read
 * as bytes, its top-level object walked here, and each value (each file's entry under
 * `files`) parsed on its own. The walk only has to find where each value ends: outside
 * a string that is matching brackets, and inside one the next unescaped quote, found
 * with `indexOf` rather than byte by byte. Either way malformed input reads as "no
 * cache", as it did. The file itself must still fit in one Buffer, which
 * `readFileSync` caps at 2 GiB.
 *
 * `maxString` is a test seam: 0 forces the walk on a small file.
 */
export function readCacheFile(path: string, maxString = bufferConstants.MAX_STRING_LENGTH): ExtractCache | null {
  let b: Buffer;
  try { b = readFileSync(path); } catch { return null; }
  try {
    // An ASCII file has one character per byte, and a UTF-8 one fewer: a file under
    // the cap in bytes is under it in characters.
    if (b.length < maxString) return JSON.parse(b.toString("utf8")) as ExtractCache;
    return parseTopLevel(b) as unknown as ExtractCache;
  } catch {
    return null;
  }
}

const QUOTE = 0x22, BACKSLASH = 0x5c, COLON = 0x3a, COMMA = 0x2c;
const OPEN_OBJ = 0x7b, CLOSE_OBJ = 0x7d, OPEN_ARR = 0x5b, CLOSE_ARR = 0x5d;

function parseTopLevel(b: Buffer): Record<string, unknown> {
  let i = skipWs(b, 0);
  if (b[i] !== OPEN_OBJ) throw new Error("not an object");
  const out: Record<string, unknown> = {};
  i = readMembers(b, i + 1, (key, start) => {
    if (key === "files" && b[start] === OPEN_OBJ) {
      const files: Record<string, unknown> = {};
      const end = readMembers(b, start + 1, (rel, s) => {
        const e = valueEnd(b, s);
        setOwn(files, rel, JSON.parse(b.toString("utf8", s, e)));
        return e;
      });
      out.files = files;
      return end;
    }
    const e = valueEnd(b, start);
    setOwn(out, key, JSON.parse(b.toString("utf8", start, e)));
    return e;
  });
  if (skipWs(b, i) !== b.length) throw new Error("trailing bytes");
  return out;
}

/** Walk `"key": value, …}` from just inside an object's `{`. `onValue` gets each key
 * and the offset its value starts at, and returns the offset just past the value.
 * Returns the offset just past the object's `}`. */
function readMembers(b: Buffer, i: number, onValue: (key: string, start: number) => number): number {
  i = skipWs(b, i);
  if (b[i] === CLOSE_OBJ) return i + 1;
  for (;;) {
    if (b[i] !== QUOTE) throw new Error(`expected a key at ${i}`);
    const keyEnd = stringEnd(b, i);
    const key = JSON.parse(b.toString("utf8", i, keyEnd)) as string;
    i = skipWs(b, keyEnd);
    if (b[i] !== COLON) throw new Error(`expected ':' at ${i}`);
    i = skipWs(b, onValue(key, skipWs(b, i + 1)));
    if (b[i] === COMMA) { i = skipWs(b, i + 1); continue; }
    if (b[i] === CLOSE_OBJ) return i + 1;
    throw new Error(`expected ',' or '}' at ${i}`);
  }
}

/** Offset just past the JSON value starting at `i`. Validation is left to JSON.parse. */
function valueEnd(b: Buffer, i: number): number {
  const c = b[i];
  if (c === QUOTE) return stringEnd(b, i);
  if (c !== OPEN_OBJ && c !== OPEN_ARR) {
    // A number, true, false or null: runs to the next delimiter.
    while (i < b.length && b[i] !== COMMA && b[i] !== CLOSE_OBJ && b[i] !== CLOSE_ARR && !isWs(b[i])) i++;
    return i;
  }
  let depth = 0;
  for (; i < b.length; i++) {
    const x = b[i];
    if (x === QUOTE) { i = stringEnd(b, i) - 1; continue; }
    if (x === OPEN_OBJ || x === OPEN_ARR) depth++;
    else if (x === CLOSE_OBJ || x === CLOSE_ARR) { if (--depth === 0) return i + 1; }
  }
  throw new Error("unterminated value");
}

/** Offset just past the string whose opening quote is at `i`. A quote closes it
 * unless an odd number of backslashes precede it. UTF-8 continuation bytes are all
 * >= 0x80, so they never look like a quote or a backslash. */
function stringEnd(b: Buffer, i: number): number {
  for (let q = b.indexOf(QUOTE, i + 1); q !== -1; q = b.indexOf(QUOTE, q + 1)) {
    let slashes = 0;
    while (b[q - 1 - slashes] === BACKSLASH) slashes++;
    if (slashes % 2 === 0) return q + 1;
  }
  throw new Error("unterminated string");
}

function skipWs(b: Buffer, i: number): number {
  while (i < b.length && isWs(b[i])) i++;
  return i;
}

function isWs(c: number | undefined): boolean {
  return c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09;
}

/** `o[k] = v`, but a `__proto__` key stays an own property as it does in JSON.parse. */
function setOwn(o: Record<string, unknown>, k: string, v: unknown): void {
  Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });
}

/** Best-effort write — a full graph is already on disk by the time this runs, so an
 * unwritable cache dir must never fail the build (it only costs the next build its
 * reuse). Returns false when nothing was written, including the deliberate case of
 * having no extractor identity: a parse we can't attribute must never be replayed. */
export function writeExtractCache(outDir: string, cache: ExtractCache): boolean {
  const path = extractCachePath(outDir);
  if (path === null) return false;
  try {
    writeCacheAtomic(path, cache);
    pruneSidecars(join(outDir, CACHE_DIR), EXTRACT_CACHE_PREFIX);
    return true;
  } catch {
    return false;
  }
}

/**
 * `writeJsonAtomic(path, cache, true)`, one file's entry at a time and in plain ASCII.
 * The cache holds every parsed file's code, so as one string plus its Buffer it was
 * a ~1 GB spike on assign (a 255 MB cache): the top of every build, the end-of-turn
 * one included. And a single non-ASCII character in that code made V8 hold the whole
 * file, read back, as a two-byte string; written as `\uXXXX` escapes, the next build
 * reads it in ~300 MB less, with the same values. Same scratch-file-and-rename as
 * `writeJsonAtomic` (D85).
 */
function writeCacheAtomic(path: string, cache: ExtractCache): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`;
  try {
    const fd = openSync(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), 0o666);
    try {
      const { files, ...head } = cache;
      // `{"version":…,"extractor":…}` with its closing brace swapped for the files object.
      let chunk = `${JSON.stringify(head).slice(0, -1)},"files":{`;
      let first = true;
      for (const [rel, entry] of Object.entries(files)) {
        chunk += `${first ? "" : ","}${asciiJson(JSON.stringify(rel))}:${asciiJson(JSON.stringify(entry))}`;
        first = false;
        if (chunk.length >= 1 << 20) { writeAll(fd, chunk); chunk = ""; }
      }
      writeAll(fd, `${chunk}}}`);
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, path);
  } catch (e) {
    try { rmSync(tmp, { force: true }); } catch { /* nothing more we can do */ }
    throw e;
  }
}

function writeAll(fd: number, text: string): void {
  const buf = Buffer.from(text, "utf8");
  for (let off = 0; off < buf.length; ) off += writeSync(fd, buf, off, buf.length - off);
}
