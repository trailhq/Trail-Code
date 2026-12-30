---
title: "On a busy computer the pane's tests fail by timing out, so run them in parts from a copy before blaming a change"
author: Prathamesh
date: 2026-12-30
branch: claude/home-same-look-fe2f3f
cost: { minutes: 15, tokens: 331789 }
id: l-a43a6bd3
scope: repo
status: active
src: agent
touches:
  - CHANGELOG.md
  - plugin/rooms/hooks/house-app.tsx
  - plugin/rooms/hooks/house-kit.tsx
  - plugin/rooms/hooks/house-terminal.tsx
  - plugin/rooms/tests/house.test.tsx
  - plugin/rooms/tests/surface-parity.test.tsx
---

## Decided
When pane tests fail while other sessions are using the computer, look at the reason first. With the load average between 45 and 90, an unchanged checkout had 39 failures: 37 were tests passing their 5 second limit, and 2 were whole files stopped for running too long. The same tests passed once the load dropped or the limit was longer.

Run the files in parts, each from its own copy of the plugin, and give tests a longer limit only in that copy. The repo's tests keep their own limit.

## Tried and ruled out
- Splitting the test that compares the app with the terminal into every third case: all of the terminal cases failed, because they read what the app case before them recorded. Run that file whole.
- Running three groups of files at once with the usual limit: still timed out under that load.

## Watch out
- `claude plugin validate` fails on main too, with five "is not declared" errors, so compare with main before treating it as yours.

In the code: `claude plugin test` takes only a folder; a test's limit is `test(name, { timeout: 60000 }, body)`; the file to run whole is plugin/rooms/tests/surface-parity.test.tsx, and the slowest is plugin/rooms/tests/house.test.tsx.
