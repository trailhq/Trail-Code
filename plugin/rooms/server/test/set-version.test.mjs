import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { VERSION_FILES, nextVersion, setVersion } from "../scripts/set-version.mjs";

const plugin = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");

// A copy of the plugin's version files, to change without touching the
// repo's: the plugin folder inside a repo folder of its own, since one file
// (the npm package's) is beside the plugin, not in it.
function copyOfVersionFiles() {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-version-")), "plugin");
  for (const f of VERSION_FILES) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.copyFileSync(path.join(plugin, f), path.join(dir, f));
  }
  return dir;
}

const versionIn = (dir, f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")).version;

test("a patch, minor or major bump counts up from the current version; an exact version is used as given", () => {
  assert.equal(nextVersion("0.1.48", "patch"), "0.1.49");
  assert.equal(nextVersion("0.1.48", "minor"), "0.2.0");
  assert.equal(nextVersion("0.1.48", "major"), "1.0.0");
  assert.equal(nextVersion("0.1.48", "0.3.0"), "0.3.0");
  assert.throws(() => nextVersion("0.1.48", "next"), /patch, minor, major or x\.y\.z/);
});

test("setting the version changes it in every file that carries it, and nothing else in them", () => {
  const dir = copyOfVersionFiles();
  const before = Object.fromEntries(VERSION_FILES.map((f) => [f, fs.readFileSync(path.join(dir, f), "utf8")]));
  const version = setVersion(dir, "9.8.7");
  assert.equal(version, "9.8.7");
  for (const f of VERSION_FILES) {
    assert.equal(versionIn(dir, f), "9.8.7", f);
    const changed = fs.readFileSync(path.join(dir, f), "utf8").split("\n").filter((line, i) => line !== before[f].split("\n")[i]);
    assert.deepEqual(changed, ['  "version": "9.8.7",'], `${f} changes only its version line`);
  }
});

test("setting the version refuses, changing nothing, when the files already disagree", () => {
  const dir = copyOfVersionFiles();
  const grok = path.join(dir, ".grok-plugin/plugin.json");
  fs.writeFileSync(grok, fs.readFileSync(grok, "utf8").replace(/"version": "[^"]*"/, '"version": "0.0.1"'));
  const current = versionIn(dir, "server/package.json");
  assert.throws(() => setVersion(dir, "patch"), /grok-plugin.*0\.0\.1/);
  assert.equal(versionIn(dir, "server/package.json"), current);
});

test("every manifest that carries the plugin's version is one the script sets", () => {
  const manifests = fs.readdirSync(plugin).filter((d) => d.endsWith("-plugin") && fs.existsSync(path.join(plugin, d, "plugin.json")));
  for (const d of manifests) assert.ok(VERSION_FILES.includes(`${d}/plugin.json`), `add ${d}/plugin.json to VERSION_FILES in scripts/set-version.mjs`);
});
