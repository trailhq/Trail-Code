---
title: "Skills tests about what a block says stop the hook's clock and give its git longer, since slowing the deadline alone still lost ready lines"
author: Anay
date: 2026-12-30
branch: claude/happy-mclaren-425806
cost: { minutes: 1, tokens: 2453 }
id: l-60143b7e
scope: repo
status: active
src: agent
touches:
  - test/skills-prompt-fixtures.ts
  - src/skills/probes.ts
  - src/skills/probe-clean.ts
  - src/claude/prompt-skills.ts
---

## Decided
Tests that check what a skill block says, not how fast it comes, run on a clock that stands still, on every OS, and their real git gets far longer than the probe's own limit. The hook now counts the ready probes' time on the same clock as its deadline, so one clock covers both. Tests of the clean-tree probe on its own keep the real limits and ask again when git gave no answer.
When git can't list an untracked folder in time, Trail says nothing about uncommitted changes. It used to say there were some, so a retry in a test could not help: a wrong answer came back, and it was kept for 10 minutes.

## Tried and ruled out
- Only slowing the deadline on Windows (the earlier learning on the slowed clock): each git call also has its own real 150 ms limit, which no clock moves, so blocks still came without their ready line.
- Retrying alone for the clean-tree tests: in the CI failures read, the file that already retried failed only with a wrong "not clean", never with a missing answer.
- Passing the clock to the tests of "save this as a skill": that path answers before the hook reads its clock.

## Watch out
- Tests that go through the wired prompt hook (the journey tests, and most of the 1b hook tests) have no way to pass a clock, so they are still on real time.
- The deadline's own test stays on real time and checks the limit each probe was given, never the time the whole call took.

In the code: `unhurried` in test/skills-prompt-fixtures.ts (real limits under TRAIL_PERF=1), `cleanTree` in test/skills-probe-fixtures.ts, `clock` in `ProbeOpts` (src/skills/probes.ts), `onlyTrailChanges` returning null (src/skills/probe-clean.ts).
