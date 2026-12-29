---
title: "The relay goes live only from its own button in this repo, never from Coffeehouse or a merge"
author: Karthik
date: 2026-12-28
branch: move-relay
id: l-16955ae5
scope: repo
status: active
replaces: l-65586fb1
src: agent
touches:
  - plugin/rooms/server/test/e2e.mjs
  - ".github/workflows/relay.yml"
  - relay/wrangler.trailhq.jsonc
  - plugin/rooms/server/src/beside.mjs
  - docs/releasing.md
---

## Decided
- The relay's code moved here from Coffeehouse, because rooms and shared sessions depend on it. Karthik decided that once the move is merged, Coffeehouse no longer deploys it.
- Its deploy is apart from the npm release, so a relay fix doesn't wait for one. When a change needs both, deploy the relay first.
- The live server keeps its name, account and migrations: it is updated in place and nobody loses a room.
- Staging has to pass the end-to-end tests of Trail's rooms and of Coffeehouse's latest release first, since people run both on one relay. They run in a job without the Cloudflare token.

## Tried and ruled out
- Bringing the git history: its commits cite Coffeehouse's pull request numbers, which are unrelated ones here.
- A longer wait for the end-to-end test's missing "came online" line. It wasn't timing: the hook had read this repo's own settings, which turn Coffeehouse's plugin on, and stood aside for it.

## Watch out
- Coffeehouse's release deploys the relay for as long as its setting names a config, and would put an older one back.
- To run the rooms' end-to-end test on a laptop, use an empty HOME and no CLAUDE_ variables, or Trail's rooms stand aside there too.

In the code: .github/workflows/relay.yml, relay/wrangler.trailhq.jsonc, plugin/rooms/server/test/e2e.mjs, plugin/rooms/server/src/beside.mjs, docs/releasing.md; the setting is `RELAY_WRANGLER_CONFIG` in trailhq/coffeehouse.
