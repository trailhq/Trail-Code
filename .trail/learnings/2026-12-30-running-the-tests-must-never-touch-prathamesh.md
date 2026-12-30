---
title: "Running the tests must never touch the contributor's own Trail setup"
author: Prathamesh
date: 2026-12-30
branch: claude/tests-leave-home-alone
cost: { minutes: 1, tokens: 2089 }
id: l-adc3dffe
scope: repo
status: active
src: agent
touches:
  - AGENTS.md
  - scripts/run-tests.mjs
  - test/helpers.ts
---

## Decided
- The test runner gives the whole run a home folder of its own, because fixing single tests doesn't protect against the next one that forgets to name a home.
- The tests that wrote to the real home also name one themselves, because AGENTS.md tells people to run single test files directly, and that skips the runner.

## Tried and ruled out
- Looking for the culprit by reading the tests: it pointed at the uninstall tests, which all name a home or stay inside the repo. Running every test file alone against a made-up home, and comparing that home before and after, found all four in one pass.
- A made-up home with only the hooks in it: it missed the test that installs this checkout's plugin, which only happens where the plugin is already set up.

## Watch out
- The damage is silent, because every test still passes: Trail's hooks stop running in other projects, and Claude Code reads the plugin from an unreleased checkout.
- Trail puts its own hooks back when a session starts after an upgrade, so by the time someone looks, the setup can seem fine.
- A test that writes notes or builds a map inside its own process uses that process's home, not the one it gives the CLI it starts.

In the code: `homeEnv` in scripts/run-tests.mjs and `homeEnv(home)` in test/helpers.ts; the four files were hosts-init (removed), claude-init (overwrote), trail-name (installed the plugin) and trail-connect-cli (listed its repos). test/run-tests-home.test.ts covers the runner.
