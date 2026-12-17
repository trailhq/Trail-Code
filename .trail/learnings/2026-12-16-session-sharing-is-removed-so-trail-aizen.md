---
title: "Session sharing is removed, so trail's hook rewrite now takes out the leftover share-sync entry"
author: Aizen-sama214
date: 2026-12-16
branch: claude/remove-session-sync-2f684f
cost: { minutes: 1, tokens: 3886 }
id: l-4de2ea2a
scope: repo
status: active
replaces: l-6bbfddcd
src: agent
touches:
  - src/claude/hooks.ts
  - src/claude/settings-merge.ts
---

## Decided
- `trail share-session` and its background send are gone (asked for on 2026-12-12 and 2026-12-16: trail must not send Claude Code sessions anywhere). This reverses the Nov 16 learning: the rewrite of trail's user-level hooks no longer exempts the `share-sync` entry. It calls trail's shim, so it counts as one of trail's entries and the rewrite drops it like the rest.
- The `share-sync` hook event stays in the hooks entry as a silent no-op. Laptops that said yes still have the entry in `~/.claude/settings.json` until a rewrite runs (the first session after the upgrade in a repo set up with trail, or `trail init`), and laptops set up with `--no-global` have it for good. It returns before reading stdin or touching the repo, so a leftover entry never prints, writes or errors.

## Tried and ruled out
- A hidden `_share-sync` command left as a no-op: only the old package's own hook spawns it, against that same old package, so a new CLI never gets it outside a race with the upgrade itself, and that child is detached with its output ignored.
- Having the `share-sync` event delete its own entry from `~/.claude/settings.json`: it would rewrite the person's settings from inside a session start, racing Claude Code's own writes to that file, when the next hooks rewrite takes it out safely anyway.

## Watch out
- Copies installed before this release go on uploading at each session start until people update. The stop that reaches them is on trail-cloud (refuse `POST /api/cli/shared-sessions`), which is a separate change.
- Scrubbed copies stay on laptops in `~/.trail/share/`. Nothing in trail reads them now, and the delete codes in them only work against trail-cloud's delete route while it exists.

In the code: src/claude/hooks.ts `main` (the `share-sync` early return); src/claude/settings-merge.ts `mergeGraftHooks` (no exemption now); src/hosts/config-write.ts `isGraftEntry` (unchanged, matches the old entry); test/share-sync-retired.test.ts.
