---
title: "A team room has several boards that anyone can make, and a task keeps one number across all of them"
author: Pulkit
date: 2026-12-30
branch: feature/multiple-boards
cost: { minutes: 20, tokens: 134429 }
id: l-c94fcb98
scope: repo
status: active
src: agent
touches:
  - relay/src/board.js
  - plugin/rooms/server/src/board.mjs
  - plugin/rooms/hooks/house-records.ts
---

## Decided
Pulkit asked on 2026-12-30 for several boards in a team room, each with its own tasks, and a way to make one. Claude chose the rest while building it. Pulkit opened it in the app the same day, but hasn't gone through these choices one by one.

- Anyone can make a board. Whoever made it, or the team room, renames or removes it.
- General is always there and keeps its name, so a task always has somewhere to be.
- Removing a board moves its tasks to General and deletes none, because other people's work may be on it.
- Task numbers run across every board, so "#12" means one task and stays the same when it moves.

In the code: relay/src/board.js (schema 15), plugin/rooms/server/src/board.mjs, plugin/rooms/hooks/house-records.ts.

## Tried and ruled out
- The board's name kept inside each task's encrypted words, with no relay change: an empty board couldn't exist, and renaming one would reword tasks only their authors may reword.
- The table's existing `room` column for the board: numbers are unique per `room`, so a task would change number when it moves.
- `on` with a task's number to move it: "claim #3 on Launch" only says where it is, so it could move one by mistake. Moving is `move_to`.

## Watch out
- Karthik's learning of the same day says there is one Board for now. Only that part has changed.
- The relay can't read names, so two people making the same name at once get two boards, and one has to be renamed.
- What Claude may change only when the person typed is listed in the server and in the permission hook. A test compares them: one missing from the hook would go through with nobody there.
