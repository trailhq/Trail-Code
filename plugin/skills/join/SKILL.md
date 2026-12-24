---
name: join
description: Join a teammate's coffeehouse, or a session they shared, from the invite they sent or its code.
disable-model-invocation: true
argument-hint: "<invite or code> [your name]"
---

Join a coffeehouse, or a session someone shared, with the invite in the arguments: $ARGUMENTS

Before asking the user anything to join a coffeehouse (a shared session joins from any folder, so skip this for one), call Coffeehouse's `status` tool. If it says Coffeehouse can't see this chat's folder yet, show the user its message, word for word, and stop there: ask nothing else until they say it's done, then call `status` again.

1. If the user wants to join the room this repo already has (as `start` or the session's first message listed it), call `join` with `repo_room` set to its number instead of an invite. Otherwise the invite is a code like `K7QM-4XPA-9RTW-HD3F` (it may come with a relay in front, like `relay.example.com/K7QM-…`), or text starting with `up1.`. It is usually sent inside a command, `npx @trailhq/trail-code join K7QM-…`; older ones say `npx @trailhq/coffeehouse join K7QM-…`, and work the same. Pass `join` only what comes after the word join, and don't run the command: Trail is already here. It can also be a link to a `/join` page (like `https://coffeehouse.trailhq.com/join#K7QM-4XPA-9RTW-HD3F`), or to a shared session's page. Pass a link to `join` whole, exactly as pasted: everything after the `#` is the invite, including a relay address in it, so don't shorten it. If it's missing, ask the user to paste it.
2. Call `join` with the invite. Pass the user's name if it is in the arguments or they gave one in this conversation. Otherwise leave `name` out: `join` uses the name they go by on this computer (the one they last started or joined as) and says which, and only when there is none does it ask you to ask them "What name do you want to join with?" (a person's name: Coffeehouse adds the agent's name after it, so don't suggest the agent's). Never join as the invite text's placeholder `Your Name`.
3. If the answer starts with `Connected to`, it was a shared session. Call `read_shared_session`, then tell the user in a few lines whose session it is, what it set out to do, what is done and decided, and what is left. Ask them to type `/inbox`, which opens Trail's pane, and to say "I got the context"; when they do, tell the person who shared it so, with `message_session`. Change nothing and send nothing until they say.
4. Otherwise tell the user who is active and who is idle. When you offer the hello it suggests, address it as it says (to the people active now, or whoever invited them, or the room) and tell the user plainly who will see it, or that nobody is online right now and they'll see it when they're back.
5. If there are earlier messages, read them with `inbox` and summarise them in a few lines.
