/**
 * The wiring refresh must never eat the person's settings (#499) and must
 * never take a teammate's hook with it when it strips its own (#870).
 *
 * The race is cross-process by nature (the session-start hook, the MCP boot
 * and upkeep are separate processes), so the race test spawns real children
 * running `runInit` against one fixture, the way this issue's reporter did.
 * The children write into an isolated `home`, never the real ~/.claude.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.GRAFT_MCP_NPX = '1';
import { runInit } from '../src/claude/init.js';
import { tmpRepo } from './helpers.js';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const INIT_TS = join(repoRoot, 'src', 'claude', 'init.ts');

const PERSON = {
  outputStyle: 'Explanatory',
  permissions: { deny: ['Bash(rm -rf*)'], allow: ['Bash(git status*)'] },
  hooks: {
    SessionStart: [
      {
        hooks: [
          { type: 'command', command: 'node "${CLAUDE_PROJECT_DIR:-.}/.trail/hook.cjs" session-start || exit 0', timeout: 10 },
          { type: 'command', command: 'bash "${CLAUDE_PROJECT_DIR:-.}/tools/setup.sh"', timeout: 300 },
        ],
      },
    ],
  },
};

function fixture(dir: string, content: string): string {
  mkdirSync(join(dir, '.claude'), { recursive: true });
  const p = join(dir, '.claude', 'settings.json');
  writeFileSync(p, content);
  return p;
}

const childScript = `const { runInit } = await import(process.env.CHILD_INIT_PATH);
runInit(process.argv[2], { build: false, home: process.argv[3] });`;

function spawnThree(dir: string, home: string, childPath: string): Promise<unknown[]> {
  const kids = [1, 2, 3].map(() =>
    spawn(process.execPath, ['--import', 'tsx', childPath, dir, home], {
      cwd: repoRoot,
      env: { ...process.env, CHILD_INIT_PATH: INIT_TS },
      stdio: 'ignore',
    }),
  );
  return Promise.all(kids.map((c) => new Promise((res) => c.on('exit', res))));
}

test('an empty settings file is a new one and gets wired; markers are the person\'s (#499)', () => {
  const dir = tmpRepo('wiring-empty');
  const home = mkdtempSync(join(tmpdir(), 'graft-wiring-home-'));
  try {
    // The repo's own contract (claude-pre-bash-wiring): an empty file is a new
    // one. It holds nothing of the person's, so wiring it loses nothing.
    const p = fixture(dir, '');
    runInit(dir, { build: false, home });
    const wired = JSON.parse(readFileSync(p, 'utf8'));
    assert.ok(Array.isArray(wired.hooks?.SessionStart) && wired.hooks.SessionStart.length, 'an empty file gets wired');
    // A file we can't parse stays the person's, word for word.
    const before = '{<<<<<<< HEAD\n"permissions": {"deny": ["Bash(rm -rf*)"]}\n=======\n{}\n>>>>>>> branch\n';
    writeFileSync(p, before);
    const r = runInit(dir, { build: false, home });
    assert.equal(readFileSync(p, 'utf8'), before, 'merge markers: bytes untouched');
    assert.ok(r.warnings.some((w) => w.includes('.claude/settings.json')), `warns: ${r.warnings.join(' | ')}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

test('a settings file with merge markers is never overwritten (#499)', () => {
  const dir = tmpRepo('wiring-markers');
  const home = mkdtempSync(join(tmpdir(), 'graft-wiring-home-'));
  try {
    const before = '{<<<<<<< HEAD\n"permissions": {"deny": ["Bash(rm -rf*)"]}\n=======\n{}\n>>>>>>> branch\n';
    const p = fixture(dir, before);
    runInit(dir, { build: false, home });
    assert.equal(readFileSync(p, 'utf8'), before, 'merge markers: bytes untouched');
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

test('three concurrent runInit children never lose the person\'s deny rules (#499)', async () => {
  const dir = tmpRepo('wiring-race');
  const home = mkdtempSync(join(tmpdir(), 'graft-wiring-home-'));
  const childPath = join(home, 'child.mjs');
  writeFileSync(childPath, childScript);
  try {
    // Ten rounds here; the same loop was calibrated at 100 rounds against the
    // bare writeFileSync (see the pull request for the pre-fix catch rate).
    for (let round = 0; round < 10; round++) {
      const p = fixture(dir, JSON.stringify(PERSON, null, 2));
      await spawnThree(dir, home, childPath);
      const after = JSON.parse(readFileSync(p, 'utf8'));
      assert.deepEqual(after.permissions?.deny, ['Bash(rm -rf*)'], `round ${round}: deny survived`);
      assert.deepEqual(after.permissions?.allow, ['Bash(git status*)'], `round ${round}: allow survived`);
      assert.equal(after.outputStyle, 'Explanatory', `round ${round}: outputStyle survived`);
      const block = after.hooks?.SessionStart?.[0];
      const commands = (block?.hooks ?? []).map((h: { command?: string }) => h.command ?? '');
      assert.ok(commands.some((c: string) => c.includes('setup.sh')), `round ${round}: the teammate's hook survived`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});
