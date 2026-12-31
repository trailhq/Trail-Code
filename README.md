<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/inbox-banner-dark.webp">
  <img src="assets/inbox-banner.webp" width="100%" alt="trail-code, in big letters across a mountain valley. Little computers with typed faces and red 1 badges queue along the trail, waiting for a cursor labelled You.">
</picture>

### Make decisions for all your coding agents in one place

Trail-code is a decision inbox for Claude Code and Codex. Type `/inbox` to see which sessions are waiting on you and what each one needs. You answer and that session carries on. When a teammate needs to make the call, bring them into a live shared session. Settle a question once, and your agents stop asking it.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="assets/inbox-demo-still.webp">
  <img src="assets/inbox-demo.webp" width="100%" alt="Four Claude Code sessions stop, one after another: a question about double refunds, a question about failed webhooks, a permission to run a migration, and a plan. In a fifth session, /inbox lists them beside the chat. Opening the refund question shows what Claude found and two choices. Pressing Block it makes that session carry on, edit the file and pass its tests. The webhooks question is answered the same way. The permission and the plan wait under Decisions. At the end all four sessions have moved on, and nothing is waiting.">
</picture>

<sub>Works with both the Claude Code desktop app and the terminal.</sub>

<a href="https://trendshift.io/repositories/92209?utm_source=trendshift-badge&utm_medium=badge&utm_campaign=badge-trendshift-92209" target="_blank" rel="noopener noreferrer"><img src="https://trendshift.io/api/badge/trendshift/repositories/92209/daily?language=TypeScript" alt="trailhq/Trail-Code | Trendshift" width="250" height="55"/></a>

<a href="https://github.com/trailhq/Trail-Code"><img src="https://img.shields.io/github/stars/trailhq/Trail-Code?style=flat-square&label=stars&color=f23030" alt="GitHub stars"></a>
<a href="https://www.npmjs.com/package/@trailhq/trail-code"><img src="https://img.shields.io/npm/v/@trailhq/trail-code?style=flat-square&label=npm&color=0a2333" alt="npm version"></a>
<a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-0a2333?style=flat-square" alt="MIT license"></a>
<a href="TELEMETRY.md"><img src="https://img.shields.io/badge/telemetry-anonymous%2C%20opt--out-0a2333?style=flat-square" alt="Telemetry: anonymous, opt-out"></a>
<a href="https://scorecard.dev/viewer/?uri=github.com/trailhq/Trail-Code"><img src="https://img.shields.io/ossf-scorecard/github.com/trailhq/Trail-Code?style=flat-square&label=openssf%20scorecard" alt="OpenSSF Scorecard"></a>
<a href="https://discord.gg/zxmKweAA29"><img src="https://img.shields.io/badge/discord-join-5865F2?style=flat-square&logo=discord&logoColor=white" alt="Join the Discord"></a>

**[Install](#install)** · [Decision Inbox](#the-decision-inbox) · [Shared Sessions](#shared-sessions) · [Answer it once](#answer-it-once) · [Privacy](#what-leaves-your-computer) · [Strategy game](#long-time-no-siege) · [Website](https://trailhq.com/trail-code)

</div>

## Why Trail-code?

We asked engineers how many Claude Code sessions they run at once. The most common answer was 2 to 5. When we asked why not ten times as many, they said, in one way or another:

> "I don't have a 2 million token context."

Nobody does. Working memory holds [about four things at once](https://pubmed.ncbi.nlm.nih.gov/11515286/). Meanwhile the sessions wait. Anthropic timed its own people's Claude Code sessions, and found them idle [around 80% of the time](https://www.anthropic.com/research/employment-at-anthropic), waiting for a person. In an hour, that's 12 minutes of work and 48 of looking at you:

<pre>
### ### ### ### ### ### ### ### ### ###
### ### -_- o_o o_o o_o o_o o_o o_o ?_?
o_o o_o ._. o_o o_o ._. o_o ?_? o_o -_-
o_o o_o o_o ._. o_o o_o o_o ?_? -_- o_o
o_o ._. o_o o_o o_o o_o o_o o_o o_o o_o
o_o o_o o_o ._. -_- o_o o_o o_o -_- o_o
</pre>

A faster model won't shorten that, and one more session only joins the queue.

## What changes?

| Without Trail-code | With Trail-code |
|---|---|
| You check each session to see which one is stuck | `/inbox` lists the ones waiting on you, and for how long |
| You scroll up to remember what a session was doing | The question comes with what Claude already found |
| "Should I proceed?" is buried in 900 words | You see the question |
| You write up the problem in Slack before anyone can help | You send a link to the shared session |
| Your teammate's answer comes back in Slack, and you paste it into Claude | The answer shows up in your Claude Code chat |
| You answer the same question in every session | You answer it once, and your agents check before they ask |

## Install

```bash
npm install -g @trailhq/trail-code
trail init
```

That adds Trail to Claude Code and shows what's pending on you: the sessions you already have open, the ones you closed on a question in the last two days, and up to five things still open for you in the Slack and email your own Claude is connected to. [It only reads](#what-leaves-your-computer). `trail init --plain` leaves Slack and email out. Nothing goes in your repo.

Or have Claude do it. Paste this into Claude Code, in your repo:

```text
Set up Trail-code for me: run `npm install -g @trailhq/trail-code`, then
`trail init --inbox`, and tell me what it said.
```

Then open a new session, in any project, and type `/inbox`. If you ran `trail init` yourself, pressing enter opens one. A session that was open before Trail shows what it's waiting for, and you answer it in its own window. In the desktop app, pressing it takes you there.

It lives inside Claude Code or Codex, so there's no new app, no account and no API key. For Codex, use `trail init --agents agents`, or `--agents claude agents` for both. You need Claude Code 2.1.337 or newer, and Node 20.16+ or 22.3+. If npm says `EACCES`, [fix it without sudo](docs/code-map.md#quick-start).

Want your agents to [stop asking what you've settled](#answer-it-once), and to have [a map of the code](#the-code-map)? Run `trail init --full` in your repo. It asks whether that's for your team or just you.

## The Decision Inbox

`/inbox` opens beside your chat and lists what sessions need from you, and what teammates are waiting on you for.

<p align="center">
  <img src="assets/decision-inbox.png" alt="Claude Code with the decision inbox open beside the chat. While one session fixes a double refund, the inbox lists 6 decisions: review Sam's pull request, retry failed webhooks 3 times or 5, whether the old users_v1 table can be dropped, two Claude sessions waiting on you, and a date to pick for the database upgrade. Each shows how long it has been waiting." width="100%"/>
  <br>
  <sub>In the Claude desktop app.</sub>
</p>

| Waiting on you | In the inbox |
|---|---|
| **A question** at the end of Claude's reply | What Claude found, the question, its choices and a link to the session. Press a choice or type your own, and it carries on |
| **A permission or a plan** | What it wants to do. Answer it there. If it can't be undone, you hold the button to approve |
| **A teammate's question** | Their message, and a draft reply if your Claude had one. Send it, change it, or write your own |
| **A review**, asked for by a teammate or on GitHub (needs `gh`) | The pull request, who asked and when. A new session can review it, and asks before it posts anything |
| **Something open in Slack or email**, if you let setup look there | Who's waiting, and for what |
| **Anything your own scripts add** | What they wrote, and a link |

## Shared Sessions

What about when it's not your call? You write to a teammate or hop on a call. They ask follow-ups, then answer. You paste what they write or say into your agent. Sometimes it's a minute and sometimes it's Monday. 

A shared session cuts out the middle. Here, Nina's Claude is about to block every second refund. Sam knows that support refunds two items from one order every day.

<p>
<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="assets/share-session-demo-still.webp">
  <img src="assets/share-session-demo.webp" width="100%" alt="On the left, Nina's Claude Code session asks what should happen to a second refund. She types /share-session, and a link is copied. On the right, Sam opens it in a browser and asks whether support could still refund two items from one order. Nina's Claude says no. Sam writes that support does that every day, so let them approve it. Both messages show in Nina's chat. She makes the call, and her session changes the code.">
</picture>
</p>

Press **Ask a teammate** on a decision, or type `/share-session`. Pick who can open it on the page that comes up, and send the link. Your teammate opens it in a browser, with nothing to install, reads what was tried and asks your Claude about the rest. Their answer shows up in your chat, and you decide what each person may change.

- **Who can open it.** Only you, until you pick certain people, your team, everyone at your company, or anyone with the link.
- **What they can do.** Read it, watch it live and ask it questions. For changes, you pick one for each person:
  - **Can suggest:** what they ask for waits for your yes in Claude Code.
  - **Full access:** Files in the repo change without a question, a file anywhere else always asks you, commands follow your session's own permission mode. They can run things on your computer, so give it only to people you trust with that. You have it too, when you write on the page yourself. `/share-session stop full access` turns it off, and `/share-session allow full access` turns it on again.
- **What we can see.** Only you and the people you share it with can open it. It's encrypted on your computer before it's sent. Trail stores the key, encrypted, so they can open it by signing in, and gives it only to someone you've let in. That means we could technically open a session; no page or tool of ours does.
- **What gets taken out.** Keys and passwords. The filter goes by pattern.
- **How long it lasts.** Three hours. After that it can still be read for 30 days. Stop sharing, on the page or with `/trail:close-share`, closes it for everyone at once and deletes it. Encrypted recovery copies can take up to 30 more days to clear.
- **Carrying on from it.** The page gives your teammate a prompt to paste into Claude Code. Their Claude reads the session, also after it ended, and goes on in their own project. The code in the prompt works once, within 15 minutes.

For people you work with every day, `/trail:start` makes an encrypted room, and their questions land in your inbox. Your Claude can draft a reply, and it goes only on your yes. Choose **Always allow** for someone and what you ask to send them goes without a second question, and reviews they ask for may be posted as comments from your GitHub account.

## Answer it once

Before an agent asks you something, it checks your rules, the notes from past decisions and the project's own files. If the answer is there, it carries on, and a log shows you what it used:

| It wanted to know | It found | Where |
|---|---|---|
| `webhooks.test.ts` timed out. Rerun it? | Once, then ask you | A rule you set |
| Can this migration lock `refunds`? | No. Use `CREATE INDEX CONCURRENTLY` | Your note, Oct 2 |
| Raise `MAX_RETRIES` to 5? | Keep 4. Five would wait 31 seconds, and checkout gives up at 30 | Maya's note, Oct 9 |

A note is a .md file in your repo. This is Maya's, `.trail/learnings/2026-10-09-keep-retries-at-4-maya.md`:

```markdown
---
title: Keep retries at 4
author: Maya
date: 2026-10-09
touches:
  - payments/retry.ts
---
## Decided
- Four. Each wait doubles, so it's 1, 2, 4 and 8 seconds. Fifteen in all.
## Tried and ruled out
- Five. The next wait is 16 seconds, and checkout gives up at 30.
- Three. The bank can need 10 seconds to come back.
## Watch out
- Refunds use this number too.
```

Trail-code saves answers, yours or a teammate's, to write notes. Your team reviews them in the pull request, with the code they're about. A note that holds a key is refused, and notes about you rather than the code stay on your computer. [More on notes](docs/code-map.md#part-2-learnings)

Two kinds of question always come to you and never get auto-answered:

- **Anything that can't be undone:** a deploy, a deletion, a payment. Your rules can't say yes to those, and neither can a teammate or another agent. A hook enforces it, not a line in a prompt. You hold the button to approve, as people approve [97% of permission prompts](https://claude.com/blog/auto-mode-default-in-claude-code) in Claude Code and some of those warrant a second look.
- **Anything nobody has settled.** It waits as long as you take. There's no timer, and silence is never a yes.

## What leaves your computer

Your code, prompts and inbox stay on your local.

Your agent still talks to Anthropic or OpenAI, as it did before. 

This is what Trail-code adds:

| What | Where it goes |
|---|---|
| A session you share, or a room you're in | To our relay, encrypted on your computer first. The relay does see [your name, when you're online, and the repo's name](plugin/rooms/README.md#what-it-sends-and-where) |
| The key and the title of a session you share, and who you let in | To us, so that they can open it by signing in. We store the key and the title encrypted |
| Anonymous usage stats, [every field listed](TELEMETRY.md) | To us, through PostHog, and to the relay if you're in a room. On by default. `trail telemetry disable` or `DO_NOT_TRACK=1` turns them off |
| Your repo's name and how many notes it has, for the sign-in link Trail-code offers you. Not if you chose just you | To us. `DO_NOT_TRACK=1` in your shell stops it |
| A check for a newer version, once a day | To npm. `DO_NOT_TRACK=1` stops it |
| A `git fetch` for teammates' notes, and reads of pull requests that may be waiting on you | To GitHub or your repo's host, through your own `git` and `gh` |
| What your own Claude reads for Trail-code: on the first `trail init` without `--plain`, and to answer teammates | To Anthropic, on your Claude account. Never to us |

That's all of it, unless you keep your todos in another tool, connect a Trail workspace or have a model write up the code map. The docs say [what the last two send](docs/code-map.md#what-stays-on-your-machine).

Without `--plain`, the first `trail init` has your own Claude read the last 14 days of the Slack or email it's connected to for open tasks, or your task tool and open pull requests if it has neither. What your sessions wait on is read on your computer, with no model. `trail init --full` also has your own Claude read this repo's past sessions and pull request reviews for decisions worth saving. It only reads.

Like every plugin, Trail-code runs with your permissions.

```bash
trail sent              # what left this computer in the last 30 days
trail telemetry debug   # exactly what usage stats send
trail uninstall         # what it would remove; add -y to remove it
```

## What it won't do

- Message your teammates on its own. It answers them only in a session you shared, or through a room agent you set up.
- Deploy, delete or spend on a guess.
- Let your agents hold meetings.
- Do much for you if you run one session at a time.
- See past this computer, or into VS Code's panel. It covers Claude Code in a terminal or the desktop app, and Codex.

## Long time, no siege

<p>
<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="assets/strategy-game-still.webp">
  <img src="assets/strategy-game.webp" width="100%" alt="The same work as a strategy game: a castle among walled villages, one for each todo. The village for a todo that is a day late is under siege, with raiders and a catapult outside its walls. In the village for Fix double refunds, a villager is writing refunds.test.ts. A rider reaches Nina's castle and delivers Maya's question about failed webhooks.">
</picture>
</p>

Fancy an RTS-style view? Start a room with `/trail:start`, then press **Visit your room** (**Visit ↗** in a terminal). The game opens in your browser and runs on your computer; the room uses our relay.

Every todo is an empire, and its steps are the buildings. Your sessions are the villagers, and a working one says what it's doing. A teammate's message arrives on horseback. A todo past its date is under siege.

## The code map

`trail init --full` also gives your agents a map of the repo: its functions, where each one is and who calls it. It's built on your computer from the code itself, with no model, and it updates when the code changes.

Does it help? We gave Claude 50 real GitHub issues from SWE-bench Verified. It solved 27 without the map and 33 with it. On the ones it solved both times, it used 23% fewer tokens with the map. That's our own run, on 50 of the benchmark's 500 issues.

[How it works, and how we measured](docs/code-map.md) · [Coming from graft?](docs/code-map.md#coming-from-graft)

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md), then tell the project's [room](https://coffeehouse.trailhq.com/open?repo=trailhq/Trail-Code) or [Discord](https://discord.gg/zxmKweAA29) which issue you're taking.

Made by [Trail](https://trailhq.com), backed by Y Combinator. [MIT](LICENSE).
