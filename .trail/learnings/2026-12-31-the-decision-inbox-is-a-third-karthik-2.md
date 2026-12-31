---
title: "The Decision Inbox is a third view of the pane, called Cards: only your own sessions, a cog for Settings, and one line above the message box"
author: Karthik
date: 2026-12-31
branch: worktree-slim-inbox-todos
cost: { minutes: 11, tokens: 131957 }
id: l-9d91763b
scope: repo
status: active
replaces: l-522f1e4f
src: agent
touches:
  - plugin/rooms/hooks/house-cards.tsx
  - plugin/rooms/hooks/house-decisions.ts
  - plugin/rooms/hooks/house-screens.tsx
  - plugin/rooms/hooks/house.tsx
  - plugin/rooms/hooks/statusline.ts
---

## Decided
Karthik chose on 2026-12-31 to add the Decision Inbox as a third view under Settings, beside Standard and Minimal, called Cards. Its one job is to make the person aware that one of their own sessions is blocked, and take them there. It is designed for the Claude desktop app.
- Only their own sessions have a card. Teammates' questions aren't in this view, because an inbox of both hides which of your agents stands still.
- Its top row has the name and a cog for Settings, in place of a menu with Rooms, Visit your room and How to use Trail.
- The line above the message box is one row. While decisions wait it is their count alone; with none it is the room's line, and a press on "Alex asked you" opens that question, since nothing else in the view leads there.
- The count and /inbox always open the cards, also when a teammate's answer is waiting.
- A card doesn't answer: the session has the full question, plan or command.
- Titles are the agent's own words, cut to 70 characters, with More. Whether to rewrite them is for the team to discuss.
- Questions at the end of finished work come last, because nothing is held up by them.

In the code: `cardsModel` in house-decisions.ts, house-cards.tsx, `cardsRow` in house-screens.tsx, `openHouse` and `pendingLine` in house.tsx, the first `AbovePrompt` hook in statusline.ts.

## Tried and ruled out
- A teammate's line under the count. Karthik saw two rows with two counts and two /inbox buttons, and called them conflicting.
- The ⋯ menu. The app draws the pane only as tall as what it holds and cuts off the rest, so under a short list the menu lost Settings.
- A cut-down plugin with everything else hidden. It took rooms and Settings from everyone, and conflicted with main in five places within a day.
- A cross at the top right, above the chevron: reaching for the chevron could remove the card.

## Watch out
- A height of 100% is nothing in the app's pane; one in rows (`d.can.rows`) works. Minimal's menu is still cut off under one or two decisions, and Karthik chose to leave it.
- Outside a room with nothing waiting, the pane returns its start screen before it looks at the view. Cards must be let past that, or Settings can't be reached.
- The real status gives no message number with who asked (`waitingOnMe`), though test data often has one.
- The hooks module won't load if `$` is passed to a function not declared at the top of its file.
- The test kit doesn't show what the app cuts off. The app's own renderer does: it is in Claude.app's ion-dist.asar and draws the tree that the test kit's `ui.drawn()` gives.
- To show something while a card is hovered, leave it without a key inside a Box that has one. Sharing a `scope` with the card doesn't work in the Claude app: it leaves out an element whose hover changes nothing of its own, so the cross never showed, while the tests passed.
- One Box that is both placed (`position="absolute"`) and hidden until hover is a pop-up to the app, in a white bubble. Place it with one Box and hide it with another inside.
