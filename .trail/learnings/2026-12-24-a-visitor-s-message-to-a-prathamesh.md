---
title: "A visitor's message to a shared session is answered by that session, in words only, for now"
author: Prathamesh
date: 2026-12-24
branch: claude/shared-todos
id: l-1f1d52fc
scope: repo
status: active
replaces: l-d938cb13
src: agent
touches:
  - CHANGELOG.md
  - plugin/hooks/register.ts
  - plugin/hooks/visitor.ts
  - plugin/rooms/hooks/check-inbox/links.mjs
  - plugin/rooms/hooks/check-inbox/status.mjs
  - plugin/rooms/hooks/house-app.tsx
  - plugin/rooms/hooks/house-decisions.ts
  - plugin/rooms/hooks/house-done.ts
  - plugin/rooms/hooks/house-model.ts
  - plugin/rooms/hooks/house-terminal.tsx
---

## Decided
- What someone writes to a shared session, from the page or from their own Claude, goes straight into that session. It starts a turn once the session is idle, and what Claude says in it goes back to them. Prathamesh chose this "for now", after a version where messages were only shown and answered by hand.
- No tool runs in that turn, and nobody can be let in to make changes. With a link anyone can open, letting visitors run tools would hand the person's computer to whoever has the link.
- The way on in the visitor's own Claude stays beside it: the page has both the message box and the text to paste.
- Todos in a shared session are one list both sides see and change, beside each one's own, which stays private. Assigning one of your own shares it, and only then.
- Todos and Decisions in the pane are one list from every repo and room. A list per room was built, tried and taken out the same day.
- Decisions are what waits on your own answer, never past decisions. A visitor's message is not one.

## Tried and ruled out
- Showing visitors' messages as rows in the chat, with every reply approved word by word. It kept the person's plan to themself, but back and forth was too slow to be a conversation.
- Letting a visitor make changes in the session once the person lets them in. Left out: too much for a public link.

## Watch out
- These turns run on the plan of the person who shared, for someone else. That is the risk to people's accounts that made us stop it before. It is in a commit of its own so it can be taken out alone, and there is a cap on answers an hour.
- A visitor's words stay in what Claude has read after their turn ends. A turn nobody typed (a task that finished, a schedule) could then act on them with the person's own permissions, so nothing runs until the person types again.
- The cap counts turns started, not answers sent: a question made to end without an answer would otherwise run for free.
- The session answers from all it knows, not only what the page shows. Keys and addresses are taken out; anything else rests on what Claude is told.
- After an update, Claude Code loads the new hooks into a session that is open but leaves the share server it started running. The hooks began turns whose answers the old server never sent, so one message was answered three times in the chat and never reached its visitor. The server now says in the room's state that it sends answers; without that, no turn starts.
- A message is either the turn it starts or a row in the chat, never both: shown twice, it read as sent three times.
- The answer is taken from the session's transcript once the turn has ended. One a key was removed from is never sent; the question gets another turn, and after three it is the person's.
- In the code: `src/share/visitors.ts` (which message is next, the cap), `src/share/stream.ts` `answerTalk` (the answer), `wake` in `plugin/hooks/register.ts`, `plugin/rooms/server/src/shared-todos.mjs` (the rules of the shared list; it imports nothing, since the pane may not import `node:fs`).
