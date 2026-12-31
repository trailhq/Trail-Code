---
title: "Minimal is the Decision Inbox, as the list it was or as cards, and the two are the same but for how they are drawn"
author: Karthik
date: 2026-12-31
branch: karthik/inbox-list-and-empty
cost: { minutes: 1, tokens: 2065 }
id: l-c71a4466
scope: repo
status: active
replaces: l-2e1910f9
src: agent
touches:
  - plugin/rooms/hooks/house-decisions.ts
---

## Decided

Karthik chose on 2026-12-31 to have two views under Settings, Standard and Minimal. Minimal is the Decision Inbox, as a list or as cards, and has what teammates, pull requests and todos ask among the person's own sessions.

- The list is the one Pulkit released as Minimal, and Karthik asked to keep it as close to that as possible: a mark, the question and the time, the newest first. It is what Minimal opens on until cards are picked.
- The two are the same but for how they are drawn: which decisions, the newest first, their number at the top, their titles and where a press goes. Karthik asked for that, so a change to one is a change to both; a test holds them to it.
- No headings. Karthik turned down a group for others under one for the person's own.
- A title is the headline the session wrote for its question, as in Standard. Cards that showed the whole message instead gave one decision two names.
- A review that a session of the person's is on has one card: the session's while it stands still, otherwise that of who asked. Two cards would be one decision twice.
- The cross on a teammate's card uses the same key as Standard's, so it is off both. It sends nothing.
- The first 12 are drawn, then Show more and Show less. Up to 15 are drawn with no button, as a button for a few is no shorter than they are.
- The menu with Rooms is in Standard alone.

## Tried and ruled out

- The person's own sessions alone. An inbox that says nothing is pending while a teammate waits is wrong.
- An orange dot on what stands still, in either. It took a lot of attention, and "Waiting 5m" beside "Asked 5m ago" says it.
- A list with a chevron, a bold title and the session's name. It was busier than the released one.
- A grid as the symbol for cards, and orange on the picked one. The cards are one above the other, and the fill says which is picked.
- Stopped sessions first on cards. The list had the newest first, and one inbox in two orders is confusing.

## Watch out

- The line above the message box names the person's own sessions alone, so its count can be lower than the inbox's.
- The app gives a framed Box a lot of padding unless its padding is said.
- To show something while a card is hovered, leave it without a key inside a Box that has one. Place it with one Box and hide it with another inside, or the app makes it a pop-up.

In the code: `cardsModel` and `line` in plugin/rooms/hooks/house-decisions.ts, `appCards` in house-cards.tsx.
