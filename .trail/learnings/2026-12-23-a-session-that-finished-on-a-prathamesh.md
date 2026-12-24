---
title: "A session that finished on a question is a todo to follow up, not a decision"
author: Prathamesh
date: 2026-12-23
branch: claude/pane-follow-ups
id: l-43d20de3
scope: repo
status: active
src: agent
touches:
  - plugin/hooks/asks.ts
  - plugin/rooms/hooks/house-decisions.ts
  - plugin/rooms/hooks/statusline.ts
---

## Decided

Decisions holds only what is stopped until the person answers: a permission, a question asked with choices, a plan, someone in a shared session. When Claude ends its turn with a question, the turn is over and nothing is held up, so it goes under Follow up, first in Todos. Prathamesh asked for this after a closing offer ("want me to post it?") showed up as a decision. The line above the prompt that says another session waits follows the same rule, or it would call the person over to an empty Decisions.

## Tried and ruled out

Telling an optional offer from a question that blocks by its wording: both end the same way, so a guess would sometimes hide a real one. All closing questions go to Follow up instead, and an agent that can't go on without an answer can ask with choices.

## Watch out

Follow up is not a place a todo can be moved to, so it stays out of the list that Move to offers. It has to show for someone with no list set up as well, and when Activity and Rooms are on.

In the code: `holdsUp` in plugin/hooks/asks.ts is the one test of this.
