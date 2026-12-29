---
title: "People let in to a shared session can suggest changes or have full access, set on its page"
author: Anay
date: 2026-12-29
branch: share-access
id: l-d0ba69eb
scope: repo
status: active
replaces: l-1f1d52fc
src: agent
touches:
  - src/share/turns.ts
  - src/share/visitors.ts
  - src/share/audience.ts
  - plugin/hooks/register.ts
  - plugin/hooks/sharing.ts
---

## Decided
- A new share is private until its owner says on its page who can open it and what each person may do: talk, suggest changes, or full access. Who is let in is changed there and nowhere else, so the terminal no longer asks. Shares made by earlier versions keep what they were made with.
- A private share is made or none is. An older relay, an older Trail or no Trail account stops it, because falling back to an open link would share more than the person asked for.
- What a message may do is the lower of what it was sent with and what its sender has now, as the relay marks it. Nothing inside the message counts. It is known only while the relay is heard from: after a restart or a dropped connection nobody is let in until the relay says so again.
- With "suggest", Claude can call one tool, which records what it would do. The person's yes starts one turn, for those words. With "full", the session's own tools run, under its own permission mode, after one yes for the computer. A no holds for that share.
- Before every tool of such a turn it is checked again that whoever asked is still let in. Any change to the settings makes everyone come in again, so it waits up to 30 seconds for them before it stops the turn.
- What stays from before: the session answers by itself once it is idle, 30 turns an hour at most of every kind, on the plan of the person who shared; the shared todos are one list; a message is either a turn or a row in the chat.

## Tried and ruled out
- Marking the new kind of share in the server's old "I send answers" version. It made shares of earlier versions look outdated after an update, and an old and a new server took the room from each other. It is a mark of its own beside it.
- Trusting the permission kept with a turn. Earlier versions kept another value under the same name there, so only the ones this version knows count.
- Letting a question to the person hold up the session until it is answered. Someone away from the desk would leave every visitor without answers.

## Watch out
- Claude Code raises a plugin's own question as a tool call, so the rule that nothing runs after a visitor's words would refuse it. The plugin lets through the questions it has up itself, by their exact words.
- A turn that starts because background work ended has nobody's name on it. It counts as the visitor's only when all the work it is about was started in their turn; together with anything else it is words only.
- What acts later or elsewhere (schedules, messages to other agents, workflows) is refused in a visitor's turn, since nothing would hold it to whoever asked.
- A message gets one turn with tools and never a second by itself, also when that turn came to nothing: half a change made twice is worse than none.
- Tests stand in for Claude Code. Asking while idle, ending a turn in the middle of a tool and what background work says when it ends have to be tried in a real session after changes here.
- In the code: `src/share/access.ts` (who may do what), `src/share/changes.ts` (suggestions, turns with tools, what the page is told), `src/share/turns.ts` (whose turn it is, what it left running), `grantedCall` in `plugin/hooks/register.ts`, `plugin/hooks/asking.ts` (the questions).
