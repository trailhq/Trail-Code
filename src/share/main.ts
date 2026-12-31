/** What the plugin runs: the share server, on its own; or with `now`, one share made at once, asked for on stdin. */
import { readFileSync } from 'node:fs';
import { shareAtOnce, startShareServer } from './server.js';

if (process.argv[2] === 'now') {
  const answer = JSON.stringify(await shareAtOnce(readFileSync(0, 'utf8')));
  process.stdout.write(answer, () => process.exit());
} else startShareServer();
