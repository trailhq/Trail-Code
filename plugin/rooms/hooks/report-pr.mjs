#!/usr/bin/env node
// Tells the relay how long this session took to open its first pull request:
//
//   report-pr.mjs MINUTES
//
// Claude Code's hooks module (pr-time.ts) runs it once per session, with the
// session's folder as CLAUDE_PROJECT_DIR. What goes, where, and when nothing
// does (the person opted out) is in server/src/pr-report.mjs. Prints nothing
// and always exits 0: a metric is never worth a hook's failure.

// First, so a Node too old to run the rest says so and stops.
import "../server/src/node-version.mjs";
import { inReviewSession } from "../server/src/review-session.mjs";
import { prReport, sendPrReport } from "../server/src/pr-report.mjs";
import { Store, homeDir, hookProjectDir } from "../server/src/store.mjs";

// A review session is not the person's own work: nothing is read or sent.
if (inReviewSession()) process.exit(0);

try {
  const minutes = Number(process.argv[2]);
  const home = homeDir();
  const dir = process.env.CLAUDE_PROJECT_DIR;
  const room = new Store(home, hookProjectDir(process.env, dir, null)).room();
  await sendPrReport(prReport({ minutes, room, home }));
} catch {
  // Nothing to tell anyone.
}
