---
title: The count of running agents above the prompt includes the session you are in
author: Anay
date: 2026-12-31
branch: anay/old-session-decisions
cost: { minutes: 2, tokens: 99342 }
id: l-89ffddeb
scope: repo
status: active
src: agent
touches:
  - plugin/rooms/hooks/statusline.ts
---

## Decided
- The line above the prompt counts every session of the person's that is at work, the one they are looking at included. Anay saw the number go up by one on moving from a working session to an idle one, and wants the same number in every session.

In the code: `withAgents` in `plugin/rooms/hooks/statusline.ts` counts all of `runs`, with no `here` filter.

## Tried and ruled out
- Leaving out the current session, as the line first did because it was about the person's other sessions: the number then depends on where it is read.

## Watch out
- Only the running count includes this session. Which agents are blocked or need approval still leaves it out, since what this chat asks is already in this chat.
