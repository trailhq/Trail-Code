---
title: "One command opens Trail, and Trail's own mark replaces the coffee cup"
author: Anay
date: 2026-12-31
branch: anay/home-blocked-sessions
cost: { minutes: 20, tokens: 401791 }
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
- Home answers one question: which of my other sessions need me? Blocked comes first, then Needs your go-ahead, then teammates, then the rest. Anay asked for this on 2026-12-30: listing every turn that ended on a question showed 13 rows, none of them holding anything up.
- The session itself says which it is, when it writes its headline: blocked, go-ahead or neither. If it can't say, it is asked once more, and then the question stays in its chat.
- A session has one row: a prompt that is up, or else its last question that needs the person. Answering or clearing one takes the earlier ones along, or they would come up in its place.
- A teammate's row has their face and name, and a session's has a status mark and its name. This replaces the logo of where it came from, and brings back who asks in words, which Pulkit had taken off Minimal: Anay chose it for the new parts, as everything on Home is in Trail already.

In the code: `needsPerson` and `after` in `plugin/hooks/asks.ts`, `HOW` in `plugin/hooks/brief.ts`, `sectionsOf` and `collect` in `plugin/rooms/hooks/house-decisions.ts`, `rowMark` in `house-kit.tsx`.
- In Minimal, a teammate's row has their face and no name in words, because the face already says who asks and the name beside it says it twice. This corrects the line above that says face and name, and keeps to what Pulkit decided. A session's row keeps its name, because its mark says only how it stands.

In the code: `row` in `plugin/rooms/hooks/house-minimal.tsx`.

## Tried and ruled out
- Keeping the old name as a hidden alias: a registered command is one Claude sees and recommends.
- Another emoji in place of the cup in a terminal: none is Trail's mark, and it would take room from what the line says.
- Blocked or not, as one yes or no: a pull request ready to merge looked the same as an offer of more help.
- Dropping every question the session worked on past. A background turn does that with no word from the person, so a session that still waits would vanish.

## Watch out
- The computer hides the phone's text by matching the command's name, so renaming the command means changing `hidesRoomText` in `room-scene.ts` too, or the text shows twice.
- A new question shows after about ten seconds, once its session has said what it is.
- What a shared session asks, and who has full access to it, must stay on Home whatever a session says: that row is where access is turned off.
