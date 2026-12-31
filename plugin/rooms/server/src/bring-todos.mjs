// Todos Claude brings to the person's own list (own-todos.mjs): ones they ask
// it to add, and ones it finds in their other tools, now or in a scheduled
// task (tools/todos.mjs). Nothing here looks in those tools.
//
// What others wrote there comes along in a title or a note, and Start session
// starts Claude on a title. So each is one line, cut short, with nothing in it
// that doesn't show, and `brought` marks the todo: the pane gives Claude its
// title as a quote (house-bring.ts).

import { https, line, readFeed } from "./feed.mjs";
import { changeOwnTodos } from "./own-todos.mjs";

// Letters that show nothing, or turn the words around them. The two joiners
// stay: emoji and some scripts are written with them.
const UNSEEN = /(?![\u200c\u200d])[\p{Cf}\p{Co}\p{Cs}]/gu;
// No curly quotes: the pane puts a title in them, and this can't end them.
export const plain = (v, max) => line(String(v ?? "").replace(/\p{Cc}/gu, " ").replace(UNSEEN, "").replace(/[“”„‟]/g, '"'), max);
export const place = (v) => plain(v, 30).replace(/[^\p{L}\p{M}\p{N} .&'’#@/+-]/gu, "").trim();

// The list the person keeps somewhere else, where a new todo of theirs goes
// (sourceOf in house-decisions.ts picks the same one). Null: Trail's own.
export function otherList(home) {
  const lists = readFeed(home).sources.filter((s) => !s.own);
  return lists.find((s) => s.todos > 0) ?? lists.find((s) => s.list) ?? null;
}

// Late ones first, then the soonest due, then those with no day: as the pane
// lists them, so the numbers they get run down it.
const day = (t) => Date.parse(t.due) || Number.MAX_VALUE;
export const byDue = (todos) => [...todos].sort((a, b) => day(a) - day(b));

// Adds those that aren't there yet, in one change: { added, skipped }.
export function bringTodos(home, todos, now = Date.now()) {
  const createdAt = new Date(now).toISOString();
  const data = todos.flatMap((t) => {
    const title = plain(t.title, 200);
    if (!title) return [];
    const [note, link, from] = [plain(t.note, 200), https(t.link), place(t.from)];
    return [{ title, status: "todo", done: false, doneAt: null, createdAt, subtasks: [], agents: [], brought: true, ...(from && { from }), ...(note && { note }), ...(link && { link }), ...(t.due && { due: t.due }) }];
  });
  return changeOwnTodos(home, { op: "bring", todos: data }, now);
}
