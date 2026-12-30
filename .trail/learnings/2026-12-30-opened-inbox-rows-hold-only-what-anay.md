---
title: "Opened Inbox rows hold only what helps you answer, and you can type an answer to a waiting session"
author: Anay
date: 2026-12-30
branch: feature/decision-traces
id: l-5ea4f2bb
scope: repo
status: active
replaces: l-6f1cc6ab
src: agent
touches:
  - CHANGELOG.md
  - plugin/hooks/asks.ts
  - plugin/hooks/inbox.ts
  - plugin/rooms/hooks/check-inbox.mjs
  - plugin/rooms/hooks/check-inbox/status.mjs
  - plugin/rooms/hooks/check-inbox/turn.mjs
  - plugin/rooms/hooks/house-app.tsx
  - plugin/rooms/hooks/house-asked.ts
  - plugin/rooms/hooks/house-bring.ts
  - plugin/rooms/hooks/house-decisions.ts
---

## Decided
Anay settled how opened rows in Inbox (decisions, and what Claude asked you) look and work, from a drawing approved step by step:
- One title carries the detail, with no second line of explanation. "Review this and try it out" told Anay nothing, so a title that names nothing takes the next sentence too, and a review is titled "Review:" and the pull request's own title.
- Closed, a row is its title and where it is from. How long it has waited shows only once it is open, last on the line.
- The way into a session is the first button, the only filled one, with a terminal mark and words: Start session or View session. An icon alone looked out of place beside buttons with words. All buttons are one size.
- Type opens a text box, and what is typed goes to the waiting session as the person's own words. No box shows before it is pressed. A permission, a plan or Claude Code's own question is still answered only in its session.
- Links are blue. No Hide button (the cross clears a row), no "always allow" on a decision (it is under Rules), and no line saying where an answer goes.

Why: each thing removed repeated something the row already showed.

## Tried and ruled out
- Sending typed words through the desktop app: they arrive as a message from another session, which Trail doesn't count as the person's answer, so the question could stay open. From reading the code, not by trying it.
- A hand cursor on buttons: a plugin has no way to set one, and the desktop app keeps its own. Buttons highlight on hover instead.
- The terminal mark as a picture: pictures can't take the theme's colours, so it would vanish on the filled button in light or dark. It is the characters >_ as text.

## Watch out
- Typed words loosen an older rule, that only a choice's number passes between sessions. They count only for a question that session still waits on, within a minute, once, and that chat says where they came from.
- This chat's own question can be answered in words even after the chat was resumed; another session's can't.
- The rooms server's session id is fixed when it starts, so it can be the old one after /clear. To note which session sent a message, use the id the hook is given.
- Messages copied by hand into a test room lose their pull request link, so their titles look worse there than in a real room.

In the code: `answerTo` and `takesWords` in plugin/hooks/asks.ts; `answerThere` in plugin/hooks/inbox.ts; `askTitle` in plugin/rooms/server/src/moves.mjs; `openBody` and `rowButton` in plugin/rooms/hooks/house-kit.tsx; plugin/rooms/server/src/session-traces.mjs.
