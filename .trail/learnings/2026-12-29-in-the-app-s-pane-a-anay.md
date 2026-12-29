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
  - plugin/rooms/hooks/house-decisions.ts
  - plugin/rooms/hooks/house-model.ts
  - plugin/rooms/hooks/house-terminal.tsx
---

## Decided
The desktop app shrinks a press that sits straight in a row, even when the box inside it says not to. So each one beside a title sits in a box of its own that doesn't shrink, and the title is what gives way. What ends a row is also cut to a short length, since a session's whole name would leave the title no room; the opened row says it in full.

An item's name comes from the message's own words. A "Can you?" alone is about the sentence before it, and "reply here with ..." is only how to answer, so neither is ever the name.

In the code: `titled` and `row` in `plugin/rooms/hooks/house-app.tsx`, `shortDetail` in `plugin/rooms/hooks/house-items.ts`, `askTitle` in `plugin/rooms/server/src/moves.mjs`.
In a terminal, Review and Review all start an agent in the background of the chat, one for each pull request. It has a context of its own, so a review still never runs in a chat about something else, and it works for every row: asked in a room, asked on GitHub, or a todo. Its report goes to the chat, where the person reads it and says post. The desktop app still opens a session.

What is under way is kept for that session alone, since the agent ends with it.

In the code: `reviewBehind` and the `agent.report` hook in `plugin/rooms/hooks/house.tsx`, `agent` and `ended` on `WorkStarted` in `house-model.ts`.

## Tried and ruled out
- Taking a bare "Can you?" as the name only when no other request follows: a real message had a later "please keep ... up", and that aside became the name.
- Trusting made-up rows: with short names and short titles the layout looked right.
- Trail's own tmux review runner, for a press in the pane: it takes only requests sent in a room, only where tmux is installed, and it posts by itself for people who let Trail answer without them. A press in the pane promises that nothing is posted.
- Handing the report to the chat as if the person had typed it: it carries words from someone else's pull request.

## Watch out
- Pane tests read the drawn tree, not pixels, so they can't see wrapping. The test checks that no press sits bare in a row instead.
- Before changing how names are worked out, run the old and new code over the messages already on your computer and read what differs. Keep those messages out of tests and pull requests: they are private.
- An agent's own call to post is refused already; only the person's word, or Post the review in the pane, posts.
- Tests can't give a started agent an id: Claude Code sets it and drops one a mock returns. Start such a test from a review already under way.
- Review all starts every review at once, with no limit.
