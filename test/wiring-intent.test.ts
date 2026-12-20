/**
 * The wiring refresh answers to the repo's committed intent, not to a
 * git-ignored stamp: a worktree or fresh clone of a `--no-global` repo must
 * not replay `global: true` and rewrite the person's `~/.claude/settings.json`
 * (#711). The PreToolUse budget must survive a loaded host, and a hand-raised
 * timeout must survive a refresh (#896, #366).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readStamp, reconcileWiring, type WiringOpts } from '../src/upkeep.js';
import { mergeGraftHooks } from '../src/claude/settings-merge.js';
import { runInit } from '../src/claude/init.js';
import { tmpRepo } from './helpers.js';

process.env.GRAFT_MCP_NPX = '1';

test('trail init writes the committed wiring intent (#711)', () => {
  const dir = tmpRepo('wiring-intent');
  const home = tmpRepo('wiring-intent-home');
  try {
    runInit(dir, { build: false, home, brand: 'trail', global: false });
    const intent = JSON.parse(readFileSync(join(dir, '.trail', 'wiring.json'), 'utf8'));
    assert.equal(intent.opts.global, false, 'the choice the person made, committed beside the hook');
    assert.equal(intent.opts.statusline, true);
    // A plain init (no flags) records the defaults, so the file always answers.
    const dir2 = tmpRepo('wiring-intent-plain');
    runInit(dir2, { build: false, home: tmpRepo('wiring-intent-plain-home'), brand: 'trail' });
    const plain = JSON.parse(readFileSync(join(dir2, '.trail', 'wiring.json'), 'utf8'));
    assert.equal(plain.opts.global, true);
  } finally {
    // tmpRepo dirs are left for the OS tmp cleaner, matching upkeep.test.ts.
    void dir; void home;
  }
});

test('a stampless checkout inherits the committed intent, not the defaults (#711)', () => {
  const repo = tmpRepo('wiring-intent-reconcile');
  // The worktree case: tracked wiring came along (the hook, the committed
  // intent), the git-ignored stamp did not.
  mkdirSync(join(repo, '.trail'), { recursive: true });
  writeFileSync(join(repo, '.trail', 'hook.cjs'), 'shim');
  writeFileSync(join(repo, '.trail', 'wiring.json'), JSON.stringify({ opts: { global: false, statusline: false } }));
  let got: WiringOpts | null = null;
  const r = reconcileWiring(repo, '9.9.9', {
    rewrite: (_repo, _hosts, opts) => { got = opts; },
  });
  assert.ok(r, 'a refresh runs: wiring on disk, no stamp');
  assert.equal(got?.global, false, 'the committed intent wins over the defaults');
  assert.equal(got?.statusline, false);
  assert.equal(r.global, false, 'and the refresh says it stayed inside the repo');
  // The stamp rewritten after the refresh records the inherited opts, so the
  // next clone of THIS worktree agrees too.
  const stamp = readStamp(repo);
  assert.equal(stamp?.opts?.global, false);
});

test('the PreToolUse budget survives a loaded host: 15 s, not 5 (#896)', () => {
  const { merged } = mergeGraftHooks({}, '/helpers');
  const pre = merged.hooks.PreToolUse;
  assert.ok(Array.isArray(pre) && pre.length >= 2, 'pre-edit and pre-bash are wired');
  for (const block of pre as { matcher: string; hooks: { timeout?: number }[] }[]) {
    assert.ok((block.hooks[0]?.timeout ?? 0) >= 15, `${block.matcher} budget is ${(block.hooks[0] as { timeout?: number })?.timeout}, must be at least 15`);
  }
});

test('a hand-raised timeout on a wiring hook survives the refresh (#366)', () => {
  const cmd = 'node "/repo/.claude/helpers/graft-hooks.cjs" pre-bash || exit 0';
  const prior = { hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: cmd, timeout: 45 }] }] } };
  const { merged } = mergeGraftHooks(prior, '/helpers');
  const bash = (merged.hooks.PreToolUse as { matcher: string; hooks: { timeout?: number }[] }[]).find((b) => b.matcher === 'Bash');
  assert.equal(bash?.hooks[0]?.timeout, 45, 'the raised value carries forward');

  const low = { hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: cmd, timeout: 2 }] }] } };
  const mergedLow = mergeGraftHooks(low, '/helpers');
  const bashLow = (mergedLow.merged.hooks.PreToolUse as { matcher: string; hooks: { timeout?: number }[] }[]).find((b) => b.matcher === 'Bash');
  assert.equal(bashLow?.hooks[0]?.timeout, 15, 'a hand-raised value below the floor loses to the floor');
});
