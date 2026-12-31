---
title: The pane takes up the view the person last used in another session when the app puts its session on screen
author: Prathamesh
date: 2026-12-30
branch: claude/pane-view-kept-4bb277
cost: { minutes: 1, tokens: 3795 }
id: l-0d6375d6
scope: repo
status: active
src: agent
touches:
  - plugin/rooms/hooks/house.tsx
---

## Decided

- A person who opens another session finds the pane on the tab, board or message they were just using. Every value of the pane belongs to one session, so nothing carried over before: each pane showed what it was left on.
- The pane in use keeps its place in the store all sessions share, as the place changes. It can't wait until the session leaves the screen, because the app announces the session coming on screen before it announces the one going off (about 400 ms later).
- Only a pane the person has pressed since it came on screen keeps its place, and it stops once another session's pane has kept one. Panes also move by themselves (a room moved from another session, a coffeehouse left), and without this rule two side by side would overwrite each other.
- Two rooms count as the same by the relay's address and id, never by name, since two can share a name. Another team room gets the tab only, on that session's own room. No words are kept, only where the person was.
- A pane with something half typed or half done stays where it is.

## Tried and ruled out

- Asking the engine whether the pane is shown: it says whether the pane is the tab in front in its own session, not whether that session is on screen.
- Checking on a timer: not needed, since the app says when a session comes on screen.

## Watch out

- The app may announce the same window again with no leaving between, for example when its size changes. That is not coming on screen, so count windows, not announcements.
- A terminal announces nothing, so a pane there keeps its own view, and /house still opens on Home.
- The order and timing above were read from the installed desktop app's code (December 2026), not from any documentation. A later app may differ.

In the code: `session.attach` and `session.detach` in `plugin/rooms/hooks/house.tsx`, `noteView` and `takeUpView` there, the store key `houseLastView`, and `placeHere` in `plugin/rooms/hooks/house-last-view.ts`.
