// The person's own todo list, the one Trail keeps on this computer for
// someone whose tools write none: changed straight from the pane, as
// house-board.ts does for a list on a claude.ai board, with no account, no
// network and no model. It is a feed source like any other (`own` on it, from
// server/src/feed.mjs), so the pane reads it back with the rest of the feed.
//
// A file every session here shares holds it (server/src/own-todos.mjs), and
// hooks/own-todos.mjs makes each change to it under its lock. What a change
// writes is worked out here, by the same rules as a board's (fieldsOf). It
// names the version it read, so where another session changed that todo in
// between, it is read again and the change is made to what it says now.

import type { EngineInterface } from 'claude-code'
import type { Errand } from './house-model'
import { fieldsOf, sameTitle } from './house-board'
import { noNodeIn } from './node'

type Todo = { num: number; version?: number; title: string } & Record<string, unknown>
type Said = { todo?: Todo | null; num?: number; ok?: boolean; why?: string }

async function ask($: EngineInterface, what: Record<string, unknown>): Promise<Said> {
  const script = `${$.plugin.root}/rooms/hooks/own-todos.mjs`
  const init = { stdin: JSON.stringify(what), timeoutMs: 10_000 }
  // Asked twice, a change is still made once (own-list.mjs).
  const ran = await $.process.run(['sh', `${$.plugin.root}/rooms/scripts/node.sh`, script], init).catch(() => $.process.run(['node', script], init))
  const none = noNodeIn(ran)
  if (none) throw none
  let said: Said
  try {
    said = JSON.parse(ran.stdout) as Said
  } catch {
    throw new Error('the list on this computer couldn’t be written')
  }
  if (said.why) throw new Error(said.why)
  return said
}

const madeAt = (at: number) => new Date(at).toISOString()

// The todo a change is for: the number the pane shows it by (or its key,
// where the feed no longer lists it), and the title the person saw there. One
// deleted before the pane knew its number is found by when it was typed.
async function find($: EngineInterface, e: Errand, num: string | undefined): Promise<Todo | null> {
  const n = Number(num ?? /:(\d+)$/.exec(e.key ?? '')?.[1])
  if (!n && !e.addedAt) throw new Error('it has no number to find it by')
  const { todo } = await ask($, n ? { op: 'find', num: n } : { op: 'find', title: e.title, createdAt: madeAt(e.addedAt!) })
  if (todo && !sameTitle(todo.title, e.title)) throw new Error(`#${n} has another title now, so nothing was changed`)
  return todo ?? null
}

const TRIES = 6

// One change, written. Resolves with a new todo's number, as saveToBoard does.
export async function saveToLocal($: EngineInterface, e: Errand, seen: { num?: string; place?: string }): Promise<string | undefined> {
  if (e.kind === 'add') {
    const { num } = await ask($, { op: 'add', data: { title: e.title, status: 'todo', done: false, doneAt: null, createdAt: madeAt(e.at), subtasks: [], agents: [], ...(e.link ? { link: e.link } : {}), ...(seen.place ? { place: seen.place } : {}) } })
    return String(num)
  }
  for (let tries = 1; tries <= TRIES; tries++) {
    const todo = await find($, e, seen.num)
    // Deleted already is what a delete asks for.
    if (!todo && e.kind === 'delete') return undefined
    if (!todo) throw new Error('it isn’t on your list any more')
    const at = { num: todo.num, version: todo.version ?? 0 }
    const said = e.kind === 'delete' ? null : fieldsOf(e, todo, Date.now())
    // When, to the second, so Done has the last one first.
    const data = said && e.kind === 'done' ? { ...said, doneAt: madeAt(e.at) } : said
    if (!data && e.kind !== 'delete') return undefined
    if ((await ask($, data ? { op: 'update', ...at, data } : { op: 'delete', ...at })).ok) return undefined
  }
  throw new Error('your other sessions kept changing it')
}
