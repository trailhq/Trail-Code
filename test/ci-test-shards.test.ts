import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const path = (rel: string) => fileURLToPath(new URL(`../${rel}`, import.meta.url));

test("CI's Windows shards cover every test file: 1/n to n/n, each once", () => {
  const ci = readFileSync(path(".github/workflows/ci.yml"), "utf8");
  const shards = [...ci.matchAll(/^\s+shard: (\S+)$/gm)].map((m) => m[1]);
  assert.ok(shards.length > 0, "no shards found in ci.yml");
  assert.deepEqual(shards, shards.map((_, i) => `${i + 1}/${shards.length}`));
});

test("a bad GRAFT_TEST_SHARD stops the run instead of skipping tests", () => {
  for (const bad of ["4/3", "0/3", "2", "x"]) {
    const r = spawnSync(process.execPath, [path("scripts/run-tests.mjs")], {
      encoding: "utf8", windowsHide: true, env: { ...process.env, GRAFT_TEST_SHARD: bad },
    });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /GRAFT_TEST_SHARD must look like 1\/3/);
  }
});
