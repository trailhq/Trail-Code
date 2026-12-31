---
name: remove
description: Remove a member from this project's room (owner only).
disable-model-invocation: true
argument-hint: "<name>"
---

Remove the member named in the arguments ($ARGUMENTS) from this room. If no name was given, call `status` and ask who.

Confirm with the user first, naming the person and their GitHub account if `status` shows one: they're disconnected now and that GitHub account can't connect or sign in to this room again. They keep the messages they already have. On a yes, call `owner` with action `remove` and the name and report the result.
