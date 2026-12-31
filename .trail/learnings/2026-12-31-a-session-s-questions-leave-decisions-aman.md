---
title: "A session's questions leave Decisions once its conversation is gone from disk, which is how a deleted session is told from a closed one"
author: Aman
date: 2026-12-31
branch: fix/deleted-session-decisions
cost: { minutes: 2, tokens: 158010 }
id: l-676e049d
scope: repo
status: active
src: agent
touches:
  - plugin/hooks/inbox.ts
  - plugin/hooks/asks.ts
---

## Decided
A question a session ended on is kept for three days, so it can be answered after the session closes. Aman reported that deleting the session left its question in Decisions. Now each session saves where its conversation is on disk with its question, and any other session drops the question once that session is closed and the conversation is gone. A closed or archived session keeps its conversation, so its question stays.

## Tried and ruled out
Both from reading the code, not by trying them.
- Asking the desktop app which sessions it lists. It is asked only while the pane is open, a full page of 100 may leave some out, archived ones are left out by default, and a terminal has no such list.
- Looking for the conversation by the session's id under the reader's own Claude folder. A session run with another config folder would read as deleted.

## Watch out
- The place is saved only once the conversation exists: a session that keeps none must not read as deleted.
- Only a closed session is checked. A running one's conversation can move, as when it enters a worktree.
- A session that moves to another folder takes its conversation along, so the saved place alone can't say it was deleted (Pulkit, from a moved session on their computer). The folders beside the saved one are looked in too, and where they can't be read the question stays.
- Questions saved before this change have no place saved, so they go by the three days or the cross.

In the code: `transcriptHere`, `deleted` and `look` in plugin/hooks/inbox.ts; `transcript` in plugin/hooks/asks.ts.
