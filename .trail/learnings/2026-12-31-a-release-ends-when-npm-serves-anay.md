---
title: "A release ends when npm serves it, and the GitHub Release comes last"
author: Anay
date: 2026-12-31
branch: ci/release-waits-for-npm
cost: { minutes: 9, tokens: 52570 }
id: l-92b79bb1
scope: repo
status: active
src: agent
touches:
  - ".github/workflows/release.yml"
  - docs/releasing.md
  - test/test-release.test.ts
---

## Decided
- On 2026-12-30 Anay decided a release isn't done until npm serves the version. GitHub called 0.35.2 Latest, and the run was green, 8 minutes before anyone could install it. Now the run waits for npm, and the GitHub Release is made after that. Test releases wait too.
- The wait is a job of its own, so running it again after a slow day only waits again and can't publish.
- The version tag is still made before npm, because the newest one says which relay is live. Only the GitHub Release moved.

## Watch out
- npm accepts an upload and then processes it: 5 to 8 minutes over five publishes on 2026-12-30. "Published" in the log doesn't mean anyone can install it.

In the code: `on_npm` and `github_release` in .github/workflows/release.yml; docs/releasing.md; test/test-release.test.ts. To check by hand: `npm view @trailhq/trail-code@<version> version --prefer-online`.
