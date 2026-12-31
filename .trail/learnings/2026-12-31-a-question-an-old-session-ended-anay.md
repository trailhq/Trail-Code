---
title: "A question an old session ended on leaves the pane when that session is archived, or two days after it was asked if the session is closed"
author: Anay
date: 2026-12-31
branch: anay/old-session-decisions
cost: { minutes: 16, tokens: 32498 }
id: l-f8bcf8d5
scope: repo
status: active
src: agent
touches:
  - CHANGELOG.md
  - plugin/hooks/asks.ts
  - plugin/rooms/hooks/house-decisions.ts
  - plugin/rooms/hooks/house-model.ts
  - plugin/rooms/hooks/house.tsx
  - plugin/rooms/tests/house.test.tsx
  - test/plugin-inbox.test.ts
---

## Decided
Anay saw very old sessions still listed under decisions while the line above the prompt listed none. Two rules now clear them:
- A question goes once its session is archived in the desktop app, because archiving says the person is done with it.
- A closed session's question shows for two days, not three. It was first set to one day; others recommended two, and Anay chose that before it merged.
- One that is blocked or waits for a go-ahead still shows for three days, and so does any question of a session that still runs.

The line above the prompt keeps its stricter rule on purpose, so it can list fewer than the pane.

## Tried and ruled out
- Showing only the latest question of each session: left out for now, undecided rather than rejected.
- Taking a chat that is missing from the app's list as archived: it may be deleted or only unknown. Only the app's own archived mark counts.

## Watch out
- A deleted session is told apart by its conversation being gone from disk, which is Aman's change, merged with this one. Aman's learning says an archived session's question stays: the disk check still leaves it, and the pane now takes it out by the app's archived mark.
- Archived sessions are looked up only while the pane is open, so in the Standard and Minimal views the line above the prompt can still name one that was blocked.
- Hidden questions stay in their files for three days, so a session resumed or unarchived in that time shows its question again.

In the code: `CLOSED_KEPT_MS` and `inboxOf` in plugin/hooks/asks.ts; `archivedAsks` and `asksNow` in plugin/rooms/hooks/house.tsx; `unarchived` in plugin/rooms/hooks/house-decisions.ts.
