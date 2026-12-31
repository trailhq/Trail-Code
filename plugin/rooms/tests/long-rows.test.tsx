import { expect, test } from 'claude-code/testing'

import type { Status } from '../hooks/room-scene'

// Claude Code draws nothing at all of a pane holding a hover scope past 64
// characters. A row on Home from another folder's room has the pull request,
// the person, the room and the folder in its key, which goes past that.
const PANE = { plugin: 'trail', component: 'Pane', requestId: 'house-next', surface: 'desktop', props: { title: 'Trail', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} } } as const
const TITLE = 'Export every row of a saved question as a file, however many there are'
const REPO = 'a-long-company/the-app-with-a-rather-long-name'
const review = (number: number, house: string) => ({
  key: `github.com/${REPO}#${number}|Alexandra`, seq: number, who: 'Alexandra', from: 'Alexandra', kind: 'review', line: `Review PR ${number} · ${TITLE}`, ago: '9d', body: 'Please review', room: 'engineering', house,
  pr: { url: `https://github.com/${REPO}/pull/${number}`, number, repo: 'the-app-with-a-rather-long-name', title: TITLE, state: 'open' },
})
const ROOM = {
  inRoom: true, name: 'Maya', connected: true, room: 'general', rooms: [{ name: 'general', joined: true, here: true }], elsewhere: [], members: [{ name: 'Maya', me: true, state: 'active' }], people: [], needsYou: [], needsYouCount: 0, fresh: [], freshSeqs: [], freshCount: 0,
  // All three start the same for longer than a cut key keeps.
  moves: { yours: [review(4651, 'Developer/coffeehouse'), review(4652, 'Developer/coffeehouse'), review(7, 'app')], waiting: [], closed: [], github: 'on' },
} as unknown as Status

type Drawn = { hover?: { scope?: string }; children?: unknown[] }
const under = (n: unknown): Drawn[] => (n && typeof n === 'object' ? [n as Drawn, ...((n as Drawn).children ?? []).flatMap(under)] : [])

test('rows with long names still draw in the app, each lighting up its own title', async ($, on) => {
  const any = on as any
  const ran = (o: unknown) => ({ value: { exitCode: 0, stdout: JSON.stringify(o), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
  on('process.run', (_, e) => ran(e.argv.includes('status') ? ROOM : e.argv.includes('history') ? { messages: [] } : { ok: true }))
  any('agent.spawn', () => ({ deny: 'none here' }))
  any('tool.list', () => ({ value: [] }))
  any('session.id', () => ({ value: 'here' }))
  any('env.get', () => ({ value: undefined }))
  any('fs.exists', () => ({ value: false }))
  on('session.cwd', () => ({ value: '/work' }))
  on('session.root', () => ({ value: '/work' }))
  on('session.surfaces', () => ({ value: ['desktop'] }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.close', () => ({ value: undefined }))
  on('ui.panes', () => ({ value: [] }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('store.delete', () => ({ value: undefined }))
  on('clock.every', () => ({ value: undefined }))
  on('clock.sleep', () => ({ value: undefined }))
  any('clock.now', () => ({ value: Date.now() }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/work', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'inbox', args: '' } as unknown as Parameters<typeof $.command.run>[0])
  const ui = (await $.ui.mount(PANE)) as unknown as { findAll: (q: { type: string }) => Promise<(Drawn & { text?: unknown })[]> }
  const words = (await ui.findAll({ type: 'Text' })).map(t => String(t.text ?? '')).join(' ')
  expect(words).toContain(TITLE)
  // Each row's title and the whole of it shown under the pointer share a
  // scope, and no other row has it.
  const uses = new Map<string, number>()
  for (const { hover } of under((await ui.findAll({ type: 'Box' }))[0])) {
    if (hover?.scope?.startsWith('dc-')) uses.set(hover.scope, (uses.get(hover.scope) ?? 0) + 1)
  }
  expect([...uses.values()]).toEqual([2, 2, 2])
  expect([...uses.keys()].filter(s => s.length > 64)).toEqual([])
})
