---
title: "A board task has no Won't do button, but Claude can still close one that won't be done"
author: Pulkit
date: 2026-12-30
branch: feat/one-assign-button
id: l-2edb5219
scope: repo
status: active
src: agent
touches:
  - CHANGELOG.md
  - plugin/rooms/hooks/house-board-tasks.ts
  - plugin/rooms/tests/board.test.tsx
  - plugin/rooms/server/src/board.mjs
---

## Decided
Anay asked for Won't do to go from a task on a board (#13), and Rushabh had said it makes no sense on a task nobody has (#38). Pulkit had it removed from every task on 2026-12-30.

Claude chose to keep closing itself. A task closed earlier still has to show, with its reason, under Closed and be reopened there, and Claude can still close one when asked, which keeps the reason.

In the code: the pane's button and its box for a reason are gone from `rowOf` in plugin/rooms/hooks/house-board-tasks.ts. The `closed` state stays there, in plugin/rooms/server/src/board.mjs, in the board tool and on the relay.

## Watch out
- In the pane, someone who didn't add a task can now only mark it done, move it or give it to someone. Remove is only for whoever added it, or made the team room, and it is for good.
