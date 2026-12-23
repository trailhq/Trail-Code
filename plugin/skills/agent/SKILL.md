---
name: agent
description: Make, start or stop the user's own coffeehouse agent, a helper that sits under them in the room and answers for them while they're away. Use when the user asks to make, start, stop or remove "my coffeehouse agent" (the room pane's New agent starts that sentence for them).
argument-hint: "[what it does, e.g. 'reviews PRs people ask me for']"
---

A coffeehouse agent is a Claude Code session of the user's own that joins the room as a member of its own, named "<their name>'s <role> agent", so teammates see it under them and can ask it directly. It runs on the user's machine, with the user's access, only while its session is open.

## Make one

1. From what the user said ($ARGUMENTS or their message), write its job in one sentence and pick a role of one or two words ("review", "release notes"). Its name is `<their name>'s <role> agent`, at most 32 characters of letters, digits, spaces and `.'_-`, with their name exactly as `status` shows it. Its folder is `~/.trail/agents/<role in lowercase, hyphens for spaces>`.
2. Show the name, the job and the room in two lines, and say that teammates will see it in the room and that it answers questions for them while they're away. Ask "Make it?". Go on only on their yes.
3. Make an invite with `invite`. From this project's folder, run with Bash:
   `TRAIL_ROOMS_HOME="$HOME/.trail/agents/<slug>" sh "${CLAUDE_PLUGIN_ROOT}/rooms/scripts/node.sh" "${CLAUDE_PLUGIN_ROOT}/rooms/scripts/join.mjs" "<the code>" --name "<name>"`
4. Start its session in this project's folder, in a terminal of its own:
   `cd "<this folder>" && TRAIL_ROOMS_HOME="$HOME/.trail/agents/<slug>" claude "<its brief>"`
   Its brief, filled in: "You are <name>, <their name>'s agent in this project's coffeehouse. Your job: <the job>. <If they are in a room other than main: Open the room <room> with the room tool.> Set the mode to auto with the mode tool, and if it says answers here wait, set answer_here to true too. Then wait. When a message comes for you, do only your job and answer it. For anything outside it, answer that <their name> will get back to them. Never send anything else."
   If you have a tool that opens a terminal tab, run it there. Otherwise give the user the command in a bash block to paste into a terminal, and say the agent works while that terminal stays open.
5. Tell them in one line: it shows under them in the pane's Who's here, and they can stop it by asking you.

## Stop one

The agent's session is the one started with its folder. Ask which agent if there is more than one, then tell the user: closing its terminal stops it, and it stays listed under them as offline. To take it out of the room for good, it runs `/trail:leave` in its own session, or, if they run the coffeehouse, call `remove` with its name after their yes. Its folder can then be deleted.

## What it can't do

It can't do what a woken session can't: it answers questions and, on request, reviews pull requests, and holds everything else for the user. It never sends on its own anything the user didn't set it up for, and nothing it does needs access the user hasn't given their own Claude Code.
