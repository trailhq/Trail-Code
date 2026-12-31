/**
 * The clean-tree ready probe as the tests on `trail init`'s own files ask it:
 * real git, the probe's real limits, asked again when git was too slow. Not a
 * test file itself.
 */
import { runProbes, type ProbeResult } from "../src/skills/probes.js";
import { cand, shipSkill } from "./skills-recall-fixtures.js";

const START = Date.parse("2026-10-20T10:00:00.000Z");
let tick = 0;

/** One clean-tree probe, past the 10-minute cache each time. */
export function cleanTree(b: { repo: string; env: NodeJS.ProcessEnv }): ProbeResult | undefined {
  const at = new Date(START + ++tick * 11 * 60_000);
  // A slow git (a shared Windows runner) can run past the probe's 150 ms and return nothing; nothing is cached
  // then, so the same probe at the same instant is simply asked again.
  for (let k = 0; k < 5; k++) {
    const r = runProbes(cand(shipSkill({ ready: "git status --porcelain" })).skill, b.repo, at, b.env)[0];
    if (r) return r;
  }
  return undefined;
}
