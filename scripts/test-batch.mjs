/**
 * Writes what a test version holds into the build, dist/test-batch.json, and
 * into the plugin for its pane to say, plugin/test-batch.json: the
 * pull requests merged into `staging` and not yet on main, and which of them
 * change what the relay runs. Prints it as people on the version will read it.
 *
 *   npm run build
 *   GH_TOKEN=… GITHUB_REPOSITORY=trailhq/Trail-Code node scripts/test-batch.mjs <base> <head> <version>
 */
import { spawnSync } from 'node:child_process';
import { realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DEPLOYED } from './relay-changed.mjs';

/** Whether any of these files is part of what the relay runs. */
export const changesRelay = (files) => files.some((f) => DEPLOYED.some((d) => f === d || f.startsWith(`${d}/`)));

/** `pullsOf(sha)`: the pull requests GitHub lists for a commit. `filesOf(number)`: the files one changes. */
export function batchOf({ version, commits, pullsOf, filesOf }) {
  const prs = new Map();
  for (const sha of commits) {
    // The pull request that takes staging to main holds these commits too: only those merged into staging count.
    for (const p of pullsOf(sha)) if (p.base.ref === 'staging' && p.merged_at && !prs.has(p.number)) prs.set(p.number, { number: p.number, title: p.title, relay: changesRelay(filesOf(p.number)) });
  }
  return { version, prs: [...prs.values()].sort((a, b) => a.number - b.number) };
}

function run(command, args) {
  const r = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`${command} ${args.join(' ')}\n${r.stderr ?? r.error ?? ''}`);
  return r.stdout;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const [base, head, version] = process.argv.slice(2);
  const repo = process.env.GITHUB_REPOSITORY;
  if (!base || !head || !version || !repo) {
    console.error('Usage: GITHUB_REPOSITORY=owner/name node scripts/test-batch.mjs <base> <head> <version>');
    process.exit(1);
  }
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const pages = (path) => JSON.parse(run('gh', ['api', '--paginate', '--slurp', `repos/${repo}/${path}`])).flat();
  const batch = batchOf({
    version,
    commits: run('git', ['rev-list', '--first-parent', `${base}..${head}`]).split('\n').filter(Boolean),
    pullsOf: (sha) => pages(`commits/${sha}/pulls?per_page=100`),
    filesOf: (number) => pages(`pulls/${number}/files?per_page=100`).map((f) => f.filename),
  });
  for (const dir of ['dist', 'plugin']) writeFileSync(join(root, dir, 'test-batch.json'), `${JSON.stringify(batch, null, 2)}\n`);
  const { formatTestBatch, readTestBatch } = await import(pathToFileURL(join(root, 'dist', 'test-batch.js')).href);
  const read = readTestBatch(root);
  if (!read) throw new Error(`the list isn't one this version can read: package.json has to say ${version}`);
  console.log(formatTestBatch(read));
}
