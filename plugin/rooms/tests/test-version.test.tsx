import { expect, test } from 'claude-code/testing'

import { roomView, type Status } from '../hooks/room-scene'
import { testBar } from '../hooks/test-bar'

// A test version of Trail says so at the top of its pane, in a room and out
// of one: which version, what to try, and the way back to the release.

const BATCH = { version: '0.35.2-test.1', prs: [{ number: 1055, title: 'Shared Board', relay: true }, { number: 1058, title: 'New Inbox', relay: false }] }
const barOf = (s: object, open = false) => testBar(roomView(s as unknown as Status), open)

test('the pane says which test version it is, in a room and in none', () => {
  for (const inRoom of [true, false]) expect(barOf({ inRoom, test: BATCH })).toEqual({ words: 'Test plugin 0.35.2-test.1', label: 'Test plugin 0.35.2-test.1: show what to try', lines: [] })
})

test('a release, or an older script, has no label', () => {
  for (const s of [{ inRoom: true }, { inRoom: false }, { inRoom: true, test: { version: 3 } }, { inRoom: true, test: null }]) expect(barOf(s)).toBe(null)
})

test('opened, it says what to try where, and how to go back', () => {
  expect(barOf({ inRoom: true, test: BATCH }, true)!.lines).toEqual([
    { text: 'Try only in trail-playground', head: true },
    { text: '#1055 Shared Board' },
    { text: 'Try in any project', head: true },
    { text: '#1058 New Inbox' },
    { text: 'Back to the release: run trail use latest' },
  ])
  // With no list, the way back alone.
  expect(barOf({ inRoom: true, test: { ...BATCH, prs: [] } }, true)!.lines.map(l => l.text)).toEqual(['Back to the release: run trail use latest'])
  // Nothing of one kind: no empty heading.
  expect(barOf({ inRoom: true, test: { ...BATCH, prs: [BATCH.prs[1]] } }, true)!.lines.map(l => l.text)).toEqual(['Try in any project', '#1058 New Inbox', 'Back to the release: run trail use latest'])
})

test("a pull request's title is kept to one plain, short line", () => {
  const prs = [{ number: 1, title: `\u001b[2JHi\nthere ${'x'.repeat(200)}`, relay: false }]
  const line = barOf({ inRoom: true, test: { ...BATCH, prs } }, true)!.lines[1]!.text
  expect(line).not.toMatch(/[\u0000-\u001f\u007f]/)
  expect(line.length <= 104).toBe(true)
})

// ---- The pane itself.

type Kit = Parameters<Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>>
type Mounted = { findAll: (q: { type: string }) => Promise<{ key?: unknown; text?: unknown }[]>; press: (q: { key: string }) => Promise<unknown> }
const PANE = { plugin: 'trail', component: 'Pane', requestId: 'house-next', props: { title: 'Trail', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} } } as const
const ROOM = { inRoom: true, name: 'Sam', connected: true, room: 'main', rooms: [{ name: 'main', joined: true, here: true }], elsewhere: [], members: [{ name: 'Sam', me: true, state: 'active' }], people: [], moves: { yours: [], waiting: [], closed: [], github: 'on' } }

async function open($: Kit[0], on: Kit[1], surface: 'desktop' | 'terminal', status: object) {
  const out = (o: unknown) => ({ value: { exitCode: 0, stdout: JSON.stringify(o), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
  on('process.run', (_, e) => out(e.argv.includes('status') ? status : e.argv.includes('history') ? { messages: [] } : { ok: true }))
  ;(on as any)('store.get', () => ({ value: undefined }))
  const quiet: [string, unknown][] = [['tool.list', []], ['session.id', 'here'], ['env.get', undefined], ['fs.exists', false], ['session.cwd', '/work'], ['session.root', '/work'], ['session.surfaces', [surface]], ['ui.open', { isPlaced: true }], ['ui.close', undefined], ['ui.panes', [{ id: 'house-next', title: 'Trail', isShown: true, isFocused: false, isPlaced: true }]], ['ui.log', undefined], ['store.set', undefined], ['store.delete', undefined], ['clock.every', undefined], ['clock.sleep', undefined], ['clock.now', Date.now()]]
  for (const [name, value] of quiet) (on as any)(name, () => ({ value }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/work', surface, isInteractive: true })
  await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
  const ui = (await $.ui.mount({ ...PANE, surface })) as unknown as Mounted
  const words = async () => (await ui.findAll({ type: 'Text' })).map(t => String(t.text ?? '')).join(' ')
  const has = async () => (await ui.findAll({ type: 'Button' })).some(b => b.key === 'test-version')
  return { words, has, press: () => ui.press({ key: 'test-version' }) }
}

for (const surface of ['desktop', 'terminal'] as const)
  for (const [where, status] of [['in a room', ROOM], ['in no room', { inRoom: false }], ['in no room, with todos', { inRoom: false, feed: { sources: [{ id: '@todos', name: 'Your todos', own: true, list: true, updatedAt: 1, ago: 'just now', minutes: 0, todos: 0, decisions: 0 }], todos: [], decisions: [] } }]] as const) {
    test(`${where}, the label is there and a press opens and closes what to try (${surface})`, async ($, on) => {
      const p = await open($, on, surface, { ...status, test: BATCH })
      expect(await p.words()).toContain('Test plugin 0.35.2-test.1')
      expect(await p.words()).not.toContain('#1055')
      await p.press()
      expect(await p.words()).toContain('#1055 Shared Board')
      expect(await p.words()).toContain('trail use latest')
      await p.press()
      expect(await p.words()).not.toContain('#1055')
    })
    test(`${where}, a release has none (${surface})`, async ($, on) => {
      const p = await open($, on, surface, status)
      expect(await p.has()).toBe(false)
    })
  }
