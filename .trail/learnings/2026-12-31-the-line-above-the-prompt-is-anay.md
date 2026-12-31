---
title: The line above the prompt is about your agents; the pane keeps its design
author: Anay
date: 2026-12-31
branch: anay/home-blocked-sessions
cost: { minutes: 1, tokens: 122104 }
id: l-9224c535
scope: repo
status: active
src: agent
touches:
  - plugin/rooms/hooks/statusline.ts
  - plugin/hooks/brief.ts
  - plugin/rooms/hooks/house-kit.tsx
  - plugin/rooms/hooks/room.tsx
---

## Decided
- The line above the prompt is about the person's own sessions: which are blocked or need approval, and with none, how many are at work. What teammates say stays off it, because Anay wants the line to answer "are my agents waiting on me?", and the pane and toasts already carry what people say.
- The pane stays as it was, except that a teammate's face replaces the coffee cup on their rows, because the face says who asks and the cup said only that it came from a room.
- A session says whether it is blocked, wants a go-ahead or neither when it writes its headline, because one yes-or-no made a pull request ready to merge look the same as an offer of more help.
- /inbox is the only command that opens Trail, because Claude recommends whatever command is registered, so the old name kept being suggested.

In the code: `withAgents` and `headline` in `plugin/rooms/hooks/statusline.ts`, `needs` in `plugin/hooks/brief.ts`, `fromIcon` in `plugin/rooms/hooks/house-kit.tsx`, `startRoom` in `plugin/rooms/hooks/room.tsx`.

## Tried and ruled out
- Regrouping Home into Blocked, Needs your go-ahead and From teammates, with one row a session: Anay had asked for this on the line above the prompt, not in the pane, so it was taken out before it merged.
- Keeping the old command as a hidden alias: a registered command is one Claude sees and recommends.

## Watch out
- "Toolbar" means the line above the prompt, and "the right side" means the pane. Ask which one before changing either.
- The pane opens on a teammate's new answer. The line used to feed that, so it is read from the room itself (`answerIn`).
- The computer hides the phone's text by matching the command's name, so renaming the command means changing `hidesRoomText` in `room-scene.ts` too, or the text shows twice.
