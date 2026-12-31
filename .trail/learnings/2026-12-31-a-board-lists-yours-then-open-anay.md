---
title: "A board lists yours, then Open, with teammates' tasks under Open; assigned stays as a task's state"
author: Anay
date: 2026-12-31
branch: fix/board-no-assigned-group
cost: { minutes: 10, tokens: 184506 }
id: l-7e9de48c
scope: repo
status: active
src: agent
touches:
  - plugin/rooms/hooks/house-board-tasks.ts
---

## Decided
Anay asked for the Assigned group to go from an opened board (board task 46, 2026-12-30) and picked this from the choices Claude gave. A board shows Assigned to you, then Open. Open holds everything else that isn't finished: what nobody has first, then what teammates have, each still with its owner's name and face. A board's card counts all of it as open.

Only the pane's groups and counts changed. `assigned` stays as a task's state in the data, on the relay and in Claude's board tool, because more than the groups reads it: a row's icon, "Bea has it." on an opened task, what is under Todos in Home, and what the board tool tells Claude.

In the code: `boardModel` and `onIt` in plugin/rooms/hooks/house-board-tasks.ts.

## Tried and ruled out
Both were choices put to Anay, not built.
- One Open list with your own sorted first: your own tasks stand out less.
- Hiding teammates' tasks: you couldn't see what they are on.

## Watch out
- "Open" now means two things. On a card or over the group it is anything unfinished; as a task's state it is one nobody has. Don't count a card from `state === 'open'` alone.
- Pulkit's learning of the same day keeps the word Assign partly because the group was called Assigned. That group is gone, but the state, and Assigned to you, still are.
