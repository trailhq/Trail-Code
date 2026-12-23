// The main steps of a session that works on one of the person's todos, as
// subtasks there. The session's own task list in the Claude desktop app
// (update_plan) is what is read: a step its Claude marked (`todo: true`) goes
// on the todo and is ticked once it is completed on that list; an unmarked one
// stays in the chat. Nothing is asked of a model, and nothing is guessed from
// a title. Pure: house.tsx watches the list and writes to the board.

export type Step = { title: string; status: 'pending' | 'in_progress' | 'completed'; todo?: true | 'dropped' }
export type Sub = Record<string, unknown>

export const PLAN_TOOL = /^mcp__ccd_turn__update_plan$/
// The most one session puts on one todo.
export const MOST_STEPS = 5

// What a session started from a todo is told of it.
export const STEPS_NOTE = `This todo shows your main steps as its subtasks. On your task list (update_plan), add "todo": true to an item only if it needs me (an approval, a decision, a sign-in), changes something other people see (a merge, a deploy, a send, a publish), or waits on someone or something. Mark no reading, testing, investigating, writing or tidying: most tasks have no such step, and then mark none. Mark ${MOST_STEPS} at most, merging small ones, each in about 8 plain words with no file names or commands; one that needs me says so. If a subtask already there says the same, use its exact words. Set a marked item completed yourself once it has really happened: finishing your turn doesn't tick it. Keep marked items, in the same words, in every later list, and set "todo": "dropped" on one that is no longer needed.`
export const TOO_MANY = `None of the new steps you marked for the todo went on it: one session puts at most ${MOST_STEPS} there. Merge them into fewer, and send the list again with only those marked.`

const line = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '')
const same = (a: unknown, b: unknown) => line(a).toLowerCase() === line(b).toLowerCase()

// The list after a call to update_plan, or null where the call changes none.
export function planAfter(was: Step[], call: { items?: unknown; advance?: unknown; done?: unknown; start?: unknown }): Step[] | null {
  if (Array.isArray(call.items)) {
    return call.items.flatMap((i: { content?: unknown; status?: unknown; todo?: unknown } | null) => {
      const title = line(i?.content)
      const status = i?.status === 'completed' || i?.status === 'in_progress' ? i.status : 'pending'
      return title ? [{ title, status, ...(i?.todo === true || i?.todo === 'dropped' ? { todo: i.todo } : {}) } as Step] : []
    })
  }
  if (!was.length) return null
  if (call.advance === true) {
    const at = was.findIndex(s => s.status === 'pending')
    return was.map((s, i) => (s.status === 'in_progress' ? { ...s, status: 'completed' } : i === at ? { ...s, status: 'in_progress' } : s))
  }
  const done = Array.isArray(call.done) ? call.done : []
  if (!done.length && typeof call.start !== 'number') return null
  return was.map((s, i) => (done.includes(i + 1) ? { ...s, status: 'completed' } : call.start === i + 1 ? { ...s, status: 'in_progress' } : s))
}

export const marked = (steps: Step[]) => steps.filter(s => s.todo)

// The todo's subtasks with the session's marked steps on them, or null where
// that changes nothing. Only the session's own (`addedBy`) are ever taken
// off, and only unticked. Everyone else's keep their words and their order; a
// step that says the same as one ticks it. `put`: the steps this session put
// there before: one that is gone was taken off by someone, and stays off.
export function withSteps(subs: Sub[], steps: Step[], chat: string, put: string[] = []): { subs: Sub[] | null; put: string[]; tooMany: boolean } {
  const marks = marked(steps)
  if (!marks.length) return { subs: null, put, tooMany: false }
  const live = marks.filter(s => s.todo === true)
  const next = subs.filter(s => s?.addedBy !== chat || s.done === true || live.some(m => same(m.title, s.title))).map(s => ({ ...s }))
  let changed = next.length !== subs.length
  const fresh: Step[] = []
  for (const m of live) {
    const those = next.filter(s => same(s.title, m.title))
    if (!those.length) {
      if (!put.some(t => same(t, m.title)) && !fresh.some(f => same(f.title, m.title))) fresh.push(m)
    } else if (m.status === 'completed' && those.every(s => s.done !== true)) {
      those[0]!.done = true
      changed = true
    }
  }
  const own = next.filter(s => s.addedBy === chat).length
  // A single step is the todo itself.
  const add = own + fresh.length > MOST_STEPS || (live.length < 2 && !own) ? [] : fresh
  next.push(...add.map(m => ({ title: m.title, done: m.status === 'completed', addedBy: chat })))
  return { subs: changed || add.length ? next : null, put: [...put, ...add.map(m => m.title)], tooMany: fresh.length > 0 && own + fresh.length > MOST_STEPS }
}
