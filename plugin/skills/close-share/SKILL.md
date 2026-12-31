---
name: close-share
description: Close a shared session. Its page stops showing it and nobody can open it again, also one that ended and could still be read.
disable-model-invocation: true
---

Close a session the user shared with `/share-session`.

1. Call `close_share`. If the user named which share (its topic), pass it as `share`.
2. If it asks which share, show the list it gives, with which are open and which ended, and ask the user; call again with their choice.
3. Show what it returns, in its own words: don't say that every copy is gone at once, and if it says something is left to do, or who has to sign in for it, say that too.
