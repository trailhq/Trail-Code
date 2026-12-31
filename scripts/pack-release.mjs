/**
 * Packs the two npm packages a release publishes, @trailhq/trail-code and
 * @nanonets/graft, and checks each file is fit to publish.
 *
 *   GRAFT_POSTHOG_KEY=… npm ci     # builds, and stamps the telemetry key
 *   node scripts/pack-release.mjs release-packs [--only trail]
 *
 * Writes trail-code.tgz and graft.tgz into the folder. Refuses a package that
 * has another version, carries no telemetry key (a later build wipes the
 * stamp, silently), or whose command doesn't start once installed. A test
 * version is packed with --only trail: graft has none. It has to say what it
 * holds (scripts/test-batch.mjs), and a release must not.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { values: options, positionals } = parseArgs({ allowPositionals: true, options: { only: { type: 'string' } } });
const out = resolve(positionals[0] ?? join(root, 'build', 'release'));
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

function fail(why) {
  console.error(`✗ ${why}`);
  process.exit(1);
}

function run(command, args, options = {}) {
  const r = spawnSync(command, args, { encoding: 'utf8', shell: process.platform === 'win32' && command === 'npm', ...options });
  if (r.status !== 0) fail(`${command} ${args.join(' ')}\n${r.stdout ?? ''}${r.stderr ?? r.error ?? ''}`);
  return r.stdout.trim();
}

mkdirSync(out, { recursive: true });
run(process.execPath, [join(root, 'scripts', 'pack-trail.mjs')]);

const packages = [
  { name: '@trailhq/trail-code', command: 'trail', from: join(root, 'build', 'trail'), file: 'trail-code.tgz' },
  { name: '@nanonets/graft', command: 'graft', from: root, file: 'graft.tgz' },
].filter((p) => !options.only || p.command === options.only);
if (!packages.length) fail(`--only ${options.only}: it is trail or graft`);
const isTest = /-test\.\d+$/.test(version);
for (const list of ['dist/test-batch.json', 'plugin/test-batch.json']) if (isTest !== existsSync(join(root, list))) fail(isTest ? `${version} doesn't say what it holds: run scripts/test-batch.mjs after the build` : `${list} is left from a test version: delete it`);

for (const { name, command, from, file } of packages) {
  // No lifecycle scripts: `prepare` would build again, over the stamped key.
  const [packed] = JSON.parse(run('npm', ['pack', '--ignore-scripts', '--json', '--pack-destination', out], { cwd: from }));
  if (packed.name !== name || packed.version !== version) fail(`packed ${packed.name}@${packed.version}, not ${name}@${version}`);
  const tarball = join(out, file);
  renameSync(join(out, packed.filename), tarball);

  // Installed as a person would, from the file itself, away from this repo.
  const at = mkdtempSync(join(tmpdir(), 'trail-release-'));
  try {
    const env = { ...process.env, HOME: at, USERPROFILE: at, TRAIL_HOME: join(at, '.trail'), DO_NOT_TRACK: '1' };
    delete env.GRAFT_POSTHOG_KEY;
    delete env.GRAFT_POSTHOG_HOST;
    run('npm', ['install', '--prefix', at, '--no-audit', '--no-fund', tarball], { cwd: at, env });
    const installed = join(at, 'node_modules', name);

    const key = pathToFileURL(join(installed, 'dist', 'telemetry', 'key.js')).href;
    // Only whether there is one: the key itself is never printed.
    const stamped = run(process.execPath, ['--input-type=module', '-e', `import { posthogKey } from ${JSON.stringify(key)}; console.log(posthogKey().length > 0)`], { env });
    if (stamped !== 'true') fail(`${name} carries no telemetry key: set GRAFT_POSTHOG_KEY, run npm ci, then this`);

    const said = run(process.execPath, [join(installed, 'dist', 'bin', `${command}.js`), '--version'], { cwd: at, env });
    if (!said.includes(version)) fail(`${command} --version says "${said}", not ${version}`);
  } finally {
    rmSync(at, { recursive: true, force: true });
  }
  console.log(`✓ ${name}@${version}  ${packed.entryCount} files, ${(packed.size / 1e6).toFixed(1)} MB  ${tarball}`);
}
