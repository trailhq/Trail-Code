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
- With "suggest", Claude can call one tool, which records what it would do. The person's yes starts one turn, for those words. With "full", the session's own tools run, under its own permission mode, after one yes for the computer. A no holds for that share, also when the yes was given elsewhere, and the person can take the yes back by typing it or in the pane.
- The person says yes only to words they can read whole. What doesn't show on a screen is taken out of a message as it arrives and out of a plan before it is kept, so the question and the prompt hold the same words. Too long to show whole, there is only a no.
- The yes to one change is remembered by the plugin while it runs, in the exact words the person saw, and is used up by the turn it starts. What the files say of it isn't enough by itself. After a reload a yes no turn took up is asked for again.
- The yes to full access has an id, kept both in Trail's file and in Claude Code's store for the plugin, and counts only when they match. That makes a yes from anything but the person much less likely to count; it doesn't rule it out. While something runs for a visitor, what stood before counts, and a change toward more that wasn't answered here is put back.
- Before every tool of such a turn, and again after Claude Code's own permission question, it is checked that whoever asked is still let in. Any change to the settings makes everyone come in again, so it waits up to 30 seconds for them before it stops the turn, and a yes not used yet outlasts the same 30 seconds.
- What stays from before: the session answers by itself once it is idle, 30 turns an hour at most of every kind, those that background work starts too, on the plan of the person who shared; the shared todos are one list; a message is either a turn or a row in the chat.

## Tried and ruled out
- Marking the new kind of share in the server's old "I send answers" version. It made shares of earlier versions look outdated after an update, and an old and a new server took the room from each other. It is a mark of its own beside it.
- Trusting the permission kept with a turn. Earlier versions kept another value under the same name there, so only the ones this version knows count.
- Letting a question to the person hold up the session until it is answered. Someone away from the desk would leave every visitor without answers.

## Watch out
- Claude Code raises a plugin's own question as a tool call, so the rule that nothing runs after a visitor's words would refuse it. The plugin lets through only the questions it has up itself: that tool, those exact words, and its own name as the caller.
- A turn that starts because background work ended has nobody's name on it. It counts as the visitor's only when all the work it is about was started in their turn; together with anything else it is words only. When the work ends while another turn runs, the turn it starts later comes with no prompt event, so the start of a turn is looked at as well.
- An agent's owner is settled when it starts, by the call that starts it. By its first tool the turn that asked for it may be over.
- Loaded again in the middle of a turn, the plugin knows nothing: it reads what the engine kept before it decides anything, and counts the session as busy until Claude Code says it is idle or a turn ends.
- Refusing calls that name Trail's folder or scripts only reads their words. It is no boundary, so nothing that matters may rest on it.
- What the plugin raises itself (a question, stopping work) skips only the hook that raised it. Its other hooks see it like any call and have to let it through, so questions go through one function and stops through another.
- What acts later or elsewhere (schedules, messages to other agents, workflows) is refused in a visitor's turn, since nothing would hold it to whoever asked.
- A message gets one turn with tools and never a second by itself, also when that turn came to nothing: half a change made twice is worse than none.
- Tests stand in for Claude Code. Asking while idle, ending a turn in the middle of a tool, the second check after a permission question and what background work says when it ends have to be tried in a real session after changes here.
- In the code: `src/share/access.ts` (who may do what), `src/share/changes.ts` (suggestions, turns with tools, what the page is told), `src/share/turns.ts` (whose turn it is, what it left running), `grantedCall` in `plugin/hooks/register.ts`, `plugin/hooks/asking.ts` (the questions), `plugin/hooks/yeses.ts` (the yes to one change), `plugin/hooks/consent.ts` (the yes to full access), `plugin/hooks/stops.ts` (stopping what a turn left), `plugin/hooks/keep-out.ts` (Trail's own files).
