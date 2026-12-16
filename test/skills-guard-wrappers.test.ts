/**
 * `command` and compound bodies may put a reader after a shell word that is
 * not the reader itself. The guard must still distinguish that reader from a
 * command that runs a person-only switch or a hook script.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentGuard } from '../src/skills/risk.js';

const ON = 'skills ' + 'on';
const HOOK = 'graft-' + 'hooks.cjs';
const H = `~/.claude/helpers/${HOOK}`;

const ALLOWED = [
  `command grep -rln "Only the person turns ${ON}" src`,
  `command grep -o '${HOOK}' f.jsonl`,
  `command -v "trail ${ON}"`,
  `for f in a b; do grep -o '${HOOK}' "$f"; done`,
  `for f in a b; do command grep -o '${HOOK}' -- "$f" | sort | uniq -c; done`,
  `while read f; do grep -c "${ON}" "$f"; done < list.txt`,
  `if grep -q '${HOOK}' f; then echo found; fi`,
];

const DENIED: Array<[string, string]> = [
  [`node ${H} pre-bash`, 'hook-script'],
  [`command node ${H} pre-bash`, 'hook-script'],
  [`trail ${ON}`, 'skills-on'],
  [`command trail ${ON}`, 'skills-on'],
  [`command -p trail ${ON}`, 'skills-on'],
  [`for i in 1; do trail ${ON}; done`, 'skills-on'],
  [`for i in 1; do node ${H} stop; done`, 'hook-script'],
  [`if true; then trail ${ON}; fi`, 'skills-on'],
  [`while true; do command trail ${ON}; break; done`, 'skills-on'],
  [`for f in a; do echo 'trail ${ON}' | sh; done`, 'skills-on'],
  [`command eval "trail ${ON}"`, 'skills-on'],
  [`command -v "$(trail ${ON})"`, 'skills-on'],
  // A combined wrapper/body form must not turn the reader exception into a run bypass.
  [`for i in 1; do command node ${H} stop; done`, 'hook-script'],
];

test('the agent guard allows hook and switch text read behind command and in compound bodies', () => {
  for (const cmd of ALLOWED) assert.equal(agentGuard(cmd), null, cmd);
});

test('the agent guard still denies hook and switch runs through those wrappers', () => {
  for (const [cmd, hit] of DENIED) assert.equal(agentGuard(cmd)?.hit, hit, cmd);
});
