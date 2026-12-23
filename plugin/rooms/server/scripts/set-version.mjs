#!/usr/bin/env node
// Sets the plugin's version everywhere it's written, so a release bumps them
// together: the server's package.json (the one the server reports and the
// Release workflow compares) and each agent's manifest.
//
//   node scripts/set-version.mjs patch|minor|major|<x.y.z> [plugin folder]
//
// Prints the new version. Used by the Release workflow
// (.github/workflows/release.yml) and by hand.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const VERSION_FILES = [
  "server/package.json",
  ".claude-plugin/plugin.json",
  ".codex-plugin/plugin.json",
  ".grok-plugin/plugin.json",
  // The npm package (npx @trailhq/coffeehouse) carries this server and
  // installs this plugin, so it is released with the same version.
  "../installer/package.json",
];

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

export function nextVersion(current, bump) {
  if (SEMVER.test(bump)) return bump;
  const m = SEMVER.exec(current);
  if (!m) throw new Error(`set-version: the current version "${current}" isn't x.y.z`);
  const [major, minor, patch] = m.slice(1).map(Number);
  if (bump === "patch") return `${major}.${minor}.${patch + 1}`;
  if (bump === "minor") return `${major}.${minor + 1}.0`;
  if (bump === "major") return `${major + 1}.0.0`;
  throw new Error(`set-version: expected patch, minor, major or x.y.z, not "${bump}"`);
}

// Replaces only the top-level "version" value, keeping each file's own
// formatting, so the diff is the one line.
function rewrite(file, version) {
  const text = fs.readFileSync(file, "utf8");
  const pattern = /^(  "version":\s*")[^"]*(")/m;
  if (!pattern.test(text)) throw new Error(`set-version: no top-level "version" in ${file}`);
  fs.writeFileSync(file, text.replace(pattern, `$1${version}$2`));
}

export function setVersion(pluginDir, bump) {
  const files = VERSION_FILES.map((f) => path.join(pluginDir, f));
  const current = JSON.parse(fs.readFileSync(files[0], "utf8")).version;
  for (const file of files.slice(1)) {
    const v = JSON.parse(fs.readFileSync(file, "utf8")).version;
    if (v !== current) throw new Error(`set-version: ${file} is at ${v}, not ${current}; fix it by hand first`);
  }
  const version = nextVersion(current, bump);
  for (const file of files) rewrite(file, version);
  return version;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [bump, dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..")] = process.argv.slice(2);
  if (!bump) {
    console.error("usage: node scripts/set-version.mjs patch|minor|major|<x.y.z> [plugin folder]");
    process.exit(2);
  }
  console.log(setVersion(dir, bump));
}
