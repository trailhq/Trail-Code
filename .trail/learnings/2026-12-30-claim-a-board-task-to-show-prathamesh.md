---
title: "Claim a board task to show who is on it, rather than telling the room"
author: Prathamesh
date: 2026-12-30
branch: claude/claim-before-telling
cost: { minutes: 67, tokens: 670223 }
id: l-fd58d088
scope: repo
status: active
src: agent
touches:
  - plugin/rooms/server/src/tools/board.mjs
  - plugin/skills/rooms/SKILL.md
---

## Decided
Prats asked on 2026-12-30 that claiming a task on the team's board be preferred over posting in the room. Claude had started work on ten open tasks and offered to list them in the room, because its chat couldn't claim. Prats said not to send it, and to claim them.

- When someone has Claude start on an open board task, that is their yes to claiming it. Claude claims it first and says so in one line. Claude chose this reading; the rule before was to claim only when asked.
- The room is for what a claim can't show, such as a question or a file others should stay out of.
- When Claude can't claim, it says why and leaves the claim to the person in the Boards tab.

In the code: the board tool's description in plugin/rooms/server/src/tools/board.mjs, the send tool's in tools/messages.mjs, and "The boards" in plugin/skills/rooms/SKILL.md. A test in board-tool.test.mjs holds all three.

## Tried and ruled out
- A message in the room listing who took what: the board still shows those tasks as open, and the message scrolls away.

## Watch out
- A chat that was open before an upgrade can keep an old server with no board tool, so it can't claim. A new chat can.
