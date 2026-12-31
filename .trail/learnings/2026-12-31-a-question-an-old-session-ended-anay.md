---
title: "A question an old session ended on leaves the pane when that session is archived, or a day after it closed"
author: Anay
date: 2026-12-31
cost: { minutes: 10, tokens: 202741 }
id: l-d56efa65
scope: repo
status: active
src: agent
touches:
  - plugin/hooks/asks.ts
  - plugin/rooms/hooks/house.tsx
  - plugin/rooms/hooks/house-decisions.ts
---

## Decided
Anay saw very old sessions still listed under decisions while the line above the prompt listed none. Two rules now clear them:
- A question goes once its session is archived in the desktop app, because archiving says the person is done with it.
- A closed session's question shows for one day, not three. On Anay's computer 12 of 13 came from closed sessions, and at least 6 were about pull requests already merged or closed.
- One that is blocked or waits for a go-ahead still shows for three days, and so does any question of a session that still runs.

The line above the prompt keeps its stricter rule on purpose, so it can list fewer than the pane.

## Tried and ruled out
- Showing only the latest question of each session: proposed and left out for now. Anay didn't find the explanation clear, so it is undecided, not rejected.
- Taking a chat that is missing from the app's list as archived: it may be deleted or only unknown, and its question can still be picked up in a new session. Only the app's own archived mark counts.

## Watch out
- Archived sessions are looked up only while the pane is open. In the Standard and Minimal views the line above the prompt doesn't check for them, so it can still name an archived session that was blocked.
- Hidden questions stay in their files for the full three days, so a session that is resumed or unarchived in that time shows its question again.

In the code: `CLOSED_KEPT_MS` and `inboxOf` in plugin/hooks/asks.ts; `archivedAsks` and `asksNow` in plugin/rooms/hooks/house.tsx; `unarchived` in plugin/rooms/hooks/house-decisions.ts.
