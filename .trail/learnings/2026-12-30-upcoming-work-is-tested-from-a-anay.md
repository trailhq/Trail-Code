---
title: "Upcoming work is tested from a staging branch, with one command that switches the whole computer"
author: Anay
date: 2026-12-30
branch: main
cost: { minutes: 32, tokens: 205731 }
id: l-70cb626e
scope: repo
status: active
src: agent
touches:
  - CHANGELOG.md
  - package-lock.json
  - package.json
  - server.json
  - src/claude/share-plugin.ts
  - plugin/rooms/server/src/store.mjs
  - scripts/relay-changed.mjs
  - relay/src/board.js
  - ".github/workflows/release.yml"
---

## Decided
- On 2026-12-30 Anay chose a `staging` branch where everyone's work is tested together before `main`, because a large change had needed a local relay to try and went out before everyone could test it. The plan is issue #1063; nothing is built yet.
- One command switches the whole computer to the test version and another switches back. Testing in the Claude app matters more than keeping the test version to one session.
- Test releases are started by hand, to save resources. Merging staging into main needs no approval.
- Only a test project is connected to the staging relay. Other projects run the test version on the live relay. The test version tells people which changes to try where.

## Tried and ruled out
- A test version for one session only: it has to be started from a terminal, so it doesn't work in the app.
- A build for each pull request: it needs a relay for each one and misses clashes between features.
- Copying live rooms to staging: they are private and encrypted, so the test room holds made-up data.

## Watch out
- The plugin refuses to go back to an older version, and the rooms server can't read a version with a suffix.
- A live release that changes the relay deploys to staging first, so it replaces whatever is being tested there.
- A test release must not get a tag starting with v: the check for relay changes would take it for the last live release.
- A room only creates tables that are missing. A table changed after it reached staging needs its own upgrade step.
- A room code committed to a repo lasts only if the room is public. Private invites expire within 12 hours.

In the code: `refreshCopy` in src/claude/share-plugin.ts, `isVersion` and `newerVersion` in plugin/rooms/server/src/store.mjs, scripts/relay-changed.mjs, relay/src/board.js, .github/workflows/release.yml and relay.yml.
