---
title: Setup for a new person shows only what is pending on them; the code map and learnings wait until asked for
author: Anay
date: 2026-12-31
branch: feat/pending-first-run
id: l-34e4797b
scope: repo
status: active
src: agent
touches:
  - src/cli.ts
  - src/init/first-todos.ts
  - plugin/hooks/inbox.ts
---

## Decided
- On 2026-12-31 Anay decided that a new person's setup does one thing: show what is pending on them. No code map, learnings, team question, repo files or commit step unless they ask for the full setup. The focus is now one person getting through many parallel sessions, and the rest is noise before that pays off.
- Claude Code sessions that were already open, or closed on a question in the last days, must show even for someone with no Slack or email connected.
- What setup finds in Slack or email goes in Home's main list. Todos can stay off.

In the code: `runInitCommand` in src/cli.ts, `beginFirstTodos` in src/init/first-todos.ts.
## Tried and ruled out
- Building the map and learnings silently: it adds files to someone's repo and reads their sessions without saying so.
- Dropping init altogether: cleanest, but a bigger change to how Trail ships.
## Watch out
- A session is known to the pane only once the plugin runs in it (`begin` in plugin/hooks/inbox.ts), so sessions open before the install are invisible unless read from Claude Code's own list of open sessions.
- The pane can carry on a closed session in the background (`answerClosed`). An open session taken for a closed one would run twice.
- Upgrading must refresh the plugin for an inbox-only person too, not only where the full setup is on the laptop.
