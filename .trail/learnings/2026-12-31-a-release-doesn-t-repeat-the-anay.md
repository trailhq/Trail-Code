---
title: "A release doesn't repeat the full tests when main's CI already passed on the same commit"
author: Anay
date: 2026-12-31
branch: ci/release-reuses-main-ci
cost: { minutes: 27, tokens: 237814 }
id: l-66df9d76
scope: repo
status: active
src: agent
touches:
  - ".github/workflows/release.yml"
  - docs/releasing.md
  - test/test-release.test.ts
  - CHANGELOG.md
  - package-lock.json
  - package.json
  - server.json
  - ".github/workflows/ci.yml"
  - ".github/workflows/relay.yml"
---

## Decided
- On 2026-12-31 Anay chose to stop releases repeating the full test suite when main's own CI already passed on the commit being released. It was about 10 of the 15 minutes before npm in 0.35.3, and the release's own commit changes only the version and the changelog's heading. Then only the tests that read the version run, beside the packing.
- If main's CI is still running, failed or can't be read, the release runs everything. Test releases always do, because CI doesn't run on a push to staging.
- The relay's own tests no longer run a second time in a release. They still run from the Relay button.

## Tried and ruled out
- Skipping the whole test job. A skipped job skips every job after it, so the relay and npm could be skipped too. The job always runs, and picks which tests.

## Watch out
- A new test that reads the version or the changelog has to be added to the short list, or a release won't run it on the version it publishes.
- The relay's deploy steps each say when they run. If they were skipped because of an earlier skipped job, the relay part could still count as passed, and the release would go on with no relay deployed.
- Splitting the Linux and Windows tests further was left for later. It would help releases made right after a merge, and every PR.

In the code: `version_only` and the `version` job in .github/workflows/ci.yml; the `ci` step of `prepare` in .github/workflows/release.yml; .github/workflows/relay.yml; docs/releasing.md.
