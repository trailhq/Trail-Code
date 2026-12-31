---
title: "In auto, Trail asks about nothing Claude puts on a board, only about what it takes off or closes with a reason"
author: Prathamesh
date: 2026-12-31
branch: claude/auto-covers-board-words
cost: { minutes: 4, tokens: 50753 }
id: l-44768390
scope: repo
status: active
replaces: l-88a5872c
src: agent
touches:
  - plugin/rooms/hooks/board-asks.ts
  - plugin/rooms/hooks/one-yes.ts
  - plugin/rooms/hooks/statusline.ts
---

## Decided
Anay suggested it and Prathamesh said yes, on Dec 30: auto covers a task reworded, and a board made or renamed, as it already covered tasks added. They are easy to undo, and auto means "what I ask for is done without a second question".

- Taking a task or a board off always asks, whatever the mode, even where the person always allows the board tool. One question tells some people to choose "don't ask again" in Claude Code, and that would otherwise let removals through unasked.
- Closing a task with a reason the person hasn't seen still asks. Nobody asked for that to change.
- "Don't change it yet", "show me first" and the like make Trail ask in auto too. It is read from what the person typed alone, never from the task's words, which Claude writes and could word to hide it.
- In manual, one yes covers the other tasks Claude adds to that team room until the turn ends. Everything else asks each time. Another team room always asks.

In the code: `IN_AUTO` and `boardCheck` in plugin/rooms/hooks/board-asks.ts, `boardFor` in statusline.ts, `toldNotToChange` in one-yes.ts. `IN_AUTO` names each change, so one the board tool learns later asks until it is added there.

## Tried and ruled out
- Answering "allow" from Trail's check: the plugin directory refuses a permission hook that allows anything. So where the person's own Claude Code settings ask about the board tool, Claude Code still asks until they choose "don't ask again" there.

## Watch out
- A test that calls `$.tool.check` from inside its own `tool.call` hook skips the plugin's check. Answer `classic.PermissionRequest` and `tool.run` instead, and make the call with `$.tool.call`.
- A no in Claude Code's prompt comes back from the call as an error result, not as `deny`.
