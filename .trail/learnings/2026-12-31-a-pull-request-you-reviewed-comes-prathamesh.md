---
title: A pull request you reviewed comes back to Decisions only when someone asks again
author: Prathamesh
date: 2026-12-31
branch: claude/reviewed-pr-a25d63
id: l-c2a4accf
scope: repo
status: active
src: agent
touches:
  - plugin/rooms/hooks/house-decisions.ts
  - plugin/rooms/server/src/github-asks.mjs
---

## Decided
Prathamesh chose this: new commits alone don't bring a pull request back under Decisions once the person has reviewed it. Being asked for the review again does, because then someone needs an answer from them. Coming back on a push read as if no review had ever been started.

One only pushed to since the review shows in Todos, under Needs your review, for people who have Todos on. This partly reverses pull request 994, which put it in Decisions on every push.

When it does come back, the row says it was reviewed before and offers the session that reviewed it ahead of a new one.

## Tried and ruled out
- Bringing it back on every push, as 994 did: an author may push many times, and none of those pushes asks the reviewer for anything.

## Watch out
- With Todos off, a reviewed pull request that is only pushed to shows nowhere in the pane. That comes with this choice.
- A second request for the same review used to replace the entry that said it was reviewed. The server now keeps both facts, so don't merge the two reads into one again.

In the code: `asksWaiting` and `reviewedIn` in plugin/rooms/hooks/house-decisions.ts, and `reviewedFrom` in plugin/rooms/server/src/github-asks.mjs.
