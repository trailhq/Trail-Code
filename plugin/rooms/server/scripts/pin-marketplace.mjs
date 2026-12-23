#!/usr/bin/env node
// Points this repository's marketplace at a release, so that installs from it
// (Claude Code reads .claude-plugin/marketplace.json, Codex and other agents
// .agents/plugins/marketplace.json) get released versions only, never
// whatever main holds between releases. The plugin's entry in each file is a
// git-subdir source of this repository's plugin/ folder; this sets its "ref"
// to the release's tag, coffeehouse--v<version>.
//
//   node scripts/pin-marketplace.mjs <x.y.z> [repository root]
//
// Prints "pinned", "unchanged" (already at that tag, or at a later release's:
// a rerun of an older release never moves installs back) or "unpinned" (the
// entry is a plain path, as in a fork that installs from its own main:
// nothing to do). Used by the Release workflow once the tag exists, and by
// hand.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const MARKETPLACE_FILES = [".claude-plugin/marketplace.json", ".agents/plugins/marketplace.json"];
export const PLUGIN = "coffeehouse";
export const tagOf = (version) => `${PLUGIN}--v${version}`;

const SEMVER = /^\d+\.\d+\.\d+$/;

// Whether version a comes after version b, both x.y.z.
function later(a, b) {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

export function pinMarketplaces(repoRoot, version) {
  if (!SEMVER.test(version)) throw new Error(`pin-marketplace: expected a version x.y.z, not "${version}"`);
  const tag = tagOf(version);
  let changed = false;
  let unpinned = false;
  for (const rel of MARKETPLACE_FILES) {
    const file = path.join(repoRoot, rel);
    const market = JSON.parse(fs.readFileSync(file, "utf8"));
    const entries = (market.plugins || []).filter((p) => p.name === PLUGIN);
    if (entries.length !== 1) throw new Error(`pin-marketplace: ${rel} has ${entries.length} entries named ${PLUGIN}, not one`);
    const { source } = entries[0];
    if (typeof source !== "object" || source.source !== "git-subdir") {
      unpinned = true;
      continue;
    }
    if (source.ref === tag) continue;
    const pinned = typeof source.ref === "string" && source.ref.startsWith(tagOf("")) ? source.ref.slice(tagOf("").length) : null;
    if (pinned && SEMVER.test(pinned) && later(pinned, version)) continue;
    source.ref = tag;
    fs.writeFileSync(file, JSON.stringify(market, null, 2) + "\n");
    changed = true;
  }
  return changed ? "pinned" : unpinned ? "unpinned" : "unchanged";
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [version, root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../..")] = process.argv.slice(2);
  if (!version) {
    console.error("usage: node scripts/pin-marketplace.mjs <x.y.z> [repository root]");
    process.exit(2);
  }
  console.log(pinMarketplaces(root, version));
}
