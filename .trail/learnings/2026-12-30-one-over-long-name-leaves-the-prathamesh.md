---
title: "One over-long name leaves the whole Trail pane empty, so long row names are shortened with a hash"
author: Prathamesh
date: 2026-12-30
branch: claude/reverent-villani-15af3e
cost: { minutes: 1, tokens: 7028 }
id: l-cff40bca
scope: repo
status: active
src: agent
touches:
  - "plugin/rooms/hooks/house-model.ts#hoverScope"
  - plugin/rooms/hooks/house-kit.tsx
  - plugin/rooms/hooks/house-app.tsx
  - plugin/rooms/tests/house.test.tsx
---

## Decided
Prathamesh's pane was empty in the desktop app after the update to 0.35.0. Claude Code takes at most 64 characters as the name of a hover group, and refuses the whole pane when one is longer, not just that row. A row is named after the pull request, who asked and the room it was asked in, so one review request from another room was enough.

A long name is cut to 64 characters with a hash of the full one at its end, because two rows with the same hover group would light up together.

## Tried and ruled out
- Keeping only the end of the name: it drew, but two names that end alike would share a hover group.
- Shortening the row's key itself: keys have no such limit, and rows are opened and cleared by key.
- The same for the cards of people: a name in a room is 32 characters at most.

## Watch out
- A new hover group named after anything from outside (a pull request, a todo, a room) needs the same. Test it with a long repo name: the usual short samples never showed this.
- To find out why a pane is empty, draw it in a plugin test with the room data of the computer that shows it: the error gives the reason. That data holds real messages, so never commit it.

In the code: `hoverScope` in plugin/rooms/hooks/house-model.ts, used for `hover.scope`. The error reads "Box hover scope ... is not a string of 1 to 64 characters". Seen on Claude Code 2.1.358.
