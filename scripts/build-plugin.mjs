/**
 * Bundles the plugin's share server and hook script from dist/ into
 * plugin/server/, which isn't committed: Claude Code runs them from a copy of
 * plugin/ that has no node_modules beside it.
 *
 * From dist/ and not src/, so a telemetry key stamped there is in the bundle
 * too: `prepare` runs this again after the stamp.
 */
import { build } from 'esbuild';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const out = join(root, 'plugin', 'server');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

await build({
  entryPoints: { share: join(root, 'dist', 'share', 'main.js'), hook: join(root, 'dist', 'share', 'hook-main.js') },
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  external: ['bufferutil', 'utf-8-validate'],
  banner: { js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" },
  outdir: out,
  outExtension: { '.js': '.mjs' },
  logLevel: 'warning',
});
// The version the server says it is (runningVersion reads the nearest package.json).
const { name, version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
writeFileSync(join(out, 'package.json'), `${JSON.stringify({ name, version, private: true, type: 'module' }, null, 2)}\n`);
console.log('share server → plugin/server/');
