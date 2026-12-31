---
title: "An answer given in Trail's pane counts as the person's own from the press, not from where the prompt came from"
author: Prathamesh
date: 2026-12-31
branch: claude/affectionate-varahamihira-ae80d9
cost: { minutes: 1, tokens: 11011 }
id: l-81626ad0
scope: repo
status: active
src: agent
touches:
  - plugin/rooms/hooks/one-yes.ts
  - plugin/rooms/hooks/house.tsx
  - plugin/rooms/hooks/statusline.ts
  - plugin/hooks/inbox.ts
---

## Decided
- When the person answers Claude's closing question in Trail's pane, the turn that answer starts is theirs, so the message Claude asked about can be sent. The press is noted just before the answer is submitted, and only the one turn that starts with exactly that text takes the note. Before this, every such message was refused as one nobody had asked for.
- Words typed in the pane are the person's words. A choice pressed there is only a press: its wording is Claude's and may quote a teammate, so it can hold a message back ("Don't send it") but never counts as asking for one, turning auto on, or saying to post a review.
- An answer agrees to the draft Claude showed only when it answers the question Claude's last answer ended on. An answer to an older question says nothing about a newer draft.
- When it can't be told whose turn it is, it is nobody's: the same text from anything else cancels the note, and a note lasts an hour.
- Only answers to this chat's own question count. Saving todos and starting a session from the pane submit text the plugin wrote, with other people's titles in it, so those turns still can't send.

## Tried and ruled out
- Accepting prompts whose origin is this plugin, or that are marked as the user's. Claude Code runs none of a plugin's own `prompt.submit` hooks for a prompt that plugin submits, so the check never hears the answer at all and changing the origin test does nothing. The mark also only says what a plugin claims, not that anyone pressed anything.
- Counting an answer given in another session's pane. It arrives through a file that any program on the computer can write, so it is no proof of a press.

## Watch out
- Two more places learn that the person is there only from what they type, and still miss an answer in the pane: whether a session started by a schedule is attended, and whether the person has typed since a visitor's turn in a shared session. Both err on the safe side.
- The test kit stands in for Claude Code. That the turn starts with exactly the submitted text is relied on elsewhere for the plugin's own turns, but this was not tried in a real session.
- In the code: `fromPane` and `heardTurn` in `plugin/rooms/hooks/one-yes.ts`, `answerAsk` in `plugin/rooms/hooks/house.tsx`, `givenHere` in `plugin/hooks/inbox.ts`, and the tests in `plugin/rooms/tests/pane-answer.test.tsx`.
