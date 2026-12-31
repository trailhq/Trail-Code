---
title: "You can type an answer to a waiting session from the pane, and opened Inbox rows hold only what helps you answer"
author: Anay
date: 2026-12-30
branch: feature/decision-traces
id: l-6f1cc6ab
scope: repo
status: active
replaces: l-52b07dc1
src: agent
touches:
  - plugin/hooks/inbox.ts
  - plugin/rooms/server/src/questions.mjs
  - plugin/rooms/server/src/moves.mjs
  - plugin/rooms/hooks/house-decisions.ts
  - plugin/rooms/hooks/house.tsx
---

## Decided
Anay settled how opened rows in Inbox (decisions, and what Claude asked you) should work:
- A Type here button opens a text box. No text box shows before it is pressed.
- What is typed goes to the waiting session, which submits it itself as the person's own words, the same path a pressed choice takes. A permission, a plan or Claude Code's own question can still only be answered in its session.
- Opening the session is a terminal icon beside the answers, not a button in words.
- One title carries the detail, with no second line of explanation. "Review this and try it out" told Anay nothing.
- Links such as Open the thread are blue. The person who asked has no colour.
- No Hide button (the cross clears a row), and no line saying where an answer goes.

Why: each thing removed repeated something the row already showed.

## Tried and ruled out
From reading the code, not by trying them.
- Sending typed words through the desktop app. They arrive as a message from another session, which Trail doesn't count as the person's answer, so the question could stay open.
- A "Reply in session" button that only opens the session: Anay wanted to type without leaving the pane.
- Setting a hand cursor on buttons. Claude Code gives plugins no cursor setting, only colours and borders on hover.

## Watch out
- Passing typed words between sessions loosens a rule the code states: only a choice's number is passed, so that nothing able to write that file can put words in a session. Accept words only for the exact question still waiting, once, for a short time.
- Clearing a session's question has to dismiss it where it is kept, or other sessions still show it.
- The rooms server's session id is fixed when it starts, so it can be the old session after /clear. To note which session did something, use the id the hook is given.
- Room messages copied by hand into a test room lose their pull request link, so their titles look worse there than in a real room.

In the code: `answerThere`, `keep` and `saysHere` in plugin/hooks/inbox.ts; `NOT_THEIRS` in plugin/rooms/server/src/questions.mjs; `askTitle` in plugin/rooms/server/src/moves.mjs; `itemDecision` and `followRow` in plugin/rooms/hooks/house-decisions.ts; `decHide` and `clearRow` in plugin/rooms/hooks/house.tsx.
