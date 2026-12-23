// The repository's marketplace serves releases only: its entry takes plugin/
// at a release's tag, which the Release workflow moves on each release with
// scripts/pin-marketplace.mjs. Tried with Claude Code 2.1.340 and Codex 0.174:
// both installed the tag's files, not main's, and moving the tag updated them.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { MARKETPLACE_FILES, pinMarketplaces, tagOf } from "../scripts/pin-marketplace.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const read = (root, rel) => fs.readFileSync(path.join(root, rel), "utf8");

// A copy of the repository's two marketplace files, with the entry's source
// replaced by `source` when given.
function scratch(source) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-pin-"));
  for (const rel of MARKETPLACE_FILES) {
    const market = JSON.parse(read(repoRoot, rel));
    if (source !== undefined) market.plugins[0].source = source;
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), JSON.stringify(market, null, 2) + "\n");
  }
  return root;
}
const refs = (root) => MARKETPLACE_FILES.map((rel) => JSON.parse(read(root, rel)).plugins[0].source.ref);

test("the repository's marketplace is pinned to a release, the same in both files", () => {
  const [claude, generic] = MARKETPLACE_FILES.map((rel) => read(repoRoot, rel));
  assert.equal(claude, generic, "change both marketplace files together");
  const { source } = JSON.parse(claude).plugins[0];
  assert.equal(source.source, "git-subdir");
  assert.equal(source.path, "plugin");
  assert.match(source.ref, /^coffeehouse--v\d+\.\d+\.\d+$/);
  assert.equal(pinMarketplaces(scratch(), source.ref.slice(tagOf("").length)), "unchanged", "the script reads the files as committed");
});

test("a release moves both entries to its tag, once", () => {
  const root = scratch({ source: "git-subdir", url: "https://example.com/acme/coffeehouse.git", path: "plugin", ref: tagOf("1.2.3") });
  assert.equal(pinMarketplaces(root, "1.2.4"), "pinned");
  assert.deepEqual(refs(root), [tagOf("1.2.4"), tagOf("1.2.4")]);
  assert.equal(read(root, MARKETPLACE_FILES[0]), read(root, MARKETPLACE_FILES[1]), "the files stay word for word the same");
  assert.equal(JSON.parse(read(root, MARKETPLACE_FILES[0])).plugins[0].source.url, "https://example.com/acme/coffeehouse.git", "only the ref changes");
  assert.equal(pinMarketplaces(root, "1.2.4"), "unchanged", "a rerun changes nothing");
});

test("a rerun of an older release never moves installs back", () => {
  const root = scratch({ source: "git-subdir", url: "https://example.com/acme/coffeehouse.git", path: "plugin", ref: tagOf("1.10.0") });
  assert.equal(pinMarketplaces(root, "1.9.9"), "unchanged");
  assert.deepEqual(refs(root), [tagOf("1.10.0"), tagOf("1.10.0")]);
});

test("a marketplace that installs from its own main is left alone", () => {
  const root = scratch("./plugin");
  assert.equal(pinMarketplaces(root, "1.2.4"), "unpinned");
  assert.equal(JSON.parse(read(root, MARKETPLACE_FILES[0])).plugins[0].source, "./plugin");
});

test("only a version x.y.z is pinned", () => {
  assert.throws(() => pinMarketplaces(scratch(), "main"), /x\.y\.z/);
});

test("the development marketplace serves the checkout's own plugin folder", () => {
  const dev = path.join(repoRoot, "dev-marketplace");
  assert.equal(fs.realpathSync(path.join(dev, "plugin")), fs.realpathSync(path.join(repoRoot, "plugin")));
  for (const rel of MARKETPLACE_FILES) {
    const market = JSON.parse(read(dev, rel));
    assert.notEqual(market.name, "coffeehouse", "a name of its own, so it doesn't replace the released marketplace");
    assert.deepEqual(market.plugins.map((p) => [p.name, p.source]), [["coffeehouse", "./plugin"]]);
  }
});
