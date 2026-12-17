import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, mkdirSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  emptyStats, readStats, writeStats, patchStats,
  readSession, writeSession, acquireLock, releaseLock, cacheDir, LOCK_STALE_MS, writeJsonAtomic,
} from '../src/claude/state.js';
import { LOCK_MAX_MS, lockHeldByOther, lockHeldIn } from '../src/util/state.js';

function fresh(): string { return mkdtempSync(join(tmpdir(), 'graft-state-')); }

test('stats round-trip and patch merge', () => {
  const d = fresh();
  assert.equal(readStats(d), null);
  writeStats(d, { ...emptyStats(), nodeCount: 319, edgeCount: 730 });
  assert.equal(readStats(d)!.nodeCount, 319);
  const patched = patchStats(d, { dirty: true, staleCount: 4 });
  assert.equal(patched.dirty, true);
  assert.equal(patched.staleCount, 4);
  assert.equal(readStats(d)!.edgeCount, 730, 'patch preserves other fields');
});

test('session defaults and round-trip', () => {
  const d = fresh();
  const s = readSession(d, 'abc');
  assert.deepEqual(s, { graftReads: 0, sourceReads: 0, savedTokens: 0, injectedPointers: [], nudges: 0 });
  s.promptAsks = 1; s.graftReads = 2;
  writeSession(d, 'abc', s);
  assert.equal(readSession(d, 'abc').promptAsks, 1);
  assert.equal(readSession(d, 'abc').graftReads, 2);
  assert.equal(readSession(d, 'xyz').graftReads, 0, 'other sessions isolated');
});

test('lock is exclusive then releasable', () => {
  const d = fresh();
  assert.equal(acquireLock(d), true);
  assert.equal(acquireLock(d), false, 'second acquire blocked while held');
  assert.ok(existsSync(join(cacheDir(d), '.sync.lock')));
  releaseLock(d);
  assert.equal(acquireLock(d), true, 'reacquire after release');
});

/** A lock held by `pid`, last written `ageMs` ago. */
function lockOf(d: string, pid: number, ageMs: number): string {
  mkdirSync(cacheDir(d), { recursive: true });
  const p = join(cacheDir(d), '.sync.lock');
  writeFileSync(p, JSON.stringify({ pid, at: new Date().toISOString() }));
  const t = (Date.now() - ageMs) / 1000;
  utimesSync(p, t, t);
  return p;
}
/** The pid of a process that has already exited. */
function deadPid(): number { return spawnSync(process.execPath, ['-e', '']).pid!; }

test('acquireLock reclaims a stale lock whose owner is gone', () => {
  const d = fresh();
  lockOf(d, deadPid(), LOCK_STALE_MS + 1000);
  assert.equal(lockHeldIn(cacheDir(d)), false);
  assert.equal(acquireLock(d), true, 'stale lock reclaimed');
});

test('a lock older than five minutes stays with an owner that is still running', () => {
  // A first build on a slow laptop runs past LOCK_STALE_MS; taking its lock started a
  // second full build beside it.
  const d = fresh();
  lockOf(d, process.pid, LOCK_STALE_MS + 1000);
  assert.equal(lockHeldIn(cacheDir(d)), true);
  assert.equal(acquireLock(d), false, 'the build still running keeps its lock');
});

test('past LOCK_MAX_MS a lock is reclaimed even with a live pid', () => {
  // The pid may be a new process that got a dead owner's number.
  const d = fresh();
  lockOf(d, process.pid, LOCK_MAX_MS + 1000);
  assert.equal(acquireLock(d), true);
});

test('lockHeldByOther: another live process, not this one or its parent', () => {
  const d = fresh();
  assert.equal(lockHeldByOther(cacheDir(d)), false, 'no lock');
  lockOf(d, process.pid, 0);
  assert.equal(lockHeldByOther(cacheDir(d)), false, 'our own lock');
  lockOf(d, process.ppid, 0);
  assert.equal(lockHeldByOther(cacheDir(d)), false, 'our parent: sync-run holding it for its build');
  const live = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 4000)']);
  try {
    lockOf(d, live.pid!, 0);
    assert.equal(lockHeldByOther(cacheDir(d)), true, 'another live process is building — wait');
  } finally {
    live.kill();
  }
  const gone = spawnSync(process.execPath, ['-e', '']); // already exited
  lockOf(d, gone.pid!, 0);
  assert.equal(lockHeldByOther(cacheDir(d)), false, 'a dead owner holds nothing — take over instead of waiting (#635)');
});

test('writeJsonAtomic leaves no scratch file behind when the write fails', () => {
  const d = fresh();
  const dir = join(d, 'locked');
  mkdirSync(dir, { recursive: true });

  // The failure is injected by putting a *directory* where the file belongs, so the
  // rename fails. This replaces a read-only parent dir (`chmod 0o500`), which was
  // both non-portable — Windows ignores it, and so does root, hence the skip this
  // test used to carry — and weaker: the tmp file was never created there, so there
  // was never anything that could have been left behind. Here it definitely is.
  const target = join(dir, 'out.json');
  mkdirSync(target);

  // Every CLI invocation is a new pid, so a repeatedly failing write would leave one
  // full-size `<path>.<pid>.tmp` per attempt, and nothing in graft ever lists these
  // directories to clean them up — on a nearly-full disk that accelerates the ENOSPC
  // that caused it.
  assert.throws(() => writeJsonAtomic(target, { pad: 'x'.repeat(1024) }));
  assert.deepEqual(
    readdirSync(dir).filter((f) => f.endsWith('.tmp')),
    [],
    'no .tmp residue',
  );
});

/*
 * Issue #635: the host SIGKILLs a prompt hook mid-rebuild; the lock file
 * survives naming a pid that no longer exists. The pid-liveness check in
 * lockStale only ran after LOCK_STALE_MS, so for the next five minutes every
 * query waited out the lock and answered from a stale graph. A dead owner
 * holds nothing — the pid check must come before the age floor. The age
 * floors stay exactly as they are for live owners (a slow first build keeps
 * its lock for LOCK_STALE_MS, any owner past LOCK_MAX_MS yields).
 */
test('a lock with a dead pid is reclaimable immediately, not after five minutes (#635)', () => {
  const d = fresh();
  lockOf(d, deadPid(), 1000); // one second old — the SIGKILL just happened
  assert.equal(lockHeldIn(cacheDir(d)), false, 'a dead owner holds nothing');
  assert.equal(acquireLock(d), true, 'reclaimed immediately');
});

test('a young lock with a live pid stays held — the age rule still protects slow builds (#635)', () => {
  const d = fresh();
  lockOf(d, process.pid, 1000);
  assert.equal(lockHeldIn(cacheDir(d)), true);
  assert.equal(acquireLock(d), false, 'a running build keeps its fresh lock');
});

test('a lock payload with no readable pid keeps the age rule (#635)', () => {
  // No pid to interrogate: age alone must decide, both ways. The garbage
  // payload goes in first and the mtime is backdated after, so the write
  // itself does not reset the age.
  const d = fresh();
  const young = lockOf(d, process.pid, 1000);
  writeFileSync(young, 'not json at all');
  assert.equal(lockHeldIn(cacheDir(d)), true, 'young garbage stays held');

  const d2 = fresh();
  const old = lockOf(d2, process.pid, LOCK_STALE_MS + 1000);
  writeFileSync(old, 'not json at all');
  const t = (Date.now() - LOCK_STALE_MS - 1000) / 1000;
  utimesSync(old, t, t);
  assert.equal(lockHeldIn(cacheDir(d2)), false, 'old garbage is reclaimable');
});

// A pid no process can hold: every supported kernel's pid space is far smaller
// than this number, so kill(pid, 0) reports ESRCH on Linux and Windows alike,
// and no spawn can inherit it mid-trial. (The Windows CI leg hit exactly that
// with a freshly-exited pid: one of the 8 racers reused it, the seeded lock
// read as live, and every racer rightly refused — 0 winners.)
const UNREACHABLE_PID = 2 ** 31 - 1;

// Review of PR #861: the takeover is atomic, and races are raced, not rehearsed.
// 8 takers fire at a dead pid's lock in the same breath; every trial must end
// with exactly one winner and no residue. On the old rm-then-wx takeover two
// waiters could both read the stale payload, both remove it, and both create
// their own — two builds beside each other (the pile #736 fixed).
test("a dead pid's lock goes to exactly ONE of many simultaneous takers (#635 review)", async () => {
  const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
  const helper = join(fresh(), "lock-race.mjs");
  // The parent gates the trial on ATTEMPTS, not on holding time: each racer
  // prints its result the moment its acquireLock returns, and a winner holds
  // the lock until the parent writes the release file — which happens only
  // after all 8 have attempted. No racer can arrive after a winner's hold
  // expires and "legitimately" re-take a fresh dead pid (#635 working, not a
  // second winner) — the flake this harness had under a loaded suite.
  writeFileSync(helper, [
    "import { existsSync } from 'node:fs';",
    "import { setTimeout as sleep } from 'node:timers/promises';",
    "import { pathToFileURL } from 'node:url';",
    // a bare Windows path is not a module specifier; only file URLs are portable
    "const { acquireLock } = await import(pathToFileURL(process.argv[2]).href);",
    "const won = acquireLock(process.argv[3]);",
    "process.stdout.write(won ? '1' : '0');",
    "if (won) {",
    "  const release = process.argv[4];",
    "  for (let left = 30000; left > 0 && !existsSync(release); left -= 50) await sleep(50);",
    "}",
  ].join("\n"));
  const state = join(repoRoot, "src", "util", "state.ts");
  const winners: number[] = [];
  for (let trial = 0; trial < 15; trial++) {
    const d = fresh();
    lockOf(d, UNREACHABLE_PID, 1000); // a holder that cannot exist, one second old
    const cache = cacheDir(d);
    const release = join(d, `release-${trial}`); // outside the cache dir: residue counts only lock files
    const procs = Array.from({ length: 8 }, () =>
      spawn(process.execPath, ["--import", "tsx", helper, state, d, release], { cwd: repoRoot, stdio: ["ignore", "pipe", "ignore"] }));
    // Listeners attach in the spawn's own tick, before ANY await: a loser that
    // prints and exits during the digit await fires 'exit' before a later-attached
    // listener could ever see it (late 'exit' listeners on an exited child never
    // fire — the hang this harness had under a loaded suite). exit, not close:
    // a racer's stdout can be held open past its exit by its tsx/esbuild helper.
    const digits = procs.map((p) => new Promise<string>((res) => {
      p.stdout.once("data", (c: unknown) => res(String(c)));
      p.once("exit", () => res("X")); // a crashed racer fails loudly, never hangs
    }));
    const exits = procs.map((p) => new Promise<void>((res) => {
      if (p.exitCode !== null || p.signalCode !== null) return res(); // already gone
      p.once("exit", () => res());
    }));
    // Every racer attempts exactly once before anyone is released: each child
    // prints its digit the instant its acquireLock returns, so resolve on the
    // first data — a winner holds the lock (and its stdout) open until release.
    const outs = await Promise.all(digits);
    writeFileSync(release, "go"); // winners may exit now
    await Promise.all(exits);
    const won = outs.filter((o) => o.includes("1")).length;
    const residue = readdirSync(cache).filter((f) => f !== ".sync.lock");
    assert.deepEqual(residue, [], `trial ${trial}: no takeover residue (got ${outs.join("")})`);
    assert.equal(outs.join("").length, 8, `trial ${trial}: every racer reported`);
    winners.push(won);
    if (won !== 1) break;
  }
  assert.ok(winners.every((w) => w === 1), `exactly one winner every trial, got [${winners.join(", ")}]`);
});
