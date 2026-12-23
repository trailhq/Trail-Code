---
name: share-session
description: Share this Claude Code session as a live page. Whoever opens the link reads it, watches it and talks to it, and can make changes in it once the user lets them.
disable-model-invocation: true
---

Share this session: a page showing it and the artifacts it publishes, kept up to date, where anyone with the link can ask this session questions and see what it does. The session answers them by itself. The first time a visitor asks for a change, Claude Code asks the user whether to let them. It closes by itself.

1. From the session, write `topic`: what was worked on, as a phrase that completes "invited you to collaborate on …" (for example "the parser crash on empty input"). Then write `summary`: two to five plain sentences for someone who hasn't seen the session, saying what was found and the options considered. Leave out the user's private learnings and anything about other people or repositories.
2. The user asking to share is their yes: call `share_session` with `topic` and `summary`, `hours` if they said how long it should stay open (3 otherwise, 24 at most), and `drop_outside: true` if they said to leave out files from outside the repo. It shares at once; don't ask first. The user's name is found: never ask for it, and leave `name` out unless they said to be shown under another one.
3. Only if the user asked to see it before it goes out, call it with `preview: true` instead, which shares nothing. Show what it returns, with the link to the page as it would look, and end the turn. Once they say yes in a later message, call it again with the same `topic`, `summary` and `hours` and `confirm: true`.
4. Show the link in its own code block, whole, then what the tool says went out, and one line: anyone with the link can read the page, see the artifacts this session publishes (email addresses and paths in them included), watch and message this session; the first time a visitor asks for a change, Claude Code asks whether to let them, and the user can stop them later by saying so ("stop Bea making changes"); when it closes by itself; and that `/trail:close-share` closes it sooner.
