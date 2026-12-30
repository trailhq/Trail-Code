---
title: "A pane that opens and then goes blank was refused by Claude Code, and drawing it in a test with the real room data says why"
author: Anay
date: 2026-12-30
branch: fix/pane-blank-long-row
id: l-da3c3705
scope: repo
status: active
src: agent
touches:
  - plugin/rooms/tests/long-rows.test.tsx
  - plugin/rooms/hooks/house-model.ts
---

## Decided
When the pane says "trail has not drawn in this pane" after showing "Reading the room…", Claude Code has refused what Trail drew. One value it doesn't accept anywhere in the pane blanks all of it. The quickest way to the cause is to draw the pane in the plugin's test kit with that person's own room data: the kit prints the reason, which the desktop app doesn't show.

The first case, in 0.35.0, was a hover name past 64 characters. It was built from a row's key, which grows with the repo, person, room and folder. Long ones are now cut and end in a hash of the whole, so rows that start alike stay apart.

In the code: save the output of `check-inbox.mjs status --pane` in the person's folder, answer `process.run` with it in a test like `plugin/rooms/tests/long-rows.test.tsx`, and run `claude plugin test` on a copy of the plugin holding only that test. Pass every hover scope made from a key through `scopeOf` in `plugin/rooms/hooks/house-model.ts`.

## Tried and ruled out
- An old plugin version, or a restart: new sessions on the newest version went blank too.
- The app's own log: it had no line about the refused pane.
- A slow or failing read of the room: it took 0.2 seconds and gave no error.
- Only cutting the long name: rows from the same repo then share one, and pointing at a row shows the others' titles.

## Watch out
- It depends on the person's data, so it can work for the whole team and be blank for one person. Requests from other folders' rooms make the longest keys.
- Real room data has teammates' messages in it. Keep it out of the repo and make up the names in the test.
