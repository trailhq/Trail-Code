# One Decisions pane instead of Todos and Decisions

Date: 2026-12-28. Asked by Anay. Screens agreed: "Single column" and "Single column, one row opened".

## Why

The room pane has two tabs, Todos and Decisions, and the same thing is often in both: a review a teammate asked for, a question to you, a todo in review, what your Claude dealt with. You read it twice and can act on it in two places. There should be one list, each item in it once, quiet enough to scan.

## Goals

- One tab, **Decisions**. The Todos tab goes.
- What is stopped until you answer comes first. Everything else is a line in a card.
- Closed, an item is one line: its title and one short detail. The rest is in the opened row.
- Every action there is today can still be reached, in the app and by keyboard in a terminal.

## Not in this change

- Two columns in a wide pane, cards of your own from JSON, and "+ New card".
- Cards for design reviews and access requests: nothing labels an item as one yet.
- Renaming the tools `add_todos` and `list_todos`, or the words in prompts to Claude, which name the lists as they are.

## Approaches

1. **One model over the two there are (picked).** `collect` (decisions) and `todosModel` (rows) stay as they are tested today; a new model puts each item in one place and the renderers draw that. Least risk of losing an action.
2. One new model from the feed and the messages up. Cleaner in the end, but it rewrites the review, share and session rules, which took many fixes to get right.
3. Both tabs' screens one under the other. Cheap, but keeps the duplicates, which is the complaint.

## What goes where

| Place | Holds |
|---|---|
| **Needs your answer** | A teammate's question, what came back on your pull request, a session of yours that is stopped, and what your other tools say waits on you. The first one's answers show without opening it. |
| **PR reviews** | Every review asked of you, under way, ready to post, or done by your Claude. **Review all** starts one session for each not started yet. Nothing is posted without your yes. |
| **Bugs and features** | Your items that link to GitHub, are on a shared list, came from Slack, GitHub, Linear or Jira, or have a session on them. |
| **Other** | The rest: what you typed yourself, and questions a session ended on. |
| **Foot line** | Waiting on others, Later and Done, folded. |

Nothing marks an item as a bug or a feature, so that card goes by where the item came from. An empty card is not shown.

An item is in one place only. A question in Needs your answer has no row below; a review has a row in PR reviews and is not in Needs your answer. A decision *about* an item (approve this, on item #59) is a thing of its own and links to the item.

A session that ended on a question is still not a decision (learning l-43d20de3): it is in Other, never in Needs your answer.

## An opened row

One is open at a time: description, answers or reply, subtasks, then its main actions, **Done**, **Later** and **More**. Later asks when: in 3 hours, tomorrow or next week. More has Share, Assign, Move, Delete and the thread. A delete keeps its Undo.

The app shows an item's action on the row the pointer is on. A terminal has no pointer, so there it is one press away, in the opened row.

## Builder's calls

- Later is kept on this computer, and is offered on rows only: a question in Needs your answer holds someone up, so it can't be put off out of sight.
- Done, Later and More have their names on them. A floating name over an icon is drawn as a large card in the desktop app, and presses on it never arrive.
- Rules, Answered today and where the list was read from stay, under the foot line.
- Review all starts sessions one after another, so none is lost from the record of what was started.
- The first one's answers go away while the answer before it can still be undone, so a second press can't answer the next one unread.
