---
title: "What visitors write to a shared session never runs on the sharer's account"
author: Prathamesh
date: 2026-12-24
branch: claude/share-own-claude
id: l-d938cb13
scope: repo
status: active
src: agent
touches:
  - CHANGELOG.md
  - plugin/hooks/asks.ts
  - plugin/hooks/inbox.ts
  - plugin/hooks/register.ts
  - plugin/hooks/visitor.ts
  - plugin/skills/share-session/SKILL.md
  - src/share/audience.ts
  - src/share/clean.ts
  - src/share/connection.ts
  - src/share/hook.ts
---

## Decided
- A visitor's message starts no turn in the session that was shared, not even one that only answers in words. A turn there runs on the sharer's own Claude account, and Anthropic's consumer terms say an account may not be made available to anyone else. Reading a shared page is fine; having the sharer's plan work for a visitor is the part to stay clear of. This is our reading of the terms, not legal advice.
- The option to let a visitor make changes is gone for everyone, from Claude Code and from the web page, not hidden behind a plan check: Trail can't tell which plan a session runs on.
- The sharer answers through their own Claude, and sees the exact words before they go. An agent that has read a visitor's message may word a reply the visitor asked for.
- Someone who wants to work on what was shared does it in their own session, on their own account.
- So the shared page is only for reading, and gives one message to paste into Claude. A link that opens Claude Code was dropped: it does nothing where Claude Code never ran, and a page can't tell.
- The person asked for links anyone can open first. Team and private shares need a signed pass, which joining from Claude Code doesn't have yet.
- A message to the person who shared shows in their chat as it comes, as teammates' messages do. They asked for that: behind the pane they had to go and look. Unlike a teammate's message it wakes nothing: a turn would run on the sharer's account for a visitor.
- Only messages sent to them, or with their @name, are shown whole. Others are only said to be there.
- With the person's next words Claude is told who wrote, by name and number, and never what. That way "tell Bea yes" goes to the visitor and not to a room, and a stranger's words don't stop Claude's other tools.
- How far was shown is kept for each share. A reload or a resume would otherwise print every waiting message again.
- What the two tabs are to mean: decisions are past decisions teammates took, and todos is one shared list of what is pending and who is working on what. The pane doesn't work that way yet.
- What a visitor writes to a shared session shows in that session's chat and nowhere else. It was also listed under Decisions, and the person who shares said it doesn't belong there: decisions are what teammates decided, not a place where messages wait.
- Every message there counts as for the sharer, unless it is sent to someone else alone. Asking for their @name would have hidden the ones sent before this, and a shared session is theirs to begin with.

## Watch out
- The hold on a visitor's turn stays, though Trail starts none: one may be running while Trail is upgraded, and it is still a stranger's words.
- A turn that only answers a visitor stays off the page: the person saw their reply three times, and visitors saw what Claude was told to say. A turn's words therefore wait for its first step or its end.
- Once Claude has read a visitor's message, nothing else runs until the person types again. Anyone with the link can write, and the person's settings may let tools run unasked.
- Taking someone out of a share hides what they wrote. Adding them back has to undo that at once, since the relay only says who is out when it connects.
- The rooms have their own, older copy of sharing, with turns for visitors in it. Nothing registers its share tool, so it can't be reached. Don't wire it up as it is.

In the code: src/share/replies.ts `waitingMessages`, `queueReply`, `sendReplies`; plugin/hooks/register.ts `messagesCall`, `poll`; src/share/web-owner.ts `ownerAsked`; plugin/rooms/hooks/statusline.ts `pollLinks`.
- Something typed while a turn runs is told to the plugin at once, then that turn's end cleared the mark that the person typed it. The turn it starts has to be matched to it by its words.
- Saving a file of the plugin reloads it in the middle of a turn, and it forgets the person typed. A refusal seen while editing the plugin is that, not a bug.

In the code: plugin/hooks/visitor.ts `chatRows`, `wroteNote`; plugin/hooks/register.ts `show`, `queued`; src/share/names.ts `isFor`; src/share/connection.ts `opened`.
- A message to a session that is closed isn't listed anywhere until that session is opened again. Then it shows in its chat.

In the code: src/share/names.ts `isAside`; plugin/hooks/register.ts `show`; plugin/hooks/asks.ts `inboxOf`.

## Tried and ruled out
- One printed line for the whole message: Claude Code draws each line break as a broken character. A row for each line works, with a limit so a stranger can't fill the screen.
