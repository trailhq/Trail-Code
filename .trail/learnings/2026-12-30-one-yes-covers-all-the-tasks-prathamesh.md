---
title: "One yes covers all the tasks Claude adds to a board in a turn, and taking one off always asks"
author: Prathamesh
date: 2026-12-30
branch: claude/board-one-yes-fca1d1
cost: { minutes: 18, tokens: 303221 }
id: l-88a5872c
scope: repo
status: active
src: agent
touches:
  - plugin/rooms/hooks/board-asks.ts
  - plugin/rooms/hooks/statusline.ts
---

## Decided
rushabh had to press Allow for every call when Claude added tasks to a board. Now the first yes covers the other tasks Claude adds to that team room until the turn ends. In auto, Trail doesn't ask about added tasks at all, as with a message the person asks for.

- The yes is for new tasks only. New words on a task already there, a new board and a new name still ask each time.
- Taking a task or a board off always asks, even where the person always allows the board tool. The first question tells some people to choose "don't ask again" in Claude Code, and that would otherwise let removals through unasked.

In the code: plugin/rooms/hooks/board-asks.ts, and `addsFor` in plugin/rooms/hooks/statusline.ts.

## Tried and ruled out
- Answering "allow" for the tasks the yes covers: the plugin directory refuses a permission hook that allows anything. So where the person's own Claude Code settings ask about the board tool, Claude Code still asks until they choose "don't ask again" there. Sending a message works the same way.

## Watch out
- A test that calls `$.tool.check` from inside its own `tool.call` hook skips the plugin's check. Answer `classic.PermissionRequest` and `tool.run` instead, and make the call with `$.tool.call`: the engine then runs the real check.
- A no in Claude Code's prompt comes back from the call as an error result, not as `deny`.
