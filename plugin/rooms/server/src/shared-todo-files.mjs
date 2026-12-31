// Where the messages behind a shared session's todos (shared-todos.mjs) are on
// this computer: in the share's folder, for one the person shared, and in the
// visit's store, for one they joined.

import fs from "node:fs";
import path from "node:path";
import { foldTodos, mayHoldTodo, nameOf } from "./shared-todos.mjs";

const lines = (file, keep = () => true) => {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    return [];
  }
  return text.split("\n").flatMap((l) => {
    try {
      return l && keep(l) ? [JSON.parse(l)] : [];
    } catch {
      return []; // cut short by a crash
    }
  });
};
const json = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};
const written = (...files) => Math.max(0, ...files.map((f) => fs.statSync(f, { throwIfNoEntry: false })?.mtimeMs ?? 0));

export const HOST_LOG = "todos.jsonl";
export const HOST_OUT = "todos-out.json";
// A session shared from this computer (src/share), by its folder: what is on
// its way counts already. { todos, news, people, updatedAt }
export function sharedFrom(folder, host) {
  const file = (name) => path.join(folder, name);
  const out = json(file(HOST_OUT));
  const going = (Array.isArray(out) ? out : []).map((o, i) => ({ seq: Number.MAX_SAFE_INTEGER - 1000 + i, from: host, ts: o.at, body: o.body }));
  const log = lines(file(HOST_LOG));
  const people = json(file("state.json"))?.people;
  return { ...foldTodos([...log, ...going], host), people: everyone(host, people, log), updatedAt: written(file(HOST_LOG), file(HOST_OUT)) };
}

// One joined from this computer, by where its messages are kept (store.mjs).
export function sharedWith(dir, { host, me, people }) {
  const log = lines(path.join(dir, "work.jsonl"), mayHoldTodo);
  return { ...foldTodos(log, host), people: everyone(host, [me, ...(people ?? [])], log), updatedAt: written(path.join(dir, "work.jsonl")) };
}

function everyone(host, people, log) {
  const names = [host, ...(Array.isArray(people) ? people : []), ...log.map((m) => m.from)].filter(nameOf);
  return names.filter((n, i) => names.indexOf(n) === i).slice(0, 50);
}
