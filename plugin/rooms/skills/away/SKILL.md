---
name: away
description: Mark yourself away in the room, with a note for anyone who messages you.
disable-model-invocation: true
argument-hint: "[note, e.g. 'back tomorrow; ask Alex meanwhile']"
---

The user is stepping away. Call `away` with `away: true` and a short note from $ARGUMENTS. With no argument, write one from what you know, such as "Away until tomorrow; coordinate with whoever's online", and show it before sending. Tell them in a line: teammates who message them are told at once, their session still collects messages, and `/coffeehouse:back` clears it.
