// What someone who used Coffeehouse on this computer brings along: its folder
// (~/.coffeehouse, or ~/.unpair from when it was called that) is read, and
// never changed. Rooms, the name and place in each, what was read and
// answered, settings and sign-in are copied into this plugin's own home
// (homeDir in store.mjs), each project once, so nobody joins again.
//
// <home>/brought.json: { "from": "<folder>", "projects": ["<key>", …],
// "skipped": { "<file or key>": <when> } }, so a room left here isn't brought
// back from there. What can't be read or copied is skipped and tried again an
// hour later: it never stops the hooks or the server that asked.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { withHomeLock } from "./store.mjs";

const NOTE = "brought.json";
const AGAIN_MS = 60 * 60 * 1000;
// Copies are made here first, one folder for each process, and moved into
// place whole.
const PARTIAL = "bringing-";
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
    return { projects: Array.isArray(n.projects) ? n.projects : [], skipped: n.skipped && typeof n.skipped === "object" ? n.skipped : {} };
  } catch {
    return null;
  }
}

// What there is to bring now: files of the whole home (once), and projects
// that weren't brought before.
function due(from, had, now) {
  const waits = (name) => now - (had?.skipped[name] ?? 0) < AGAIN_MS;
  const files = had ? HOME_FILES.filter((f) => Object.hasOwn(had.skipped, f) && !waits(f)) : HOME_FILES;
  return { files, projects: keys(from).filter((k) => !had?.projects.includes(k) && !waits(k)) };
}

function drop(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // The next copy tries again.
  }
}

// Whole or not at all: a copy cut short would read as a room with no key.
function copy(from, to, partial) {
  if (!fs.existsSync(from) || fs.existsSync(to)) return false;
  fs.mkdirSync(partial, { recursive: true, mode: 0o700 });
  const tmp = path.join(partial, path.basename(to));
  try {
    fs.cpSync(from, tmp, { recursive: true, filter: (src) => src === from || !NOT_BROUGHT.has(path.basename(src)) });
    fs.renameSync(tmp, to);
  } finally {
    drop(tmp);
  }
  return true;
}

// The projects brought now, by their keys. `skip` hears of each file or
// project that couldn't be, by its name and why.
export function bringRooms(home, from = oldHome(), { now = Date.now(), skip = () => {} } = {}) {
  try {
    if (!from || path.resolve(from) === path.resolve(home) || !fs.existsSync(from)) return [];
    const before = note(home);
    if (before && !Object.values(due(from, before, now)).flat().length) return [];
    return withHomeLock(home, "brought.lock", () => bring(home, from, now, skip));
  } catch (err) {
    skip(NOTE, err);
    return [];
  }
}

function bring(home, from, now, skip) {
  // Only the lock's holder copies, so any here are of one that was stopped.
  for (const name of fs.readdirSync(home)) if (name.startsWith(PARTIAL)) drop(path.join(home, name));
  const had = note(home);
  const { files, projects } = due(from, had, now);
  const skipped = { ...had?.skipped };
  const partial = path.join(home, `${PARTIAL}${process.pid}`);
  const tried = (name, there, here) => {
    delete skipped[name];
    try {
      return copy(there, here, partial);
    } catch (err) {
      skipped[name] = now;
      skip(name, err);
      return false;
    }
  };
  for (const f of files) tried(f, path.join(from, f), path.join(home, f));
  fs.mkdirSync(path.join(home, "projects"), { recursive: true, mode: 0o700 });
  const brought = projects.filter((k) => tried(k, path.join(from, "projects", k), path.join(home, "projects", k)));
  drop(partial);
  const done = [...(had?.projects ?? []), ...projects.filter((k) => !Object.hasOwn(skipped, k))];
  const file = path.join(home, NOTE);
  fs.writeFileSync(`${file}.${process.pid}.tmp`, JSON.stringify({ from, projects: done, skipped }), { mode: 0o600 });
  fs.renameSync(`${file}.${process.pid}.tmp`, file);
  return brought;
}
