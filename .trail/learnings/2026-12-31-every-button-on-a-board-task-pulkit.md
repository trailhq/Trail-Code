---
title: "Every button on a board task has an icon, so a new one needs one too"
author: Pulkit
date: 2026-12-31
branch: feature/board-task-icons
id: l-0b3ba136
scope: repo
status: active
src: agent
touches:
  - CHANGELOG.md
  - plugin/rooms/hooks/house-board-tasks.ts
  - plugin/rooms/hooks/house-model.ts
  - plugin/rooms/hooks/house-pictures.ts
  - plugin/rooms/tests/board.test.tsx
---

## Decided
Rushabh saw that only Mark done had an icon on an open board task (#38, added by Karthik). Every button on a board task now has one, whoever has the task and once it is done too.

Claude chose that over taking Mark done's icon away. The todos in Home have icons on their buttons, and Pulkit's pull request for the rest of #38 (#1073) called what was left "icons on every button".

In the code: `rowOf` in plugin/rooms/hooks/house-board-tasks.ts, and `TOOL_PATHS` in plugin/rooms/hooks/house-pictures.ts for the drawings. A test in plugin/rooms/tests/board.test.tsx names each button's icon and fails for one with none.

## Watch out
- The names and boards that Assign and Move offer next have no icon on purpose: they are answers, not tools.
- In Home, a todo's link and its Assign or Give to… still have none.
- A terminal draws no icons, so look at this in the desktop app. To see it without installing the plugin, have a test in a copy of it print `await ui.drawn()` and turn that into a page: the icons come out exact, the spacing only close.
