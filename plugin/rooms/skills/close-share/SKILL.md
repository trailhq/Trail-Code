---
name: close-share
description: Close a shared session: its page stops showing it and its coffeehouse closes.
disable-model-invocation: true
---

Close a session the user shared with `/coffeehouse:share-session`.

1. Call `close_share`. If the user named which share (its topic), pass it as `share`.
2. If it asks which share, show the list it gives and ask the user; call again with their choice.
3. Show what it returns in one line.
