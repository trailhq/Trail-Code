/**
 * `trail use test` and `trail use latest`: which Trail this computer runs. The
 * test version is what is merged into `staging`, published under npm's `test`
 * tag by the Release workflow (.github/workflows/release.yml).
 *
 * A switch covers the whole computer: the `trail` command, and the plugin that
 * Claude Code reads in the app and the terminal. The version says which one is
 * in use, so nothing else is written down that could disagree with it.
 *
 * This process finishes the switch itself, from the files npm just put in
 * place, and never asks the version it installed to: that one may be older
 * than `trail use`.
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { PACKAGE_FOR } from './brand.js';
import { bunInstallGlobal, channelOf, globalInstaller, globalRoot, npmInstallGlobal, npmTags, type Channel } from './cli-meta.js';
import { addPlugin, compareReleases, currentCopy, refreshCopy } from './claude/share-plugin.js';
import { formatTestBatch, readTestBatch } from './test-batch.js';
import { readJsonSafe } from './util/private-fs.js';

export { channelOf, type Channel };

const PKG = PACKAGE_FOR.trail;

/** The plugin of the trail installed in `root`, a global node_modules. Not this process's own: under npx that is another copy. */
export function installedPlugin(root: string | null): { dir: string; version: string } | null {
  if (!root) return null;
  const dir = join(root, PKG, 'plugin');
  const version = readJsonSafe<{ version?: string }>(join(root, PKG, 'package.json'))?.version;
  return version && existsSync(join(dir, 'server', 'share.mjs')) ? { dir, version } : null;
}

const PLAYGROUND = 'https://github.com/trailhq/trail-playground.git';

/**
 * The project for trying changes that need the staging relay: its rooms are
 * there, with made-up data in them. Cloned beside the person's other folders
 * the first time, and never touched after.
 */
export function ensurePlayground(env: NodeJS.ProcessEnv = process.env): { path: string; lines: string[] } {
  const path = join(env.HOME || env.USERPROFILE || homedir(), 'trail-playground');
  if (existsSync(path)) return { path, lines: [`  The test project: ${path}`] };
  // No questions, in the terminal or a window (an empty GIT_ASKPASS turns those off).
  const did = spawnSync('git', ['clone', '--quiet', PLAYGROUND, path], {
    env: { ...env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', GCM_INTERACTIVE: 'never' }, stdio: 'ignore', timeout: 60_000, windowsHide: true,
  });
  if (did.status === 0) return { path, lines: [`  The test project: ${path}`] };
  return { path, lines: ['  Couldn\'t get trail-playground, the project for testing relay changes. Everything else works.', '  It needs access to trailhq/trail-playground on GitHub. Once you have it:', `    git clone ${PLAYGROUND} "${path}"`] };
}

export interface Switched {
  ok: boolean;
  /** What is installed now. */
  version?: string;
  lines: string[];
}

/** Moves this computer to the newest version of `to`. Whatever stops it before one is installed leaves everything as it was. */
export function useChannel(to: Channel, { env = process.env, current }: { env?: NodeJS.ProcessEnv; current: string }): Switched {
  const by = globalInstaller(PKG, import.meta.url, env);
  const now = installedPlugin(by.root)?.version ?? current;
  const still = `You're still on ${now}.`;
  const stopped = (...lines: string[]): Switched => ({ ok: false, lines });

  const tags = npmTags(PKG, env);
  if (!tags) return stopped(`Couldn't reach npm. ${still}`);
  // One that a release has passed is no longer the newest there is.
  if (to === 'test' && (!tags.test || (tags.latest && compareReleases(tags.test, tags.latest) < 0))) {
    if (channelOf(now) === 'test' && tags.latest && compareReleases(tags.latest, now) > 0) return stopped(`${tags.latest} is released, and newer than the test version. To move to it: trail use latest`);
    return stopped(`There is no test version right now. ${still}`);
  }

  const spec = `${PKG}@${to}`;
  const did = by.command === 'bun' ? bunInstallGlobal(spec, env) : npmInstallGlobal([spec], [PKG], env);
  if (!did.ok) return stopped(...[did.stderr.trim()].filter(Boolean), `✗ ${did.fix ?? did.error ?? `${by.command} couldn't install it`}`, still);

  const again = `To try again: trail use ${to}`;
  const plugin = installedPlugin(by.root ?? globalRoot(env));
  if (!plugin) return stopped(`✗ ${by.command} installed ${spec}, but its plugin isn't in the global folder. ${again}`);
  let lines: string[] = [];
  let why = '';
  try {
    if (currentCopy(env)) refreshCopy(plugin, { env, same: true, back: true });
    // Someone whose first Trail this is gets the plugin; someone who took it out doesn't get it back.
    lines = addPlugin({ env, from: plugin }).lines;
  } catch (e) {
    why = ` (${(e as Error).message})`;
  }
  const copy = currentCopy(env);
  if (why || (copy && copy.version !== plugin.version)) return { ok: false, version: plugin.version, lines: [`✗ The trail command is on ${plugin.version}, but Claude Code's plugin is still ${copy?.version ?? 'missing'}${why}. ${again}`] };
  const batch = readTestBatch(dirname(plugin.dir));
  return { ok: true, version: plugin.version, lines: [batch ? formatTestBatch(batch) : `✓ You're on Trail ${plugin.version} (${to}).`, '', ...lines, ...(to === 'test' ? ensurePlayground(env).lines : []), '  Start a new Claude session to use it. Restart any that are open.'] };
}
