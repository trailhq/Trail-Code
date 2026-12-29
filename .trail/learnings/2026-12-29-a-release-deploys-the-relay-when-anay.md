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
- "Changed" is measured from the last release's tag (`scripts/relay-changed.mjs`), because a release tags its commit only once the relay is live. A manual deploy in between only means the same code is deployed again.
- Coffeehouse's setting that made its releases deploy the relay was deleted, because its older copy would undo what a release here put live.

## Watch out
- In GitHub Actions a skipped job skips every job after it, not only the next one. The relay is skipped in most releases, so `release` and `npm` in `release.yml` each say when they run. Without that, npm would silently get nothing.
- A called workflow gets an environment's secrets only if the caller names them, even when the caller can't read them. Unnamed, they arrive empty.
