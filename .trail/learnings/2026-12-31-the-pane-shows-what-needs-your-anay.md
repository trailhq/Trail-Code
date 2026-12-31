---
title: "The pane shows what needs your decision, and drops lists of what you wait on from others"
author: Anay
date: 2026-12-31
branch: claude/remove-activity-tab-bfc0ef
cost: { minutes: 1, tokens: 127590 }
id: l-924a60f2
scope: repo
status: active
src: agent
---

## Decided
- The user's call: "We just need to be aware of what decisions i want." So the Activity tab goes, because its questions, review requests and pull request feedback are all in Home's decisions, and a second list makes people check two places.
- Waiting on (what you asked others and have no answer to) is dropped with it, not moved into Home, because nothing in it needs the person.
- Keep "Reconnecting…" on Home. Without it, a dropped connection leaves an old list, or "Nothing is waiting on you", looking current.

## Tried and ruled out
- Moving Waiting on into Home before removing the tab: built first, then dropped at the user's choice.

## Watch out
- Nudge and Done on an opened message of your own are part of the room, not of that list, and use the stored list of what you stopped waiting on. Don't remove those as leftovers.
- One old switch turned on both Activity and Rooms. Read it for Rooms alone.
- A question to the whole room, and an answer to your own question, count as something to read, not a decision.

In the code: `DECIDED` in house-decisions.ts, `openedTools` in house-model.ts, `STOPPED_KEY` in house.tsx, all under plugin/rooms/hooks/.
