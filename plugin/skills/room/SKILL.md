---
name: room
description: See the rooms inside this project's coffeehouse, or join, switch to or start one.
disable-model-invocation: true
argument-hint: "[room name]"
---

Rooms live inside a coffeehouse. Everyone is in `main`; anyone in the coffeehouse can see the other rooms and join one without an invite. The user is in one room at a time, and messages go there.

With no name: call `room` (action `list`) and tell the user, in two or three lines, which room they're in, which others they follow and what's new there, and which rooms they could join.

With a name ($ARGUMENTS):

1. Call `room` with action `open` and that name. It joins the room if they aren't in it yet (its history comes with it) and switches to it; `main` switches back. Tell the user only what the result says: `You're in pricing now.`, plus its one short line when there is one (`Nothing said here yet.`, or how many are unread, with an offer to read them). Say nothing about folders or where messages are posted.
2. If the result says the room was archived, tell the user that in one line and don't offer to start it: its name stays taken.
3. If there is no room by that name (the tool checks with the relay first), ask the user whether to start it. Only on their yes, call `room` with action `create`. Starting a room messages nobody, but members on this version see its name in their rooms list at once. The answer carries a short note for `main`, so teammates who haven't looked (and those on an older Coffeehouse, who see only `main`) learn the room exists: do with it what the answer says. In auto, when they asked you to share the room, that is to send it at once; otherwise show it to the user word for word, end on "Send it?", and send it with `send` (kind `tell`, room `main`) only if they say yes.

To stop following a room the user names, call `room` with action `leave`. That is not leaving the coffeehouse.

To archive a room (only when the user asks, naming it, and after their yes): first call `room` with action `list` and that name, and when asking for the yes, name who is in it from that answer (for example "Bob and Carol are in it; they'll be moved to main"), or say nobody else is when it says so. Never guess who knows about the room. Then, on their yes, call `room` with action `archive`. It takes the room out of everyone's list for good and nothing more can be sent there; its name stays taken. Only whoever started the room, or the coffeehouse's creator or owner, can; otherwise the result says so.
