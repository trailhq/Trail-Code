/** The hook script itself. */
import { readFileSync } from 'node:fs';
import { runHook } from './hook.js';

try {
  process.stdout.write(await runHook(process.argv[2], readFileSync(0, 'utf8')));
} catch (err) {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exitCode = 1;
}
