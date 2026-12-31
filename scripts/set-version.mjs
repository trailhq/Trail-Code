/**
 * Sets the version everywhere this repo writes it: package.json, the lockfile,
 * server.json (the MCP Registry's listing) and the changelog, whose
 * "## Unreleased" section takes the version as its name.
 *
 *   node scripts/set-version.mjs patch|minor|major|<x.y.z>
 *
 * Prints the new version and nothing else: the Release workflow reads it.
 *
 *   node scripts/set-version.mjs --notes <x.y.z>
 *
 * Prints that version's changelog section, for its GitHub Release.
 */
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

function parts(version) {
  const m = VERSION.exec(version);
  if (!m) throw new Error(`"${version}" is not a version like 1.2.3`);
  return m.slice(1).map(Number);
}

/** The version `bump` leads to from `current`. An exact one must be newer. */
export function nextVersion(current, bump) {
  const [major, minor, patch] = parts(current);
  if (bump === 'major') return `${major + 1}.0.0`;
  if (bump === 'minor') return `${major}.${minor + 1}.0`;
  if (bump === 'patch') return `${major}.${minor}.${patch + 1}`;
  if (!VERSION.test(bump)) throw new Error(`"${bump}" is not patch, minor, major or a version like 1.2.3`);
  const to = parts(bump);
  const from = [major, minor, patch];
  const at = to.findIndex((n, i) => n !== from[i]);
  if (at === -1 || to[at] < from[at]) throw new Error(`${bump} is not newer than ${current}`);
  return bump;
}

/** The changelog's section for `version`, without its heading; "" if it has none. */
export function changelogSection(changelog, version) {
  const lines = changelog.split(/\r?\n/);
  const start = lines.findIndex((l) => l.trim() === `## ${version}`);
  if (start === -1) return '';
  const length = lines.slice(start + 1).findIndex((l) => l.startsWith('## '));
  return lines.slice(start + 1, length === -1 ? undefined : start + 1 + length).join('\n').trim();
}

/** Writes `version` everywhere but the changelog. */
export function writeVersion(root, version) {
  const read = (file) => JSON.parse(readFileSync(join(root, file), 'utf8'));
  const pkg = read('package.json');
  const lock = read('package-lock.json');
  const server = read('server.json');
  pkg.version = version;
  lock.version = version;
  lock.packages[''].version = version;
  server.version = version;
  for (const p of server.packages) p.version = version;

  for (const [file, value] of [['package.json', pkg], ['package-lock.json', lock], ['server.json', server]]) {
    writeFileSync(join(root, file), `${JSON.stringify(value, null, 2)}\n`);
  }
}

export function setVersion(root, bump) {
  const read = (file) => readFileSync(join(root, file), 'utf8');
  const version = nextVersion(JSON.parse(read('package.json')).version, bump);
  writeVersion(root, version);
  const changelog = read('CHANGELOG.md');
  if (/^## Unreleased[ \t]*$/m.test(changelog)) {
    writeFileSync(join(root, 'CHANGELOG.md'), changelog.replace(/^## Unreleased[ \t]*$/m, `## ${version}`));
  } else {
    console.error(`⚠ CHANGELOG.md has no "## Unreleased" section, so ${version} has no entry there.`);
  }
  return version;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const [first, second] = process.argv.slice(2);
  try {
    if (first === '--notes') console.log(changelogSection(readFileSync(join(root, 'CHANGELOG.md'), 'utf8'), second));
    else console.log(setVersion(root, first ?? ''));
  } catch (error) {
    console.error(`✗ ${error.message}`);
    process.exit(1);
  }
}
