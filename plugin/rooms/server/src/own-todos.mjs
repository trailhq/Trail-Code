// Where the person's own todo list is kept (own-list.mjs says what is in it):
// <home>/todos.json, one for every session on this computer, readable by them
// alone. No account, no network and no setup: the first todo typed makes it.
//
// Every write takes the list's lock, reads it afresh and replaces the file
// whole, so sessions that write at one moment each keep their change. The same
// words go to <home>/todos.copy.json just before. A file that can't be read as a
// list (cut short by a full disk or a power cut, or edited by hand into
// something else) is never written over: the list goes on from the copy, and
// at the next change the damaged file is kept beside it as
// todos.damaged-<when>.json. The pane says so for a week.

import fs from "node:fs";
import path from "node:path";
import { change, isList, lastOf } from "./own-list.mjs";
import { withHomeLock } from "./store.mjs";

const FILE = "todos.json";
const COPY = "todos.copy.json";
const DAMAGED = /^todos(?:\.copy)?\.damaged-(\d{4}-\d{2}-\d{2})T[\d-]+\.json$/;
const SAID_FOR_MS = 7 * 24 * 3600_000;

// A file's list; or its words, where they are no list; or neither, where
// there is no file. One that can't be opened at all throws.
function read(file) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (err) {
    if (err.code === "ENOENT") return {};
    throw err;
  }
  try {
    const list = JSON.parse(text);
    if (isList(list)) return { list };
  } catch {
    // Not JSON: damaged.
  }
  return { text };
}

// The highest number a damaged file still shows, so none is given again.
const lastIn = (text = "") => Math.max(0, ...[...text.matchAll(/"(?:num|last)"\s*:\s*(\d{1,9})\b/g)].map((m) => Number(m[1])));

function keptDamaged(home, now) {
  try {
    const names = fs.readdirSync(home).filter((n) => now - Date.parse(DAMAGED.exec(n)?.[1]) < SAID_FOR_MS);
    return names.length ? path.join(home, names.sort().at(-1)) : null;
  } catch {
    return null;
  }
}

// The list as it stands, its file, and the damaged file there is to tell of,
// if any. `broken`: the files the next write must keep.
export function ownTodos(home, now = Date.now()) {
  const file = path.join(home, FILE);
  const main = read(file);
  if (main.list) return { list: main.list, file, broken: [], damaged: keptDamaged(home, now) };
  const copy = read(path.join(home, COPY));
  const broken = [main.text !== undefined && file, copy.text !== undefined && path.join(home, COPY)].filter(Boolean);
  const list = copy.list ?? { last: 0, todos: [] };
  return { list: { ...list, last: Math.max(lastOf(list), lastIn(main.text), lastIn(copy.text)) }, file, broken, damaged: broken[0] ?? keptDamaged(home, now) };
}

function replace(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  const fd = fs.openSync(tmp, "w", 0o600);
  try {
    fs.writeFileSync(fd, text);
    // On the disk before it takes the old one's place.
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
}

// One change or look (own-list.mjs's `change`), and what the pane is told.
export function changeOwnTodos(home, ask, now = Date.now()) {
  return withHomeLock(home, "todos.lock", () => {
    const { list, broken } = ownTodos(home, now);
    const { next, said } = change(list, ask);
    if (!next) return said;
    const when = new Date(now).toISOString().slice(0, 19).replaceAll(":", "-");
    for (const f of broken) fs.copyFileSync(f, f.replace(/\.json$/, `.damaged-${when}.json`));
    const text = `${JSON.stringify(next, null, 1)}\n`;
    // The copy first: where it can't be written, nothing has changed.
    replace(path.join(home, COPY), text);
    replace(path.join(home, FILE), text);
    return said;
  });
}
