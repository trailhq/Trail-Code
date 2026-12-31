// The person's own todo list, the one Trail keeps on this computer: what it
// holds, and each change to it. Its files are own-todos.mjs's. Nothing here
// reads or writes anything, so the pane's tests run this same code.
//
//   { "last": 3,
//     "todos": [{ "num": 1, "version": 2, "title": "Fix the login page",
//                 "status": "doing", "done": false, "doneAt": null,
//                 "createdAt": "2026-12-23T22:01:07.120Z", "link": "https://…",
//                 "subtasks": [{ "title": "Write the test", "done": true }],
//                 "agents": [{ "sessionId": "local_…", "title": "…", "status": "running" }] }] }
//
// One brought in from the person's other tools (bring-todos.mjs) also has
// `brought`, and `from`, where it was: "Slack".
//
// A todo has the same fields as one on a claude.ai board, so one set of rules
// (fieldsOf in house-artifact-list.ts) says what a change writes to either. `last` is
// the highest number given so far: one freed by a delete is never given
// again. `dropped` is what was deleted, by title and link, so nothing Claude
// brings puts one back. `version` goes up with every change to that todo, and a change names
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

// The same title, whatever its case and spacing.
const plain = (title) => title.replace(/\s+/g, " ").trim().toLowerCase();

// The deleted ones kept in mind, the latest of them.
const DROPPED = 500;
const droppedOf = (list) => (Array.isArray(list.dropped) ? list.dropped.filter((d) => typeof d?.title === "string") : []);

// One change, or one look: the list after it (absent where nothing changed)
// and what the pane is told.
//
//   { op: "find", num } or { op: "find", title, createdAt }   → { todo }, null when it isn't there
//   { op: "add", data }                                       → { num }
//   { op: "bring", todos: [data] }                            → { added, skipped }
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
  if (ask.op === "bring") {
    // One there already, done or not, isn't added again, nor is one the person
    // deleted: by its link, or its title. Two that come together may share a
    // link: one message, two todos.
    const [next, added, skipped, dropped] = [[...todos], [], [], droppedOf(list)];
    let last = lastOf(list);
    for (const data of ask.todos) {
      const byLink = data.link && todos.find((t) => t.link === data.link);
      const there = byLink || next.find((t) => plain(t.title) === plain(data.title));
      if (there) {
        skipped.push({ title: data.title, num: there.num, done: there.done === true, by: byLink ? "link" : "title" });
        continue;
      }
      const goneByLink = data.link && dropped.some((d) => d.link === data.link);
      if (goneByLink || dropped.some((d) => plain(d.title) === plain(data.title))) {
        skipped.push({ title: data.title, deleted: true, by: goneByLink ? "link" : "title" });
        continue;
      }
      next.push({ ...data, num: ++last, version: 1 });
      added.push({ num: last, title: data.title });
    }
    return { ...(added.length && { next: { ...list, last, todos: next } }), said: { added, skipped } };
  }
  const was = todos.find((t) => t.num === ask.num);
  if (!was || (was.version ?? 0) !== ask.version) return { said: { ok: false } };
  if (ask.op === "delete") return { next: { ...list, last: lastOf(list), todos: todos.filter((t) => t !== was), dropped: [...droppedOf(list), { title: was.title, ...(was.link && { link: was.link }) }].slice(-DROPPED) }, said: { ok: true } };
  if (ask.op === "update") return { next: { ...list, last: lastOf(list), todos: todos.map((t) => (t === was ? { ...t, ...ask.data, num: t.num, version: ask.version + 1 } : t)) }, said: { ok: true } };
  throw new Error(`unknown change: ${ask.op}`);
}
