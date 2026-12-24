// The Done group at the bottom of Todos: one line with its count, which opens
// to the last ones marked done, the newest first, each with a press that puts
// it back. What is done comes with the feed (`done`: Trail's own list, a
// board, a file that says so); what the person just marked done, or put back,
// shows at once, before their list has it. house-decisions.ts gives it the
// changes still ahead of the feed.
import type { FeedDone, FeedTodo } from '../types'
import { action, rowKeyOf, type Action, type Actions, type Ctx, type Errand } from './house-model'

const MOST = 20
const DAY_MS = 86_400_000

export type DoneRow = { k: string; num: string | null; title: string; picked: string | null; when: string | null; back: Action }
export type DoneModel = { count: string; open: boolean; toggle: Action; rows: DoneRow[] }

const isFor = (key: string) => (e: Errand) => e.key === key || e.key === `td:${key}`
// Which of the two the person pressed last for a todo, still ahead of the feed.
export const lastSaid = (live: Errand[], key: string): 'done' | 'undone' | null =>
  live.filter(e => isFor(key)(e) && (e.kind === 'done' || e.kind === 'undone')).sort((a, b) => a.at - b.at).at(-1)?.kind as 'done' | 'undone' | undefined ?? null

// Which of its choices they picked, where the feed can't say yet.
const pickedOf = (live: Errand[], key: string) => {
  const picked = live.filter(e => isFor(key)(e) && e.kind === 'done').sort((a, b) => a.at - b.at).at(-1)?.picked
  return picked ? { picked } : {}
}

// Those put back that their list still has as done: to do again.
export const putBack = (c: Ctx, live: Errand[]): FeedTodo[] => {
  const { todos = [], done = [] } = c.d.view.feed ?? {}
  return done.filter(t => lastSaid(live, t.key) === 'undone' && !todos.some(x => x.key === t.key)).map(({ at: _, picked: __, ...t }) => ({ ...t, status: 'todo', mine: true }))
}

function dayOf(at: number, now: number): string {
  const start = (t: number) => new Date(t).setHours(0, 0, 0, 0)
  const days = Math.round((start(now) - start(at)) / DAY_MS)
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

export function doneOf(c: Ctx, act: Actions, live: Errand[], listOf: (t: FeedDone) => string, now: number): DoneModel | null {
  const { todos = [], done = [] } = c.d.view.feed ?? {}
  const fresh = todos.flatMap((t): FeedDone[] => ((t.mine || t.by) && lastSaid(live, t.key) === 'done' ? [{ key: t.key, source: t.source, num: t.num, title: t.title, at: now, ...pickedOf(live, t.key) }] : []))
  const all = [...fresh, ...done.filter(t => lastSaid(live, t.key) !== 'undone' && !fresh.some(f => f.key === t.key))].sort((a, b) => (b.at ?? 0) - (a.at ?? 0))
  if (!all.length) return null
  const count = all.length > MOST ? `${MOST}+` : String(all.length)
  const open = (c.d.todoParts ?? []).includes('done|')
  return {
    count,
    open,
    toggle: action('todos-done', `${open ? 'Close' : 'Show'} what is done, ${count}`, open ? 'Close' : 'Show', undefined, () => act.toggleTodoPart('done', '')),
    rows: open ? all.slice(0, MOST).map(t => {
      const k = `tdn-${rowKeyOf(t.key)}`
      return {
        k,
        num: t.num ?? null,
        title: t.title,
        picked: t.picked ? `Picked ${t.picked}` : null,
        when: t.at ? dayOf(t.at, now) : null,
        back: action(`${k}-back`, `Put “${t.title}” back in To do`, 'Put back', undefined, () => act.saveTodo({ kind: 'undone', title: t.title, key: t.key, text: `Put my todo${t.num ? ` #${t.num}` : ''} “${t.title}”, which is marked done, back to do (status todo) in ${listOf(t)}` })),
      }
    }) : [],
  }
}
