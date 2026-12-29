<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/trail-code-banner-dark.png">
  <img src="assets/trail-code-banner.png" alt="Trail-code, by Trail. Five things are waiting on you: approve Maya's PR, review Sam's PR, merge Leo's PR, review Priya's PR, and ship tonight or wait. The oldest has waited 31 minutes." width="100%"/>
</picture>

### Get 10x more done without a 2 million token brain.

Trail-code puts every decision your Claude Code sessions need from you in one inbox. When you need help with one, you bring a teammate into a live shared session.

| | Decision inbox | Shared session |
|---|---|---|
| **What is it?** | One list of what your sessions are waiting on you for | A link to your live Claude Code session |
| **What does it do for you?** | You answer without scrolling back through each session | Your teammate sees what was tried and helps you decide |
| **How do you open it?** | `/inbox` | `/share-session`, or **Share** under a todo |

<a href="https://trendshift.io/repositories/92209?utm_source=trendshift-badge&utm_medium=badge&utm_campaign=badge-trendshift-92209" target="_blank" rel="noopener noreferrer"><img src="https://trendshift.io/api/badge/trendshift/repositories/92209/daily?language=TypeScript" alt="trailhq/Trail-Code | Trendshift" width="250" height="55"/></a>

<p>
  <a href="https://github.com/trailhq/Trail-Code"><img src="https://img.shields.io/github/stars/trailhq/Trail-Code?style=for-the-badge&logo=github&logoColor=white&label=Star%20on%20GitHub&color=FFC83D" /></a>
  <a href="https://trailhq.com/trail-code"><img src="https://img.shields.io/badge/website-trailhq.com/trail--code-E5484D?style=for-the-badge" /></a>
  <a href="https://discord.gg/zxmKweAA29"><img src="https://img.shields.io/badge/Discord-join-5865F2?style=for-the-badge&logo=discord&logoColor=white" /></a>
  <img src="https://img.shields.io/badge/TypeScript-strict-3178C6?style=for-the-badge&logo=typescript&logoColor=white" />
  <img src="https://img.shields.io/badge/License-MIT-20C997?style=for-the-badge" />
  <a href="TELEMETRY.md"><img src="https://img.shields.io/badge/telemetry-anonymous%2C%20opt--out-546FFF?style=for-the-badge" /></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/trailhq/Trail-Code"><img src="https://img.shields.io/ossf-scorecard/github.com/trailhq/Trail-Code?style=for-the-badge&label=openssf%20scorecard" /></a>
</p>

**[Get started](#quick-start)**

</div>

---

## What changes for you

| Without Trail-code | With Trail-code |
|---|---|
| You check each session to see which one is stuck | `/inbox` lists the ones waiting on you, and for how long |
| You scroll up to remember what a session was doing | The question comes with what Claude already found |
| "Should I proceed?" is buried in 900 words | You see the question |
| You write up the problem in Slack before anyone can help | You send a link to the shared session |
| Your teammate's answer comes back in Slack, and you paste it into Claude | The answer shows up in your Claude Code chat |

---

## Contents

- [Nobody is doing context engineering for you](#nobody-is-doing-context-engineering-for-you)
- [Quick start](#quick-start)
- [Part 1: The decision inbox](#part-1-the-decision-inbox)
- [Part 2: Shared sessions](#part-2-shared-sessions)
- [What stays on your machine](#what-stays-on-your-machine)
- [FAQ](#faq)
- Reference: [Telemetry](TELEMETRY.md) · [Contributing](CONTRIBUTING.md)

---

## Nobody is doing context engineering for you

We asked engineers, in interviews and online, how many Claude Code sessions they run at once. The most common answer was 2 to 5.

When we asked why not ten times as many, the answer was almost never the model.

> "I don't have a 2 million token context."

> "I am not a model."

Every session has its own context: what it's doing, what you told it, what it ruled out an hour ago. The model keeps its copy in a window of about a million tokens. You keep yours in working memory, which holds [about four things at once](https://pubmed.ncbi.nlm.nih.gov/11515286/).

There's a name for putting the right information in front of a model at the right moment: [context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents). Teams put a lot of work into it, with CLAUDE.md files, memory, skills and compaction. Almost nobody does it for the person running the sessions.

### Every session you add puts its context in your head

With one session, you never lose your place. With ten, the one that needs you is rarely the one you just left. When it asks a question, you scroll up and work out what it was doing before you can answer.

> "I keep having to re-read my previous message to confirm what is even happening."

> "had to scroll up just to remember what it was about"

Getting back into code is slow. Across [10,000 recorded sessions from 85 programmers](https://sites.cc.gatech.edu/reverse/repository/resumptionstrategies.pdf), coding started within a minute in only 10% of them. While you catch up on one session, the others wait.

### People running 20 sessions have the same brain

They put something between themselves and their agents that brings them only the decisions. One engineer has an orchestrator "who talks to me when it needs my call." Others have built a page of questions or a terminal screen.

Another engineer told us the number to watch is "decisions waiting on me, and how old they are."

The rest of us do it by hand. Over two weeks, on 7 of our own laptops, we counted 53 prompts asking Claude to catch us up, such as "what have we done since yesterday, where are we?"

Trail-code does this for you, so nobody has to build their own.

---

## Quick start

Trail-code is a Claude Code plugin, so there's no new app to learn. The inbox opens beside your chat.

```bash
npm install -g @trailhq/trail-code   # once
trail init                           # in your repo
```

Then open a new Claude Code session in the repo and type `/inbox`.

---

## Part 1: The decision inbox

`/inbox` opens beside your chat and lists what your sessions need from you, and what your teammates are waiting on you for.

<p align="center">
  <img src="assets/decision-inbox.png" alt="Claude Code with the decision inbox open beside the chat. While one session fixes a double refund, the inbox lists 6 decisions: review Sam's pull request, retry failed webhooks 3 times or 5, whether the old users_v1 table can be dropped, two Claude sessions waiting on you, and a date to pick for the database upgrade. Each shows how long it has been waiting." width="100%"/>
  <br>
  <sub>Preview, with example data</sub>
</p>

Each decision shows the question, what Claude already found and how long it has been waiting. You answer it there, and the session carries on.

---

## Part 2: Shared sessions

Some of the decisions in your inbox aren't yours to make alone. You need the person who wrote the code, or the one who knows why it's there.

That's usually where you leave Claude. You write up what you've tried, post it in Slack, wait, then paste the answer back in. One engineer described the path an answer takes on their team as agent, person, Slack, person, agent.

A shared session skips all that. Type `/share-session`, pick who can open it on the page that comes up, and send your teammate the link. They open the same session you're in, with everything it has already tried. They help you decide there, and the answer shows up in your chat.

### One decision, two teammates

An example, using Sam's pull request from the inbox above:

1. You open the decision, then share your session with `/share-session` and send Sam the link.
2. Sam opens it. He can see the pull request and what your Claude found.
3. He asks your session which refunds skip approval, and it answers.
4. He replies that finance asked for it, but only for repeat customers, and that the check is missing.
5. His reply shows up in your chat, and you request the change.

To keep the answer, tell Claude to save it. The next session that works on that code starts from it.

### Who can do what

| | How it works |
|---|---|
| **Who can open it** | Only you, until you pick who else can on its page |
| **What they can do** | Read the session, watch it live and ask it questions |
| **Making changes** | Up to you, for each person. With "Can suggest", a change they ask for waits for your yes in Claude Code. With "Full access" it is made in your session at once: files in the repo change without a question, a file anywhere else is always asked about, and commands follow your session's own permission mode. `/share-session stop full access` turns it off, `/share-session allow full access` on again |

---

## What stays on your machine

- **Your sessions.** Nothing goes to a teammate until you share a session. It's encrypted on your machine before it's sent, and anything that looks like a secret is taken out. That check works by pattern and can miss things, so ask for a preview first if you're not sure.
- **Your first todos.** The first time you run `trail init`, your own Claude Code looks through the last two weeks of the Slack and email you've connected to it, and adds up to five things that are still open for you. It only reads, and the list stays on your computer.
- **Anonymous usage stats.** Buckets and fixed labels only. [`TELEMETRY.md`](TELEMETRY.md) lists every field. Turn it off with `trail telemetry disable` or `DO_NOT_TRACK=1`.

---

## FAQ

**Why not use Slack?**
In Slack, your teammate sees what you paste. In a shared session they can read what happened and ask the session about it.

**Who pays when a teammate asks my session a question?**
You do. Your session answers, so it counts toward your Claude usage. It answers up to 30 questions an hour.

**Can a teammate's message make my session do something I don't want?**
No. Their messages are marked as a visitor's. Your session answers them in words, and no tool runs for them.

**Does my teammate need to install anything?**
No. The link opens in a browser. If you've limited who can open it, they'll be asked to sign in first.

---

## License

MIT. See [LICENSE](LICENSE).
