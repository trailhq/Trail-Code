import { expect, mock, test } from 'claude-code/testing'

import type { FeedTodo } from '../types'
import type { Actions, HouseData } from '../hooks/house-model'
import { contextOf } from '../hooks/house-model'
import { feedOf, roomView, type Status } from '../hooks/room-scene'
import type { InRoom } from '../hooks/house-scene'
import { peopleOf } from '../hooks/house-scene'
import { todosModel } from '../hooks/house-decisions'
import { abilitiesOf } from '../hooks/surface'
import { change, type OwnList } from '../server/src/own-list.mjs'

// Todos for someone who has just installed Trail: no list from any other
// tool, no artifacts, no agent and no app. The list is the real one's code
// (own-list.mjs), with no file under it.

type Kit = Parameters<Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>>
type Mounted = { findAll: (q: { type: string }) => Promise<{ key?: unknown; text?: unknown }[]>; press: (q: { key: string }) => Promise<unknown>; input: (q: { key: string; text: string }) => Promise<unknown>; unmount: () => Promise<unknown> }

const PANE = { plugin: 'trail', component: 'Pane', requestId: 'house-next', props: { title: 'Trail', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} } } as const
const ROOM = { inRoom: true, name: 'Maya', connected: true, room: 'general', rooms: [{ name: 'general', joined: true, here: true }], elsewhere: [], members: [{ name: 'Maya', me: true, state: 'active' }], people: [], needsYou: [], needsYouCount: 0, fresh: [], freshSeqs: [], freshCount: 0, moves: { yours: [], waiting: [], closed: [], github: 'on' } }
const FILE = '/home/maya/.trail/rooms/todos.json'

// The list as the feed gives it (feed.mjs, whose own tests have the files).
function feedFrom(list: OwnList, more: object = {}) {
  const open = list.todos.filter(t => t.done !== true)
  return {
    sources: [{ id: '@todos', name: 'Your todos', own: true, list: true, file: FILE, updatedAt: 1, ago: 'just now', minutes: 0, todos: open.length, decisions: 0, ...more }],
    todos: open.map(t => {
      const subtasks = t.subtasks as { title: string; done: boolean }[]
      return { key: `@todos:${t.num}`, source: 'Your todos', num: String(t.num), title: t.title, status: t.status, mine: true, ...(subtasks.length ? { subtasks, left: subtasks.filter(s => !s.done).map(s => s.title), steps: { done: subtasks.filter(s => s.done).length, total: subtasks.length } } : {}), ...((t.agents as unknown[]).length ? { sessions: (t.agents as { sessionId: string; title: string; status: string }[]).map(a => ({ id: a.sessionId, title: a.title, status: a.status })) } : {}) }
    }),
    decisions: [],
    done: list.todos.filter(t => t.done === true).map(t => ({ key: `@todos:${t.num}`, source: 'Your todos', num: String(t.num), title: t.title, at: Date.parse(String(t.doneAt)) })).sort((a, b) => b.at - a.at),
  }
}

type Disk = { list: OwnList; broken?: string }
type Opts = { status?: object; clock?: boolean; app?: boolean; source?: object }
async function open($: Kit[0], on: Kit[1], surface: 'desktop' | 'terminal', disk: Disk, kept: Record<string, unknown> = {}, opts: Opts = {}) {
  // What would need an account, a model or the network.
  const beyond: string[] = []
  const toasts: string[] = []
  const calls: string[] = []
  const ran = (o: unknown) => ({ value: { exitCode: 0, stdout: JSON.stringify(o), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
  on('process.run', (_, e) => {
    if (e.argv.some(a => a.endsWith('own-todos.mjs'))) {
      if (disk.broken) return ran({ why: disk.broken })
      const { next, said } = change(disk.list, JSON.parse(e.init!.stdin!))
      if (next) disk.list = next
      return ran(said)
    }
    if (e.argv.includes('status')) return ran({ ...(opts.status ?? ROOM), feed: feedFrom(disk.list, opts.source) })
    if (e.argv.includes('history')) return ran({ messages: [] })
    return ran({ ok: true })
  })
  ;(on as any)('agent.spawn', () => (beyond.push('agent'), { deny: 'none here' }))
  ;(on as any)('prompt.submit', (_: unknown, e: { text: string }) => (beyond.push(e.text), { text: e.text }))
  ;(on as any)('tool.list', () => ({ value: opts.app ? [{ name: 'mcp__ccd_session__start_session' }] : [] }))
  on('mcp.call', (_, e) => {
    calls.push(JSON.stringify(e))
    return { value: { content: [{ type: 'text', text: 'Started session local_ab-12.' }], isError: false } }
  })
  ;(on as any)('session.id', () => ({ value: 'here' }))
  ;(on as any)('env.get', () => ({ value: undefined }))
  ;(on as any)('fs.exists', () => ({ value: false }))
  on('session.cwd', () => ({ value: '/work' }))
  on('session.root', () => ({ value: '/work' }))
  on('session.surfaces', () => ({ value: [surface] }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.close', () => ({ value: undefined }))
  on('ui.panes', () => ({ value: [{ id: 'house-next', title: 'Trail', isShown: true, isFocused: false, isPlaced: true }] }))
  on('ui.toast', (_, e) => (toasts.push(e.text), { value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('store.get', (_, e) => ({ value: kept[(e as unknown as { key: string }).key] }))
  on('store.set', (_, e) => {
    const { key, value } = e as unknown as { key: string; value: unknown }
    kept[key] = value
    return { value: undefined }
  })
  on('store.delete', (_, e) => (delete kept[(e as unknown as { key: string }).key], { value: undefined }))
  if (!opts.clock) {
    on('clock.every', () => ({ value: undefined }))
    on('clock.sleep', () => ({ value: undefined }))
    ;(on as any)('clock.now', () => ({ value: Date.now() }))
  }
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/work', surface, isInteractive: true })
  await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
  return { beyond, toasts, calls, kept }
}

const plain = (k: unknown) => String(k).replace(/~\d+$/, '')
const keys = async (ui: Mounted) => (await ui.findAll({ type: 'Button' })).map(b => plain(b.key))
const words = async (ui: Mounted) => (await ui.findAll({ type: 'Text' })).map(t => String(t.text ?? '')).join(' ')
async function press(ui: Mounted, key: string) {
  const b = (await ui.findAll({ type: 'Button' })).find(x => plain(x.key) === key)
  if (!b) throw new Error(`no ${key} among ${(await keys(ui)).join(', ')}`)
  await ui.press({ key: String(b.key) })
}
const empty = (): Disk => ({ list: { last: 0, todos: [] } })
const of = (d: Disk, num: number) => d.list.todos.find(t => t.num === num)

for (const surface of ['desktop', 'terminal'] as const) {
  const mount = async ($: Kit[0]) => (await $.ui.mount({ ...PANE, surface })) as unknown as Mounted

  test(`someone with no list anywhere types a todo and uses everything on it, with no account and no model (${surface})`, async ($, on) => {
    const disk = empty()
    const { beyond, toasts, calls, kept } = await open($, on, surface, disk)
    const ui = await mount($)
    await press(ui, 'tab-todos')
    expect(await words(ui)).toContain('Press New todo and type one.')
    await press(ui, 'todo-new')
    await ui.input({ key: 'todo-title', text: 'Fix the login page' })
    expect(of(disk, 1)).toMatchObject({ title: 'Fix the login page', status: 'todo' })
    expect(toasts).toContain('Added to your todos.')
    expect(toasts.join(' ')).not.toMatch(/couldn’t/i)
    // Its row is the list's own at once, not one still on its way there.
    expect(await keys(ui)).toContain('td-_todos_1-q')
    expect((await keys(ui)).some(k => k.startsWith('td-added'))).toBe(false)
    expect(kept.houseErrands).toEqual([])
    expect(await words(ui)).toContain('From Your todos, kept on this computer')

    await press(ui, 'td-_todos_1-q')
    for (const sub of ['Write the test', 'Ship it']) {
      await press(ui, 'td-_todos_1-sub')
      await ui.input({ key: 'td-_todos_1-sub-title', text: sub })
    }
    await press(ui, 'td-_todos_1-s-1')
    expect(of(disk, 1)?.subtasks).toEqual([{ title: 'Write the test', done: true }, { title: 'Ship it', done: false }])
    for (const to of ['doing', 'review', 'waiting', 'todo']) {
      await press(ui, 'td-_todos_1-move')
      await press(ui, `td-_todos_1-to-${to}`)
      expect(of(disk, 1)?.status).toBe(to)
    }
    await press(ui, 'td-_todos_1-done')
    expect(of(disk, 1)).toMatchObject({ done: true, status: 'done' })
    expect(await words(ui)).not.toContain('Fix the login page')
    expect(beyond).toEqual([])
    expect(calls).toEqual([])
    await ui.unmount()
  })

  test(`a todo typed in a room is that room’s (${surface})`, async ($, on) => {
    const disk = empty()
    await open($, on, surface, disk, {}, { source: { place: 'room-a' } })
    const ui = await mount($)
    await press(ui, 'tab-todos')
    await press(ui, 'todo-new')
    await ui.input({ key: 'todo-title', text: 'Fix the login page' })
    expect(of(disk, 1)).toMatchObject({ title: 'Fix the login page', place: 'room-a' })
    await ui.unmount()
  })

  test(`what was typed is there the next time the pane opens, and another session's change shows (${surface})`, async ($, on) => {
    const disk = empty()
    for (const title of ['Fix the login page', 'Write the notes']) disk.list = change(disk.list, { op: 'add', data: { title, createdAt: title, status: 'todo', done: false, subtasks: [], agents: [] } }).next!
    await open($, on, surface, disk)
    const ui = await mount($)
    // With something on it, it is what the pane opens on.
    expect(await words(ui)).toContain('Write the notes')
    disk.list = change(disk.list, { op: 'update', num: 2, version: 1, data: { done: true } }).next!
    await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
    expect(await words(ui)).toContain('Fix the login page')
    expect(await words(ui)).not.toContain('Write the notes')
    await ui.unmount()
  })

  test(`what is done is one line under the todos, opens to the last first, and goes back to do with a press (${surface})`, async ($, on) => {
    const disk = empty()
    for (const title of ['Fix the login page', 'Write the notes', 'Ship it']) disk.list = change(disk.list, { op: 'add', data: { title, createdAt: title, status: 'doing', done: false, subtasks: [], agents: [] } }).next!
    const { beyond, toasts } = await open($, on, surface, disk)
    const ui = await mount($)
    await press(ui, 'tab-todos')
    expect(await keys(ui)).not.toContain('todos-done')
    const rows = async () => (await keys(ui)).filter(k => k.startsWith('tdn-'))
    for (const n of [2, 1]) {
      await press(ui, `td-_todos_${n}-q`)
      await press(ui, `td-_todos_${n}-done`)
      // To the second, so the last one done is first. The next is done a moment later.
      expect(String(of(disk, n)!.doneAt)).toMatch(/^\d{4}-\d\d-\d\dT/)
      of(disk, n)!.doneAt = new Date(Date.parse('2026-12-23T10:00:00Z') - n * 1000).toISOString()
    }
    // One line until it is pressed, and not among the tab's count of what is left.
    const said = await words(ui)
    expect([said.replace(/\s+/g, ' ').includes('Done 2'), said.includes('Write the notes'), await rows()]).toEqual([true, false, []])
    expect((await ui.findAll({ type: 'Button' })).some(b => String((b as { label?: unknown; props?: { label?: unknown } }).props?.label ?? (b as { label?: unknown }).label) === 'Todos, 1')).toBe(true)
    await press(ui, 'todos-done')
    expect(await rows()).toEqual(['tdn-_todos_1-back', 'tdn-_todos_2-back'])
    expect(await words(ui)).toContain('Write the notes')
    // Opening a todo leaves it open.
    await press(ui, 'td-_todos_3-q')
    expect(await rows()).toHaveLength(2)
    await press(ui, 'tdn-_todos_2-back')
    expect(of(disk, 2)).toMatchObject({ done: false, doneAt: null, status: 'todo' })
    expect([toasts.at(-1), await rows(), (await keys(ui)).includes('td-_todos_2-q')]).toEqual(['Back in To do.', ['tdn-_todos_1-back'], true])
    await press(ui, 'todos-done')
    expect(await rows()).toEqual([])
    expect(beyond).toEqual([])
    await ui.unmount()
  })

  test(`a todo can be deleted or marked done, and never hidden; one hidden before is back (${surface})`, async ($, on) => {
    const disk = empty()
    disk.list = change(disk.list, { op: 'add', data: { title: 'Fix the login page', createdAt: '1', status: 'todo', done: false, subtasks: [], agents: [] } }).next!
    // One hidden from it before is back.
    await open($, on, surface, disk, { houseDecHidden: ['td|@todos:1'] })
    const ui = await mount($)
    await press(ui, 'tab-todos')
    await press(ui, 'td-_todos_1-q')
    const has = await keys(ui)
    expect(has).toContain('td-_todos_1-delete')
    expect(has).toContain('td-_todos_1-done')
    expect(has).not.toContain('td-_todos_1-hide')
    await ui.unmount()
  })

  test(`Delete can be undone, and then deletes for good (${surface})`, async ($, on) => {
    const clock = mock.clock(on)
    const disk = empty()
    disk.list = change(disk.list, { op: 'add', data: { title: 'Fix the login page', createdAt: '1', status: 'todo', done: false, subtasks: [], agents: [] } }).next!
    await open($, on, surface, disk, {}, { clock: true })
    const ui = await mount($)
    const tap = async (k: string) => {
      await press(ui, k)
      for (let i = 0; i < 4; i++) await clock.advance(150)
    }
    await tap('tab-todos')
    await tap('td-_todos_1-q')
    await tap('td-_todos_1-delete')
    await tap('td-_todos_1-undo')
    await clock.advance(6000)
    expect(of(disk, 1)?.title).toBe('Fix the login page')
    await tap('td-_todos_1-q')
    await tap('td-_todos_1-delete')
    await clock.advance(6000)
    expect(disk.list).toMatchObject({ last: 1, todos: [] })
    await ui.unmount()
  })

  test(`Work on it moves the todo on and puts its session beside it (${surface})`, async ($, on) => {
    const disk = empty()
    disk.list = change(disk.list, { op: 'add', data: { title: 'Fix the login page', createdAt: '1', status: 'todo', done: false, subtasks: [], agents: [] } }).next!
    const { calls, beyond } = await open($, on, surface, disk, {}, { app: true })
    const ui = await mount($)
    await press(ui, 'tab-todos')
    await press(ui, 'td-_todos_1-q')
    await press(ui, 'td-_todos_1-work')
    expect(calls).toHaveLength(1)
    expect(calls[0]).toContain(`Work on my todo #1 “Fix the login page”, from the todo list Trail keeps in ${FILE}`)
    expect(of(disk, 1)).toMatchObject({ status: 'doing', agents: [{ sessionId: 'local_ab-12', title: 'Fix the login page', status: 'running' }] })
    expect(beyond).toEqual([])
    await ui.unmount()
  })

  test(`a todo that couldn't be written keeps its words, says why, and can be tried again (${surface})`, async ($, on) => {
    const disk: Disk = { ...empty(), broken: 'another session is changing your list right now' }
    const { beyond } = await open($, on, surface, disk)
    const ui = await mount($)
    await press(ui, 'tab-todos')
    await press(ui, 'todo-new')
    await ui.input({ key: 'todo-title', text: 'Fix the login page' })
    const row = async (end: string) => (await keys(ui)).find(k => k.startsWith('td-added') && k.endsWith(end))!
    await press(ui, await row('-q'))
    expect(await words(ui)).toContain('Not saved: another session is changing your list right now.')
    delete disk.broken
    await press(ui, await row('-again'))
    expect(of(disk, 1)?.title).toBe('Fix the login page')
    expect(beyond).toEqual([])
    await ui.unmount()
  })
}

// What the tab says, by which lists there are.
const DID: unknown[][] = []
const act = new Proxy({}, { get: (_, k) => (...a: unknown[]) => void DID.push([k, ...a]) }) as Actions
const see = (feed: unknown) => {
  const view = roomView({ ...ROOM, feed } as unknown as Status) as InRoom
  const data = { can: abilitiesOf({ surface: 'terminal', props: { bodyColumns: 60 } } as never, {} as never), nav: [{ kind: 'todos' }], view, heard: [], people: peopleOf(view, []), me: 'Maya', newTodo: true } as unknown as HouseData
  return todosModel(contextOf(data), act)
}
const OWN = feedFrom({ last: 1, todos: [{ num: 1, title: 'Typed here', status: 'doing', done: false, subtasks: [], agents: [] }] })
const TODO: FeedTodo = { key: 'board:5', source: 'Todo board', num: '5', title: 'On the board', status: 'todo', mine: true }
const BOARD = { id: 'board', name: 'Todo board', updatedAt: 1, ago: '5m ago', minutes: 5, list: true, todos: 1, decisions: 0 }

test('a new todo goes on the list the person has from elsewhere, even an empty one, and on Trail’s own only with no other', () => {
  expect(see(OWN).create?.label).toBe('New todo in Your todos')
  const both = { ...OWN, sources: [BOARD, ...OWN.sources], todos: [TODO, ...OWN.todos] }
  expect(see(both).create?.label).toBe('New todo in Todo board')
  expect(see(both).sources).toBe('From Todo board, 5m ago · Your todos, kept on this computer')
  expect(see({ ...both, sources: [{ ...BOARD, todos: 0 }, ...OWN.sources], todos: OWN.todos }).create?.label).toBe('New todo in Todo board')
  // With the board alone, the tab is as it was.
  const alone = see({ sources: [BOARD], todos: [TODO], decisions: [] })
  expect([alone.sources, alone.refresh, alone.create?.label]).toEqual(['From Todo board, 5m ago', null, 'New todo in Todo board'])
  expect(see({ sources: [{ ...BOARD, todos: 0 }], todos: [], decisions: [] }).empty?.line).toBe('Everything on your lists is done.')
})

test('todos typed in your other rooms are counted, with a way there', () => {
  const sources = [{ ...OWN.sources[0], place: 'room-a', elsewhere: 2 }]
  const inRoom = (feed: object, houses: object[]) => todosModel(contextOf({ can: abilitiesOf({ surface: 'terminal', props: { bodyColumns: 60 } } as never, {} as never), nav: [{ kind: 'todos' }], view: roomView({ ...ROOM, feed, houses } as unknown as Status) as InRoom, heard: [], people: peopleOf(roomView(ROOM as unknown as Status) as InRoom, []), me: 'Maya' } as unknown as HouseData), act)
  expect(inRoom({ ...OWN, sources }, [{ house: 'pricing', forMe: 0, ask: null }]).elsewhere?.name).toBe('2 more in your other rooms')
  expect(inRoom({ ...OWN, sources, todos: [] }, []).empty?.line).toContain('every session in this room shows it')
  expect(see({ ...OWN, todos: [] }).empty?.line).toContain('every session here shows it')
})

test('a damaged file is said under the list', () => {
  const problem = `The file your todos are in was damaged, so check that nothing is missing. The damaged file is kept: ${FILE}`
  expect(see({ ...OWN, sources: [{ ...OWN.sources[0], problem }] }).refresh).toEqual({ act: null, reading: false, failed: problem })
  expect(see(OWN).refresh).toBe(null)
  expect(feedOf({ feed: OWN } as never)?.sources[0]).toMatchObject({ own: true, file: FILE })
})
