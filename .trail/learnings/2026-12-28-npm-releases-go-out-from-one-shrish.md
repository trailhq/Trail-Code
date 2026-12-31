---
title: "npm releases go out from one GitHub button, never from someone's laptop"
author: Shrish
date: 2026-12-28
branch: release-workflow
cost: { minutes: 5, tokens: 89807 }
id: l-ecd165a6
scope: repo
status: active
src: agent
touches:
  - CHANGELOG.md
  - package-lock.json
  - package.json
  - server.json
  - README.md
  - plugin/hooks/visitor.ts
  - plugin/rooms/tests/house.test.tsx
  - plugin/skills/close-share/SKILL.md
  - plugin/rooms/hooks/house-app.tsx
  - plugin/rooms/hooks/house-decisions.ts
---

## Decided
- On 2026-12-28 Shrish asked for the release setup coffeehouse has, so anyone on the team with write access can release both npm packages without an npm account. One manual workflow sets the version, runs all of CI, packs both packages, puts the version on main, tags it and publishes.
- Both packages are published from one build, trail first, because graft's upgrade installs trail beside it.
- The job that can publish runs no dependency code. Building happens in a separate job that can't publish, and hands over the packed files.
- In the code: .github/workflows/release.yml, scripts/set-version.mjs, scripts/pack-release.mjs, docs/releasing.md.

## Tried and ruled out
- Coffeehouse's release app, which pushes the version past a pull-request-only rule. Main here only blocks deletion and force-pushes, so the workflow's own token can push.

## Watch out
- Building again after the telemetry key is stamped wipes it silently, and the packages ship with no telemetry. The pack script refuses such a file.
- If main starts taking changes only through pull requests, the version push is refused and the release app is needed after all.
