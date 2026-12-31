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
  - CHANGELOG.md
  - README.md
  - docs/code-map.md
  - plugin/rooms/server/src/open-sessions.d.mts
  - plugin/rooms/server/src/open-sessions.mjs
  - plugin/rooms/server/test/open-sessions.test.mjs
  - plugin/rooms/tests/house-cards.test.tsx
---

## Decided
- On 2026-12-31 Anay decided that a new person's setup does one thing: show what is pending on them. No code map, learnings, team question, repo files or commit step unless they ask for the full setup. The focus is now one person getting through many parallel sessions, and the rest is noise before that pays off.
- Claude Code sessions that were already open, or closed on a question in the last days, must show even for someone with no Slack or email connected.
- What setup finds in Slack or email goes in Home's main list. Todos can stay off.

In the code: `runInitCommand` in src/cli.ts, `beginFirstTodos` in src/init/first-todos.ts.
Anay asked on 2026-12-31 to drop the end of the line setup prints once Trail is in Claude Code, which gave the command that takes it out again. People paste setup's output, or its steps, into a Claude session and say "follow these". The agent treats every command in it as a step and runs it straight away, the uninstall one too. The team learned this the hard way.

What init and upgrade print may name only commands the person should run next. How to take Trail out stays in the docs, and in what the uninstall command itself says.
Helpers in the plugin that take the engine (`$`) are written as function declarations. With one arrow function that took it, Claude Code refused to load the whole plugin: no pane and no inbox. Unit tests, the type check and a trial install in a clean home had all passed, because none of them loads the plugin as Claude Code does.

After any change to the plugin's hooks, run one pane test file in Claude Code's own test kit before pushing. The kit runs every test in the folder it is given, so give it a copy of the plugin that holds just the one file. Most files take 2 or 3 seconds that way.

## Tried and ruled out
- Building the map and learnings silently: it adds files to someone's repo and reads their sessions without saying so.
- Dropping init altogether: cleanest, but a bigger change to how Trail ships.
- Keeping the command with "To take it out:" in front of it. An agent told to follow the output doesn't read that as optional.

## Watch out
- A session is known to the pane only once the plugin runs in it (`begin` in plugin/hooks/inbox.ts), so sessions open before the install are invisible unless read from Claude Code's own list of open sessions.
- The pane can carry on a closed session in the background (`answerClosed`). An open session taken for a closed one would run twice.
- Upgrading must refresh the plugin for an inbox-only person too, not only where the full setup is on the laptop.
- The same goes for any new line in setup's output: if running it right away would do harm, leave it out.

In the code: `added` text in src/claude/share-plugin.ts; test/share-plugin-install.test.ts and test/init-inbox-only.test.ts check that nothing setup prints says "uninstall".
- `claude plugin install` and `claude plugin list` both look fine with a plugin that can't load.
- The error reads "hooks module did not load … $ is passed to "markOf", a name bound to a function expression".

In the code: plugin/hooks/inbox.ts `markOf`; copy plugin/ without rooms/tests/*.test.* and rooms/server/test, add one test file, then `claude plugin test <copy>`.
