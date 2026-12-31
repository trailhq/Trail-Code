---
name: make-private
description: Make this project's room private, so each invite works once (creator only).
disable-model-invocation: true
---

The user wants this room to be private. Before calling anything, tell them what it does and ask for a yes:

- Everyone in the room stays in.
- From now on each invite works once, within 12 hours, for one person, and the room can't be published in the repo. Invites made before stop working.
- It can't be undone: a private room never becomes public again.
- Only the room's creator can do it.

On a yes, call `owner` with action `make_private` and report the result. If it says only the creator can, say so.
