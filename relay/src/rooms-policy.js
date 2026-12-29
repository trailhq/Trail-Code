// What kinds of room this relay allows, from its deployment config (never
// from code: design principle 1). Every setting is optional:
//   ROOM_VISIBILITY = "private-only"   no public rooms; rooms made before
//                                      the policy count as private
//   INVITE_TTL_HOURS = 1..12           how long a private invite lasts
//   REPO_DIRECTORY = "off"             no repo directory at all

import { ARTIFACTS } from "./artifacts.js";

export const MAX_TTL_HOURS = 12;
// The longest a shared session may stay open before it ends by itself.
export const MAX_SHARE_HOURS = 24;
// The longest one that needs passes can still be read after that.
export const MAX_KEEP_DAYS = 30;

export function policyOf(env = {}) {
  const hours = Number.parseInt(env.INVITE_TTL_HOURS ?? "", 10);
  return {
    privateOnly: env.ROOM_VISIBILITY === "private-only",
    ttlHours: Number.isFinite(hours) ? Math.min(MAX_TTL_HOURS, Math.max(1, hours)) : MAX_TTL_HOURS,
    repoDirectory: env.REPO_DIRECTORY !== "off",
  };
}

// A room without a stored visibility was made before rooms had one: public,
// unless the relay allows only private rooms.
export function effectiveVisibility(stored, policy) {
  if (policy.privateOnly) return "private";
  return stored === "private" ? "private" : "public";
}

// What GET /config tells clients, so they offer only what the relay allows.
export function roomsConfig(policy) {
  return {
    visibilities: policy.privateOnly ? ["private"] : ["public", "private"],
    inviteTtlHours: policy.ttlHours,
    repoDirectory: policy.repoDirectory,
    // This relay keeps rooms inside a coffeehouse (the `rooms` frames); a
    // plugin sends their frames only to a relay that says so.
    inner: true,
    // This relay ends a shared session by itself, at most this many hours
    // after it was made; one that doesn't say so keeps it until it's closed.
    shareHours: MAX_SHARE_HOURS,
    // This relay can keep one that needs passes for reading after its end, at
    // most this many days; one that doesn't say so deletes it then.
    keepDays: MAX_KEEP_DAYS,
    // This relay keeps what a shared session publishes, up to these sizes;
    // a plugin sends it only to a relay that says so.
    artifacts: ARTIFACTS,
  };
}
