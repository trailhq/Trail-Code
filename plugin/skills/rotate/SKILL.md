---
name: rotate
description: Change this public room's invite, and update it in the repo (creator only).
disable-model-invocation: true
---

The user wants a new invite for this room. Before calling anything, tell them what it does and ask for a yes:

- Everyone in the room stays in, and the README badge keeps working, but the old invite and every code made so far stop working, including any that scripts or CI use.
- The repo's `.coffeehouse.json` gets the room's new code, and you'll ask before committing and pushing it.
- Only the room's creator can do it. A private room has no standing invite to change.

On a yes, call `owner` with action `rotate` and report the result. Then do what it says about the repo file: show the change and ask once whether to commit and push it. Commit only that file, and only on a yes.
