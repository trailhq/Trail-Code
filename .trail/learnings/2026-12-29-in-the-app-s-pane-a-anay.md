---
title: "In the app's pane, a press that sits beside a row's title needs a box that keeps its width"
author: Anay
date: 2026-12-29
branch: decisions-pane-real-data
id: l-add3423e
scope: repo
status: active
src: agent
touches:
  - CHANGELOG.md
  - plugin/rooms/hooks/house-app.tsx
  - plugin/rooms/hooks/house-items.ts
  - plugin/rooms/server/src/moves.mjs
  - plugin/rooms/server/test/moves.test.mjs
  - plugin/rooms/tests/own-todos.test.tsx
  - plugin/rooms/tests/surface-allowlist.ts
---

## Decided
The desktop app shrinks a press that sits straight in a row, even when the box inside it says not to. So each one beside a title sits in a box of its own that doesn't shrink, and the title is what gives way. What ends a row is also cut to a short length, since a session's whole name would leave the title no room; the opened row says it in full.

An item's name comes from the message's own words. A "Can you?" alone is about the sentence before it, and "reply here with ..." is only how to answer, so neither is ever the name.

In the code: `titled` and `row` in `plugin/rooms/hooks/house-app.tsx`, `shortDetail` in `plugin/rooms/hooks/house-items.ts`, `askTitle` in `plugin/rooms/server/src/moves.mjs`.

## Tried and ruled out
- Taking a bare "Can you?" as the name only when no other request follows: a real message had a later "please keep ... up", and that aside became the name.
- Trusting made-up rows: with short names and short titles the layout looked right.

## Watch out
- Pane tests read the drawn tree, not pixels, so they can't see wrapping. The test checks that no press sits bare in a row instead.
- Before changing how names are worked out, run the old and new code over the messages already on your computer and read what differs. Keep those messages out of tests and pull requests: they are private.
