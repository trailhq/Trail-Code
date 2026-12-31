import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (dir: string, file: string) => readFileSync(join(dir, file), "utf8");

/** A copy of the files the version is written in, with the script that sets it. */
function copy(): string {
  const at = mkdtempSync(join(tmpdir(), "trail-set-version-"));
  mkdirSync(join(at, "scripts"));
  cpSync(join(root, "scripts", "set-version.mjs"), join(at, "scripts", "set-version.mjs"));
  // A test release runs these tests at a version like 1.2.3-test.4, which nothing is bumped from.
  const { version } = JSON.parse(read(root, "package.json"));
  for (const f of ["package.json", "package-lock.json", "server.json"]) writeFileSync(join(at, f), read(root, f).replaceAll(`"version": "${version}"`, `"version": "${version.split("-")[0]}"`));
  const pkg = JSON.parse(read(at, "package.json"));
  writeFileSync(join(at, "CHANGELOG.md"), `# Changelog\n\n## Unreleased\n\n- New.\n\n## ${pkg.version}\n\n- Old.\n`);
  return at;
}
const run = (at: string, ...args: string[]) => spawnSync(process.execPath, [join(at, "scripts", "set-version.mjs"), ...args], { encoding: "utf8" });

test("the version is the same everywhere the repo writes it", () => {
  const { version } = JSON.parse(read(root, "package.json"));
  const lock = JSON.parse(read(root, "package-lock.json"));
  const server = JSON.parse(read(root, "server.json"));
  assert.deepEqual([lock.version, lock.packages[""].version, server.version, ...server.packages.map((p: { version: string }) => p.version)], [version, version, version, version]);
});

test("a bump changes the version lines and nothing else, and names the changelog's section", () => {
  const at = copy();
  const original = Object.fromEntries(["package.json", "package-lock.json", "server.json"].map((f) => [f, read(at, f)]));
  const before = JSON.parse(read(at, "package.json")).version as string;
  const [major, minor] = before.split(".").map(Number);
  const next = `${major}.${minor + 1}.0`;
  const r = run(at, "minor");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, `${next}\n`);
  for (const [file, count] of [["package.json", 1], ["package-lock.json", 2], ["server.json", 2]] as const) {
    const was = original[file]!.split(/\r?\n/);
    const now = read(at, file).split(/\r?\n/);
    assert.equal(now.length, was.length, file);
    const changed = now.filter((line, i) => line !== was[i]);
    assert.equal(changed.length, count, file);
    for (const line of changed) assert.match(line, new RegExp(`"version": "${next.replaceAll(".", "\\.")}"`));
  }
  assert.match(read(at, "CHANGELOG.md"), new RegExp(`^## ${next.replaceAll(".", "\\.")}$`, "m"));
  assert.equal(run(at, "--notes", next).stdout, "- New.\n");
  assert.equal(run(at, "--notes", before).stdout, "- Old.\n");
  assert.equal(run(at, "--notes", "0.0.1").stdout, "\n");
});

test("anything that isn't a newer version is refused, and writes nothing", () => {
  const at = copy();
  const before = read(at, "package.json");
  const { version } = JSON.parse(before);
  for (const bad of ["", "0.0.1", version, "1.2", "v9.9.9", "9.9.9-beta.1", "9.9.9; echo hi"]) {
    const r = run(at, bad);
    assert.equal(r.status, 1, bad);
    assert.equal(r.stdout, "", bad);
  }
  assert.equal(read(at, "package.json"), before);
});
