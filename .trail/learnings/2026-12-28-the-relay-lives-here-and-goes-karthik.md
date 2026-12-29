---
title: "The relay lives here and goes live only from its own button, never from Coffeehouse or a merge"
author: Karthik
date: 2026-12-28
branch: move-relay
id: l-65586fb1
scope: repo
status: active
src: agent
touches:
  - ".github/workflows/ci.yml"
  - docs/releasing.md
  - plugin/rooms/server/test/e2e.mjs
  - relay/README.md
  - relay/wrangler.trailhq.jsonc
---

## Decided
- The relay's code moved here from Coffeehouse, because rooms and shared sessions both depend on it. Karthik decided that once the move is merged, Coffeehouse no longer deploys it.
- It has a deploy button of its own, apart from the npm release, so a relay fix doesn't wait for a release. The cost: when a change needs both, someone has to deploy the relay first.
- The live server keeps its name, account and migrations, so it is updated in place and nobody loses a room.
- Staging has to pass the end-to-end tests of Trail's rooms and of Coffeehouse's latest release before anything goes live, since people run both plugins on one relay.
- The tests run in a job without the Cloudflare token, so nothing they install can use it.

## Tried and ruled out
- Bringing the git history along: its commits cite Coffeehouse's pull request numbers, which point to unrelated ones here.

## Watch out
- Coffeehouse's own release deploys the relay for as long as its setting names a config. Left on, its next release would put an older relay back.
- The rooms' end-to-end test fails with no tools, or with a hook that says nothing, when run inside a Claude Code session or on a computer with Coffeehouse's plugin: Trail's rooms stand aside for it. Run it with an empty HOME and no CLAUDE_ variables.
- That test had gone stale because nothing ran it. CI runs it now, against a relay it starts itself.

In the code: .github/workflows/relay.yml, relay/wrangler.trailhq.jsonc, plugin/rooms/server/test/e2e.mjs, test/relay-workflow.test.ts, docs/releasing.md; the setting is `RELAY_WRANGLER_CONFIG` in trailhq/coffeehouse.
