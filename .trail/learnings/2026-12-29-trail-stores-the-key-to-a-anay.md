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
- Trail stores what opens a shared session, encrypted, and gives it only to someone the person who shared it has let in and who is signed in. People asked to find their sessions again on any device just by signing in, and to read one after it ended. A key that lives only in a link can't do either: lose the link and the session is lost.
- So the words "we can't see it" are gone. What we say instead is that we could technically open one, and that no page or tool of ours does.
- What opens a session is saved with Trail before anything of the session is uploaded and before the link is shown. If that fails nothing is shared, because a session its people can't open later is worse than none.
- A session can be read for 30 days after it ends. Closing it ends that for everyone at once.
- Someone who goes on from a session in Claude Code gets a code from its page that works once. It is traded for a token that opens that one session, and the token is all that stays on their computer. Trail is asked again each time, so taking someone out works at once.
- An ended session reads in Claude Code by the same rules as on its page.

## Tried and ruled out
- A passkey or a password for the key, so that Trail couldn't open it. The person asked for just signing in.
- Keeping the history in the browser. It is gone on another device, and people already sign in.
- Putting the ordinary link in the prompt people paste into Claude. It would stay in chats and transcripts and open the session for as long as it is kept.
- Saying that closing deletes everything at once. The relay's storage can be put back to an earlier moment for up to 30 days, and code can't shorten that. Say that it closes at once, and that encrypted recovery copies take up to 30 more days to clear.

## Watch out
- Trail knows whoever shared a session by their account's name, and the room knows them by the name it was shared under. Only the page inside says the second one, and messages match on it. Taking Trail's name made their words read as a visitor's.
- A private share's code can be looked up by anyone who has it, so what is sealed in it doesn't say whose session it is or what about.
- Closing asks Trail and the relay. Either one alone is enough for nobody to get in, so the other is asked again later rather than the close failing.
- What was said in an ended session comes as one long answer. One that is cut off on its way is an error, never a short session.
- The page and the plugin each have their own copy of the rules that put a session in order. Change them together: running both on random sessions finds a difference in seconds.

In the code: `src/share/share-session.ts`, `src/share/closing.ts`, `src/cloud/shares.ts` `saveShareLink`, `plugin/rooms/server/src/shared-open.mjs`, `plugin/rooms/server/src/share-timeline.mjs`, `joinOnce` in `plugin/rooms/server/src/tools/visit.mjs`.
