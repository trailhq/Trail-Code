---
title: "Windows tests run on three CI machines, because that one job set how long every PR waits"
author: Anay
date: 2026-12-30
branch: ci/split-windows-tests
cost: { minutes: 9, tokens: 113364 }
id: l-fe36a07d
scope: repo
status: active
src: agent
touches:
  - ".github/workflows/ci.yml"
  - scripts/run-tests.mjs
  - test/ci-test-shards.test.ts
---

## Decided
Anay chose to split the Windows tests over three CI machines. Over the 25 latest successful PR runs (Dec 29-30, 2026), the Windows job finished last every time: 20.3 min at the median against 10.1 for Linux. Three machines should bring it to about Linux's time, so splitting further gains nothing until Linux is split too. The 10-11 min target was an estimate when this was saved.

## Tried and ruled out
Nothing else was tried. Weighed and not chosen:
- Dropping Windows from PRs: it has caught real bugs that Linux can't show.
- More test processes per machine: a small gain at best, and it could make timing-sensitive tests flaky.
- Running the command-line tests from the built code instead of the source: a possible later gain (a rough guess of 2-5 min), but a local run could then test an out-of-date build.

## Watch out
- Speeding up single test files won't help much: the 10 slowest hold about a quarter of the time.
- Windows machine speed varies a lot: the same branch took 12.5 and 21.9 min, 7 minutes apart. Compare medians over many runs, never two runs.
- The files are dealt out by count, not by time, so one part can run longer than the others.

In the code: the `test` matrix in .github/workflows/ci.yml; GRAFT_TEST_SHARD in scripts/run-tests.mjs, passed to Node's `--test-shard`; test/ci-test-shards.test.ts fails if a part is missing.
