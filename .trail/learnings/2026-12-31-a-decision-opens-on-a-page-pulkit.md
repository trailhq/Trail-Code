---
title: "A decision opens on a page of its own, where an answer to Claude goes at once and the next decision opens"
author: Pulkit
date: 2026-12-31
branch: feature/decision-page
id: l-bb63fcca
scope: repo
status: active
src: agent
touches:
  - plugin/rooms/hooks/house-page.ts
  - plugin/rooms/hooks/house-decision-page.tsx
  - plugin/rooms/hooks/house-decisions.ts
  - plugin/rooms/hooks/house.tsx
  - plugin/hooks/asks.ts
  - plugin/hooks/inbox.ts
---

## Decided
Pulkit designed on 2026-12-31 what opens when a decision is pressed, in Standard and in Minimal: a page in place of the list. Each change was tried in the Claude app before the next.
- It has who asks, what to decide, one short summary, and each answer in the words of whoever asks, with what it does. What is pressed goes back as the person's own answer, so it is never reworded.
- An answer to Claude goes at once and the next decision opens in its place, the one the arrow shows. Five seconds of Undo came first, and Pulkit took it out after trying it. A message to a teammate keeps its Undo, as this work is about Claude's sessions.
- All answers look alike. The suggested one was filled in black until Pulkit took that out, for now; stacked, it still says "Suggested".
- Claude's own question card is answered from the pane of the chat that asks, in words rather than by pressing one of the card's options, because Trail is to suggest options of its own. From another session's pane it isn't, as that answer would pass through a file any program can write.
- One summary and no button for more context, for now.
- The list and the cards of Minimal lead to the same page, because Karthik's rule is that they differ only in how they are drawn. Before, a press there went straight to the session, which is now a press away on the page.

## Tried and ruled out
- The app's largest text size for the title. The Claude app draws that one size in another typeface, so the page looked like a different font from the list.
- The answers of a question card in a grey box, with what they mean in a line above it. Each was said twice, and it looked like a box to type in.

## Watch out
- Loading the plugin again, by an update or /reload-plugins, used to count as closing the chat, so its question lost its answers in the pane. They are now read back from the chat's own conversation. A question that only its file has still takes no press, which is Anay's rule.
- With no Undo, and the next decision opening in the same place, a double click would answer two. A press within 0.7 seconds of moving on is ignored.
- A card that asks several things is answered on the card, and one where several can be picked takes typed words only.
- When a hook answers Claude's question first, Claude Code takes the card back by itself. Seen in Claude Code 2.1.358 set up as the desktop app runs it, with a stand-in for the model.

In the code: `pageModel` in plugin/rooms/hooks/house-page.ts, `appDecisionPage` in house-decision-page.tsx, `answerAsk` and `decPress` in house.tsx, `orInPane` and `answerCard` in plugin/hooks/inbox.ts, `askedBefore` in plugin/hooks/asks.ts.
