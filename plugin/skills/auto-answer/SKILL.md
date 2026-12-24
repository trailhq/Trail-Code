---
name: auto-answer
description: The older name of /trail:mode. On is auto, off is manual.
disable-model-invocation: true
argument-hint: on | off
---

This switch is now part of one setting, `/trail:mode`: "on" is auto and "off" is manual ($ARGUMENTS).

Call `mode` with `mode: "auto"` for "on" or `mode: "manual"` for "off". With no argument, call it with nothing, say which it is now, and ask which they want.

Then say in two lines what it means now. Auto: what they ask for is sent without asking again, and teammates' questions are answered from what you know, while decisions, permissions and access always wait for them. Manual: every message is a draft first, and their yes sends it, except to anyone the result says is always allowed: name them. Add that the command is `/trail:mode` from now on.
