---
title: "A board task has one button for who it's for, and picking yourself on an open one still counts as claiming it"
author: Pulkit
date: 2026-12-30
branch: feature/board-planning
cost: { minutes: 5, tokens: 170275 }
id: l-ba12ec37
scope: repo
status: active
src: agent
touches:
  - plugin/rooms/hooks/house-board-tasks.ts
---

## Decided
Anay (todo #11 on the board) and Rushabh (#38, added by Karthik) both found Claim and Assign to be the same thing in the pane. An open task now has Assign alone, and You is the first name under it. Claude chose to keep Assign as the word, since the task's state and its group are already called Assigned.

Claude also chose what You does. On a task nobody has, it claims, so the server refuses it when a teammate took the task first and the pane says who has it. On a task someone has, it moves the task to the person, as Reassign always did.

In the code: `next` in `rowOf`, plugin/rooms/hooks/house-board-tasks.ts, sends `{ claim: true }` or `{ for: 'me' }`.

## Tried and ruled out
- Sending `for: 'me'` in both cases (ruled out from reading the server, not tried): a pane that hasn't refreshed would take the task from whoever claimed it a moment before, with nothing said.

## Watch out
- Claude's board tool keeps both `claim` and `for`. Only the pane's buttons were merged.
- Giving an open task to a teammate still uses `for`, so it can move one that was claimed a moment before.
