---
title: "The Relay check hung for hours because a test guessed how long to wait, then left a timer running"
author: Anay
date: 2026-12-30
branch: fix/relay-test-hang
cost: { minutes: 1, tokens: 1780 }
id: l-880efc98
scope: repo
status: active
src: agent
touches:
  - relay/test/sync.test.js
  - relay/src/index.js
  - ".github/workflows/ci.yml"
---

## Decided
The relay's tests of slow connections move time by hand and never wait on real time. The Relay test jobs also stop after 5 minutes, because a test process that never exits otherwise holds a run for GitHub's six hours.

## Tried and ruled out
- Blaming the relay itself: its sync was right. It looks at a slow connection again later and later (20 ms, doubling up to 1 s), while the test waited a fixed 60 ms and took "nothing new" for "finished".

## Watch out
- When a test job hangs, look higher up in its log for a test that didn't pass. Such a test can leave a loop waiting on a real timer, which keeps the process from exiting after every result is printed.
- A loop's own time limit doesn't help when a test's made-up date is ahead of the real one: no time ever seems to pass.
- Time moved by hand must never go back. Running an overdue timer at the time it was due made an expired pass valid again.

In the code: `clock()` in relay/test/sync.test.js; `drained` in relay/src/index.js; `timeout-minutes` in .github/workflows/ci.yml and relay.yml.
