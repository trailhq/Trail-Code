// A todo list kept in a claude.ai artifact's database, written straight from
// the pane. The feed file of such a list says so itself (`db`: the artifact,
// the collection, and what the list calls the person), and only these two
// calls are ever made for it, to that artifact alone: read documents
// (db_query) and write or delete one (db_write), with the person's own connection.
// A press in the pane is the yes to the one change it makes.
//
// The document's shape is the guide's: title, status, done, doneAt, num,
// owners, subtasks. A write names the version it read, so a change someone
// made in between is never written over: it is read again, once. A delete isn't
// tried again, and no write lands on a todo by its number alone: two people who
// add at one moment can have given two todos the same one.

import type { EngineInterface } from 'claude-code'
import type { FeedSource } from '../types'
import type { Errand } from './house-model'
import { withSteps, type Step, type Sub } from './todo-steps'

export type Board = NonNullable<FeedSource['db']>
type Doc = { id: string; version: number; data: Record<string, unknown>; updatedAt?: string }

const DB_TOOL = /^mcp__((?:claude_ai_)?(?:claude[-_])?artifacts)__db_write$/i
let server: string | null = null
export async function boardServer($: EngineInterface): Promise<string | null> {
  server ??= (await $.tool.list().catch(() => [])).map(t => DB_TOOL.exec(t.name)?.[1]).find(Boolean) ?? null
  return server
}

async function call($: EngineInterface, tool: 'db_query' | 'db_write', args: Record<string, unknown>): Promise<string> {
  const on = await boardServer($)
  if (!on) throw new Error('your Claude artifacts aren’t connected here')
  const got = await $.mcp.call(on, tool, args)
  const text = got.content.map(x => (x.type === 'text' && typeof x.text === 'string' ? x.text : '')).join('\n')
  if (got.isError) throw new Error(text.replace(/\s+/g, ' ').trim().slice(0, 160) || 'the board refused it')
  return text
}

// The documents in a reply: one JSON object a line, among lines that aren't.
export function docsIn(text: string): Doc[] {
  return text.split('\n').flatMap(l => {
    if (!l.startsWith('{')) return []
    try {
      const o = JSON.parse(l) as Partial<Doc>
      return typeof o.id === 'string' && typeof o.version === 'number' && o.data && typeof o.data === 'object' ? [{ id: o.id, version: o.version, data: o.data, ...(typeof o.updatedAt === 'string' ? { updatedAt: o.updatedAt } : {}) }] : []
    } catch {
      return []
    }
  })
}

// Whether `docs` is everything the reply says there is: its first line counts
// them, and names a next page where there is one. A document too large to come
// with its data counts too, so it is missed here rather than taken for gone.
export function wholeReply(text: string, docs: number): boolean {
  for (const l of text.split('\n')) {
    if (!l.startsWith('{')) continue
    try {
      const o = JSON.parse(l) as { count?: unknown; docs?: unknown; nextCursor?: unknown; id?: unknown }
      if (o.id !== undefined) continue
      const count = typeof o.count === 'number' ? o.count : Array.isArray(o.docs) ? o.docs.length : null
      if (count !== null) return count === docs && !o.nextCursor
    } catch {
      // Not the summary.
    }
  }
  return false
}

async function query($: EngineInterface, b: Board, more: Record<string, unknown>): Promise<{ docs: Doc[]; whole: boolean }> {
  const text = await call($, 'db_query', { slug: b.artifact, collection: b.collection, ...more })
  const docs = docsIn(text)
  return { docs, whole: wholeReply(text, docs.length) }
}
// Throws where some may be missing: what this returns replaces the list.
export async function openTodos($: EngineInterface, b: Board): Promise<Doc[]> {
  const { docs, whole } = await query($, b, { where: [{ field: 'done', op: '==', value: false }], limit: 500 })
  if (!whole) throw new Error('the board’s reply was incomplete')
  return docs
}

// The done ones, to tell a todo that is finished from one that never got there.
export async function doneTodos($: EngineInterface, b: Board): Promise<{ docs: Doc[]; whole: boolean }> {
  return query($, b, { where: [{ field: 'done', op: '==', value: true }], limit: 500 })
}

// The person's last ones done, the newest first: a day is all a board keeps
// of when, so of one day's the last written goes first. One more than the pane
// shows says that there are more.
export async function recentDone($: EngineInterface, b: Board): Promise<Doc[]> {
  const text = await call($, 'db_query', { slug: b.artifact, collection: b.collection, where: [{ field: 'done', op: '==', value: true }, { field: 'owners', op: 'array-contains', value: b.me }], orderBy: { field: 'doneAt', direction: 'desc' }, limit: 60 })
  const by = (d: Doc) => `${String(d.data.doneAt ?? '').slice(0, 10)} ${d.updatedAt ?? ''}`
  return docsIn(text).sort((x, y) => (by(x) < by(y) ? 1 : -1)).slice(0, 21)
}

const plain = (v: unknown) => (typeof v === 'string' ? v : '').replace(/\s+/g, ' ').trim().toLowerCase()
// The feed cuts a long title short, with an ellipsis.
export const sameTitle = (whole: unknown, shown: string) => {
  const s = plain(shown)
  return s.endsWith('…') ? plain(whole).startsWith(s.slice(0, -1)) : plain(whole) === s
}
const dayOf = (at: number) => {
  const d = new Date(at)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// The open todos of the person's that name a session of theirs, on the todo or
// on one of its subtasks.
export const todosNaming = (docs: Doc[], b: Board, chat: string) =>
  docs.filter(d => {
    const has = (list: unknown, key: string) => Array.isArray(list) && list.some(x => (x as Record<string, unknown> | null)?.[key] === chat)
    return Array.isArray(d.data.owners) && d.data.owners.includes(b.me) && (has(d.data.agents, 'sessionId') || has(d.data.subtasks, 'session'))
  })

// The steps a session marked for its todo, written there as subtasks. Read
// again and written once more where someone changed it in between.
export async function saveSteps($: EngineInterface, b: Board, doc: Doc, steps: Step[], chat: string, put: string[]): Promise<{ put: string[]; tooMany: boolean; wrote: boolean }> {
  for (let on: Doc | undefined = doc, tries = 1; on; tries++) {
    const got = withSteps((Array.isArray(on.data.subtasks) ? on.data.subtasks : []) as Sub[], steps, chat, put)
    if (!got.subs) return { put: got.put, tooMany: got.tooMany, wrote: false }
    try {
      await call($, 'db_write', { slug: b.artifact, ops: [{ op: 'update', path: `${b.collection}/${on.id}`, ifVersion: on.version, data: { subtasks: got.subs } }] })
      return { put: got.put, tooMany: got.tooMany, wrote: true }
    } catch (err) {
      if (tries > 1 || !movedOn(err)) throw err
      on = (await openTodos($, b)).find(d => d.id === doc.id)
    }
  }
  return { put, tooMany: false, wrote: false }
}

// What a change writes to its document: the fields it changes, or null where
// the document already has it. Throws where it can't be made.
export function fieldsOf(e: Errand, data: Record<string, unknown>, now: number): Record<string, unknown> | null {
  if (e.kind === 'done') return data.done === true ? null : { done: true, doneAt: dayOf(now), status: 'done', ...(e.picked ? { picked: e.picked } : {}) }
  if (e.kind === 'undone') return data.done === true || data.status === 'done' ? { done: false, doneAt: null, status: 'todo', ...(data.picked ? { picked: null } : {}) } : null
  if (data.done === true) throw new Error('it is already done there')
  if (e.kind === 'status' || e.kind === 'moved') {
    const to = e.kind === 'moved' ? 'doing' : e.to
    // The session that took it on goes beside it, once.
    const agents = Array.isArray(data.agents) ? (data.agents as { sessionId?: unknown }[]) : []
    const fresh = e.chat && !agents.some(a => a?.sessionId === e.chat) ? { agents: [...agents, { sessionId: e.chat, title: e.title, status: 'running' }] } : {}
    const fields = { ...(to && data.status !== to ? { status: to } : {}), ...fresh }
    return Object.keys(fields).length ? fields : null
  }
  const subs = (Array.isArray(data.subtasks) ? data.subtasks : []) as Record<string, unknown>[]
  const sub = e.sub ?? ''
  if (e.kind === 'sub-add') return subs.some(s => sameTitle(s?.title, sub)) ? null : { subtasks: [...subs, { title: sub, done: false }] }
  const at = e.n && sameTitle(subs[e.n - 1]?.title, sub) ? e.n - 1 : subs.findIndex(s => sameTitle(s?.title, sub))
  if (at < 0) throw new Error('that subtask isn’t there any more')
  const want = e.kind === 'sub-done'
  return (subs[at]!.done === true) === want ? null : { subtasks: subs.map((s, i) => (i === at ? { ...s, done: want } : s)) }
}

// Why a change isn't made, in the pane's words: never tried again.
class Refused extends Error {}

// The one document a change is for: the number the pane shows, and the title and
// owner the person saw with it. Undefined where the board says it is gone.
type Seen = { num?: string; mine?: boolean }
async function find($: EngineInterface, b: Board, e: Errand, seen: Seen): Promise<Doc | undefined> {
  const n = Number(seen.num)
  if (!Number.isInteger(n) || n < 1) throw new Refused('it has no number to find it by on the board')
  const { docs, whole } = await query($, b, { where: [{ field: 'num', op: '==', value: n }], limit: 10 })
  if (docs.length > 1) throw new Refused(`two todos on the board are #${n}, so nothing was changed`)
  const [doc] = docs
  if (!doc) {
    if (!whole) throw new Refused('the board’s reply was incomplete')
    return undefined
  }
  if (!sameTitle(doc.data.title, e.title)) throw new Refused(`#${n} has another title on the board now, so nothing was changed`)
  if (seen.mine && !(Array.isArray(doc.data.owners) && doc.data.owners.includes(b.me))) throw new Refused(`#${n} isn’t yours on the board now, so nothing was changed`)
  return doc
}

// The highest number seen on each board, kept on this computer, so one freed
// by a delete isn't given to another todo.
const TOP_KEY = 'houseBoardTop'
export const boardKey = (b: Board) => `${b.artifact}/${b.collection}`
async function topSeen($: EngineInterface, b: Board): Promise<number> {
  const got = (await $.store.get(TOP_KEY).catch(() => undefined)) as Record<string, unknown> | undefined
  const n = got && typeof got === 'object' ? got[boardKey(b)] : undefined
  return typeof n === 'number' && Number.isInteger(n) ? n : 0
}
async function noteTop($: EngineInterface, b: Board, n: number): Promise<void> {
  if (!Number.isInteger(n) || n <= (await topSeen($, b))) return
  const got = await $.store.get(TOP_KEY).catch(() => undefined)
  await $.store.set(TOP_KEY, { ...(got && typeof got === 'object' ? got : {}), [boardKey(b)]: n }).catch(() => undefined)
}

const ADD_TRIES = 5
const movedOn = (err: unknown) => /version|exist|conflict|changed/i.test(err instanceof Error ? err.message : '')

// One change, written. Resolves with a new todo's number.
export async function saveToBoard($: EngineInterface, b: Board, e: Errand, seen: Seen): Promise<string | undefined> {
  const write = (op: Record<string, unknown>) => call($, 'db_write', { slug: b.artifact, ops: [op] })
  if (e.kind === 'add') {
    // The number alone names the document, and it is written with no version,
    // which is refused where that document exists: of two people adding at one
    // moment, the second gets the next number.
    let next = 0
    for (let i = 1; ; i++) {
      const { docs } = await query($, b, { orderBy: '-num', limit: 1 })
      const last = docs[0]?.data.num
      next = Math.max(next, typeof last === 'number' ? last : 0, await topSeen($, b)) + 1
      try {
        await write({
          op: 'set',
          path: `${b.collection}/${next}`,
          data: { title: e.title, num: next, order: next, status: 'todo', done: false, doneAt: null, due: null, priority: null, owners: [b.me], group: 'Other', subtasks: [], agents: [], source: 'pane', createdAt: dayOf(e.at), ...(e.link ? { link: e.link } : {}) },
        })
        await noteTop($, b, next)
        return String(next)
      } catch (err) {
        if (i >= ADD_TRIES || !movedOn(err)) throw err
      }
    }
  }
  if (e.kind === 'delete') {
    // One added here that no number came back for: the one made here that day,
    // with that title. None, and it never got there.
    const made = async () => (await openTodos($, b)).filter(d => sameTitle(d.data.title, e.title) && d.data.source === 'pane' && d.data.createdAt === dayOf(e.addedAt!) && Array.isArray(d.data.owners) && d.data.owners.includes(b.me))
    const there = e.addedAt && !seen.num ? await made() : null
    if (there && there.length > 1) throw new Refused('two todos on the board fit, so nothing was deleted')
    const doc = there ? there[0] : await find($, b, e, seen)
    await noteTop($, b, Number(seen.num ?? doc?.data.num))
    if (!doc) return undefined
    try {
      await write({ op: 'delete', path: `${b.collection}/${doc.id}`, ifVersion: doc.version })
    } catch (err) {
      // What it says now is not what the person chose to delete.
      if (movedOn(err)) throw new Refused('someone changed it just now, so it wasn’t deleted')
      throw err
    }
    return undefined
  }
  const attempt = async (): Promise<undefined> => {
    const doc = await find($, b, e, seen)
    if (!doc) throw new Refused('it isn’t on the board any more')
    const data = fieldsOf(e, doc.data, Date.now())
    if (data) await write({ op: 'update', path: `${b.collection}/${doc.id}`, ifVersion: doc.version, data })
    return undefined
  }
  try {
    return await attempt()
  } catch (err) {
    // Changed since it was read: read again and write once more.
    if (err instanceof Refused || !movedOn(err)) throw err
    return await attempt()
  }
}
