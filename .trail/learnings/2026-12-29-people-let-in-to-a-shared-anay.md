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
- With "suggest", Claude can call one tool, which records what it would do. The person's yes starts one turn, for those words. With "full", the session's own tools run at once: giving it on the page is the person's yes, so nothing asks them again, and a line in their chat says who has it. They can turn it off for a session by typing it or in the pane, which holds until they turn it on again there.
- The person who shared has full access when they write on the share's page themself, whoever else has it. Turned off, what they ask for there waits for their yes like the rest.
- The person says yes only to words they can read whole. What doesn't show on a screen is taken out of a message as it arrives and out of a plan before it is kept, so the question and the prompt hold the same words. Too long to show whole, there is only a no.
- The yes to one change is remembered by the plugin while it runs, in the exact words the person saw, and is used up by the turn it starts. What the files say of it isn't enough by itself. After a reload a yes no turn took up is asked for again.
- What a turn may do is decided by the plugin from the relay's word on who is let in and from the message the plugin itself took up, for each tool call. No text decides it: not the prompt, the transcript, a learning, or the note Claude gets with the prompt. That note only tells Claude what it may try. It is written from the same check as the turn starts, and if less holds by then the turn doesn't start and the message waits for another.
- In a turn with tools, one the person said yes to included, a file inside the shared session's repo is changed without a permission question, and any other file is always asked about, whatever the permission mode. Inside means where the path really leads. What runs by itself later (git's folder, and the settings and hooks of Claude Code, Trail and editors) counts as outside. The person's own deny and ask rules stand. Everything else, commands too, is under the session's own mode.
- Before every tool of such a turn, and again after Claude Code's own permission question, it is checked that whoever asked is still let in. Any change to the settings makes everyone come in again, so it waits up to 30 seconds for them before it stops the turn, and a yes not used yet outlasts the same 30 seconds.
- What stays from before: the session answers by itself once it is idle, 30 turns an hour at most of every kind, those that background work starts too, on the plan of the person who shared; the shared todos are one list; a message is either a turn or a row in the chat.

## Tried and ruled out
- Marking the new kind of share in the server's old "I send answers" version. It made shares of earlier versions look outdated after an update, and an old and a new server took the room from each other. It is a mark of its own beside it.
- Asking the person once per computer whether people with full access may run things. They had just given it on the page, and the second question read as a fault.
- Having what the person writes on their own page wait for their yes in Claude Code. They were asked to approve themself, and it read as full access being broken.
- Putting the note to Claude on the plugin's own `prompt.submit` hook, or adding it as the turn starts. Claude Code skips a plugin's own `prompt.submit` hooks for a prompt that plugin submits, so Claude never got the note, went by older habits and answered in words. What is added at the turn's start or its first request reaches Claude only after its first tool call, and is kept for the next turn when there is none.
- Trusting the permission kept with a turn. Earlier versions kept another value under the same name there, so only the ones this version knows count.
- Letting a question to the person hold up the session until it is answered. Someone away from the desk would leave every visitor without answers.

## Watch out
- Claude Code raises a plugin's own question as a tool call, so the rule that nothing runs after a visitor's words would refuse it. The plugin lets through only the questions it has up itself: that tool, those exact words, and its own name as the caller.
- A turn that starts because background work ended has nobody's name on it. It counts as the visitor's only when all the work it is about was started in their turn; together with anything else it is words only. When the work ends while another turn runs, the turn it starts later comes with no prompt event, so the start of a turn is looked at as well.
- An agent's owner is settled when it starts, by the call that starts it. By its first tool the turn that asked for it may be over.
- Loaded again in the middle of a turn, the plugin knows nothing: it reads what the engine kept before it decides anything, and counts the session as busy until Claude Code says it is idle or a turn ends.
- Refusing calls that name Trail's folder or scripts only reads their words. It is no boundary, so nothing that matters may rest on it.
- The note goes in on Claude Code's UserPromptSubmit event, whose hooks do run for a plugin's own prompt. For a turn that background work starts, `prompt.submit` runs as usual and the note goes in there.
- Without a clear note Claude refuses on its own: what it said earlier in the session and saved learnings about words-only visitors outweigh a prompt that just asks. The note has to say that the go-ahead was given.
- What the plugin raises itself (a question, stopping work) skips only the hook that raised it. Its other hooks see it like any call and have to let it through, so questions go through one function and stops through another.
- What acts later or elsewhere (schedules, messages to other agents, workflows) is refused in a visitor's turn, since nothing would hold it to whoever asked.
- A message gets one turn with tools and never a second by itself, also when that turn came to nothing: half a change made twice is worse than none.
- Tests stand in for Claude Code. Asking while idle, ending a turn in the middle of a tool, the second check after a permission question and what background work says when it ends have to be tried in a real session after changes here.
- In the code: `src/share/access.ts` (who may do what), `src/share/changes.ts` (suggestions, turns with tools, what the page is told), `src/share/turns.ts` (whose turn it is, what it left running), `grantedCall` in `plugin/hooks/register.ts`, `tellRules` there (the note to Claude), `plugin/hooks/asking.ts` (the questions, full access off and on), `plugin/hooks/yeses.ts` (the yes to one change), `plugin/hooks/stops.ts` (stopping what a turn left), `plugin/hooks/keep-out.ts` (Trail's own files, and which files are the repo's).
