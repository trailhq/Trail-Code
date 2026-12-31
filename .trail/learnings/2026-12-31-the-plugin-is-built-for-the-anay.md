---
title: "The plugin is built for the Claude desktop app only, with one pane layout"
author: Anay
date: 2026-12-31
branch: feature/plugin-app-first
cost: { minutes: 20, tokens: 837185 }
id: l-3ac5e775
scope: repo
status: active
src: agent
touches:
  - plugin/rooms/hooks/statusline.ts
  - plugin/rooms/hooks/room-scene.ts
  - plugin/rooms/hooks/surface.ts
---

## Decided
- The Claude Code plugin is built for the Claude desktop app only. Anay's call: most people who use Trail use it there, and a second layout had to be designed, coded and tested for every pane change. The Trail pane keeps one layout, the app's.
- A terminal session gets no message and no block: `/house` there still opens the pane, drawn as in the app, unsupported. A guard would be one more terminal special case to look after.
- Code that asks whether a person is at the session stays, though it says "terminal". Hooks, wakes and consent use it to tell a person from an unattended run.
- Room agents and pull request reviews stay as they were: they run `claude` in a window of their own, which has nothing to do with how the pane is drawn.
## Watch out
- Some headings in the app are pictures, so a test that looks for their words as text finds nothing. Check a line under them instead.
- A terminal session still counts as one that draws the pane, so `/house` doesn't also print the room as text there.

In the code: removed `house-terminal.tsx`, `pane-rows.ts`, `check-surfaces.mjs` and the surface parity tests from `plugin/rooms/`. Kept `isInteractive` and `session.terminal` in `plugin/rooms/hooks/statusline.ts`, `DRAWS_PANE` in `plugin/rooms/hooks/room-scene.ts`, and `docksPanes` in `plugin/rooms/hooks/surface.ts`.
