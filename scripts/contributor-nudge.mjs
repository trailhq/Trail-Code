// Points a contributor at the project's Coffeehouse room after `npm install` in
// a clone. Runs from `prepare`, which npm runs only in a clone (and on publish),
// never for someone installing @trailhq/trail-code from the registry. Never
// fails the install, and never changes anything on the machine: joining stays
// the contributor's choice (`npm run join`).
import { realpathSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOM = 'https://coffeehouse.trailhq.com/open?repo=trailhq/Trail-Code';

/**
 * Whether this run is a contributor installing in their own clone.
 *
 * Not in CI; not on publish or pack (npm_command is then publish or pack); and
 * not when the repo is installed as a git dependency of another project, where
 * npm also runs `prepare` but INIT_CWD is that other project.
 */
export function shouldNudge(env, root) {
  if (env.CI) return false;
  if (env.npm_command !== 'install' && env.npm_command !== 'ci') return false;
  if (!env.INIT_CWD) return false;
  try {
    return realpathSync(env.INIT_CWD) === realpathSync(root);
  } catch {
    return false;
  }
}

export const NUDGE =
  '\n  Working on Trail-Code? Contributors coordinate in the Coffeehouse room:\n' +
  `  ask questions, say which issue you're taking, get review. ${ROOM}\n` +
  '  Join from this clone with `npm run join` (Claude Code also offers the plugin when you trust this folder).\n';

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    const root = dirname(dirname(fileURLToPath(import.meta.url)));
    if (shouldNudge(process.env, root)) console.log(NUDGE);
  } catch {
    /* never fail an install */
  }
}
