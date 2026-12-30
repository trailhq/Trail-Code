---
title: An open chat stayed on the old Trail server after an upgrade because two checks could never pass
author: Prathamesh
date: 2026-12-30
branch: claude/cool-herschel-80a27b
cost: { minutes: 75, tokens: 691923 }
id: l-a0d7ee53
scope: repo
status: active
src: agent
touches:
  - plugin/rooms/server/src/context.mjs
  - plugin/rooms/server/src/server.mjs
  - plugin/rooms/server/src/supervisor.mjs
  - plugin/rooms/server/src/swap.mjs
  - plugin/rooms/server/test/fixtures/fake-server.mjs
  - plugin/rooms/server/test/swap-e2e.mjs
  - plugin/rooms/server/test/swap.test.mjs
  - plugin/rooms/hooks/house.tsx
---

## Decided
After an upgrade, Trail's server in an open chat is meant to move to the new version by itself. It never did, for two separate reasons, and each alone was enough:
- It compared the rooms' own number, which has been the same in every Trail release. "Newer" now goes by Trail's version. The rooms' number stays as it is, because the relay and teammates' sessions go by it.
- Each version's rooms folder has its own parent folder, so the check that the new server belongs to the same install refused it.

A tool that a new version adds is offered to Claude Code marked as only for an app. The pane can call it, and Claude's own tools stay the ones the chat began with, because the checks on what Claude sends may be older than the server.

In the code: `trailVersion` in `plugin/rooms/server/src/swap.mjs`, `refusal` and `sayToolsChanged` in `supervisor.mjs`, `callNewTool` in `plugin/rooms/hooks/house.tsx` (`$.mcp.call(..., { asApp: true })`).

## Tried and ruled out
- Raising the rooms' number to Trail's version at each release: teammates' sessions and the relay read it, and the folder check would still have refused the move.
- Calling a new tool from the pane directly: Claude Code refuses a tool its server hasn't listed ("no connected MCP tool").
- Giving Claude the new tools too: an older pane and older hooks wouldn't check what it sends with them.

## Watch out
- The process that does the moving never replaces itself in a chat. A fix to it reaches only chats started after the release, so a chat begun on 0.35.1 or earlier needs a new chat once.
- The move tests passed all along because they laid the folders out as Coffeehouse's own plugin did, without the rooms folder inside each version. Keep the test layout the one Trail installs.
