/*
 * Issue #833: dozens of concurrent `_update-check` / `_telemetry-flush`
 * helpers spawn at once. The re-read after the timestamp write closes the
 * sequential hole but not the concurrent one — N callers starting in the same
 * millisecond all read the stale window, all pass, all spawn. The claim file
 * is the cross-process mutex: one winner per window, a crashed winner's claim
 * expires, and a corrupt claim never blocks forever.
 */
import { test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import childProcess, { spawn, type ChildProcess } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { mkdirSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, basename, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { claimWindow, UPKEEP_CLAIM_STALE_MS } from '../src/util/state.js';
import { FLUSH_TTL_MS, maybeFlushInBackground } from '../src/telemetry/flush.js';
import { statePath } from '../src/telemetry/identity.js';
import { queuePath } from '../src/telemetry/queue.js';
import { CI_ENV_VARS } from '../src/telemetry/gate.js';
import { maybeRefreshInBackground, updateCachePath, UPDATE_TTL_MS } from '../src/upkeep.js';
import { homeEnv, tmpRepo } from './helpers.js';

const EVENT = { event: 'query', properties: { command: 'ask' }, distinct_id: 'test-install' };
const ENV_KEYS = ['GRAFT_POSTHOG_KEY', 'DO_NOT_TRACK', ...CI_ENV_VARS];
let savedEnv: Record<string, string | undefined>;
let homes: string[] = [];

function flushReadyHome(): string {
  const home = tmpRepo('claim-flush');
  homes.push(home);
  mkdirSync(join(home, '.graft'), { recursive: true });
  writeFileSync(statePath(home), JSON.stringify({
    installId: 'test-install', enabled: true, flushedAt: 0,
    firstRunAt: '2026-01-01', noticeShownAt: '2026-01-01',
  }));
  writeFileSync(queuePath(home), JSON.stringify(EVENT) + '\n');
  return home;
}

function interceptSpawn() {
  // #876's startBackgroundWorker reports success from child.pid and attaches an error handler, so a stub
  // without them reads as a failed launch.
  const spawn = mock.method(childProcess, 'spawn', () => ({ pid: 123, once() {}, unref() {} }) as ChildProcess);
  syncBuiltinESMExports();
  return spawn;
}

beforeEach(() => {
  savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  for (const key of ENV_KEYS) delete process.env[key];
  process.env.GRAFT_POSTHOG_KEY = 'phc_test_key';
  homes = [];
});

afterEach(() => {
  mock.restoreAll();
  syncBuiltinESMExports();
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  for (const home of homes) rmSync(home, { recursive: true, force: true });
});

test('claimWindow: one winner, an immediate second caller loses, stale and corrupt claims are reclaimable (#833)', () => {
  const home = tmpRepo('claim-window');
  homes.push(home);
  mkdirSync(join(home, '.graft'), { recursive: true });
  const claim = join(home, '.graft', 'unit.claim');
  // an exact window start, so the probes below sit where they claim to sit
  const now = 1_700_000_400_000;
  assert.equal(claimWindow(claim, 10 * 60_000, now), true, 'the first caller wins');
  assert.equal(claimWindow(claim, 10 * 60_000, now), false, 'a fresh claim blocks the second caller');
  assert.equal(claimWindow(claim, 10 * 60_000, now + 10 * 60_000 - 1), false, 'a claim blocks every caller inside its own window');
  assert.equal(claimWindow(claim, 10 * 60_000, now + 10 * 60_000), true, 'the claim is dead the moment its window ends — a crashed winner cannot block past it');
  assert.equal(claimWindow(claim, 10 * 60_000, now + 10 * 60_000 + 1), false, 'the new window has its own winner, and it blocks its window');
  // A corrupt claim can only be written by hand (a claim is never observed
  // half-written — it is linked into place, whole); it blocks its own window
  // and no longer, like any other claim.
  writeFileSync(`${claim}.${Math.floor((now + 10 * 60_000 + 1) / (10 * 60_000)) * 10 * 60_000}`, 'garbage{');
  assert.equal(claimWindow(claim, 10 * 60_000, now + 2 * 10 * 60_000 + 1), true, 'the next window is a fresh claim, whatever the old file held');
  // No residue: only the CURRENT window's claim remains — the first window's
  // claim and the hand-written garbage are removed on the way past, no tmp files.
  const lastWindow = Math.floor((now + 2 * 10 * 60_000 + 1) / (10 * 60_000)) * 10 * 60_000;
  const left = readdirSync(join(home, '.graft')).filter((f) => f.startsWith('unit.claim'));
  assert.deepEqual(left, [basename(`${claim}.${lastWindow}`)], `only the current window's claim remains (${left.join(',')})`);
});

test('a fresh foreign claim suppresses the flush storm: 8 callers, 0 spawns; without it, exactly one (#833)', () => {
  const home = flushReadyHome();
  const spawn = interceptSpawn();
  const now = FLUSH_TTL_MS + 1;
  const claim = `${statePath(home)}.claim`;
  // a concurrent winner, same window: the claim's name carries the window
  writeFileSync(`${claim}.${Math.floor(now / UPKEEP_CLAIM_STALE_MS) * UPKEEP_CLAIM_STALE_MS}`, JSON.stringify({ claimedAt: now }));
  for (let i = 0; i < 8; i++) {
    assert.equal(maybeFlushInBackground(home, now), false, `concurrent caller ${i} must not spawn`);
  }
  assert.equal(spawn.mock.callCount(), 0, 'no storm behind a fresh claim');
  rmSync(`${claim}.${Math.floor(now / UPKEEP_CLAIM_STALE_MS) * UPKEEP_CLAIM_STALE_MS}`);
  assert.equal(maybeFlushInBackground(home, now), true, 'the first caller without a claim wins');
  assert.equal(maybeFlushInBackground(home, now + 1), false, 'the saved timestamp suppresses the next caller');
  assert.equal(spawn.mock.callCount(), 1, 'exactly one helper for the window');
});

test('the same claim guards the update-check storm (#833)', () => {
  const home = tmpRepo('upkeep-claim');
  homes.push(home);
  mkdirSync(join(home, '.graft'), { recursive: true });
  const spawn = interceptSpawn();
  const now = 1_700_000_000_000;
  const claim = `${updateCachePath(home)}.claim`;
  // a concurrent winner, same window: the claim's name carries the window
  writeFileSync(`${claim}.${Math.floor(now / UPKEEP_CLAIM_STALE_MS) * UPKEEP_CLAIM_STALE_MS}`, JSON.stringify({ claimedAt: now }));
  for (let i = 0; i < 8; i++) {
    assert.equal(maybeRefreshInBackground(home, now, {}), false, `update-check caller ${i} must not spawn`);
  }
  assert.equal(spawn.mock.callCount(), 0, 'no storm behind a fresh claim');
  rmSync(`${claim}.${Math.floor(now / UPKEEP_CLAIM_STALE_MS) * UPKEEP_CLAIM_STALE_MS}`);
  assert.equal(maybeRefreshInBackground(home, now, {}), true, 'one winner without a claim');
  assert.equal(spawn.mock.callCount(), 1, 'exactly one helper for the window');
});

// Review of PR #859: races are raced with real processes, not rehearsed
// sequentially. 12 processes claim the same window at once; every trial must
// end with exactly one winner. Half the trials start from the state every day
// after the first — a claim left over from an EARLIER window — which is the
// only path the old fixed-name claim's stale takeover ever ran, and where its
// read-then-write let all 12 racers win at once.
test('a storm of real processes on one window yields exactly one claim winner (#833 review)', async () => {
  const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
  const helper = join(tmpdir(), `claim-race-${process.pid}.mjs`);
  writeFileSync(helper, [
    "import { pathToFileURL } from 'node:url';",
    // a bare Windows path is not a module specifier; only file URLs are portable
    "const { claimWindow } = await import(pathToFileURL(process.argv[2]).href);",
    "const won = claimWindow(process.argv[3], Number(process.argv[4]), Number(process.argv[5]));",
    "process.stdout.write(won ? '1' : '0');",
  ].join('\n'));
  const state = join(repoRoot, 'src', 'util', 'state.ts');
  const staleMs = 60_000;
  for (let trial = 0; trial < 10; trial++) {
    const home = tmpRepo('claim-storm');
    homes.push(home);
    mkdirSync(join(home, '.graft'), { recursive: true });
    const claim = join(home, '.graft', 'storm.claim');
    const now = 1_700_000_000_000 + trial * staleMs * 7; // a fresh window each trial
    if (trial % 2 === 0) {
      // The everyday state: yesterday's claim still on disk, expired.
      const oldWindow = Math.floor((now - staleMs) / staleMs) * staleMs;
      writeFileSync(`${claim}.${oldWindow}`, JSON.stringify({ claimedAt: now - staleMs }));
    }
    const procs = Array.from({ length: 12 }, () =>
      spawn(process.execPath, ['--import', 'tsx', helper, state, claim, String(staleMs), String(now)], { cwd: repoRoot, stdio: ['ignore', 'pipe', 'ignore'] }));
    // Listeners attach in the spawn's own tick, before ANY await: a racer that
    // prints and exits during the digit await fires 'exit' before a later-attached
    // listener could ever see it (late 'exit' listeners on an exited child never
    // fire). exit, not close: a racer's stdout can be held open past its exit by
    // its tsx/esbuild helper.
    const digits = procs.map((p) => new Promise<string>((res) => {
      p.stdout.once("data", (c: unknown) => res(String(c)));
      p.once("exit", () => res("X")); // a crashed racer fails loudly, never hangs
    }));
    const exits = procs.map((p) => new Promise<void>((res) => {
      if (p.exitCode !== null || p.signalCode !== null) return res(); // already gone
      p.once("exit", () => res());
    }));
    const outs = await Promise.all(digits);
    await Promise.all(exits);
    assert.equal(outs.filter((o) => o.includes('1')).length, 1, `trial ${trial}: exactly one winner, got ${outs.join('')}`);
    const left = readdirSync(join(home, '.graft')).filter((f) => f.startsWith('storm.claim'));
    assert.deepEqual(left, [basename(`${claim}.${Math.floor(now / staleMs) * staleMs}`)], `trial ${trial}: only this window's claim remains (${left.join(',')})`);
  }
});
