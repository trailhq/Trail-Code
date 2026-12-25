// The todos of the shared sessions open on this computer, for the pane: those
// the person shared (Trail's share engine keeps them, beside this home), and
// those they joined. Each is a source of the feed beside their own list, and
// never mixed into it: what is on their own list goes nowhere.

import fs from "node:fs";
import path from "node:path";
import { HOST_LOG, HOST_OUT, sharedFrom, sharedWith } from "./shared-todo-files.mjs";
import { isFor, sameName } from "./shared-todos.mjs";
import { Store } from "./store.mjs";
import { visits } from "./visits.mjs";

const DONE_MAX = 10;

const sharesFile = (home) => path.join(path.dirname(home), "live-shares", "shares.json");
function open(home, now) {
  let list;
  try {
    list = JSON.parse(fs.readFileSync(sharesFile(home), "utf8"));
  } catch {
    return []; // nothing was ever shared
  }
  return (Array.isArray(list) ? list : []).filter((s) => typeof s?.room === "string" && typeof s.folder === "string" && typeof s.name === "string" && !(now >= s.expiresAt));
}

// The files the shared ones are read from, for whoever wants to know whether
// any changed (hooks/check-inbox/read-from.mjs). Those of a session joined are
// in this home.
export const shareFiles = (home, now = Date.now()) => [sharesFile(home), ...open(home, now).flatMap((s) => [HOST_LOG, HOST_OUT, "state.json"].map((f) => path.join(s.folder, f)))];

function shared(home, now) {
  return open(home, now)
    .map((s) => {
      const gone = Array.isArray(s.removed) ? s.removed : [];
      const got = sharedFrom(s.folder, s.name);
      return { ...got, people: got.people.filter((n) => !gone.includes(n)), side: "host", room: s.room, topic: s.topic, me: s.name, host: s.name };
    });
}

const joined = (home, now) =>
  visits(home)
    .filter((v) => !(Number.isFinite(v.expiresAt) && now >= v.expiresAt))
    .flatMap((v) => {
      const store = new Store(home, v.folder);
      const me = store.room()?.name;
      return me ? [{ ...sharedWith(store.dir, { host: v.host, me, people: store.state().members }), side: "visit", room: v.room, topic: v.topic, me, host: v.host }] : [];
    });

// { sources, todos, done }, as readFeed (feed.mjs) has them.
export function sharedLists(home, now = Date.now()) {
  const out = { sources: [], todos: [], done: [] };
  for (const l of [...shared(home, now), ...joined(home, now)]) {
    const open = l.todos.filter((t) => t.status !== "done");
    const people = l.people.filter((n) => !sameName(n, l.me));
    const id = `@shared-${l.room.slice(0, 16)}`;
    const name = `Shared with ${people.length ? `${people.slice(0, 2).join(", ")}${people.length > 2 ? ` +${people.length - 2}` : ""}` : "whoever joins"}`;
    const todo = (t) => ({ key: `${id}:${t.num}`, source: name, num: String(t.num), title: t.title });
    out.sources.push({ id, name, shared: { side: l.side, room: l.room, topic: l.topic, me: l.me, people }, updatedAt: l.updatedAt || now, todos: open.length, decisions: 0 });
    out.todos.push(...open.map((t) => ({ ...todo(t), status: t.status, owners: t.who, mine: isFor(t, l.me), by: t.by, mayEdit: t.by === l.me || l.me === l.host })));
    out.done.push(...l.todos.filter((t) => t.status === "done").sort((a, b) => b.changedAt - a.changedAt).slice(0, DONE_MAX).map((t) => ({ ...todo(t), at: t.changedAt })));
  }
  return out;
}
