---
title: "One command opens Trail, and Trail's own mark replaces the coffee cup"
author: Anay
date: 2026-12-31
branch: anay/home-blocked-sessions
cost: { minutes: 10, tokens: 234000 }
id: l-f8b71ab5
scope: repo
status: active
src: agent
touches:
  - CHANGELOG.md
  - README.md
  - plugin/rooms/README.md
  - plugin/rooms/hooks/background.ts
  - plugin/rooms/hooks/check-inbox.mjs
  - plugin/rooms/hooks/check-inbox/background.mjs
  - plugin/rooms/hooks/check-inbox/checks.mjs
  - plugin/rooms/hooks/check-inbox/session-start.mjs
  - plugin/rooms/hooks/check-inbox/setup.mjs
  - plugin/rooms/hooks/check-inbox/status.mjs
---

## Decided
- /inbox is the only command that opens Trail. The old Coffeehouse name was still offered beside it, and sessions told people to type the old one, because Claude suggests whatever command is registered.
- On a phone, /inbox now answers with the room as text, which only the old command did.
- Trail's own mark stands wherever the cup did. A terminal draws no pictures, so the line above the prompt is words alone there; the button at its end already names Trail.

In the code: `startRoom` and the one `command.run` hook in `plugin/rooms/hooks/room.tsx`; `TRAIL_SVG` in `house-pictures.ts`; the `AbovePrompt` render in `statusline.ts`.

## Tried and ruled out
- Keeping the old name as a hidden alias: a registered command is one Claude sees and recommends.
- Another emoji in place of the cup in a terminal: none is Trail's mark, and it would take room from what the line says.

## Watch out
- The computer hides the phone's text by matching the command's name, so renaming the command means changing `hidesRoomText` in `room-scene.ts` too, or the text shows twice.
