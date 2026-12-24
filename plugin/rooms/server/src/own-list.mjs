// The person's own todo list, the one Trail keeps on this computer: what it
// holds, and each change to it. Its files are own-todos.mjs's. Nothing here
// reads or writes anything, so the pane's tests run this same code.
//
//   { "last": 3,
//     "todos": [{ "num": 1, "version": 2, "title": "Fix the login page",
//                 "status": "doing", "done": false, "doneAt": null,
//                 "createdAt": "2026-12-23T22:01:07.120Z", "link": "https://…",
//                 "place": "<the id of the room it was typed in>",
//                 "subtasks": [{ "title": "Write the test", "done": true }],
//                 "agents": [{ "sessionId": "local_…", "title": "…", "status": "running" }] }] }
//
// A todo has the same fields as one on a claude.ai board, so one set of rules
// (fieldsOf in house-board.ts) says what a change writes to either. `last` is
// the highest number given so far: one freed by a delete is never given
// again. `version` goes up with every change to that todo, and a change names
// the one it read, so two sessions never write over each other. Done todos
// stay in it, for the pane's Done group.

const isNum = (v) => Number.isInteger(v) && v > 0;

// Whether what a file holds is a list, whole: anything else is a damaged one
// (own-todos.mjs), never read as one with fewer todos.
export function isList(v) {
  if (!v || typeof v !== "object" || !Array.isArray(v.todos)) return false;
  const nums = new Set(v.todos.map((t) => t?.num));
  return nums.size === v.todos.length && v.todos.every((t) => t && typeof t === "object" && isNum(t.num) && typeof t.title === "string");
}

// Its highest number, counting what is on it.
export const lastOf = (list) => Math.max(isNum(list.last) ? list.last : 0, ...list.todos.map((t) => t.num));

// One change, or one look: the list after it (absent where nothing changed)
// and what the pane is told.
//
//   { op: "find", num } or { op: "find", title, createdAt }   → { todo }, null when it isn't there
//   { op: "add", data }                                       → { num }
//   { op: "update", num, version, data }                      → { ok }
//   { op: "delete", num, version }                            → { ok }
//
// `ok` is false where the todo has changed since `version`, or has gone.
export function change(list, ask) {
  const { todos } = list;
  if (ask.op === "find") return { said: { todo: todos.find((t) => (ask.num ? t.num === ask.num : t.title === ask.title && t.createdAt === ask.createdAt)) ?? null } };
  if (ask.op === "add") {
    // Asked for twice, as when no word came back the first time: one todo.
    const there = todos.find((t) => t.title === ask.data.title && t.createdAt === ask.data.createdAt);
    if (there) return { said: { num: there.num } };
    const num = lastOf(list) + 1;
    return { next: { ...list, last: num, todos: [...todos, { ...ask.data, num, version: 1 }] }, said: { num } };
  }
  const was = todos.find((t) => t.num === ask.num);
  if (!was || (was.version ?? 0) !== ask.version) return { said: { ok: false } };
  if (ask.op === "delete") return { next: { ...list, last: lastOf(list), todos: todos.filter((t) => t !== was) }, said: { ok: true } };
  if (ask.op === "update") return { next: { ...list, last: lastOf(list), todos: todos.map((t) => (t === was ? { ...t, ...ask.data, num: t.num, version: ask.version + 1 } : t)) }, said: { ok: true } };
  throw new Error(`unknown change: ${ask.op}`);
}
