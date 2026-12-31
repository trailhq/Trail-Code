---
title: "Replying to a waiting session from the pane opens that session, and never sends typed words into it"
author: Anay
date: 2026-12-30
branch: feature/decision-traces
id: l-52b07dc1
scope: repo
status: active
src: agent
touches:
  - plugin/rooms/server/src/questions.mjs
  - plugin/hooks/inbox.ts
  - plugin/hooks/asks.ts
  - plugin/rooms/hooks/check-inbox/turn.mjs
  - plugin/rooms/hooks/house-decisions.ts
  - plugin/rooms/hooks/house.tsx
---

## Decided
Anay chose on 2026-12-29 that Reply on something one of your own sessions waits for opens that session, and you type the answer there. Where the session is closed, it gives the command to resume it. Choice buttons keep answering from the pane as before. This is decided and not built yet.
Anay wants opened rows in Inbox (decisions, and what Claude asked you) kept minimal:
- No line explaining where an answer goes ("Your answer goes straight back to Karthik").
- No Hide button. The cross at the row's end is the one way to clear a row.
- Opening the session that asks is a terminal icon beside the answers, not a button in words.
- A title has to tell the reader what the item is about. "Review this and try it out" told Anay nothing.

Why: each of these repeated something the row already showed, and a title that points at "this" makes you open the message to understand it.

## Tried and ruled out
Both were ruled out from reading the code, not by trying them.
- Sending the typed words through the desktop app. They arrive as a message from another session, which Trail doesn't count as the person's answer, so the question could stay open after they replied.
- Putting the typed words in the file sessions already use to pass a choice. Any program that can write that file could then speak as the person in their sessions. Only the choice's number is passed, on purpose.
- A "Reply in session" button in words beside the choices: Anay chose the icon.

## Watch out
- The rooms server's session id comes from its environment, fixed when it starts, so it can be the old session after /clear. To note which session did something, use the id the hook is given.

In the code: `NOT_THEIRS` in plugin/rooms/server/src/questions.mjs; `answerThere` and `keep` in plugin/hooks/inbox.ts; `resumeCommand` in plugin/hooks/asks.ts; `noteWaitingSession` in plugin/rooms/hooks/check-inbox/turn.mjs.
- Clearing a session's question has to dismiss it where it is kept, or other sessions still show it. Hiding a row in one pane's own list is not enough.
- Room messages copied by hand into a test room lose their pull request link, so their titles look worse there than in a real room.

In the code: `askedTitle`, `itemDecision` and `followRow` in `plugin/rooms/hooks/house-decisions.ts`; `decHide` and `clearRow` in `plugin/rooms/hooks/house.tsx`; `goesTo` is the line about where an answer goes.
