---
title: "A team room has several boards that anyone can make, and a task keeps one number across all of them"
author: Pulkit
date: 2026-12-30
branch: feature/multiple-boards
cost: { minutes: 18, tokens: 97304 }
id: l-c94fcb98
scope: repo
status: active
src: agent
touches:
  - plugin/rooms/README.md
  - plugin/rooms/hooks/house-board-tasks-view.tsx
  - plugin/rooms/hooks/house-board-tasks.ts
  - plugin/rooms/hooks/house-decisions.ts
  - plugin/rooms/hooks/house-model.ts
  - plugin/rooms/hooks/house-pictures.ts
  - plugin/rooms/hooks/house-screens.tsx
  - plugin/rooms/hooks/house.tsx
  - plugin/rooms/hooks/room-scene.ts
  - plugin/rooms/server/src/board-files.mjs
---

## Decided
Pulkit asked on 2026-12-30 for several boards in a team room, each with its own tasks, and a way to make one. The same day Pulkit had the tables cut to two, boards and tasks, General given a row like any other board, and the code say "task" where it said "record". Claude chose the rest, and Pulkit hasn't gone through it point by point.

- Anyone can make a board. Whoever made it, or the team room, renames or removes it.
- General is always there and keeps its name, so a task always has somewhere to be. Its row has no name, as the relay can't seal one, and the app calls it General.
- Removing a board moves its tasks to General and deletes none, because other people's work may be on it.
- Task numbers run across every board, so a number means one task and stays the same when it moves.

In the code: `boards`, and `board_tasks` with its `board_id`, in relay/src/board.js (schema 14), plugin/rooms/server/src/board.mjs, plugin/rooms/hooks/house-board-tasks.ts.

## Tried and ruled out
- A table that only remembers the last number given: the task has its number already, and SQLite's AUTOINCREMENT never gives one twice, as the messages table relies on.
- General built into the code with no row: its tasks pointed at a board the table didn't have.
- AUTOINCREMENT for a board's id: its name is sealed to its id before the relay sees either, and one sent again after a lost answer has to be the same board.
- The board's name kept inside each task's encrypted words, with no table for boards: an empty board couldn't exist, and renaming one would reword tasks only their authors may reword.
- `on` with a task's number to move it: "claim #3 on Launch" only says where it is, so it could move one by mistake. Moving is `move_to`.

## Watch out
- Karthik's learning of the same day says there is one Board for now, and calls tasks records. Only that has changed.
- The relay can't read names, so two people making the same name at once get two boards, and one has to be renamed.
- What Claude may change only when the person typed is listed in the server and in the permission hook. A test compares them: one missing from the hook would go through with nobody there.
