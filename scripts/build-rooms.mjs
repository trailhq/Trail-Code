/**
 * Bundles the rooms' MCP server (plugin/rooms/server/src) into
 * plugin/rooms/server/dist/, which isn't committed, and writes the licenses
 * of what it bundles beside it. The supervisor is what Claude Code runs; it
 * runs server.mjs, so a session can move to a newer one.
 */
import { build } from 'esbuild';
import { rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOTICES_FILE, bundledPackageDirs, packageNotice, renderNotices } from '../plugin/rooms/server/scripts/notices.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const server = join(root, 'plugin', 'rooms', 'server');
const out = join(server, 'dist');
rmSync(out, { recursive: true, force: true });

const how = { bundle: true, platform: 'node', format: 'esm', target: 'node18', tsconfigRaw: {}, absWorkingDir: root, logLevel: 'warning' };
const { metafile } = await build({
  ...how,
  entryPoints: [join(server, 'src', 'server.mjs')],
  outfile: join(out, 'server.mjs'),
  external: ['bufferutil', 'utf-8-validate'],
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  metafile: true,
});
await build({ ...how, entryPoints: [join(server, 'src', 'start-supervisor.mjs')], outfile: join(out, 'supervisor.mjs') });
writeFileSync(NOTICES_FILE, renderNotices(bundledPackageDirs(metafile, root).map(packageNotice)));
console.log('rooms server → plugin/rooms/server/dist/');
