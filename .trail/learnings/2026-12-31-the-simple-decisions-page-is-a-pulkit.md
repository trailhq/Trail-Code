---
title: "The simple Decisions page is a view people pick in Settings, and the page as it was stays for everyone else"
author: Pulkit
date: 2026-12-31
branch: feature/minimal-view
id: l-e0630241
scope: repo
status: active
src: agent
touches:
  - CHANGELOG.md
  - plugin/hooks/asking.ts
  - plugin/hooks/asks.ts
  - plugin/rooms/hooks/house-decisions.ts
  - plugin/rooms/hooks/house-model.ts
  - plugin/rooms/hooks/house-pictures.ts
  - plugin/rooms/hooks/house-screens.tsx
  - plugin/rooms/hooks/house.tsx
  - plugin/rooms/tests/house-decisions.test.ts
  - plugin/rooms/tests/house.test.tsx
---

## Decided
- Pulkit asked on 2026-12-30 for the simplest Decisions page there could be, tried it in the Claude app over an evening, then had it moved under View in Settings, as Minimal. Everyone has Standard, the page as it was, until they pick the other.
- A row is a logo, a title and its age, and a click goes to the session. What has none gets one started on it, which asks before it posts anything.
- The newest is on top, because with the oldest there a question nobody goes back to stays over every new one.
- A short question with no headline has its session's name in front. Alone, "What should I do first?" said nothing.
- With no tabs, Boards and Rooms are in the header's menu. The tabs were the only way to either.
- Both views draw the same list, so what counts as a decision is settled once.

## Tried and ruled out
- The simple page in place of the old one, for everybody. Built first, it would have taken out answering in the pane and the list of what is running, both added by teammates that week.
- Who asks, in words, on each row. Pulkit had it taken off; the logo went with it and was asked back.
- The whole of a long title under the list on hover: it read as a stray line.

## Watch out
- The same evening the pane was cut down to one layout, so that a change isn't designed and tested twice. This is a second Home: keep it small, and put what a decision is, or where it leads, in the part both views share.
- With no answers in the pane, what someone in a shared session wants is asked again in the chat. Put away once, the pane was the only place left to answer it.

In the code: `line` on each decision and `minimalModel` in plugin/rooms/hooks/house-decisions.ts, drawn by plugin/rooms/hooks/house-minimal.tsx; `askShare` in plugin/hooks/asking.ts.
