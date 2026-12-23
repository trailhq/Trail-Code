---
name: share-session
description: Share this Claude Code session as a live page, with a temporary coffeehouse where whoever opens the page can message this session, watch it, and, once the user lets them, work in it.
disable-model-invocation: true
---

Share this session: a page showing it and the artifacts it publishes, kept up to date, and a temporary coffeehouse of its own where anyone with the link can message this session and see what it does. This session answers them by itself, and a visitor the user lets in from /house can work in it, until the share is closed or expires.

1. From the session, write `topic`: what was worked on, as a phrase that completes "invited you to collaborate on …" (for example "the parser crash on empty input"). Then write `summary`: two to five plain sentences for someone who hasn't seen the session, saying what was found and the options considered. Leave out the user's own coffeehouse, its rooms and their teammates.
2. The user asking to share is their yes: call `share_session` with `topic` and `summary`, and `hours` if they said how long it should stay open (3 hours otherwise, 24 at most), and `drop_outside: true` if they said to leave out files from outside the repo. It shares at once; don't ask first.
3. Only if the user asked to see it before it goes out, call it with `preview: true` instead, which shares nothing, show what it returns with the link to the page as it would look, and end the turn. Once they say yes in a later message, call it again with the same `topic`, `summary` and `hours` and `confirm: true`.
4. Show the link and the join command it gives, each in its own code block, whole, then what it says went out, and one line: anyone with either can read the page, see the artifacts this session publishes (email addresses and paths in them included), watch and message this session, the user lets each visitor use it or only talk in /house, when it closes by itself, and that `/coffeehouse:close-share` closes it sooner.
