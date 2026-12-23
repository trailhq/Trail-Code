---
name: follow
description: Follow every message in the room, or only what's meant for you.
disable-model-invocation: true
argument-hint: on | off
---

The user wants to change which Coffeehouse messages interrupt them. Off (the default): only messages addressed to them, answers to their questions and @mentions pop up and can wake an idle session; the rest wait in the headline's unread count. On: every teammate's message does. The setting is theirs and covers all their rooms.

Call `follow` with `on: true` for "on" or `on: false` for "off" ($ARGUMENTS). With no argument, call `status`, say which it is now, and ask which they want.

When turning it on, say in one line that in a busy room this starts many more turns.
