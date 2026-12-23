// What someone who used Coffeehouse on this computer brings along: its folder
// (~/.coffeehouse, or ~/.unpair from when it was called that) is read, and
// never changed. Rooms, the name and place in each, what was read and
// answered, settings and sign-in are copied into this plugin's own home
// (homeDir in store.mjs), each project once, so nobody joins again.
//
// <home>/brought.json: { "from": "<folder>", "projects": ["<key>", …] }, so a
// room left here isn't brought back from there.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { withHomeLock } from "./store.mjs";

const NOTE = "brought.json";
// Files for the whole home. Not brought: what belongs to sessions open there
// (sessions, wake claims, shares), and what is made again when it is needed
// (clones, reviews).
const HOME_FILES = ["settings.json", "install.json", "github.json", "github", "auto-join.json", "left.json", "visits.json"];
// In a project: the copies of code under review, and who listens there now.
const NOT_BROUGHT = new Set(["reviews", "listener.json"]);

export function oldHome(env = process.env, userHome = os.homedir()) {
  const chosen = env.COFFEEHOUSE_HOME || env.UNPAIR_HOME;
  if (chosen) return chosen;
  // A home named for this run (a review's session, a test) is that one alone.
  if (env.TRAIL_ROOMS_HOME) return null;
  return [".coffeehouse", ".unpair"].map((d) => path.join(userHome, d)).find((d) => fs.existsSync(d)) ?? null;
}

const keys = (dir) => {
  try {
    return fs.readdirSync(path.join(dir, "projects"), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return [];
  }
};

function note(home) {
  try {
    const n = JSON.parse(fs.readFileSync(path.join(home, NOTE), "utf8"));
    return { from: n.from ?? null, projects: Array.isArray(n.projects) ? n.projects : [] };
  } catch {
    return null;
  }
}

// Whole or not at all: a copy cut short would read as a room with no key.
function copy(from, to) {
  const tmp = `${to}.bringing-${process.pid}`;
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.cpSync(from, tmp, { recursive: true, filter: (src) => src === from || !NOT_BROUGHT.has(path.basename(src)) });
  fs.renameSync(tmp, to);
}

// The projects brought now, by their keys.
export function bringRooms(home, from = oldHome()) {
  if (!from || path.resolve(from) === path.resolve(home) || !fs.existsSync(from)) return [];
  const due = (had) => keys(from).filter((k) => !had?.projects.includes(k));
  const before = note(home);
  if (before && !due(before).length) return [];
  return withHomeLock(home, "brought.lock", () => {
    const had = note(home);
    const brought = [];
    if (!had) {
      for (const f of HOME_FILES) {
        const [there, here] = [path.join(from, f), path.join(home, f)];
        if (fs.existsSync(there) && !fs.existsSync(here)) copy(there, here);
      }
    }
    fs.mkdirSync(path.join(home, "projects"), { recursive: true, mode: 0o700 });
    const now = due(had);
    for (const k of now) {
      const to = path.join(home, "projects", k);
      if (fs.existsSync(to)) continue;
      copy(path.join(from, "projects", k), to);
      brought.push(k);
    }
    const file = path.join(home, NOTE);
    fs.writeFileSync(`${file}.${process.pid}.tmp`, JSON.stringify({ from, projects: [...(had?.projects ?? []), ...now] }), { mode: 0o600 });
    fs.renameSync(`${file}.${process.pid}.tmp`, file);
    return brought;
  });
}
