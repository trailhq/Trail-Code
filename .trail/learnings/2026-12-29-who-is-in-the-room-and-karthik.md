---
title: "Who is in the room, and a teammate's arrival, show on Rooms and never on Decisions or Activity"
author: Karthik
date: 2026-12-29
branch: fix/whos-here-on-rooms
id: l-b9fe390b
scope: repo
status: active
src: agent
touches:
  - CHANGELOG.md
  - plugin/rooms/hooks/house-app.tsx
  - plugin/rooms/hooks/house-model.ts
  - plugin/rooms/hooks/house-screens.tsx
  - plugin/rooms/hooks/house-terminal.tsx
  - plugin/rooms/hooks/house.tsx
  - plugin/rooms/tests/house.test.tsx
  - plugin/rooms/tests/surface-allowlist.ts
  - plugin/rooms/tests/surface-parity.test.tsx
---

## Decided
Decisions is only for what waits on you, so who's here belongs on Rooms, even with the Activity tab on. A teammate's arrival, the first invite and "You're in" go there too, and starting or joining a room opens Rooms, so whoever started one sees the first teammate arrive without switching tabs. With the Rooms tab turned off in Settings, the arrival, invite and "You're in" fall back to the first screen, and who's here shows nowhere.

## Tried and ruled out
Moving who's here to Rooms but leaving it on Activity, and greeting arrivals on Decisions: people looking for who is around had to check more than one tab, and the greeting sat among things to answer.

## Watch out
The read that finds the folder in a room starts the pane over at home, so the move to Rooms has to come after it.
In the code: `toHello` and `inNow` in plugin/rooms/hooks/house.tsx; `hello` and `happening` in plugin/rooms/hooks/house-screens.tsx.
