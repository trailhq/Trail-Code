---
title: "A release deploys the relay when it changed, before npm"
author: Anay
date: 2026-12-29
branch: release-deploys-relay
id: l-638ae3f2
scope: repo
status: active
replaces: l-16955ae5
src: agent
touches:
  - ".github/workflows/release.yml"
  - ".github/workflows/relay.yml"
  - test/relay-workflow.test.ts
  - docs/releasing.md
---

## Decided
- Anay decided the npm release also deploys the relay when it changed since the last release, so nobody has to remember a second button. The Relay workflow's own button stays, because a relay fix shouldn't wait for a release.
- The relay goes live before npm, because older plugins work with a newer relay and a new plugin may need the new one. It goes after the tests and the packages, so a release that can't go out doesn't change the live relay.
- "Changed" is measured from the last release's tag (`scripts/relay-changed.mjs`), because a release tags its commit only once the relay is live. It isn't measured from what is live, so a relay change that was deployed and then reverted before the next release looks like no change: press the Relay button after such a revert.
- Coffeehouse's setting that made its releases deploy the relay was deleted, because its older copy would undo what a release here put live.

## Watch out
- A release fixes its commit at the start and deploys the relay after all of CI. Each deploy in `relay.yml` therefore first checks that `main` hasn't moved past its commit. Without that, a release would put an older relay over a fix put live meanwhile (Karthik, reviewing #1022).
- In GitHub Actions a skipped job skips every job after it, not only the next one. The relay is skipped in most releases, so `release` and `npm` in `release.yml` each say when they run. Without that, npm would silently get nothing.
- A called workflow gets an environment's secrets only if the caller names them, even when the caller can't read them. Unnamed, they arrive empty.
