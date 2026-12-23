---
name: feedback
description: Report a problem with Coffeehouse itself, or suggest an improvement, to the people who maintain it.
disable-model-invocation: true
argument-hint: "[what went wrong, or the idea]"
---

The user wants to tell Coffeehouse's maintainers about a bug, something confusing, or an idea ($ARGUMENTS). This works in any folder, in a room or not.

1. Work out what to report from what they said and what happened in this session. If you can't tell what went wrong, ask them one question.
2. Write a one-line title and a short body: what they did, what they expected, and what happened. Include the exact error Coffeehouse printed, if there was one.
3. Leave out what isn't theirs to share. Describe what Coffeehouse did, not the conversation: never quote or closely repeat what teammates wrote in a room, and no names, invites, file contents or customer data.
4. Call `feedback` with the title and body. It adds the version and connection details and sends nothing.
5. Show the user the whole report as it came back, word for word. Say where it will go and who will see it, as the result tells you, ask for their yes, and stop there. A yes they gave before reading the report ("just file it") doesn't count, and filing in the same turn as the draft is refused.
6. On their yes, call `feedback` with `file: true` and nothing else. It files the report they just read and returns the issue's link: give it to them. If they change the report, draft it again (step 4) and show it again before filing.

If it can't be filed from here, the result says why and gives a link that opens the form already filled in: pass both on, and they submit it themselves. Don't file it any other way (with `gh` yourself, say) unless they ask.

If `feedback` refuses the report, it says what it found. Reword that part and call it again.
