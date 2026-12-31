---
title: "The plugin is built for the desktop app, and a terminal draws the same pane with no special handling"
author: Anay
date: 2026-12-31
branch: feature/plugin-app-first
cost: { minutes: 6, tokens: 36575 }
id: l-ff6e4532
scope: repo
status: active
replaces: l-3ac5e775
src: agent
touches:
  - AGENTS.md
  - CHANGELOG.md
  - plugin/rooms/hooks/house-app.tsx
  - plugin/rooms/hooks/house-board-tasks-view.tsx
  - plugin/rooms/hooks/house-decisions.ts
  - plugin/rooms/hooks/house-kit.tsx
  - plugin/rooms/hooks/house-model.ts
  - plugin/rooms/hooks/house-pictures.ts
  - plugin/rooms/hooks/house-scene.ts
  - plugin/rooms/hooks/house-screens.tsx
---

## Decided
- The Claude Code plugin is built for the Claude desktop app, and the terminal stays supported: it draws the same pane, with no special handling. Anay corrected the earlier learning, which said the terminal was unsupported. The reason for one layout holds: most people use the app, and a second one had to be designed, coded and tested for every pane change.
- So a pane that breaks in a terminal is a bug, to fix in the one layout. A pane that only looks plainer there is not: pictures are left out, and that is fine.
- Code that asks whether a person is at the session stays, though it says "terminal". Hooks, wakes and consent use it to tell a person from an unattended run.
- Room agents and pull request reviews stay as they were: they run `claude` in a window of their own, which has nothing to do with how the pane is drawn.
## Watch out
- Some headings are pictures, so a test that looks for their words as text finds nothing, and a terminal shows no heading there. Check a line under them instead.
- Don't write that the terminal is dropped or unsupported in docs, the changelog or a PR.

In the code: `plugin/rooms/hooks/house-kit.tsx` leaves pictures out where there are none to draw. `isInteractive` and `session.terminal` in `plugin/rooms/hooks/statusline.ts`, and `DRAWS_PANE` in `plugin/rooms/hooks/room-scene.ts`, are kept.
