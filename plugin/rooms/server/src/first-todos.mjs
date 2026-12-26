// A new person's first todos. `trail init` looks for a few that are open for
// them in the tools their Claude is connected to, once per person, and adds
// them to their list (src/init/first-todos.ts in the package does the
// looking). <home>/first-todos.json says that it did, and how it stands, so
// the pane can say Trail is looking:
//
//   { "startedAt": 1798070467120, "where": "Slack and Gmail",
//     "endedAt": 1798070529310, "added": 5 }
//
// `where` comes once Trail knows it. `why` is there when it ended early.

import fs from "node:fs";
import path from "node:path";
import { lastOf } from "./own-list.mjs";
import { ownTodos } from "./own-todos.mjs";

const FILE = "first-todos.json";
// It is stopped after this long. The pane stops saying so then too, whatever
// became of it.
export const LOOK_MS = 3 * 60_000;
// At most this many: a start, not everything they have.
export const FIRST = 5;
// Whether this server is the one that run was given: add_todos and no other
// tool, for five todos in all, whatever it read.
export const FOR_FIRST = process.env.TRAIL_FIRST_TODOS === "1";

export function lookOf(home) {
  try {
    const got = JSON.parse(fs.readFileSync(path.join(home, FILE), "utf8"));
    return Number.isFinite(got?.startedAt) ? got : null;
  } catch {
    return null;
  }
}

// Marks the look as begun: false for someone who had one, or whose list has
// ever held a todo. Of two that begin at one moment, one gets it.
export function startLook(home, now = Date.now()) {
  try {
    const { list, broken, damaged } = ownTodos(home, now);
    if (lastOf(list) > 0 || broken.length || damaged) return false;
    fs.mkdirSync(home, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(home, FILE), JSON.stringify({ startedAt: now }), { flag: "wx", mode: 0o600 });
    return true;
  } catch {
    return false;
  }
}

export function noteLook(home, more) {
  const file = path.join(home, FILE);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ ...lookOf(home), ...more }), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

// Where it is looking now, "" before it knows, or null when it isn't.
export function lookingIn(home, now = Date.now()) {
  const look = lookOf(home);
  if (!look || look.endedAt || now < look.startedAt || now - look.startedAt >= LOOK_MS) return null;
  return typeof look.where === "string" ? look.where : "";
}
