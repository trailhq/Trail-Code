/**
 * `npm test` never touches the home folder of whoever runs it. A test that starts
 * the CLI without naming a home once took a contributor's own Trail setup out of
 * `~/.claude`, so the runner gives the whole run a home of its own.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { homeEnv, tmpRepo } from "./helpers.js";

/** Writes to every place Trail finds a home folder by, and says where it wrote. */
const PROBE = `
import { test } from "node:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
test("probe", () => {
  const at = [homedir(), process.env.TRAIL_HOME, process.env.CLAUDE_CONFIG_DIR, process.env.CODEX_HOME].filter(Boolean) as string[];
  for (const d of at) { mkdirSync(d, { recursive: true }); writeFileSync(join(d, "written-by-a-test"), ""); }
  writeFileSync(process.env.PROBE_SAYS!, JSON.stringify(at));
});
`;

test("npm test runs with a home of its own, not the contributor's", () => {
  const checkout = tmpRepo("runner");
  mkdirSync(join(checkout, "scripts"));
  mkdirSync(join(checkout, "test"));
  cpSync("scripts/run-tests.mjs", join(checkout, "scripts", "run-tests.mjs"));
  writeFileSync(join(checkout, "package.json"), JSON.stringify({ type: "module" }));
  writeFileSync(join(checkout, "test", "probe.test.ts"), PROBE);
  symlinkSync(resolve("node_modules"), join(checkout, "node_modules"), "junction");

  const mine = tmpRepo("contributor");
  const says = join(checkout, "says.json");
  const r = spawnSync(process.execPath, [join(checkout, "scripts", "run-tests.mjs")], {
    encoding: "utf8",
    timeout: 120_000,
    env: {
      ...homeEnv(mine),
      TRAIL_HOME: join(mine, ".trail"), CLAUDE_CONFIG_DIR: join(mine, ".claude"), CODEX_HOME: join(mine, ".codex"),
      PROBE_SAYS: says,
      // Set by the run this test is part of: with it, the inner run reports to the outer one and exits 0 whatever happens.
      NODE_TEST_CONTEXT: undefined,
    },
  });

  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  const at = JSON.parse(readFileSync(says, "utf8")) as string[];
  assert.equal(at.length, 1, `only the run's own home is named: ${at.join(", ")}`);
  assert.deepEqual(readdirSync(mine), [], "nothing was written to the contributor's home");
  assert.ok(!existsSync(at[0]), "the run's home goes with it at the end");
});
