---
title: "In a git worktree, Claude Code follows the main checkout's own local settings, so Trail reads them there too"
author: Karthik
date: 2026-12-31
branch: worktree-slim-inbox-todos
cost: { minutes: 16, tokens: 141598 }
id: l-83d70c0e
scope: repo
status: active
src: agent
touches:
  - plugin/rooms/server/src/beside.mjs
  - plugin/rooms/server/src/just-me.mjs
---

## Decided
Trail decides whether Coffeehouse's own plugin is on the way Claude Code does, because each difference leaves a session with neither plugin or with both. What Claude Code 2.1.358 does isn't in its documentation as far as we know; it was read off its own plugin list in throwaway repos:
- The main checkout's local settings are above the worktree's own, also where the two disagree, and they cover subfolders too. A submodule and a bare repo's worktree follow no other checkout.
- A plugin that only the repo's shared settings turn on needs an install for that same repo, from any of its folders. One the person turned on themselves counts wherever it was installed.

In the code: `besideCoffeehouse` in plugin/rooms/server/src/beside.mjs, tests in plugin/rooms/server/test/old-home.test.mjs.

## Tried and ruled out
- Reading only the install's folder: a worktree has no install of its own and still has the plugin on, so that alone gave the wrong answer.
- Testing with a marketplace that is a plain folder: its plugins load without being installed, which hides the install rule. Use one that is a git repo.

## Watch out
- An earlier Claude Code may not read the main checkout's local settings in a worktree; only 2.1.358 was tried.
- To check this again, start a short session with a debug file and a throwaway config folder, and look for which plugin registered its commands. The list a session prints as it opens can come just before Trail's commands are in it.
