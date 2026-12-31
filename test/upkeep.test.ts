import { test } from 'node:test';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import {
  DEFAULT_WIRING_OPTS,
  UPDATE_TTL_MS,
  compareVersions,
  formatUpdateNudge,
  formatWiringRefresh,
  isNewer,
  maybeRefreshInBackground,
  needsRefresh,
  readStamp,
  reconcileWiring,
  runningVersion,
  stampPath,
  updateCachePath,
  wiredHostIds,
  wiringOpts,
  writeStamp,
  type WiringOpts,
} from '../src/upkeep.js';
import { runUpkeep } from '../src/upkeep-run.js';
import { tmpRepo } from './helpers.js';

test('compareVersions orders releases numerically, not lexically', () => {
  assert.equal(compareVersions('0.9.1', '0.10.0'), -1); // the lexical trap
  assert.equal(compareVersions('0.10.0', '0.9.1'), 1);
  assert.equal(compareVersions('1.2.3', '1.2.3'), 0);
  assert.equal(compareVersions('2.0.0', '1.99.99'), 1);
  // Release part only: a prerelease of the same release compares equal, so it
  // never produces a nudge in either direction.
  assert.equal(compareVersions('1.0.0-beta.2', '1.0.0'), 0);
  // Missing segments are zeros, and garbage degrades to 0 rather than NaN.
  assert.equal(compareVersions('1.2', '1.2.0'), 0);
  assert.equal(compareVersions('x.y.z', '0.0.0'), 0);
});

test('isNewer only fires on a strictly greater candidate', () => {
  assert.equal(isNewer('0.10.0', '0.9.1'), true);
  assert.equal(isNewer('0.9.1', '0.9.1'), false);
  assert.equal(isNewer('0.9.0', '0.9.1'), false);
  assert.equal(isNewer(null, '0.9.1'), false); // failed fetch
  assert.equal(isNewer(undefined, '0.9.1'), false); // no cache yet
});

test('formatUpdateNudge stays silent unless there is something to say', () => {
  assert.equal(formatUpdateNudge('0.9.1', '0.9.1'), null);
  assert.equal(formatUpdateNudge('0.9.1', null), null);
  const line = formatUpdateNudge('0.9.1', '0.11.0');
  assert.ok(line);
  assert.match(line, /0\.9\.1 → 0\.11\.0/);
  assert.match(line, /run `graft upgrade`/);
  assert.equal(line.split('\n').length, 1, 'one line — this rides in an agent context window');
});

test('on a test version the nudge follows test versions, until a release passes them', () => {
  const on = '0.35.1-test.2';
  assert.match(formatUpdateNudge(on, '0.35.0', '0.35.1-test.3') ?? '', /0\.35\.1-test\.2 → 0\.35\.1-test\.3 available: run `trail use test`/);
  assert.equal(formatUpdateNudge(on, '0.35.0', on), null);
  assert.match(formatUpdateNudge(on, '0.35.1', on) ?? '', /0\.35\.1-test\.2 → 0\.35\.1 available: run `trail use latest`/);
  assert.match(formatUpdateNudge(on, '0.35.1', '0.35.2-test.1') ?? '', /run `trail use test`/, 'a test version newer than the release');
  assert.equal(formatUpdateNudge(on, null, null), null);
});

test('what is cached on a test version reads right on a release, whichever version reads it', () => {
  // 0.35.0 and older know only `latest`, and must not be told to upgrade to a test version.
  const now = 1_700_000_000_000;
  const forTest = { latest: '0.35.0', test: '0.35.1-test.3', checkedAt: now };
  assert.equal(needsRefresh(forTest, now, '0.35.0'), false);
  assert.equal(formatUpdateNudge('0.35.0', forTest.latest, forTest.test), null);
  assert.equal(needsRefresh(forTest, now, '0.35.1-test.2'), false);
  assert.equal(needsRefresh({ latest: '0.35.0', checkedAt: now }, now, '0.35.1-test.2'), true, 'read before the switch to test');
});

test('needsRefresh treats a missing or malformed cache as stale', () => {
  const now = 1_700_000_000_000;
  assert.equal(needsRefresh(null, now, '0.35.0'), true);
  assert.equal(needsRefresh({ latest: '1.0.0', checkedAt: undefined as unknown as number }, now, '0.35.0'), true);
  assert.equal(needsRefresh({ latest: '1.0.0', checkedAt: now }, now, '0.35.0'), false);
  assert.equal(needsRefresh({ latest: '1.0.0', checkedAt: now - UPDATE_TTL_MS + 1 }, now, '0.35.0'), false);
  assert.equal(needsRefresh({ latest: '1.0.0', checkedAt: now - UPDATE_TTL_MS }, now, '0.35.0'), true);
});

test('the update cache is machine-global, not per-repo', () => {
  // One dev with twelve repos should cost the registry one request a day.
  assert.equal(updateCachePath('/home/dev'), join('/home/dev', '.graft', 'update-check.json'));
});

test('DO_NOT_TRACK disables the automatic update check', () => {
  const home = tmpRepo('upkeep-do-not-track');
  const now = 1_700_000_000_000;

  assert.equal(maybeRefreshInBackground(home, now, { DO_NOT_TRACK: '1' }), false);
  assert.equal(existsSync(updateCachePath(home)), false, 'a disabled check leaves no attempt stamp');
});

test('an attempt stamp that cannot be saved starts no update check', () => {
  const home = tmpRepo('upkeep-unwritable');
  mkdirSync(updateCachePath(home), { recursive: true });

  assert.equal(maybeRefreshInBackground(home, 1_700_000_000_000, {}), false);
});

test('a detached registry spawn error does not crash the foreground command', async (t) => {
  const home = tmpRepo('upkeep-spawn-error');
  const realSpawn = childProcess.spawn;
  let closed = Promise.resolve();
  const spawn = t.mock.method(childProcess, 'spawn', () => {
    const child = realSpawn(process.execPath, [], { cwd: join(home, 'missing'), stdio: 'ignore' });
    closed = new Promise<void>((resolve) => child.once('close', () => resolve()));
    return child;
  });
  syncBuiltinESMExports();
  t.after(() => {
    spawn.mock.restore();
    syncBuiltinESMExports();
    rmSync(home, { recursive: true, force: true });
  });

  const now = 1_700_000_000_000;
  const started = maybeRefreshInBackground(home, now, {});
  await closed;
  assert.equal(started, false);
  assert.equal(maybeRefreshInBackground(home, now + 1, {}), false);
  assert.equal(spawn.mock.callCount(), 1);
  assert.equal(JSON.parse(readFileSync(updateCachePath(home), 'utf8')).checkedAt, now);
});

test('runningVersion resolves this package, not the caller depth', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
  assert.equal(runningVersion(), pkg.version);
});

test('the stamp round-trips under graft/.cache/', () => {
  const repo = tmpRepo('upkeep-stamp');
  assert.equal(readStamp(repo), null);
  writeStamp(repo, '1.2.3', ['cursor', 'claude'], {}, '2026-01-01T00:00:00.000Z');
  assert.equal(stampPath(repo), join(repo, 'graft', '.cache', 'wiring-stamp.json'));
  assert.deepEqual(readStamp(repo), {
    version: '1.2.3',
    hosts: ['claude', 'cursor'], // sorted, so two inits in different picker order match
    opts: { global: true, mcp: true, hooks: true, statusline: true },
    at: '2026-01-01T00:00:00.000Z',
  });
});

test('wiringOpts defaults an older stamp to what plain `graft init` does', () => {
  assert.deepEqual(wiringOpts(null), { ...DEFAULT_WIRING_OPTS, global: false });
  // A stamp written before flags were recorded: assume the full wiring.
  assert.deepEqual(wiringOpts({ version: '1.0.0', hosts: ['claude'], at: 'x' }), DEFAULT_WIRING_OPTS);
  // A partial record still fills the gaps.
  assert.deepEqual(
    wiringOpts({ version: '1.0.0', hosts: ['claude'], at: 'x', opts: { global: false } }),
    { global: false, mcp: true, hooks: true, statusline: true },
  );
});

test('a refresh replays the flags init was given, including --no-global', () => {
  const repo = tmpRepo('upkeep-replay');
  writeStamp(repo, '1.0.0', ['agents'], { global: false, hooks: false });
  let seen: WiringOpts | null = null;
  const r = reconcileWiring(repo, '2.0.0', {
    wired: () => ['agents'],
    rewrite: (_repo, _hosts, opts) => { seen = opts; },
  });
  // The user said "keep out of ~/.codex" — a later session must not overrule that.
  assert.deepEqual(seen, { global: false, mcp: true, hooks: false, statusline: true });
  assert.equal(r?.global, false);
  assert.deepEqual(readStamp(repo)?.opts, { global: false, mcp: true, hooks: false, statusline: true }, 'and it stays recorded');
});

test('a refresh replays --no-statusline so a later session cannot re-install the bar', () => {
  const repo = tmpRepo('upkeep-statusline');
  writeStamp(repo, '1.0.0', ['claude'], { statusline: false });
  let seen: WiringOpts | null = null;
  reconcileWiring(repo, '2.0.0', {
    wired: () => ['claude'],
    rewrite: (_repo, _hosts, opts) => { seen = opts; },
  });
  assert.deepEqual(seen, { global: true, mcp: true, hooks: true, statusline: false });
  assert.deepEqual(readStamp(repo)?.opts, { global: true, mcp: true, hooks: true, statusline: false });
});

test('by default a refresh DOES reach ~/.codex — nothing else ever would', () => {
  // No skill, rule file, or MCP instruction tells an agent to run `graft init`,
  // so skipping the out-of-repo writes means a Codex user never gets them.
  const repo = tmpRepo('upkeep-global');
  writeStamp(repo, '1.0.0', ['agents']);
  let seen: WiringOpts | null = null;
  const r = reconcileWiring(repo, '2.0.0', {
    wired: () => ['agents'],
    rewrite: (_repo, _hosts, opts) => { seen = opts; },
  });
  assert.deepEqual(seen, DEFAULT_WIRING_OPTS);
  assert.equal(r?.global, true);
});

test('a stampless checkout with shared agent instructions does not gain an OpenCode config', () => {
  const repo = tmpRepo('upkeep-opencode');
  const home = tmpRepo('upkeep-opencode-home');
  mkdirSync(join(home, '.config', 'opencode'), { recursive: true });
  writeFileSync(join(repo, 'AGENTS.md'), '<!-- graft:start -->\nShared repo instructions\n<!-- graft:end -->\n');
  assert.equal(readStamp(repo), null);
  const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, GRAFT_MCP_NPX: process.env.GRAFT_MCP_NPX };
  Object.assign(process.env, { HOME: home, USERPROFILE: home, GRAFT_MCP_NPX: '1' });
  try {
    runUpkeep(repo, '2.0.0', { background: false, home });
    assert.equal(readStamp(repo)?.version, '2.0.0', 'the checkout was actually refreshed');
    assert.equal(existsSync(join(repo, 'opencode.json')), false);
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});

test('wiredHostIds reads what init actually wrote, not what the machine has', () => {
  const repo = tmpRepo('upkeep-wired');
  assert.deepEqual(wiredHostIds(repo), [], 'unwired repo');

  mkdirSync(join(repo, '.claude', 'helpers'), { recursive: true });
  writeFileSync(join(repo, '.claude', 'helpers', 'graft-hooks.cjs'), '// shim');
  mkdirSync(join(repo, '.cursor', 'rules'), { recursive: true });
  writeFileSync(join(repo, '.cursor', 'rules', 'graft.mdc'), 'rule');
  // A shared file graft does NOT own: present, but no fenced graft section.
  writeFileSync(join(repo, 'AGENTS.md'), '# my own notes\n');

  const ids = wiredHostIds(repo);
  assert.ok(ids.includes('claude'));
  assert.ok(ids.includes('cursor'));
  assert.ok(!ids.includes('agents'), "a user's own AGENTS.md is not graft wiring");

  writeFileSync(join(repo, 'AGENTS.md'), '# my own notes\n\n<!-- graft:start -->\nx\n<!-- graft:end -->\n');
  assert.ok(wiredHostIds(repo).includes('agents'), 'the fenced section makes it ours');
});

test('reconcileWiring rewrites once on a version mismatch, then no-ops', () => {
  const repo = tmpRepo('upkeep-reconcile');
  const calls: string[][] = [];
  const rewrite = (_r: string, hosts: string[]) => { calls.push(hosts); };
  const wired = () => ['claude', 'cursor'];

  // No stamp (fresh clone, or wired by a pre-stamp graft) → refresh.
  const first = reconcileWiring(repo, '2.0.0', { wired, rewrite });
  assert.deepEqual(first, { from: 'unwired', to: '2.0.0', hosts: ['claude', 'cursor'], global: false });
  assert.deepEqual(calls, [['claude', 'cursor']]);

  // Stamp now matches the running binary → nothing happens on every later session.
  assert.equal(reconcileWiring(repo, '2.0.0', { wired, rewrite }), null);
  assert.equal(calls.length, 1, 'idempotent: no rewrite per session');

  // A newer binary → one more refresh, reported with the version it came from.
  const upgraded = reconcileWiring(repo, '2.1.0', { wired, rewrite });
  assert.deepEqual(upgraded, { from: '2.0.0', to: '2.1.0', hosts: ['claude', 'cursor'], global: false });
  assert.equal(calls.length, 2);
  assert.equal(readStamp(repo)?.version, '2.1.0');
});

test('reconcileWiring restores a host whose file went missing', () => {
  // The whole point of a refresh is putting the wiring back. Detecting hosts from
  // disk alone would drop the one host whose file is gone — the one that needs it.
  const repo = tmpRepo('upkeep-restore');
  writeStamp(repo, '1.0.0', ['claude', 'cursor']);
  const calls: string[][] = [];
  const r = reconcileWiring(repo, '2.0.0', {
    wired: () => ['claude'], // cursor's graft.mdc is no longer on disk
    rewrite: (_repo, hosts) => { calls.push(hosts); },
  });
  assert.deepEqual(r?.hosts, ['claude', 'cursor']);
  assert.deepEqual(calls, [['claude', 'cursor']]);
  assert.deepEqual(readStamp(repo)?.hosts, ['claude', 'cursor'], 'intent survives the refresh');
});

test('reconcileWiring adopts a host added since the stamp was written', () => {
  const repo = tmpRepo('upkeep-adopt');
  writeStamp(repo, '1.0.0', ['claude']);
  const r = reconcileWiring(repo, '2.0.0', { wired: () => ['claude', 'windsurf'], rewrite: () => {} });
  assert.deepEqual(r?.hosts, ['claude', 'windsurf']);
});

test('reconcileWiring leaves a repo that graft never wired alone', () => {
  const repo = tmpRepo('upkeep-unwired');
  let rewrote = false;
  const r = reconcileWiring(repo, '2.0.0', { wired: () => [], rewrite: () => { rewrote = true; } });
  assert.equal(r, null);
  assert.equal(rewrote, false);
  assert.equal(existsSync(stampPath(repo)), false, 'no stamp written for a repo we do not manage');
});

test('reconcileWiring never throws out into a hook', () => {
  const repo = tmpRepo('upkeep-throws');
  const r = reconcileWiring(repo, '2.0.0', {
    wired: () => ['claude'],
    rewrite: () => { throw new Error('disk full'); },
  });
  assert.equal(r, null, 'a failed refresh is silent, not a broken session');
});

test('formatWiringRefresh names the versions and the hosts touched', () => {
  assert.equal(formatWiringRefresh(null), null);
  const line = formatWiringRefresh({ from: '0.7.0', to: '0.11.0', hosts: ['claude', 'cursor'], global: true });
  assert.ok(line);
  assert.match(line, /0\.7\.0/);
  assert.match(line, /0\.11\.0/);
  assert.match(line, /claude, cursor/);
  // Repo-local hosts only: nothing outside the repo moved, so don't claim it did.
  assert.doesNotMatch(line, /~\/\.codex/);
});

test('formatWiringRefresh discloses machine-wide writes', () => {
  const global = formatWiringRefresh({ from: '0.7.0', to: '0.11.0', hosts: ['agents'], global: true });
  assert.ok(global);
  assert.match(global, /~\/\.codex/, 'a session changing shared config must say so');

  const local = formatWiringRefresh({ from: '0.7.0', to: '0.11.0', hosts: ['agents'], global: false });
  assert.ok(local);
  assert.doesNotMatch(local, /~\/\.codex/);
});

/*
 * Issue #829: user-scope agent wiring (~/.claude/helpers/*.cjs, ~/.claude/
 * skills, the graft MCP entry in ~/.claude.json) made the home folder look
 * like a wired repository, so a version-change upkeep ran a full wiring
 * refresh against ~ — deleting user-scope helpers and skills and disabling
 * the graft MCP server with nothing registered in its place. The home folder
 * is not a repository; reconcileWiring must refuse it no matter what its disk
 * looks like, while a real repo under the same home keeps refreshing.
 */
test("reconcileWiring refuses the home folder: user-scope wiring is not a repo (#829)", () => {
  const home = tmpRepo("upkeep-home-folder");
  mkdirSync(join(home, ".claude", "helpers"), { recursive: true });
  const helper = join(home, ".claude", "helpers", "graft-hooks.cjs");
  writeFileSync(helper, "module.exports = {}; // user-scope wiring, not a repo's");

  let rewrote = 0;
  const refreshed = reconcileWiring(home, "9.9.9", { rewrite: () => { rewrote++; }, home });
  assert.equal(refreshed, null, "home is not a repository — nothing to reconcile");
  assert.equal(rewrote, 0, "no wiring rewrite ran against the home folder");
  assert.ok(existsSync(helper), "the user-scope helper survives upkeep");
});

test("a home stamped by an older version stays refused on upgrade (#829)", () => {
  const home = tmpRepo("upkeep-home-stamped");
  mkdirSync(join(home, ".trail"), { recursive: true });
  writeStamp(home, "0.28.0", ["claude"], { global: false, hooks: true });
  let rewrote = 0;
  const refreshed = reconcileWiring(home, "0.29.0", { rewrite: () => { rewrote++; }, home });
  assert.equal(refreshed, null, "an init-wired home must not refresh either — the guard is positional, not stamp-based");
  assert.equal(rewrote, 0);
});

test("a real repository under the same home still refreshes (#829)", () => {
  const home = tmpRepo("upkeep-home-parent");
  const repo = join(home, "code", "assign");
  mkdirSync(join(repo, ".trail"), { recursive: true });
  writeFileSync(join(repo, ".trail", "hook.cjs"), "");
  let rewrote = 0;
  const refreshed = reconcileWiring(repo, "9.9.9", { rewrite: () => { rewrote++; }, home });
  assert.ok(refreshed, "the guard is positional: only ~ itself is refused");
  assert.equal(rewrote, 1, "and the refresh really ran");
});
