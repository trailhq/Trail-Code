---
title: "The Decision Inbox is a third view of the pane, called Cards, that people pick, so nothing else of the plugin is hidden or removed"
author: Karthik
date: 2026-12-31
branch: worktree-slim-inbox-todos
cost: { minutes: 4, tokens: 56618 }
id: l-522f1e4f
scope: repo
status: active
src: agent
touches:
  - plugin/rooms/hooks/house-decisions.ts
  - plugin/rooms/hooks/house-screens.tsx
  - plugin/rooms/hooks/statusline.ts
---

## Decided
Karthik chose on 2026-12-31 to add the Decision Inbox as a third view under Settings, beside Standard and Minimal, and to call it Cards. Its one job is to make the person aware that one of their own sessions is blocked, and take them there. It is designed for the Claude desktop app.
- Only their own sessions have a card. Teammates' questions stay in Rooms, because an inbox of both hides which of your agents stands still.
- A card doesn't answer: the session has the full question, plan or command, so a press goes there.
- Titles are the agent's own words, cut to 70 characters, with More. Whether to rewrite them is still for the team to discuss.
- Questions at the end of finished work come last, because nothing is held up by them.
- The cross only hides a card; the session isn't told and keeps waiting.
- The line above the message box counts the cards. A teammate's question, or a review ready to post, keeps its own line under it, because the inbox has no card for those.

In the code: `cardsModel` in plugin/rooms/hooks/house-decisions.ts, plugin/rooms/hooks/house-cards.tsx, the first `AbovePrompt` hook in plugin/rooms/hooks/statusline.ts.
The Cards view sets its height from the rows the app reports, because a height of 100% is nothing in the Claude app: the pane sits in a box as tall as its content, and what hangs below that is cut. Karthik saw it as a menu with no Settings in it.
Standard and Minimal keep their height. With it they would move the message box and the Undo bar to the pane's foot, which is a design choice of its own. Minimal's menu is still cut off with one or two decisions.

In the code: `height` in plugin/rooms/hooks/house-screens.tsx; tests under "how it sits in the app's pane" in plugin/rooms/tests/house-cards.test.tsx.

## Tried and ruled out
- A cut-down plugin that hid everything but the inbox and todos. It took rooms and Settings from everyone and conflicted with main in five places within a day. As a view, people choose it and can go back.
- A cross at the top right, above the chevron: their press areas touched, so reaching for the chevron could remove the card.

## Watch out
- Outside a room with nothing waiting, the pane returns its start screen before it looks at the view. A view with no tabs must be let past that, or Settings, the way back out, can't be reached.
- More and the cross lie over the card, because a press can't hold another. Their places are worked out from the width of the words, so check them in the app after changing a card's text.
- The hooks module won't load if `$` is passed to a function not declared at the top of its file. Add a second hook in front instead of wrapping one hook's body.
- The test kit has no such box, and neither does a page of our own that imitates the app, so neither shows this. The app's own renderer does: it is in Claude.app's ion-dist.asar, and its drawing function takes the tree that the test kit's `ui.drawn()` gives.
- A press is taller than its words: ⋯ is 32px on a 20px line, and is cut at the pane's top edge unless its row is as tall.
