// Time to first pull request: once per session, Claude Code's hooks module
// (hooks/pr-time.ts) runs hooks/report-pr.mjs with the minutes from the
// session's first prompt to the first pull request it opened. This says
// whether and where that goes, and sends it.
//
// What's sent is { minutes, inRoom } and nothing else: no room, name, repo,
// branch, link or title, and no credential. A person who opted out of the
// usage counts (see countsOff) sends nothing. It goes to the relay of the room this folder is in. Outside a
// room, only to a relay the person already uses: COFFEEHOUSE_RELAY_URL, else
// the relay of a room they saved in another folder (the latest saved), else
// nowhere. Never to the built-in relay they didn't choose, and never to a
// relay a repo's file names.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { relayUrlOrNull } from "./invite.mjs";
import { savedRelays, settings } from "./store.mjs";

// A week: what the relay takes at most (relay/src/metrics.js keeps its own
// copy, and hooks/pr-time.ts the module's, since neither can import this). A
// session open longer reports a week.
export const MAX_PR_MINUTES = 7 * 24 * 60;

// Whether the person opted out of the relay's usage counts: here
// (COFFEEHOUSE_NO_COUNT=1, or "usageCounts": false), or of any (DO_NOT_TRACK),
// or of Trail's own (`trail telemetry disable`, or its box in `trail init`),
// which src/telemetry/ reads the same way.
export function countsOff(home, env = process.env, userHome = os.homedir()) {
  if (env.COFFEEHOUSE_NO_COUNT === "1") return true;
  if (env.DO_NOT_TRACK && env.DO_NOT_TRACK !== "0") return true;
  if (trailTelemetryOff(userHome)) return true;
  try {
    return settings(home).usageCounts === false;
  } catch {
    // A settings file that can't be read can't say yes: count nothing.
    return true;
  }
}

function trailTelemetryOff(userHome) {
  try {
    return JSON.parse(fs.readFileSync(path.join(userHome, ".graft", "telemetry.json"), "utf8"))?.enabled === false;
  } catch {
    // Never chosen.
    return false;
  }
}

// { url, body } to send, or null when nothing should go: opted out, no
// minutes, or no relay to send to. `room` is the folder's saved room, if any.
export function prReport({ minutes, room, home, env = process.env }) {
  if (countsOff(home, env)) return null;
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > MAX_PR_MINUTES) return null;
  const relay = relayUrlOrNull(room ? room.relayUrl : env.COFFEEHOUSE_RELAY_URL || env.UNPAIR_RELAY_URL || savedRelays(home)[0] || null);
  if (!relay) return null;
  return { url: `${relay}/metrics/pr`, body: { minutes, inRoom: Boolean(room) } };
}

// Sends it. A relay without metrics answers 404, and an older relay doesn't
// have the route at all: either way nothing more happens. Never throws.
export async function sendPrReport(report, fetchImpl = fetch) {
  if (!report) return false;
  try {
    const res = await fetchImpl(report.url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(report.body),
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    return res.ok;
  } catch {
    return false;
  }
}
