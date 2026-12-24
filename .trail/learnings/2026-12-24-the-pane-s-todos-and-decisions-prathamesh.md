---
title: "The pane's Todos and Decisions show only the room you're in, and the name at the top is where you change it"
author: Prathamesh
date: 2026-12-24
branch: claude/pane-this-repo
id: l-e02ed09f
scope: repo
status: active
src: agent
touches:
  - CHANGELOG.md
  - plugin/rooms/hooks/check-inbox/for-you.mjs
  - plugin/rooms/hooks/check-inbox/status.mjs
  - plugin/rooms/hooks/house-app.tsx
  - plugin/rooms/hooks/house-decisions.ts
  - plugin/rooms/hooks/house-local.ts
  - plugin/rooms/hooks/house-terminal.tsx
  - plugin/rooms/hooks/house.tsx
  - plugin/rooms/hooks/room-scene.ts
  - plugin/rooms/server/src/feed.mjs
---

## Decided

- Todos and Decisions list what the room on screen puts to you, and nothing from your other rooms. They used to gather every room's, so in one repo all of the list could be about others. The person using it asked for this repo only, with the dropdown at the top as the way to another.
- What waits in the other rooms is a count under Todos that opens that dropdown. The dot beside the room's name, the counts in the dropdown and the line above the prompt stay as they were, so nothing asked elsewhere goes unseen.
- In Trail, a decision is one that is pending on you, and not a record of past ones.
- A todo typed into the list Trail keeps on this computer belongs to the room it was typed in.

In the code: `askedHere` and `askedAll` in `plugin/rooms/hooks/house-decisions.ts`; `followUps` in the same file; `place` on a todo and `others` in `plugin/rooms/server/src/feed.mjs`.

## Tried and ruled out

- Leaving out the other rooms' requests where they are gathered: a todo here can be about a pull request whose review was asked for in another room, and it needs that request to offer the review.
- Hiding every todo that isn't marked for this room: ones typed before this carry no room, and a room can be left. Those show everywhere, so none is lost.

## Watch out

- A board from another tool names no room, so its todos still show in every room.
- Your own sessions that stopped on a question are listed by the room their folder is in. One held up until you answer is in Decisions from any folder, because it is pending on you wherever it runs.
- Choosing a room in the dropdown moves the session there, Claude included. It isn't only a look.
