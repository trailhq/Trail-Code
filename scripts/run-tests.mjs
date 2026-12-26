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
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { batchByLength } from "./batch-args.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const testDir = join(repoRoot, "test");

// Sorted so a failure is reported in the same order on every platform and run.
// Relative to the repo root, which is the spawn's cwd: see the length note below.
const files = readdirSync(testDir)
  .filter((f) => f.endsWith(".test.ts"))
  .sort()
  .map((f) => join("test", f));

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

// Tests make thousands of scratch repos and homes under the temp folder and
// don't all remove them: a day of runs left over 50,000 folders (6 GB). Give the
// run its own temp folder and remove it at the end, whatever the outcome.
const runTmp = mkdtempSync(join(tmpdir(), "trail-test-run-"));
const tmpEnv = { TMPDIR: runTmp, TEMP: runTmp, TMP: runTmp };

// A graft repo moves to trail when a session opens on a machine with the trail
// command, so a contributor who has trail installed would see test repos move.
// Off for the run; the tests of the move turn it back on.
// CI, as in CI: `trail init` adds Trail's plugin with whatever `claude` is on
// PATH, and doesn't there. The tests of that give it a stand-in and unset CI.
const spawnOptions = {
  cwd: repoRoot,
  stdio: "inherit",
  env: { ...process.env, ...gitEnv, ...tmpEnv, GRAFT_NO_TRAIL_SWITCH: "1", CI: process.env.CI || "1" },
};
const fixedArgs = ["--import", "tsx", "--test", ...concurrencyArgs];

// Windows builds one string from the argument list and refuses it past 32,767
// characters: the spawn fails with ENAMETOOLONG and the run reports failure
// having executed zero tests — the outcome this script exists to prevent. The
// paths therefore go in relative to the repo root (the spawn's cwd), a third of
// the length of the absolute ones, and the list is split into batches that each
// stay inside the limit, so the run keeps working however many tests there are.
// One batch is the usual case; several print one summary each.
const batches = batchByLength(
  files,
  30_000,
  [process.execPath, ...fixedArgs].reduce((n, a) => n + a.length + 3, 0),
);

let failure = 0;
let startError;
for (const batch of batches) {
  const result = spawnSync(process.execPath, [...fixedArgs, ...batch], spawnOptions);
  if (result.error) {
    startError = result.error;
    break;
  }
  // Ctrl-C reaches the child: stop here rather than starting the next batch.
  if (result.signal) {
    failure = 1;
    break;
  }
  if (result.status !== 0) failure = result.status ?? 1;
}

try {
  rmSync(runTmp, { recursive: true, force: true });
} catch {
  /* best effort: a locked file on Windows must not fail the run */
}

if (startError) {
  console.error(`✗ could not start the test runner: ${startError.message}`);
  process.exit(1);
}
process.exit(failure);
