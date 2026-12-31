/**
 * The version of the next test release, set in package.json, the lockfile and
 * server.json: the next patch with how many there were before, 0.35.1-test.3.
 * So whatever is released next is newer than it, and people on a test version
 * are told to go back to that. The changelog is left alone.
 *
 *   node scripts/test-version.mjs            sets and prints it
 *   node scripts/test-version.mjs --current  prints the tag of the newest test
 *                                            release that no release has passed,
 *                                            or nothing
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { nextVersion, writeVersion } from './set-version.mjs';

/** `published`: every version npm has. */
export function nextTestVersion(current, published) {
  const start = `${nextVersion(current, 'patch')}-test.`;
  const last = published.filter((v) => v.startsWith(start)).map((v) => Number(v.slice(start.length)));
  return `${start}${Math.max(0, ...last) + 1}`;
}

export const setTestVersion = (root, version) => writeVersion(root, version);

function run(command, args) {
  const r = spawnSync(command, args, { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`${command} ${args.join(' ')}\n${r.stderr ?? r.error ?? ''}`);
  return r.stdout.trim();
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  if (process.argv[2] === '--current') {
    console.log(run('git', ['tag', '--list', `test/${nextVersion(version, 'patch')}-test.*`, '--sort=-v:refname']).split('\n')[0]);
  } else {
    const next = nextTestVersion(version, [JSON.parse(run('npm', ['view', '@trailhq/trail-code', 'versions', '--json']))].flat());
    setTestVersion(root, next);
    console.log(next);
  }
}
