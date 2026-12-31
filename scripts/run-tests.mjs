/**
 * Runs the test suite without depending on shell glob expansion.
 *
 * `node --test test/*.test.ts` needs the *shell* to expand that glob, and on
 * Windows nothing does: npm runs scripts through `cmd.exe` regardless of the
 * shell that invoked npm, and Node's `--test` only accepts glob patterns itself
 * from Node 21 (this package supports >=20). The literal pattern reaches Node as
 * a filename and it exits with `Could not find '…\test\*.test.ts'` — so the
 * Windows CI leg reported failure while actually running zero tests.
 *
 * Enumerating the files here instead means `npm test` behaves identically in
 * cmd.exe, PowerShell, bash and CI, on any supported Node.
 */
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const testDir = join(repoRoot, "test");

// Sorted so a failure is reported in the same order on every platform and run.
const files = readdirSync(testDir)
  .filter((f) => f.endsWith(".test.ts"))
  .sort()
  .map((f) => join(testDir, f));

if (files.length === 0) {
  console.error(`✗ no test files found in ${testDir}`);
  process.exit(1);
}

// Several tests `git init` a scratch repo and `git commit` into it to exercise the
// incremental/submodule/ingest git paths. Those commits inherit the developer's
// global git config — so a contributor who signs commits (gpg, or gitsign, whose
// x509 flow opens a browser for OIDC on EVERY commit) gets a signing storm from a
// run that has nothing to do with their identity. Inject config via GIT_CONFIG_*
// (git merges these over the user's config for this process tree only) so test
// commits never sign, without touching anyone's global settings.
const gitEnv = {
  GIT_CONFIG_COUNT: "2",
  GIT_CONFIG_KEY_0: "commit.gpgsign", GIT_CONFIG_VALUE_0: "false",
  GIT_CONFIG_KEY_1: "tag.gpgsign", GIT_CONFIG_VALUE_1: "false",
};

// Node runs one process per test file, `availableParallelism() - 1` at a time, and
// each starts tsx — enough to pin every core of a shared dev box for minutes.
// GRAFT_TEST_CONCURRENCY caps that; unset keeps Node's default (CI is unchanged).
// A bad value stops the run rather than silently falling back to all cores.
const concurrencyArgs = [];
const rawConcurrency = process.env.GRAFT_TEST_CONCURRENCY;
if (rawConcurrency !== undefined && rawConcurrency !== "") {
  if (!/^[1-9]\d*$/.test(rawConcurrency)) {
    console.error(`✗ GRAFT_TEST_CONCURRENCY must be a positive integer, got '${rawConcurrency}'`);
    process.exit(1);
  }
  concurrencyArgs.push(`--test-concurrency=${rawConcurrency}`);
}

// CI splits the Windows run over several machines: GRAFT_TEST_SHARD=2/3 is
// the second of three. Node deals the sorted list out in turn, so neighbours (often
// equally slow) land on different machines. Unset runs every file. A bad
// value stops the run, so a typo can't quietly skip tests.
const shardArgs = [];
const rawShard = process.env.GRAFT_TEST_SHARD;
if (rawShard !== undefined && rawShard !== "") {
  const [, index, total] = /^([1-9]\d*)\/([1-9]\d*)$/.exec(rawShard) ?? [];
  if (!index || Number(index) > Number(total)) {
    console.error(`✗ GRAFT_TEST_SHARD must look like 1/3, got '${rawShard}'`);
    process.exit(1);
  }
  shardArgs.push(`--test-shard=${rawShard}`);
}

// Tests make thousands of scratch repos and homes under the temp folder and
// don't all remove them: a day of runs left over 50,000 folders (6 GB). Give the
// run its own temp folder and remove it at the end, whatever the outcome.
const runTmp = mkdtempSync(join(tmpdir(), "trail-test-run-"));
const tmpEnv = { TMPDIR: runTmp, TEMP: runTmp, TMP: runTmp };

// And its own home. `trail init` and Trail's upkeep write to `~/.claude`,
// `~/.trail` and other agents' folders, so one test that starts the CLI without
// naming a home takes a contributor's own setup out, or points their Claude Code
// at this checkout's plugin. Variables that name such a folder directly go too.
const runHome = join(runTmp, "home");
mkdirSync(runHome);
const homeEnv = { HOME: runHome, USERPROFILE: runHome };
for (const name of [
  "TRAIL_HOME", "TRAIL_ROOMS_HOME", "COFFEEHOUSE_HOME", "UNPAIR_HOME",
  "CLAUDE_CONFIG_DIR", "CODEX_HOME", "GROK_HOME", "XDG_CONFIG_HOME",
]) homeEnv[name] = undefined;

// A graft repo moves to trail when a session opens on a machine with the trail
// command, so a contributor who has trail installed would see test repos move.
// Off for the run; the tests of the move turn it back on.
// CI, as in CI: `trail init` adds Trail's plugin with whatever `claude` is on
// PATH, and doesn't there. The tests of that give it a stand-in and unset CI.
const result = spawnSync(process.execPath, ["--import", "tsx", "--test", ...concurrencyArgs, ...shardArgs, ...files], {
  cwd: repoRoot,
  stdio: "inherit",
  env: { ...process.env, ...gitEnv, ...tmpEnv, ...homeEnv, GRAFT_NO_TRAIL_SWITCH: "1", CI: process.env.CI || "1" },
});
try {
  rmSync(runTmp, { recursive: true, force: true });
} catch {
  /* best effort: a locked file on Windows must not fail the run */
}

if (result.error) {
  console.error(`✗ could not start the test runner: ${result.error.message}`);
  process.exit(1);
}
// A signal-killed run reports null status; treat anything non-zero as failure.
process.exit(result.status ?? 1);
