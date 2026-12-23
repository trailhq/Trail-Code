---
name: badge
description: "Get the \"Coffeehouse | N active · M members\" badge for this room, to put in the repo's README."
disable-model-invocation: true
---

Call `badge` without `link`, unless the user names a page the badge should open. The default link opens a page whose button opens this repo in Claude Code, where the room is offered. Never link it to a section of the same README: the badge sits at the top, so the section is already on screen and a click seems to do nothing. Show the user the Markdown and offer to add it, centred, at the top of the README under the title, or into the README's existing row of badges. Only edit the README if they say yes.
