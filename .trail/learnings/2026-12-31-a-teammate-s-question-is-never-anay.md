---
title: "A teammate's question is never answered in someone's name without their yes"
author: Anay
date: 2026-12-31
branch: anay/remove-auto-answer
cost: { minutes: 24, tokens: 520647 }
id: l-75206e51
scope: repo
status: active
src: agent
touches:
  - ".github/workflows/ci.yml"
  - CHANGELOG.md
  - plugin/rooms/README.md
  - plugin/rooms/hooks/check-inbox/status.mjs
  - plugin/rooms/hooks/feed-todos.mjs
  - plugin/rooms/hooks/house-artifact-list.ts
  - plugin/rooms/hooks/house-decisions.ts
---

## Decided

In a person's own sessions, every question from a teammate waits on Home for them, in auto too. Their Claude may draft a reply; only the person sends it. The automatic answers mostly said the question had been passed on, or answered it in a way the person hadn't approved, so they didn't help whoever asked.

What still goes out without a yes, on purpose:
- a room agent's answers, because it answers under its own name and its user set it up for that;
- answers in a session shared live, because sharing it was the yes;
- a review someone asked for, posted when auto is on or its asker is always allowed.

"Always allow" someone means what you ask to send them goes without a second question. It says nothing about their questions.

## Tried and ruled out

- A setting to turn automatic answers on per person (the Rules page). It was removed with the feature: one more thing to understand, for answers nobody wanted.
- Sending "I've passed this to them" at once. It closes the question for whoever asked and tells them nothing.

## Watch out

- The words Claude reads describe this in several places: the send tool, the server's instructions, the session's first line and the rooms and mode skills. Change them together, or an installed Claude is told to answer by itself and then has the send refused.
- The old switch is still read and written, for older versions of the plugin on the same computer. Don't treat it as permission to answer.
- Tests that need automatic answers must use a room agent's folder; the usual folder is the person's own session.

In the code: `answersHere` and `autoHere` in plugin/rooms/server/src/mode.mjs, `postsReviewFor` in people.mjs, `draftInBackground` in hooks/statusline.ts.
