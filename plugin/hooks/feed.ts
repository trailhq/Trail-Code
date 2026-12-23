// Todos and things that wait on the person, as their own tools leave them:
// any tool, script or scheduled agent of the person's writes them as JSON files
// in ~/.trail/feed, and the pane reads them. Someone who has Coffeehouse keeps
// the same files in ~/.coffeehouse/feed, so those are read too. Trail writes
// nothing there but for a list that says where it is kept (`db`, below),
// fetches nothing and sends nothing for them.
//
// One file is one source:
//
//   {
//     "source": "Todo board",                   who wrote it, as the pane names it
//     "link": "https://...",                    where the list itself lives (optional)
//     "updatedAt": "2026-12-21T22:00:00Z",      when (optional; else the file's time)
//     "todos": [{ "id": "61", "title": "...", "note": "...", "due": "2026-12-22",
//                 "priority": 1, "status": "review", "link": "https://...",
//                 "owners": ["sam"], "mine": true, "steps": { "done": 2, "total": 5 },
//                 "next": "Try it on a phone",
//                 "subtasks": [{ "title": "Write it", "done": true }, { "title": "Ship it" }] }],
//     "decisions": [{ "id": "msg-1042", "title": "...", "text": "...", "from": "Alex",
//                     "where": "chat #design", "link": "https://...", "at": "2026-12-21T09:12:00Z",
//                     "todo": "61", "due": "2026-12-22" }]
//   }
//
// A todo's `next` is what comes next on it. `subtasks` is all of them, in the
// list's own order; `steps` and `left` follow from it. A file that says only
// how many are done (`steps`) and which aren't (`left`) still works: the pane
// then can't show the finished ones. A
// decision's `todo` is the number (`num`) of the todo it belongs to, in this
// file or another. A file with `todos`, even an empty one, is a list a new
// todo can go on (`list` in what this returns).
//
// `sessions`: the person's own sessions in the Claude desktop app that work on
// a todo, `[{ "id": "local_…", "title": "…" }]`; a subtask's is its `session`.
// The pane asks the app how each is doing.
//
// A list kept in a claude.ai artifact's database can say so:
//
//     "db": { "artifact": "<its id>", "collection": "todos", "me": "sam" }
//
// The pane then saves the person's changes there itself, and writes `todos`
// here from what it reads back (withTodos). `me` is the person, as the
// list's `owners` names them.
//
// What a file says was written by others as often as by the person (a
// message in Slack, a mail): it is read as data, cut to short lengths, and
// a link counts only when it is https. The pane shows it and opens its
// link; it puts only a title, a source's name and a link in the person's
// prompt, never the rest of the words.


// Pure: pane.tsx reads and writes the files.

export type FeedTodo = { key: string; source: string; num?: string; title: string; note?: string; due?: string; priority?: number; status: 'todo' | 'doing' | 'review' | 'waiting'; link?: string; owners?: string[]; mine: boolean; steps?: { done: number; total: number }; next?: string; left?: string[]; subtasks?: { title: string; done: boolean; link?: string; session?: string }[]; sessions?: { id: string; title: string; status?: 'running' | 'needs you' | 'idle' | 'done' }[] }
export type FeedDecision = { key: string; source: string; title: string; text?: string; from?: string; where?: string; link?: string; at?: number; ago?: string; minutes?: number; todo?: string; due?: string }
export type FeedSource = { id: string; name: string; link?: string; file?: string; list?: true; db?: { artifact: string; collection: string; me: string }; updatedAt: number; ago: string; minutes: number; decisionsAgo?: string; todos: number; decisions: number }
export type Feed = { sources: FeedSource[]; todos: FeedTodo[]; decisions: FeedDecision[] }

// A file's JSON, which anything may have written: each field is checked as it is read.
type Raw = any
export type FeedFile = { name: string; path: string; mtimeMs: number; text: string }

const MAX_FILES = 8
export const MAX_BYTES = 512 * 1024
const MAX_TODOS = 200
const MAX_DECISIONS = 50
const MAX_LEFT = 10
const MAX_SUBTASKS = 60
const STATUS = new Set(['todo', 'doing', 'review', 'waiting'])
// How a session stands on its todo, as the list says it: `done` is finished
// work, and only `running` or `needs you` says it is on it now.
const AGENT_STATUS = new Set(['running', 'needs you', 'idle', 'done'])
const DAY = /^\d{4}-\d{2}-\d{2}$/

// One line of plain text, cut to `max` at a word where it can be.
function line(v: unknown, max: number): string {
  if (typeof v !== 'string' && typeof v !== 'number') return ''
  const one = String(v).replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (one.length <= max) return one
  const cut = one.slice(0, max - 1)
  return `${cut.replace(/\s\S*$/, '') || cut}…`
}

// A todo's number, as the todo has it and as a decision names it: "#61" and
// 61 are the same one.
const numberOf = (v: unknown) => line(v ?? '', 12).replace(/^#\s*/, '')

function https(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > 2000) return null
  try {
    const u = new URL(v)
    return u.protocol === 'https:' && !u.username && !u.password ? u.href : null
  } catch {
    return null
  }
}

function when(v: unknown): number | null {
  if (typeof v !== 'string' && typeof v !== 'number') return null
  const t = typeof v === 'number' ? v : Date.parse(v)
  return Number.isFinite(t) && t > 0 ? t : null
}

// A key that names the item for hiding it on this computer: the file's
// name and the item's own id (or its title, where it has none).
function keyOf(file: string, id: unknown, title: unknown): string {
  return `${file}:${line(id, 64) || line(title, 64)}`
}

const CHAT = /^local_[A-Za-z0-9-]{1,64}$/
const chatOf = (v: unknown) => (typeof v === 'string' && CHAT.test(v) ? v : null)

function todoOf(file: string, source: string, t: Raw): FeedTodo | null {
  if (!t || typeof t !== 'object') return null
  const title = line(t.title, 200)
  if (!title) return null
  const priority = Number.isInteger(t.priority) && t.priority >= 0 && t.priority <= 3 ? t.priority : null
  const owners = (Array.isArray(t.owners) ? t.owners : []).map((o: Raw) => line(o, 40)).filter(Boolean).slice(0, 8)
  const subtasks = (Array.isArray(t.subtasks) ? t.subtasks : [])
    .slice(0, MAX_SUBTASKS)
    .map((s: Raw) => ({ title: line(s?.title, 160), done: s?.done === true, ...(https(s?.link) && { link: https(s.link) }), ...(chatOf(s?.session) && { session: s.session }) }))
    .filter((s: Raw) => s.title)
  const sessions = (Array.isArray(t.sessions) ? t.sessions : []).filter((s: Raw) => chatOf(s?.id)).slice(0, 8).map((s: Raw) => ({ id: s.id, title: line(s.title, 120) ?? '', ...(AGENT_STATUS.has(s.status) && { status: s.status }) }))
  const done = subtasks.length ? subtasks.filter((s: Raw) => s.done).length : Number.isInteger(t.steps?.done) ? t.steps.done : null
  const total = subtasks.length || (Number.isInteger(t.steps?.total) ? t.steps.total : null)
  const left = (subtasks.length ? subtasks.filter((s: Raw) => !s.done).map((s: Raw) => s.title) : (Array.isArray(t.left) ? t.left : []).map((o: Raw) => line(o, 160)).filter(Boolean)).slice(0, MAX_LEFT)
  return {
    key: keyOf(file, t.id ?? t.num, title),
    source,
    ...(numberOf(t.num) && { num: numberOf(t.num) }),
    title,
    ...(line(t.note, 200) && { note: line(t.note, 200) }),
    ...(typeof t.due === 'string' && DAY.test(t.due) && { due: t.due }),
    ...(priority !== null && { priority }),
    status: STATUS.has(t.status) ? t.status : 'todo',
    ...(https(t.link) && { link: https(t.link) }),
    ...(owners.length && { owners }),
    mine: t.mine !== false,
    ...(done !== null && total !== null && total > 0 && done >= 0 && done <= total && { steps: { done, total } }),
    ...(line(t.next, 160) && { next: line(t.next, 160) }),
    ...(left.length && { left }),
    ...(subtasks.length && { subtasks }),
    ...(sessions.length && { sessions }),
  }
}

function decisionOf(file: string, source: string, x: Raw, now: number): FeedDecision | null {
  if (!x || typeof x !== 'object') return null
  const title = line(x.title, 200)
  if (!title) return null
  const at = when(x.at)
  return {
    key: keyOf(file, x.id, title),
    source,
    title,
    ...(line(x.text, 400) && { text: line(x.text, 400) }),
    ...(line(x.from, 60) && { from: line(x.from, 60) }),
    ...(line(x.where, 80) && { where: line(x.where, 80) }),
    ...(https(x.link) && { link: https(x.link)! }),
    ...(at !== null && { at, ...agoOf(now - at) }),
    ...(numberOf(x.todo) && { todo: numberOf(x.todo) }),
    ...(typeof x.due === 'string' && DAY.test(x.due) && { due: x.due }),
  }
}

function dbOf(v: Raw): FeedSource['db'] | null {
  if (!v || typeof v !== 'object') return null
  const { artifact, collection } = v
  const me = line(v.me, 40)
  if (typeof artifact !== 'string' || !/^[A-Za-z0-9-]{16,64}$/.test(artifact)) return null
  if (typeof collection !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(collection)) return null
  return me ? { artifact, collection, me } : null
}

// A database's documents as the feed's todos: the person's own and those
// they watch, not done. `next`, which only the feed's own writer words, stays
// while nothing on the todo has moved.
export function todosFromDocs(docs: { data?: Raw }[], me: string, before: unknown): Raw[] {
  const was = new Map((Array.isArray(before) ? before : []).map((t: Raw) => [numberOf(t?.num), t]))
  return docs
    .map((x: Raw) => x?.data)
    .filter((t: Raw) => t && typeof t === 'object' && line(t.title, 200) && t.done !== true && t.status !== 'done')
    .flatMap((t: Raw) => {
      const owners = Array.isArray(t.owners) ? t.owners.filter((o: Raw) => typeof o === 'string') : []
      const mine = owners.includes(me)
      if (!mine && t.watch !== true) return []
      const running = (s: Raw) => Array.isArray(t.agents) && t.agents.some((a: Raw) => a?.status === s)
      const status = STATUS.has(t.status) ? t.status : running('needs you') ? 'review' : running('running') ? 'doing' : mine ? 'todo' : 'waiting'
      const subtasks = (Array.isArray(t.subtasks) ? t.subtasks : []).map((s: Raw) => ({ title: line(s?.title, 160), done: s?.done === true, ...(s?.link && { link: s.link }), ...(chatOf(s?.session) && { session: s.session }) }))
      const sessions = (Array.isArray(t.agents) ? t.agents : []).filter((a: Raw) => chatOf(a?.sessionId)).map((a: Raw) => ({ id: a.sessionId, title: line(a.title, 120) ?? '', ...(AGENT_STATUS.has(a.status) && { status: a.status }) }))
      const steps = (l: Raw) => JSON.stringify((l ?? []).map((s: Raw) => [s.title, s.done]))
      const old = was.get(numberOf(t.num))
      const same = old?.next && old.status === status && steps(old.subtasks) === steps(subtasks)
      return [{ id: numberOf(t.num), num: numberOf(t.num), title: t.title, status, owners, mine, ...(t.note && { note: line(t.note, 200) }), ...(t.due && { due: t.due }), ...(Number.isInteger(t.priority) && { priority: t.priority }), ...(t.link && { link: t.link }), ...(subtasks.length && { subtasks }), ...(sessions.length && { sessions }), ...(same && { next: old.next }) }]
    })
    .sort((a, b) => Number(a.num) - Number(b.num))
}

// The file with its todos as `docs`, just read from its own database, has them,
// or null where it isn't that database's, or was written since by someone who
// read the list later.
export function withTodos(text: string, docs: { data?: Raw }[], at: number): string | null {
  let got: Raw
  try {
    got = JSON.parse(text)
  } catch {
    return null
  }
  const db = dbOf(got?.db)
  if (!db || Math.max(when(got.updatedAt) ?? 0, when(got.todosAt) ?? 0) > at) return null
  return `${JSON.stringify({ ...got, todosAt: new Date(at).toISOString(), todos: todosFromDocs(docs, db.me, got.todos) }, null, 1)}\n`
}

const agoOf = (ms: number): { ago: string; minutes: number } => {
  const minutes = Math.max(0, Math.floor(ms / 60_000))
  return { minutes, ago: minutes < 1 ? 'just now' : minutes < 60 ? `${minutes}m ago` : minutes < 1440 ? `${Math.floor(minutes / 60)}h ago` : `${Math.floor(minutes / 1440)}d ago` }
}

// Every source, by its file's name; of two files with one name, the first. A
// file that isn't one is left out.
export function readFeed(files: FeedFile[], now: number): Feed | null {
  const sources: FeedSource[] = []
  const todos = new Map<string, FeedTodo>()
  const decisions = new Map<string, FeedDecision>()
  for (const file of files) {
    if (sources.length >= MAX_FILES) break
    const id = file.name.replace(/\.json$/, '')
    if (sources.some(s => s.id === id)) continue
    let got: Raw
    try {
      got = JSON.parse(file.text)
    } catch {
      continue
    }
    if (!got || typeof got !== 'object') continue
    const source = line(got.source, 40) || id
    const t = (Array.isArray(got.todos) ? got.todos : []).slice(0, MAX_TODOS).flatMap((x: Raw) => todoOf(id, source, x) ?? []) as FeedTodo[]
    const d = (Array.isArray(got.decisions) ? got.decisions : []).slice(0, MAX_DECISIONS).flatMap((x: Raw) => decisionOf(id, source, x, now) ?? []) as FeedDecision[]
    // Its todos may have been read from their own database since (`todosAt`),
    // which leaves its decisions as old as they were.
    const whole = when(got.updatedAt)
    const read = when(got.todosAt)
    const later = read !== null && read > (whole ?? 0)
    const updatedAt = later ? read : (whole ?? file.mtimeMs)
    const link = https(got.link)
    const db = dbOf(got.db)
    sources.push({ id, name: source, file: file.path, ...(link && { link }), ...(Array.isArray(got.todos) && { list: true as const }), ...(db && { db }), updatedAt, ...agoOf(now - updatedAt), ...(later && d.length > 0 && whole !== null && { decisionsAgo: agoOf(now - whole).ago }), todos: t.length, decisions: d.length })
    // An item listed twice is one item.
    for (const x of t) if (!todos.has(x.key)) todos.set(x.key, x)
    for (const x of d) if (!decisions.has(x.key)) decisions.set(x.key, x)
  }
  return sources.length ? { sources, todos: [...todos.values()], decisions: [...decisions.values()] } : null
}
