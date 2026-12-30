---
title: "One Inbox tab holds what waits on you and what you have to do, and the room's Board feeds its tasks"
author: Karthik
date: 2026-12-30
branch: feature/house-board
id: l-51e731e3
scope: repo
status: active
replaces: l-74d66ffd
src: agent
touches:
  - ".github/workflows/ci.yml"
  - CHANGELOG.md
  - plugin/rooms/README.md
  - plugin/rooms/hooks/check-inbox/status.mjs
  - plugin/rooms/hooks/house-app.tsx
  - plugin/rooms/hooks/house-decisions.ts
  - plugin/rooms/hooks/house-model.ts
  - plugin/rooms/hooks/house-pictures.ts
  - plugin/rooms/hooks/house-scene.ts
  - plugin/rooms/hooks/house-screens.tsx
---

## Decided
The pane's tabs are Inbox, Board and Rooms. Inbox has two groups. Decisions is what waits on the person's answer, and Tasks is what they have to do: their own todos, ones Claude added, and what is assigned to them on the Board. Karthik chose this on 2026-12-29, built on main after the single tab from 0.34.0 was reverted.

What Claude asks when it ends its turn is under Decisions too, "for now", and counts in Inbox's number. This goes the other way from the earlier learning that moved those questions out of Decisions.

How a todo keeps its linked sessions stays exactly as it is. A Board task uses the same Work on it and Open the session.
The Board's records live in a table of their own on the relay, not as messages in the main room. Karthik chose this on 2026-12-29 after seeing the message version, which was never shipped. There is one Board for the whole house for now; the table already has a place for a room's own Board and its key version, so that can come later without changing the table.

The relay sees each record's state, number, dates and who added, has and last changed it. Title, note, link and the reason for closing are encrypted. It needs the first part to refuse a late claim and to check who may reword or remove one.

A change names the version it was made from. The relay refuses one made from an older version and sends back the record as it is now. The plugin asks again by itself only when who has it and its state are the same as before.

In the code: relay/src/board.js, plugin/rooms/server/src/board-link.mjs.

## Tried and ruled out
- A Board that only adds rows to the old Decisions groups, and one beside separate Todos and Decisions tabs. Both were built and replaced by this.
- "Continue in this chat" as a second button on Board tasks: Work on it already does that where the app can't start a session.
- Each change as an encrypted message in the main room, with every computer working out the Board from them. It needed no new storage, but shared the room's 10,000 message limit with chat, never got shorter, and left each computer to enforce who may change what.

## Watch out
- The team reverted a single tab once, so agree on Inbox with them before this merges.
- A closing offer ("want me to post it?") now shows as a decision again. If that annoys people, the rows can go back to the top of Tasks.
- A Board task's session link is on the person's computer only and lasts a day, since the Board has nowhere to keep it.

In the code: `askedModel` and `tasksModel` in plugin/rooms/hooks/house-decisions.ts split one list in two; `boardTasks` is in plugin/rooms/hooks/house-records.ts.
- Relays that teams run themselves must be updated before their Board tab appears. An older relay is never sent these requests.
- People are stored by display name. Someone signed in with GitHub keeps their records through a rename; someone who isn't doesn't.
- No history of changes is kept, only who changed a record last and when.
