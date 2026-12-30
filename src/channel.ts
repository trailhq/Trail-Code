/**
 * `trail use test` and `trail use latest`: which Trail this computer runs. The
 * test version is what is merged into `staging`, published under npm's `test`
 * tag by the Release workflow (docs/releasing.md).
 *
 * A switch covers the whole computer: the `trail` command, and the plugin that
 * Claude Code reads in the app and the terminal. The version says which one is
 * in use, so nothing else is written down that could disagree with it.
 *
 * This process finishes the switch itself, from the files npm just put in
 * place, and never asks the version it installed to: that one may be older
 * than `trail use`.
 */
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { PACKAGE_FOR } from './brand.js';
import { channelOf, globalRoot, installedWithBun, npmInstallGlobal, npmTags, type Channel } from './cli-meta.js';
import { addPlugin, compareReleases, currentCopy, refreshCopy } from './claude/share-plugin.js';
import { formatTestBatch, readTestBatch } from './test-batch.js';
import { readJsonSafe } from './util/private-fs.js';

export { channelOf, type Channel };

const PKG = PACKAGE_FOR.trail;

/** The plugin of the trail npm has installed globally. Not this process's own: under npx that is another copy. */
export function installedPlugin(env: NodeJS.ProcessEnv = process.env): { dir: string; version: string } | null {
  const root = globalRoot(env);
  if (!root) return null;
  const dir = join(root, PKG, 'plugin');
  const version = readJsonSafe<{ version?: string }>(join(root, PKG, 'package.json'))?.version;
  return version && existsSync(join(dir, 'server', 'share.mjs')) ? { dir, version } : null;
}

export interface Switched {
  ok: boolean;
  /** What is installed now. */
  version?: string;
  lines: string[];
}

/** Moves this computer to the newest version of `to`. Whatever stops it before npm has installed one leaves everything as it was. */
export function useChannel(to: Channel, { env = process.env, current }: { env?: NodeJS.ProcessEnv; current: string }): Switched {
  const still = `You're still on ${current}.`;
  const stopped = (...lines: string[]): Switched => ({ ok: false, lines });

  if (installedWithBun(import.meta.url)) return stopped(`Trail is installed with bun here. To switch: bun add -g ${PKG}@${to}`, 'Then run: trail init');
  const tags = npmTags(PKG, env);
  if (!tags) return stopped(`Couldn't reach npm. ${still}`);
  // One that a release has passed holds nothing that isn't released.
  if (to === 'test' && (!tags.test || (tags.latest && compareReleases(tags.test, tags.latest) < 0))) return stopped(`There is no test version right now. ${still}`);

  const did = npmInstallGlobal([`${PKG}@${to}`], [PKG], env);
  if (!did.ok) return stopped(...[did.stderr.trim()].filter(Boolean), `✗ ${did.fix ?? did.error ?? "npm couldn't install it"}`, still);

  const plugin = installedPlugin(env);
  if (!plugin) return stopped(`✗ npm installed ${PKG}@${to}, but its plugin isn't in npm's global folder. To try again: trail use ${to}`);
  if (currentCopy(env)) refreshCopy(plugin, { env, same: true, back: true });
  // Someone whose first Trail this is gets the plugin; someone who took it out doesn't get it back.
  const { lines } = addPlugin({ env, from: plugin });
  const copy = currentCopy(env);
  if (copy && copy.version !== plugin.version) return { ok: false, version: plugin.version, lines: [`✗ The trail command is on ${plugin.version}, but Claude Code's plugin is still ${copy.version}. To try again: trail use ${to}`] };
  const batch = readTestBatch(dirname(plugin.dir));
  return { ok: true, version: plugin.version, lines: [batch ? formatTestBatch(batch) : `✓ You're on Trail ${plugin.version} (${to}).`, '', ...lines, '  Start a new Claude session to use it. Restart any that are open.'] };
}
