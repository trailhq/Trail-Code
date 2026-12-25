import { expect, test } from 'claude-code/testing'

import { sourceOf } from '../hooks/house-decisions'
import type { Feed, SharedWith } from '../types'

// The todos of a shared session in the pane, from both sides: whoever shared
// it, and someone who joined. What the list says after a change is the real
// one's code (server/src/shared-todos.mjs), with no files and no relay.
import { bodyOf, changesFor, foldTodos, isFor, type LogLine, type TodoAsk } from '../server/src/shared-todos.mjs'
import { change, type OwnList } from '../server/src/own-list.mjs'

type Kit = Parameters<Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>>
type Mounted = { findAll: (q: { type: string }) => Promise<{ key?: unknown; text?: unknown }[]>; press: (q: { key: string }) => Promise<unknown> }

const PANE = { plugin: 'trail', component: 'Pane', requestId: 'house-next', props: { title: 'Trail', isFocused: false, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} } } as const
const ROOM = { inRoom: true, name: 'Maya', connected: true, room: 'general', rooms: [{ name: 'general', joined: true, here: true }], elsewhere: [], members: [{ name: 'Maya', me: true, state: 'active' }], people: [], needsYou: [], needsYouCount: 0, fresh: [], freshSeqs: [], freshCount: 0, moves: { yours: [], waiting: [], closed: [], github: 'on' } }

type World = { log: LogLine[]; own: OwnList; side: SharedWith['side']; me: string; host: string; people: string[]; over?: boolean; refuse?: string }
const world = (side: 'host' | 'visit', ...changes: [string, object][]): World => ({
  log: changes.map(([from, c], i) => ({ seq: i + 1, from, ts: i + 1, body: bodyOf(c as Parameters<typeof bodyOf>[0]) })),
  own: { last: 0, todos: [] },
  side,
  me: side === 'host' ? 'Anay' : 'Rushabh',
  host: 'Anay',
  people: ['Anay', 'Rushabh'],
})
const todos = (w: World) => foldTodos(w.log, w.host).todos
function feed(w: World) {
  const others = w.people.filter(p => p !== w.me)
  const name = `Shared with ${others.join(', ')}`
  const open = todos(w).filter(t => t.status !== 'done')
  const mine = w.own.todos.filter(t => t.done !== true)
  return {
    sources: [{ id: '@todos', name: 'Your todos', own: true, list: true, file: '/f', updatedAt: 1, ago: 'just now', minutes: 0, todos: mine.length, decisions: 0 }, ...(w.over ? [] : [{ id: '@shared-r1', name, shared: { side: w.side, room: 'r1', topic: 'the crash', me: w.me, people: others }, updatedAt: 1, ago: 'just now', minutes: 0, todos: open.length, decisions: 0 }])],
    todos: [
      ...mine.map(t => ({ key: `@todos:${t.num}`, source: 'Your todos', num: String(t.num), title: t.title, status: t.status, mine: true })),
      ...(w.over ? [] : open.map(t => ({ key: `@shared-r1:${t.num}`, source: name, num: String(t.num), title: t.title, status: t.status, owners: t.who, mine: isFor(t, w.me), by: t.by, mayEdit: t.by === w.me || w.me === w.host }))),
    ],
    decisions: [],
    done: w.over ? [] : todos(w).filter(t => t.status === 'done').map(t => ({ key: `@shared-r1:${t.num}`, source: name, num: String(t.num), title: t.title, at: Date.now() })),
  }
}

async function open($: Kit[0], on: Kit[1], surface: 'desktop' | 'terminal', w: World) {
  const seen = { toasts: [] as string[], saves: [] as [string, object][], agents: 0 }
  const ran = (o: unknown) => ({ value: { exitCode: 0, stdout: JSON.stringify(o), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
  const save = (ask: TodoAsk): string | null => {
    if (w.refuse === 'the share is over') w.over = true
    if (w.refuse) return w.refuse
    let n = w.log.length
    const { changes, why } = changesFor(todos(w), ask, { me: w.me, host: w.host, people: w.people }, () => `n${++n}`)
    if (!changes) return why ?? 'no'
    for (const c of changes) w.log.push({ seq: w.log.length + 1, from: w.me, ts: w.log.length + 1, body: bodyOf(c) })
    return null
  }
  on('process.run', (_, e) => {
    if (e.argv.includes('changeTodos')) {
      const [{ room, ask }] = JSON.parse(e.init!.stdin!) as [{ room: string; ask: TodoAsk }]
      seen.saves.push([`host ${room}`, ask])
      return ran(save(ask))
    }
    if (e.argv.some(a => a.endsWith('own-todos.mjs'))) {
      const { next, said } = change(w.own, JSON.parse(e.init!.stdin!))
      if (next) w.own = next
      return ran(said)
    }
    if (e.argv.includes('status')) return ran({ ...ROOM, feed: feed(w) })
    if (e.argv.includes('history')) return ran({ messages: [] })
    return ran({ ok: true })
  })
  const any = on as any
  any('agent.spawn', () => ((seen.agents += 1), { deny: 'none here' }))
  any('prompt.submit', (_: unknown, e: { text: string }) => ({ text: e.text }))
  any('tool.list', () => ({ value: [{ name: 'mcp__plugin_trail_rooms__session_todos' }] }))
  any('mcp.call', (_: unknown, e: { tool: string; args: { share: string } & TodoAsk }) => {
    const { share, ...ask } = e.args
    seen.saves.push([`${e.tool} ${share}`, ask])
    const why = save(ask)
    return { value: { content: [{ type: 'text', text: why ? `Nothing changed: ${why}.` : 'Changed.' }], isError: Boolean(why) } }
  })
  any('session.id', () => ({ value: 'here' }))
  any('env.get', () => ({ value: undefined }))
  any('fs.exists', () => ({ value: false }))
  on('session.cwd', () => ({ value: '/work' }))
  on('session.root', () => ({ value: '/work' }))
  on('session.surfaces', () => ({ value: [surface] }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.close', () => ({ value: undefined }))
  on('ui.panes', () => ({ value: [{ id: 'house-next', title: 'Trail', isShown: true, isFocused: false, isPlaced: true }] }))
  on('ui.toast', (_, e) => (seen.toasts.push(e.text), { value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('store.delete', () => ({ value: undefined }))
  on('clock.every', () => ({ value: undefined }))
  on('clock.sleep', () => ({ value: undefined }))
  any('clock.now', () => ({ value: Date.now() }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/work', surface, isInteractive: true })
  await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
  const ui = (await $.ui.mount({ ...PANE, surface })) as unknown as Mounted
  const plain = (k: unknown) => String(k).replace(/~\d+$/, '')
  const keys = async () => (await ui.findAll({ type: 'Button' })).map(b => plain(b.key))
  const words = async () => (await ui.findAll({ type: 'Text' })).map(t => String(t.text ?? '')).join(' ')
  const press = async (key: string): Promise<void> => {
    const b = (await ui.findAll({ type: 'Button' })).find(x => plain(x.key) === key)
    // As a person does in the app: what the row's menu has is a press on its
    // three dots away. A terminal has it in the opened todo already.
    const more = /^(td-.+)-(?:give|move)$/.exec(key)?.[1]
    if (!b && more && (await keys()).includes(`${more}-more`)) {
      await press(`${more}-more`)
      return press(key)
    }
    if (!b) throw new Error(`no ${key} among ${(await keys()).join(', ')}`)
    await ui.press({ key: String(b.key) })
  }
  await press('tab-todos')
  return { ...seen, seen, keys, words, press }
}
const ROW = 'td-_shared-r1_1'

for (const surface of ['desktop', 'terminal'] as const) {
  test(`whoever shared a session sees its todos beside their own, assigns one, and takes one back (${surface})`, async ($, on) => {
    const w = world('host', ['Anay', { id: 'a', title: 'Test the link', who: ['Anay'] }], ['Rushabh', { id: 'b', title: 'Pick a name', who: ['Rushabh'] }])
    w.own = change(w.own, { op: 'add', data: { title: 'Buy milk', status: 'todo', done: false } }).next!
    const { keys, words, press, saves, seen } = await open($, on, surface, w)
    // What waits on others starts folded.
    await press('td-g-waiting-fold')
    const all = await words()
    for (const t of ['Test the link', 'Pick a name', 'Buy milk']) expect(all).toContain(t)
    expect(all.toLowerCase()).toContain('waiting on rushabh')
    await press(`${ROW}-q`)
    expect(await words()).toContain('Rushabh sees this too, in the shared session “the crash”. It’s for you. You added it.')
    expect(await keys()).not.toContain(`${ROW}-sub`)
    await press(`${ROW}-give`)
    // Not to the one who has it already.
    expect((await keys()).filter(k => k.includes('-for-'))).toEqual([`${ROW}-for-1`, `${ROW}-for-both`, `${ROW}-for-any`])
    await press(`${ROW}-for-1`)
    expect(saves).toEqual([['host r1', { number: 1, for: ['Rushabh'] }]])
    expect(todos(w)[0]!.who).toEqual(['Rushabh'])
    expect(seen.toasts).toContain('Assigned.')
    await press(`${ROW}-give`)
    await press(`${ROW}-for-me`)
    expect(todos(w)[0]!.who).toEqual(['Anay'])
    expect([seen.agents, w.own.todos.length]).toEqual([0, 1])
  })

  test(`someone who joined assigns one to whoever shared it, moves theirs on, and finishes it (${surface})`, async ($, on) => {
    const w = world('visit', ['Anay', { id: 'a', title: 'Test the link', who: ['Rushabh'] }])
    const { keys, words, press, saves } = await open($, on, surface, w)
    await press(`${ROW}-q`)
    expect(await words()).toContain('Anay added it.')
    expect(await keys()).not.toContain(`${ROW}-delete`)
    await press(`${ROW}-move`)
    expect((await keys()).filter(k => k.startsWith(`${ROW}-to-`))).toEqual([`${ROW}-to-doing`])
    await press(`${ROW}-to-doing`)
    expect(todos(w)[0]!.status).toBe('doing')
    await press(`${ROW}-give`)
    await press(`${ROW}-for-1`)
    expect(todos(w)[0]!.who).toEqual(['Anay'])
    await press(`${ROW}-give`)
    await press(`${ROW}-for-me`)
    await press(`${ROW}-done`)
    expect(todos(w)[0]!.status).toBe('done')
    expect(saves.map(s => s[0])).toEqual(Array(4).fill('session_todos r1'))
  })

  test(`one of their own goes on the shared list only when they share it, and then leaves theirs (${surface})`, async ($, on) => {
    const w = world('host')
    w.own = change(w.own, { op: 'add', data: { title: 'Fix the copy', status: 'todo', done: false } }).next!
    const { words, press, seen } = await open($, on, surface, w)
    expect(todos(w)).toEqual([])
    await press('td-_todos_1-q')
    await press('td-_todos_1-give')
    await press('td-_todos_1-l1-for-1')
    expect(todos(w).map(t => [t.title, t.who, t.by])).toEqual([['Fix the copy', ['Rushabh'], 'Anay']])
    expect(w.own.todos.length).toBe(0)
    expect(seen.toasts).toContain('Rushabh can see it now.')
    await press('td-g-waiting-fold')
    expect((await words()).split('Fix the copy').length).toBe(2)
  })

  test(`one that couldn’t be shared stays on their own list, and says why (${surface})`, async ($, on) => {
    const w = world('host')
    w.own = change(w.own, { op: 'add', data: { title: 'Fix the copy', status: 'todo', done: false } }).next!
    w.refuse = 'it looks like it holds a key'
    const { press, seen } = await open($, on, surface, w)
    await press('td-_todos_1-q')
    await press('td-_todos_1-give')
    await press('td-_todos_1-l1-for-1')
    expect([todos(w).length, w.own.todos.length]).toEqual([0, 1])
    expect(seen.toasts.join(' ')).toContain('it looks like it holds a key')
  })
}

test('a change to a shared list that is over goes nowhere else', async ($, on) => {
  const w = world('host', ['Anay', { id: 'a', title: 'Test the link', who: ['Anay'] }])
  w.own = change(w.own, { op: 'add', data: { title: 'Test the link', status: 'todo', done: false } }).next!
  const { press, saves, seen } = await open($, on, 'terminal', w)
  await press(`${ROW}-q`)
  w.refuse = 'the share is over'
  await press(`${ROW}-done`)
  expect(saves.length).toBe(1)
  expect(seen.toasts.join(' ')).toContain('the share is over')
  expect(w.own.todos.map(t => t.done)).toEqual([false])
  expect(seen.agents).toBe(0)
  // Nor one still to be sent once the list is gone from the pane.
  const left = feed(w) as unknown as Feed
  expect([sourceOf(left, { key: 'td:@shared-r1:1' }), sourceOf(left, { key: '@todos:1' })?.id]).toEqual([undefined, '@todos'])
})
