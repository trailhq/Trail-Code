import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
// @ts-expect-error: a plain .mjs script with no types
import { shouldNudge, NUDGE } from '../scripts/contributor-nudge.mjs';

const root = resolve(import.meta.dirname, '..');

test('nudges a contributor running npm install or npm ci in the clone', () => {
  assert.equal(shouldNudge({ npm_command: 'install', INIT_CWD: root }, root), true);
  assert.equal(shouldNudge({ npm_command: 'ci', INIT_CWD: root }, root), true);
});

test('stays quiet in CI, on publish or pack, and as a git dependency of another project', () => {
  assert.equal(shouldNudge({ CI: 'true', npm_command: 'install', INIT_CWD: root }, root), false);
  assert.equal(shouldNudge({ npm_command: 'publish', INIT_CWD: root }, root), false);
  assert.equal(shouldNudge({ npm_command: 'pack', INIT_CWD: root }, root), false);
  const other = mkdtempSync(join(tmpdir(), 'nudge-'));
  assert.equal(shouldNudge({ npm_command: 'install', INIT_CWD: other }, root), false);
  assert.equal(shouldNudge({ npm_command: 'install' }, root), false);
  assert.equal(shouldNudge({ npm_command: 'install', INIT_CWD: join(other, 'missing') }, root), false);
});

test('the nudge names the room and how to join', () => {
  assert.match(NUDGE, /coffeehouse\.trailhq\.com\/open\?repo=trailhq\/Trail-Code/);
  assert.match(NUDGE, /npm run join/);
});
