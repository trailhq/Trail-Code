---
name: require-sign-in
description: Let only GitHub-signed-in members into this project's room (owner only).
disable-model-invocation: true
---

The user wants this room to admit only members signed in with GitHub. Before calling anything, tell them in three lines what it does, and ask for a yes:

- Only members signed in with a GitHub account the relay allows can connect from now on; everyone else is disconnected until they run /trail:verify.
- Only the room's owner can do this: whoever created the room, once signed in with GitHub on that machine, or a relay admin.
- It can't be turned off.

On a yes: if `status` says they aren't signed in with GitHub, run `verify` first and wait for them to finish. Then call `owner` with action `require_sign_in` and report the result. If it says only the owner can, tell them who can: the room's creator or a relay admin.
