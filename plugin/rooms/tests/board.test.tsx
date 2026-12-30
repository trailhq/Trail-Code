import { boardCheck } from '../hooks/board-asks'
import { expect, test } from 'claude-code/testing'

// The Board in the pane: its tab, and what is assigned to the person in their
// Decisions. What it says after a press is the real one's code
// (server/src/board.mjs), with no files, and the relay's part of it in put().
import { boardChange, boardView, type BoardAsk, type BoardPut, type BoardRecord } from '../server/src/board.mjs'

type Kit = Parameters<Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>>
type Mounted = { findAll: (q: { type: string }) => Promise<{ key?: unknown; text?: unknown }[]>; press: (q: { key: string }) => Promise<unknown>; submit?: (q: { key: string }, value: string) => Promise<unknown> }

const PANE = { plugin: 'trail', component: 'Pane', requestId: 'house-next', props: { title: 'Trail', isFocused: false, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} } } as const
const ROOM = { inRoom: true, name: 'Maya', connected: true, room: 'general', rooms: [{ name: 'general', joined: true, here: true }], elsewhere: [], members: [{ name: 'Maya', me: true, state: 'active' }, { name: 'Bea', state: 'idle' }], people: [], needsYou: [], needsYouCount: 0, fresh: [], freshSeqs: [], freshCount: 0, moves: { yours: [], waiting: [], closed: [], github: 'on' } }

type World = { rows: BoardRecord[]; before?: () => void }
type Row = { id: string; title: string; note?: string; link?: string; who?: string }
const world = (...rows: [string, Row][]): World => ({ rows: rows.map(([by, r], i) => ({ num: i + 1, version: 1, state: r.who ? 'assigned' : 'open', by, at: i, changedBy: by, changedAt: i, ...r, who: r.who ?? '' })) })
const AT = { me: 'Maya', creator: false, people: ['Maya', 'Bea'] }
const records = (w: World) => w.rows
const ended = (w: World) => ({ done: w.rows.filter(r => r.state === 'done').length, closed: w.rows.filter(r => r.state === 'closed').length })
function put(w: World, by: string, p: BoardPut) {
  if (p.remove) return void (w.rows = w.rows.filter(r => r.id !== p.record))
  const had = w.rows.find(r => r.id === p.record)
  const next = { ...(had ?? { id: p.record, num: w.rows.length + 1, by, at: 0 }), ...p.words, version: p.version + 1, state: p.state, who: p.assignee ?? '', changedBy: by, changedAt: Date.now() } as BoardRecord
  w.rows = had ? w.rows.map(r => (r === had ? next : r)) : [...w.rows, next]
}

async function open($: Kit[0], on: Kit[1], surface: 'desktop' | 'terminal', w: World) {
  const seen = { toasts: [] as string[], asks: [] as object[], started: [] as Record<string, unknown>[], said: [] as string[] }
  const ran = (o: unknown) => ({ value: { exitCode: 0, stdout: JSON.stringify(o), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
  on('process.run', (_, e) => {
    if (e.argv.includes('status')) return ran({ ...ROOM, board: boardView({ ...AT, records: records(w), ended: ended(w) }) })
    if (e.argv.includes('history')) return ran({ messages: [] })
    return ran({ ok: true })
  })
  const any = on as any
  any('agent.spawn', () => ({ deny: 'none here' }))
  any('prompt.submit', (_: unknown, e: { text: string }) => (seen.said.push(e.text), { text: e.text }))
  any('tool.list', () => ({ value: [{ name: 'mcp__plugin_trail_rooms__board' }, ...(surface === 'desktop' ? [{ name: 'mcp__ccd_session__start_session' }] : [])] }))
  any('mcp.call', (_: unknown, e: { tool: string; args: BoardAsk }) => {
    const text = (t: string, isError = false) => ({ value: { content: [{ type: 'text', text: t }], isError } })
    if (e.tool === 'start_session') return seen.started.push(e.args as Record<string, unknown>), text('Started local_abc123.')
    if (e.tool !== 'board') return text('no', true)
    seen.asks.push(e.args)
    w.before?.()
    const { puts, why } = boardChange(records(w), e.args, AT, () => `n${w.rows.length}`)
    if (!puts) return text(`Nothing changed: ${why}.`, true)
    for (const p of puts) put(w, AT.me, p)
    return text('Changed.')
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
  const press = async (key: string) => {
    const b = (await ui.findAll({ type: 'Button' })).find(x => plain(x.key) === key)
    if (!b) throw new Error(`no ${key} among ${(await keys()).join(', ')}`)
    await ui.press({ key: String(b.key) })
  }
  const label = async (key: string) => String((await ui.findAll({ type: 'Button' })).find(x => plain(x.key) === key)?.props.label)
  return { ui, seen, label, keys, words, press }
}

for (const surface of ['desktop', 'terminal'] as const) {
  test(`the Board is a tab between Inbox and Rooms, and one on it is claimed, given and finished there (${surface})`, async ($, on) => {
    const w = world(['Bea', { id: 'a', title: 'Fix the login', note: 'It fails on Safari' }], ['Bea', { id: 'b', title: 'Write the notes', who: 'Bea' }])
    const { keys, words, press, seen } = await open($, on, surface, w)
    const tabs = (await keys()).filter(k => k.startsWith('tab-'))
    expect(tabs).toEqual(['tab-decisions', 'tab-board', 'tab-rooms'])
    await press('tab-board')
    for (const t of ['Open', 'Assigned', 'Fix the login', 'Write the notes']) expect(await words()).toContain(t)
    await press('bd-1-q')
    expect(await words()).toContain('Bea added it.')
    expect(await words()).toContain('It fails on Safari')
    // It is Bea's to reword or take off.
    expect(await keys()).not.toContain('bd-1-remove')
    await press('bd-1-claim')
    expect(seen.asks).toEqual([{ number: 1, claim: true }])
    expect(records(w)[0]!.who).toBe('Maya')
    expect(seen.toasts).toContain('#1 is yours. It’s in your Inbox too.')
    await press('bd-1-give')
    expect((await keys()).filter(k => k.startsWith('bd-1-for-'))).toEqual(['bd-1-for-1', 'bd-1-for-nobody'])
    await press('bd-1-for-1')
    expect(records(w)[0]!.who).toBe('Bea')
    await press('bd-1-done')
    expect(records(w)[0]!.state).toBe('done')
    expect(await keys()).not.toContain('bd-1-q')
    await press('board-done')
    await press('bd-1-reopen')
    expect([records(w)[0]!.state, records(w)[0]!.who]).toEqual(['assigned', 'Bea'])
  })

  test(`one that won’t be done is closed, and one added by mistake is taken off only on a second press (${surface})`, async ($, on) => {
    const w = world(['Maya', { id: 'a', title: 'One' }], ['Maya', { id: 'b', title: 'Two' }])
    const { keys, press, seen } = await open($, on, surface, w)
    await press('tab-board')
    await press('bd-1-q')
    await press('bd-1-close')
    expect(records(w)[0]!.state).toBe('open')
    await press('bd-1-close-now')
    expect(records(w)[0]!.state).toBe('closed')
    await press('bd-2-q')
    await press('bd-2-remove')
    expect(records(w).length).toBe(2)
    await press('bd-2-remove-now')
    expect(records(w).length).toBe(1)
    expect(seen.asks).toEqual([{ number: 1, state: 'closed' }, { number: 2, remove: true }])
    expect(await keys()).toContain('board-new')
  })

  test(`someone else claimed it first: the pane says who has it (${surface})`, async ($, on) => {
    const w = world(['Bea', { id: 'a', title: 'One' }])
    w.before = () => void (w.rows[0]!.version === 1 && put(w, 'Bea', { record: 'a', version: 1, state: 'assigned', assignee: 'Bea' }))
    const { press, seen } = await open($, on, surface, w)
    await press('tab-board')
    await press('bd-1-q')
    await press('bd-1-claim')
    expect(seen.toasts.join(' ')).toContain('Bea has #1')
    expect(records(w)[0]!.who).toBe('Bea')
  })

  test(`one assigned to the person is under Tasks in their Inbox, worked on like any todo and never changed (${surface})`, async ($, on) => {
    const w = world(['Bea', { id: 'a', title: 'Fix the login', link: 'https://example.com/1', who: 'Maya' }], ['Bea', { id: 'b', title: 'Not mine' }])
    const { label, keys, words, press, seen } = await open($, on, surface, w)
    await press('tab-decisions')
    const t = await words()
    expect(t.indexOf('Tasks')).toBeGreaterThan(-1)
    expect(t.indexOf('Fix the login')).toBeGreaterThan(t.indexOf('Tasks'))
    expect(t).not.toContain('Not mine')
    const k = 'td-board_a'
    await press(`${k}-q`)
    const its = (await keys()).filter(x => x.startsWith(`${k}-`) && x !== `${k}-q`)
    expect(its).toEqual([`${k}-work`, `${k}-open`, `${k}-board`])
    expect(await label(`${k}-work`)).toMatch(surface === 'desktop' ? /^Start session/ : /^Start session$/)
    await press(`${k}-work`)
    // A session of its own in the app, this chat in a terminal: as any todo.
    if (surface === 'desktop') {
      expect(String(seen.started[0]!.prompt)).toContain('Fix the login')
      expect(seen.said).toEqual([])
      expect(await words()).toContain('View session')
    } else {
      expect(seen.said.length).toBe(1)
      expect(seen.said[0]).toContain('Fix the login')
    }
    await press(`${k}-board`)
    expect(await keys()).toContain('bd-1-give')
    expect(seen.asks).toEqual([])
  })

  test(`with nothing assigned to the person, Inbox is what it is with no Board (${surface})`, async ($, on) => {
    const w = world(['Bea', { id: 'a', title: 'Fix the login' }])
    const { keys, words, press } = await open($, on, surface, w)
    await press('tab-decisions')
    expect(await words()).not.toContain('on the Board')
    expect((await keys()).filter(k => /^td-|^board-/.test(k))).toEqual([])
  })
}

test('Claude reads the Board freely, and changes it only in a turn the person typed', () => {
  expect(boardCheck({}, undefined, true)).toBe('on')
  expect(boardCheck({ number: 1, claim: true }, undefined, true)).toBe('nobody')
  expect(boardCheck({ number: 1, claim: true }, 'agent-1', false)).toBe('nobody')
})
