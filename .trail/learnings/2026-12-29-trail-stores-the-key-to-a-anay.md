---
title: "Trail stores the key to a shared session, so people can open it again by signing in"
author: Anay
date: 2026-12-29
branch: share-kept-plugin
id: l-f0f58981
scope: repo
status: active
src: agent
touches:
  - src/share/share-session.ts
  - src/share/closing.ts
  - src/cloud/shares.ts
  - plugin/rooms/server/src/shared-open.mjs
  - plugin/rooms/server/src/share-timeline.mjs
  - plugin/rooms/server/src/tools/visit.mjs
---

## Decided
- Trail stores the key to a shared session, encrypted, and gives it only to people its owner let in, once they sign in. People asked to find their sessions on any device just by signing in, and to read one after it ended.
- So we no longer say that we can't see a session. We say that we could technically open one, and that no page or tool of ours does.
- The key is saved with Trail before anything of the session is uploaded and before the link is shown. If that fails, nothing is shared.
- A session can be read for 30 days after it ends, and closed at any time in them. What closing says is what was done: if Trail or the relay couldn't be reached, it names what is left and what finishes it.
- Only the account that shared a session can close it at Trail, so on a computer where someone else signed in since, closing says who has to sign in.
- An ended session reads in Claude Code by the same rules as on its page.

## Tried and ruled out
- A passkey or a password for the key. The person asked for just signing in.
- Keeping the history in the browser. It is gone on another device.
- Saying that closing deletes everything at once. Encrypted recovery copies take up to 30 more days to clear.

## Watch out
- Trail knows an owner by their account's name, and the session by the name it was shared under. Messages match on the second, which only the page holds.
- The page and the plugin each have their own copy of the rules that put a session in order. Change them together.
- Trail has one refusal, a 404 with the code `not_found`. Any other error means try again, not that the session is gone.

In the code: `src/share/share-session.ts`, `src/share/closing.ts`, `src/share/ending.ts`, `saveShareLink` in `src/cloud/shares.ts`, `plugin/rooms/server/src/shared-open.mjs`, `plugin/rooms/server/src/share-timeline.mjs`, `joinOnce` in `plugin/rooms/server/src/tools/visit.mjs`.
