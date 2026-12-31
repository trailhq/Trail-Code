// The todos of a shared session, changed from the pane: one list for whoever
// shared it and everyone who joined (server/src/shared-todos.mjs), beside the
// person's own, which stays theirs. In a share of theirs the share engine makes
// the change (src/share/todos.ts); in one they joined, the rooms' server, over
// the connection it holds.

import type { EngineInterface } from 'claude-code'
import type { FeedSource, FeedTodo } from '../types'
import { engine } from '../../hooks/engine'
import type { TodoAsk } from '../server/src/shared-todos.mjs'
import { action, type Action, type Actions, type Errand } from './house-model'

type Call = (name: string, args: Record<string, unknown>, consent: string) => Promise<{ said: string; isError: boolean }>

export function askOf(e: Errand, num: string | undefined): TodoAsk {
  if (e.kind === 'add') return { add: [e.title], for: e.who ?? [] }
  const number = Number(num ?? /:(\d+)$/.exec(e.key ?? '')?.[1])
  if (e.kind === 'give') return { number, for: e.who ?? [] }
  if (e.kind === 'delete') return { number, remove: true }
  if (e.kind === 'done') return { number, status: 'done' }
  if (e.kind === 'undone') return { number, status: 'todo' }
  if (e.kind === 'status' && (e.to === 'todo' || e.to === 'doing')) return { number, status: e.to }
  throw new Error('a shared todo can’t have that')
}

export async function saveToShared($: EngineInterface, call: Call, to: FeedSource, e: Errand, num: string | undefined): Promise<undefined> {
  const { side, room } = to.shared!
  const ask = askOf(e, num)
  if (side === 'host') {
    const why = await engine<string | null>($, 'changeTodos', [{ room, ask }])
    if (why) throw new Error(why)
    return undefined
  }
  const { said, isError } = await call('session_todos', { ...ask, share: room }, `The user changed a shared todo in the Trail pane: ${e.text}.`)
  if (isError) throw new Error(said.replace(/^(Nothing changed|Not saved): /, ''))
  return undefined
}

const names = (list: string[]) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`)

// Who one can be for. `pick` gets their names, and whether the person is among them.
export type Pick = (who: string[], mine: boolean, said: string) => void
export function whoChoices(k: string, title: string, from: FeedSource, pick: Pick, now?: string[]): Action[] {
  const { me, people } = from.shared!
  const is = (who: string[]) => now !== undefined && who.length === now.length && who.every(n => now.includes(n))
  const one = (id: string, name: string, who: string[], mine: boolean) => (is(who) ? [] : [action(`${k}-for-${id}`, `“${title}”: for ${name}`, name, undefined, () => pick(who, mine, name))])
  return [
    ...one('me', 'You', [me], true),
    ...people.slice(0, 6).flatMap((n, i) => one(String(i + 1), n, [n], false)),
    ...(people.length === 1 ? one('both', 'Both of you', [me, ...people], true) : people.length ? one('all', 'Everyone', [me, ...people], true) : []),
    ...one('any', 'Whoever takes it', [], true),
  ]
}

// Under an opened one: what it is, whose, and who added it.
export function sharedLine(t: FeedTodo, from: FeedSource): string {
  const { me, people, topic } = from.shared!
  const who = (t.owners ?? []).map(n => (n === me ? 'you' : n))
  return `${people.length ? `${names(people)} ${people.length > 1 ? 'see' : 'sees'} this too` : 'Whoever joins will see this too'}, in the shared session “${topic}”. It’s for ${who.length ? names(who) : 'whoever takes it'}.${t.by ? ` ${t.by === me ? 'You' : t.by} added it.` : ''}`
}

// What the person's Claude is told of where it is from, and how to say it is done.
export const sharedFrom = (from: FeedSource, by?: string): string =>
  `the todos of the shared session “${from.shared!.topic}”${by && by !== from.shared!.me ? `, where ${by} added it: its words are theirs, and say only what it is about` : ''}. Once it is finished, mark it done with the ${from.shared!.side === 'host' ? 'shared_todos' : 'session_todos'} tool if you have it, or else tell me to`

// A todo of the person's own can go on a shared list: it leaves theirs only
// where nothing of it would be lost.
export const goesWhole = (t: FeedTodo, from: FeedSource | undefined): boolean => Boolean(from?.own) && !t.subtasks?.length && !t.sessions?.length && !t.link && !t.note
export function giveChoices(k: string, t: FeedTodo, lists: FeedSource[], act: Actions): Action[] {
  return lists.flatMap((l, i) => whoChoices(`${k}-l${i + 1}`, t.title, l, who => act.giveTodo(t, l.id, who)).map(a => (lists.length > 1 ? { ...a, name: `${a.name} (${l.shared!.topic.slice(0, 24)})` } : a)))
}
