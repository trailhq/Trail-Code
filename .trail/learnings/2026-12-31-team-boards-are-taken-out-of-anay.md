---
title: "Team boards are taken out of Trail, code and all, until we know what they are for"
author: Anay
date: 2026-12-31
branch: anay/remove-board
cost: { minutes: 1, tokens: 4755 }
id: l-34710bf6
scope: repo
status: active
src: agent
touches:
  - relay/src/index.js
  - relay/src/protocol.js
  - plugin/rooms/hooks/house-screens.tsx
  - plugin/rooms/hooks/house-artifact-list.ts
  - plugin/skills/rooms/SKILL.md
---

## Decided
Feedback was that Trail should be minimal, and nobody could say yet what the team room's boards were for. Anay had them removed on 2026-12-30: the tab, the tasks on Home, Claude's tool for them, the relay's part and the learnings about them.

The code is deleted, not hidden. Anay's reason is that leftover code and notes fill later coding sessions with context they don't need, and a tool nobody needs makes an installed Claude less sure which one to call.

What was already on boards stays on the relay, unread. Deleting it is a separate decision that nobody has made.

One choice from a removed learning still holds. What Claude asks when it ends its turn is under Decisions and counts in Home's number, as Karthik chose on 2026-12-29.

## Tried and ruled out
- Leaving the code in and marking it "don't refer to this", or only switching the tool off: sessions working in this repo would still find it and read it.

## Watch out
- A person's own todo list kept on claude.ai is also called a board in places. It is a different thing and it stays. Its file was renamed so the two aren't mixed up.
- Relay storage version 14 was the boards. Some live rooms have it, so the next version must be 15, or those rooms would skip it.
- An older Trail drops the tab by itself once the relay stops saying it keeps boards, so the relay has to be deployed for that.

In the code: the version note is in relay/src/index.js, the relay's list is `FEATURES` in relay/src/protocol.js, and the personal list is plugin/rooms/hooks/house-artifact-list.ts.
