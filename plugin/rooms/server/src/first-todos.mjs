// What is open for a new person elsewhere. `trail init` looks for a few things
// in the tools their Claude is connected to, once per person (src/init/first-todos.ts
// in the package does the looking), and they wait in Home with what their
// sessions ask: <home>/feed/found-at-setup.json, a feed file (feed.mjs) of
// decisions alone, so it is no list of theirs that todos would go on. <home>/first-todos.json says that it did, and how it stands, so
// the pane can say Trail is looking:
//
//   { "startedAt": 1798070467120, "where": "Slack and Gmail",
//     "endedAt": 1798070529310, "added": 5 }
//
// `where` comes once Trail knows it. `why` is there when it ended early.

import fs from "node:fs";
import path from "node:path";
import { place, plain } from "./bring-todos.mjs";
import { https } from "./feed.mjs";
import { lastOf } from "./own-list.mjs";
import { ownTodos } from "./own-todos.mjs";

const FILE = "first-todos.json";
// It is stopped after this long. The pane stops saying so then too, whatever
// became of it.
export const LOOK_MS = 3 * 60_000;
// At most this many: a start, not everything they have.
export const FIRST = 5;
// Whether this server is the one that run was given: add_todos and no other
// tool, for five things in all, whatever it read.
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

const foundFile = (home) => path.join(home, "feed", "found-at-setup.json");
function found(home) {
  try {
    const got = JSON.parse(fs.readFileSync(foundFile(home), "utf8"))?.decisions;
    return Array.isArray(got) ? got.filter((x) => x && typeof x === "object" && typeof x.title === "string") : [];
  } catch {
    return [];
  }
}

// What it found, to say at setup's end.
export const foundItems = (home) => found(home).map(({ title, due, from }) => ({ title, ...(due && { due }), ...(from && { from }) }));

// Keeps those that aren't there yet, five in all: { added, skipped }. Others
// wrote what they were read from, so each is cleaned as a todo brought in is,
// and `brought` has the pane give Claude its title as a quote (house-bring.ts).
export function keepFound(home, items, now = Date.now()) {
  const all = found(home);
  const [added, skipped] = [[], []];
  for (const t of items) {
    const title = plain(t.title, 200);
    if (!title) continue;
    const [text, link, from] = [plain(t.note, 200), https(t.link), place(t.from)];
    const by = link && all.some((x) => x.link === link) ? "link" : all.some((x) => x.title.toLowerCase() === title.toLowerCase()) ? "title" : null;
    if (by) {
      skipped.push({ title, by });
      continue;
    }
    if (all.length >= FIRST) continue;
    const one = { id: String(all.length + 1), title, brought: true, ...(from && { from }), ...(text && { text }), ...(link && { link }), ...(t.due && { due: t.due }), at: new Date(now).toISOString() };
    all.push(one);
    added.push(one);
  }
  if (added.length) {
    const file = foundFile(home);
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify({ source: "Found at setup", updatedAt: new Date(now).toISOString(), decisions: all }, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(tmp, file);
  }
  return { added, skipped };
}
