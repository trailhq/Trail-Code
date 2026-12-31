---
title: "A session no window has shown yet reports what it asks to the inbox, from its start"
author: Karthik
date: 2026-12-31
branch: karthik/staging-try
cost: { minutes: 18, tokens: 199376 }
id: l-0bf171d5
scope: repo
status: active
src: agent
touches:
  - CHANGELOG.md
  - plugin/hooks/asks.ts
  - plugin/hooks/inbox.ts
  - plugin/hooks/register.ts
  - plugin/rooms/hooks/house-app.tsx
  - plugin/rooms/hooks/house-asked.ts
  - plugin/rooms/hooks/house-cards.tsx
  - plugin/rooms/hooks/house-decision-page.tsx
  - plugin/rooms/hooks/house-decisions.ts
  - plugin/rooms/hooks/house-github.ts
---

## Decided

On 2026-12-31 Karthik started four sessions that each stopped on a decision, and only one was in the Decision Inbox. A session now reports what it asks from its start, whether or not a window has shown it.

- The Claude app can run a session in the background, such as one another session started. Trail began its inbox only once a window showed the session, so what it asked before that was missed.
- It was then lost for good. The first look at a session cleared all that had been noted of it, so opening the session didn't bring the question back. The first look now keeps what was noted.
- A session is known as the app's own by what it is started with: the app's entry point and its chat's id, and neither of the two marks Claude Code gives to what runs inside a session.

## Tried and ruled out

- Going by the chat's id alone. A command or an agent run from inside a chat has the same id, and its questions would show as that chat's.
- Counting such a session as one with a person at it. Visitors' turns and wakes depend on that, and nobody has it on screen.

## Watch out

- A session that another host runs, with no such marks, still reports only once it is shown. What it asked before is kept then, but for a permission: nothing says before that whether anyone can be asked.
- An environment variable has to be read by its name in full, not from a list, or the plugin doesn't load.

In the code: `runByApp`, `startInbox` and `begin` in plugin/hooks/inbox.ts, and `session.start` in plugin/hooks/register.ts. The marks are CLAUDE_CODE_ENTRYPOINT, CLAUDE_CODE_HOST_SESSION_ID, CLAUDECODE and CLAUDE_CODE_CHILD_SESSION.
