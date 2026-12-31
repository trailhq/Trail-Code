---
title: "A Remove is asked again right where it was pressed, in red, with Cancel beside it"
author: Prathamesh
date: 2026-12-31
branch: claude/nervous-hofstadter-51587b
cost: { minutes: 11, tokens: 259347 }
id: l-35fad10a
scope: repo
status: active
src: agent
touches:
  - plugin/rooms/hooks/house-board-tasks.ts
  - plugin/rooms/hooks/house-kit.tsx
  - plugin/rooms/hooks/house.tsx
---

## Decided
Prathamesh removed a board on 2026-12-30 and found the confirming button in another place from Remove, which was confusing. They asked for it in the same place as the button that was pressed, in red, and for a removed board to just disappear.

- Remove on a board becomes a red "Remove it" in its own spot, with Cancel after it. The cross on a task does the same at the end of its line, with Cancel before it so the red one is where the cross was. Claude did the task too, so the two ask the same way.
- A board that is removed goes from the list with no message. A failure still says why.
- What will happen (for everyone, and where the tasks go) stays as a line of words under it.

In the code: `sureOf` in plugin/rooms/hooks/house-board-tasks.ts, `danger` on an `Action`, drawn by `toolWords` in plugin/rooms/hooks/house-kit.tsx.

## Watch out
- With both in one spot, the second click of a double click lands on the red one. The pane ignores one that comes within half a second of the first (`SURE_MS` in plugin/rooms/hooks/house.tsx), so a test has to let time pass between the two presses.
- In a terminal the pressed button is gone once it is asked, so the keyboard is moved to Cancel, or it falls back to the prompt.
- "board isn't available in this session" on a press means the chat's Trail server is older than its pane, and nothing was changed. That is #1078, not this.
