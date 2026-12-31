import { boardCheck, boardWords } from '../hooks/board-asks'
import { boardOf } from '../hooks/room-scene'
import { linksIn } from '../hooks/house-board-tasks'
import { expect, test } from 'claude-code/testing'

// The boards in the pane: their tab, one opened, and what is assigned to the
// person in their Decisions. What it says after a press is the real one's code
// (server/src/board.mjs), with no files, and the relay's part of it in put().
import { CHANGES, NOTE_MAX, boardChange, boardView, type BoardAsk, type BoardPut, type BoardTask, type MadeBoard } from '../server/src/board.mjs'
import { TOOL_PATHS, toolSvg } from '../hooks/house-pictures'
import type { ToolIcon } from '../hooks/house-model'

type Kit = Parameters<Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>>
type Mounted = { findAll: (q: { type: string }) => Promise<{ key?: unknown; text?: unknown; props: Record<string, unknown> }[]>; press: (q: { key: string }) => Promise<unknown>; input: (q: { key: string; text: string; kind?: 'change' }) => Promise<unknown>; drawn: () => Promise<unknown> }
type Drawn = { type?: string; key?: unknown; props?: { key?: unknown; source?: unknown }; children?: unknown[] }
const under = (n: unknown): Drawn[] => (n && typeof n === 'object' ? [n as Drawn, ...((n as Drawn).children ?? []).flatMap(under)] : [])
const PICTURES = new Map((Object.keys(TOOL_PATHS) as Exclude<ToolIcon, 'claude'>[]).map(icon => [toolSvg(icon), icon]))

const PANE = { plugin: 'trail', component: 'Pane', requestId: 'house-next', props: { title: 'Trail', isFocused: false, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} } } as const
const ROOM = { inRoom: true, name: 'Maya', connected: true, room: 'general', rooms: [{ name: 'general', joined: true, here: true }], elsewhere: [], members: [{ name: 'Maya', me: true, state: 'active' }, { name: 'Bea', state: 'idle' }], people: [], needsYou: [], needsYouCount: 0, fresh: [], freshSeqs: [], freshCount: 0, moves: { yours: [], waiting: [], closed: [], github: 'on' } }

type World = { rows: BoardTask[]; boards: MadeBoard[]; before?: () => void }
type Row = { id: string; title: string; note?: string; link?: string; who?: string; board?: string }
const world = (...rows: [string, Row][]): World => ({ boards: [], rows: rows.map(([by, r], i) => ({ board: 'general', num: i + 1, version: 1, state: r.who ? 'assigned' : 'open', by, at: i, changedBy: by, changedAt: i, ...r, who: r.who ?? '' })) })
const made = (w: World, ...boards: [string, string, string][]): World => ({ ...w, boards: boards.map(([id, name, by], i) => ({ id, name, by, version: 1, at: i })) })
const at = (w: World) => ({ me: 'Maya', creator: false, people: ['Maya', 'Bea'], boards: w.boards })
const tasks = (w: World) => w.rows
const ended = (w: World) => Object.fromEntries(['general', ...w.boards.map(b => b.id)].map(id => [id, { done: w.rows.filter(r => r.board === id && r.state === 'done').length, closed: w.rows.filter(r => r.board === id && r.state === 'closed').length }]))
function put(w: World, by: string, p: BoardPut) {
  if (!('task' in p)) {
    if (p.drop) {
      w.boards = w.boards.filter(b => b.id !== p.board)
      w.rows = w.rows.map(r => (r.board === p.board ? { ...r, board: 'general' } : r))
    } else w.boards = p.version ? w.boards.map(b => (b.id === p.board ? { ...b, name: p.name!, version: b.version + 1 } : b)) : [...w.boards, { id: p.board, name: p.name!, by, version: 1, at: w.boards.length }]
    return
  }
  if (p.remove) return void (w.rows = w.rows.filter(r => r.id !== p.task))
  const had = w.rows.find(r => r.id === p.task)
  // New words take the place of all it had.
  if (had && p.words) (delete had.note, delete had.link)
  const next = { ...(had ?? { board: 'general', id: p.task, num: w.rows.length + 1, by, at: 0 }), ...(p.board ? { board: p.board } : {}), ...p.words, version: p.version + 1, state: p.state, who: p.assignee ?? '', changedBy: by, changedAt: Date.now() } as BoardTask
  w.rows = had ? w.rows.map(r => (r === had ? next : r)) : [...w.rows, next]
}

// `todos`: Settings has todos in Home on.
async function open($: Kit[0], on: Kit[1], surface: 'desktop' | 'terminal', w: World, todos = false) {
  const seen = { toasts: [] as string[], opened: [] as string[], asks: [] as object[], started: [] as Record<string, unknown>[], said: [] as string[] }
  const ran = (o: unknown) => ({ value: { exitCode: 0, stdout: JSON.stringify(o), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
  on('process.run', (_, e) => {
    if (/^https:/.test(e.argv.at(-1) ?? '')) seen.opened.push(e.argv.at(-1)!)
    if (e.argv.includes('status')) return ran({ ...ROOM, board: boardView({ ...at(w), tasks: tasks(w), ended: ended(w) }) })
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
    const { puts, why } = boardChange(tasks(w), e.args, at(w), () => `n${w.rows.length + w.boards.length}`)
    if (!puts) return text(`Nothing changed: ${why}.`, true)
    for (const p of puts) put(w, 'Maya', p)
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
  on('store.get', (_, e) => ({ value: todos && (e as unknown as { key: string }).key === 'houseTasksHere' ? true : undefined }))
  on('store.set', () => ({ value: undefined }))
  on('store.delete', () => ({ value: undefined }))
  on('clock.every', () => ({ value: undefined }))
  on('clock.sleep', () => ({ value: undefined }))
  any('clock.now', () => ({ value: Date.now() }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/work', surface, isInteractive: true })
  await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
  const ui = (await $.ui.mount({ ...PANE, surface })) as unknown as Mounted
  // Typed in a box, and Enter.
  const type = async (key: string, text: string) => void (await ui.input({ key, text }))
  // Typed, and not sent yet.
  const fill = async (key: string, text: string) => void (await ui.input({ key, text, kind: 'change' }))
  const field = async (key: string) => (await ui.findAll({ type: 'Input' })).find(x => x.key === key)?.props
  const plain = (k: unknown) => String(k).replace(/~\d+$/, '')
  const keys = async () => (await ui.findAll({ type: 'Button' })).map(b => plain(b.key))
  const words = async () => (await ui.findAll({ type: 'Text' })).map(t => String(t.text ?? '')).join(' ')
  const press = async (key: string) => {
    const b = (await ui.findAll({ type: 'Button' })).find(x => plain(x.key) === key)
    if (!b) throw new Error(`no ${key} among ${(await keys()).join(', ')}`)
    await ui.press({ key: String(b.key) })
  }
  const label = async (key: string) => String((await ui.findAll({ type: 'Button' })).find(x => plain(x.key) === key)?.props.label)
  // The picture in each button whose key starts so, by the rest of its key.
  const pictures = async (start: string) => {
    const buttons = under(await ui.drawn()).flatMap(n => (n.type === 'Button' ? [[plain(n.props?.key ?? n.key), n] as const] : []))
    return Object.fromEntries(buttons.filter(([key]) => key.startsWith(start)).map(([key, b]) => [key.slice(start.length), under(b).filter(n => n.type === 'Svg').map(n => PICTURES.get(String(n.props?.source)) ?? 'another').join(' ') || 'none']))
  }
  // To one board, from the list of them.
  const openOn = async (board = 'general') => {
    await press('tab-board')
    await press(`bo-${board}`)
  }
  return { ui, seen, label, keys, words, press, type, fill, field, openOn, pictures }
}

for (const surface of ['desktop', 'terminal'] as const) {
  test(`Boards is a tab between Home and Rooms, each with its own tasks inside it (${surface})`, async ($, on) => {
    const w = made(world(['Bea', { id: 'a', title: 'Fix the login', board: 'bugs' }], ['Bea', { id: 'b', title: 'Task the demo', who: 'Maya', board: 'launch' }], ['Bea', { id: 'c', title: 'Pick a date', board: 'launch' }]), ['launch', 'Launch', 'Maya'], ['bugs', 'Bugs', 'Bea'])
    const { keys, words, press } = await open($, on, surface, w)
    expect((await keys()).filter(k => k.startsWith('tab-'))).toEqual(['tab-decisions', 'tab-board', 'tab-rooms'])
    await press('tab-board')
    // The list: every board, what is on it, and none of the tasks.
    expect((await keys()).filter(k => k.startsWith('bo-'))).toEqual(['bo-general', 'bo-launch', 'bo-bugs'])
    for (const t of ['General', 'Nothing on it yet', 'Launch', '1 open · 1 assigned', '1 yours', 'Bugs', '1 open']) expect(await words()).toContain(t)
    expect(await words()).not.toContain('Fix the login')
    await press('bo-launch')
    for (const t of ['Launch', 'Assigned to you', 'To do', 'Task the demo', 'Pick a date']) expect(await words()).toContain(t)
    expect(await words()).not.toContain('Fix the login')
    await press('bo-bugs')
    expect(await words()).toContain('Fix the login')
    expect(await words()).not.toContain('Pick a date')
    // Bugs is Bea's: Maya can't rename it or take it off.
    expect((await keys()).filter(k => k === 'board-rename' || k === 'board-drop')).toEqual([])
  })

  test(`a board opens in its place in the list, with the others still there, and closes when pressed again (${surface})`, async ($, on) => {
    const w = made(world(['Bea', { id: 'a', title: 'Fix the login', board: 'bugs' }], ['Bea', { id: 'b', title: 'Pick a date', board: 'launch' }]), ['launch', 'Launch', 'Maya'], ['bugs', 'Bugs', 'Bea'])
    const { keys, label, press } = await open($, on, surface, w)
    const list = async () => (await keys()).filter(k => /^bo-|^bd-\d+-q$/.test(k))
    await press('tab-board')
    expect(await label('bo-launch')).toMatch(/^Open Launch/)
    await press('bo-launch')
    expect(await list()).toEqual(['bo-general', 'bo-launch', 'bd-2-q', 'bo-bugs'])
    expect(await label('bo-launch')).toMatch(/^Close Launch/)
    // Another opens in its own place, and the first closes.
    await press('bo-bugs')
    expect(await list()).toEqual(['bo-general', 'bo-launch', 'bo-bugs', 'bd-1-q'])
    await press('bo-bugs')
    expect(await list()).toEqual(['bo-general', 'bo-launch', 'bo-bugs'])
    expect(await keys()).not.toContain('board-new')
  })

  test(`Add a task is in the opened board, under its Rename and Remove, and New board stays with the list (${surface})`, async ($, on) => {
    const w = made(world(['Bea', { id: 'a', title: 'Pick a date', board: 'launch' }]), ['launch', 'Launch', 'Maya'], ['bugs', 'Bugs', 'Bea'])
    const { keys, press, type, openOn, words } = await open($, on, surface, w)
    await openOn('launch')
    const board = (await keys()).filter(k => /^bo-|^board-|^bd-\d+-q$/.test(k))
    expect(board).toEqual(['board-make', 'bo-general', 'bo-launch', 'board-rename', 'board-drop', 'board-new', 'bd-1-q', 'bo-bugs'])
    // One made while another is open opens in its stead.
    await press('board-make')
    await type('board-name', 'Docs')
    expect(await words()).toContain('Nothing on Docs yet.')
    expect(await keys()).not.toContain('bd-1-q')
  })

  test(`what someone else has is in the one list of what is left to do, with who has it (${surface})`, async ($, on) => {
    const w = world(['Bea', { id: 'a', title: 'Theirs', who: 'Bea' }], ['Bea', { id: 'b', title: 'Free' }], ['Bea', { id: 'c', title: 'Mine', who: 'Maya' }])
    const { ui, keys, words, openOn, label } = await open($, on, surface, w)
    await openOn()
    const texts = (await ui.findAll({ type: 'Text' })).map(t => String(t.text ?? '').trim())
    expect(texts.filter(t => /^(Assigned to you|To do|Open|Assigned)( \d+)?$/.test(t)).map(t => t.replace(/ \d+$/, ''))).toEqual(['Assigned to you', 'To do'])
    expect((await keys()).filter(k => /^bd-\d+-q$/.test(k))).toEqual(['bd-3-q', 'bd-1-q', 'bd-2-q'])
    expect(await words()).toContain(surface === 'desktop' ? 'Bea' : 'Theirs  · Bea')
    expect(await label('bd-1-q')).toContain('Bea has it')
  })

  test(`the number on the Boards tab is how many boards there are, not their tasks (${surface})`, async ($, on) => {
    const w = made(world(['Bea', { id: 'a', title: 'One' }], ['Bea', { id: 'b', title: 'Two' }], ['Bea', { id: 'c', title: 'Three', who: 'Maya', board: 'launch' }]), ['launch', 'Launch', 'Maya'])
    const { label, press, type } = await open($, on, surface, w)
    // General and Launch, with three tasks between them.
    expect(await label('tab-board')).toMatch(/^Boards, 2$/)
    await press('tab-board')
    await press('board-make')
    await type('board-name', 'Bugs')
    expect(await label('tab-board')).toMatch(/^Boards, 3$/)
  })

  test(`New board makes one and opens it, once however often it is pressed, and what is added there is on it (${surface})`, async ($, on) => {
    const w = world(['Bea', { id: 'a', title: 'Fix the login' }])
    const { keys, words, press, type, seen } = await open($, on, surface, w)
    await press('tab-board')
    await press('board-make')
    await Promise.all([type('board-name', ' Launch week '), type('board-name', ' Launch week ')])
    expect(w.boards.map(b => [b.name, b.by])).toEqual([['Launch week', 'Maya']])
    expect(await words()).toContain('Nothing on Launch week yet.')
    await press('board-new')
    await type('board-title', 'Task the demo')
    expect(seen.asks).toEqual([{ new_board: 'Launch week' }, { on: 'n1', add: [{ title: 'Task the demo' }] }])
    expect(await words()).toContain('Task the demo')
    expect((await keys()).filter(k => k.startsWith('bo-'))).toEqual(['bo-general', 'bo-n1'])
    // A second of the same name is refused, and what was typed can be changed.
    await press('board-make')
    await type('board-name', 'launch WEEK')
    expect(seen.toasts.at(-1)).toContain('Nothing changed: there is already a board called')
    expect(w.boards.length).toBe(1)
  })

  test(`whoever made a board renames it and takes it off, and its tasks go to General (${surface})`, async ($, on) => {
    const w = made(world(['Bea', { id: 'a', title: 'Pick a date', board: 'launch' }]), ['launch', 'Launch', 'Maya'])
    const { keys, words, press, type, openOn, seen } = await open($, on, surface, w)
    await openOn('launch')
    await press('board-rename')
    await type('board-rename-to', 'Launch week')
    expect(w.boards[0]!.name).toBe('Launch week')
    expect(await words()).toContain('Launch week')
    await press('board-drop')
    expect(await words()).toContain('Launch week will be removed for everyone. Its task will move to General.')
    expect(w.boards.length).toBe(1)
    await press('board-drop-now')
    expect(seen.asks).toEqual([{ on: 'launch', rename_board: 'Launch week' }, { on: 'launch', remove_board: true }])
    // Back in the list, and nothing on it is lost.
    expect((await keys()).filter(k => k.startsWith('bo-'))).toEqual(['bo-general'])
    await press('bo-general')
    expect(await words()).toContain('Pick a date')
    expect((await keys()).filter(k => k === 'board-rename' || k === 'board-drop')).toEqual([])
  })

  test(`a task goes to another board with a press, and only where there is another (${surface})`, async ($, on) => {
    const w = made(world(['Bea', { id: 'a', title: 'Fix the login' }], ['Bea', { id: 'b', title: 'Pick a date', board: 'launch' }]), ['launch', 'Launch', 'Bea'])
    const { keys, words, press, openOn, seen } = await open($, on, surface, w)
    await openOn()
    await press('bd-1-q')
    await press('bd-1-move')
    expect((await keys()).filter(k => k.startsWith('bd-1-to-'))).toEqual(['bd-1-to-1'])
    await press('bd-1-to-1')
    expect(seen.asks).toEqual([{ number: 1, move_to: 'launch' }])
    expect(seen.toasts).toContain('Moved #1 to Launch.')
    expect(await words()).not.toContain('Fix the login')
  })

  test(`with General alone, a task has nowhere to move to (${surface})`, async ($, on) => {
    const { keys, press, openOn } = await open($, on, surface, world(['Bea', { id: 'a', title: 'Fix the login' }]))
    await openOn()
    await press('bd-1-q')
    expect(await keys()).toContain('bd-1-give')
    expect(await keys()).not.toContain('bd-1-move')
  })

  test(`a task on a board is claimed, given and finished there (${surface})`, async ($, on) => {
    const w = world(['Bea', { id: 'a', title: 'Fix the login', note: 'It fails on Safari' }], ['Bea', { id: 'b', title: 'Write the notes', who: 'Bea' }])
    const { keys, label, words, press, seen, openOn } = await open($, on, surface, w)
    await openOn()
    for (const t of ['To do', 'Fix the login', 'Write the notes']) expect(await words()).toContain(t)
    await press('bd-1-q')
    expect(await words()).toContain('Bea added it.')
    expect(await words()).toContain('It fails on Safari')
    // It is Bea's to reword or take off.
    expect(await keys()).not.toContain('bd-1-remove')
    // One press says who it is for, the person first.
    expect((await keys()).filter(k => k.startsWith('bd-1-') && k !== 'bd-1-q')).toEqual(['bd-1-give', 'bd-1-done'])
    if (surface === 'desktop') expect(` ${await words()} `).toContain(' Assign ')
    else expect(await label('bd-1-give')).toBe('Assign')
    await press('bd-1-give')
    expect((await keys()).filter(k => k.startsWith('bd-1-for-'))).toEqual(['bd-1-for-me', 'bd-1-for-1'])
    await press('bd-1-for-me')
    expect(seen.asks).toEqual([{ number: 1, claim: true }])
    expect(tasks(w)[0]!.who).toBe('Maya')
    expect(seen.toasts).toContain('#1 is yours.')
    await press('bd-1-give')
    expect((await keys()).filter(k => k.startsWith('bd-1-for-'))).toEqual(['bd-1-for-1', 'bd-1-for-nobody'])
    await press('bd-1-for-1')
    expect(tasks(w)[0]!.who).toBe('Bea')
    await press('bd-1-done')
    expect(tasks(w)[0]!.state).toBe('done')
    expect(await keys()).not.toContain('bd-1-q')
    await press('board-done')
    await press('bd-1-reopen')
    expect([tasks(w)[0]!.state, tasks(w)[0]!.who]).toEqual(['assigned', 'Bea'])
  })

  test(`every button of an opened task has a picture in the app, and none in a terminal (${surface})`, async ($, on) => {
    // Nobody's, the person's, a teammate's and one that is done: between them
    // they have every button there is but Remove, which is a cross.
    const link = 'https://example.com/1'
    const w = made(world(['Bea', { id: 'a', title: 'One', link }], ['Maya', { id: 'b', title: 'Two', link, note: 'https://example.com/2', who: 'Maya' }], ['Bea', { id: 'c', title: 'Three', link, who: 'Bea' }], ['Bea', { id: 'd', title: 'Four', link }]), ['launch', 'Launch', 'Bea'])
    w.rows[3] = { ...w.rows[3]!, state: 'done' }
    const { press, openOn, pictures } = await open($, on, surface, w, true)
    await openOn()
    await press('board-done')
    const its = { give: 'assign', move: 'move', done: 'done', open: 'open' }
    for (const [n, has] of [[1, its], [2, { work: 'work', task: 'home', ...its, edit: 'edit', 'open-2': 'open' }], [3, its], [4, { reopen: 'reply', open: 'open' }]] as const) {
      await press(`bd-${n}-q`)
      const { q: _, remove: __, ...buttons } = await pictures(`bd-${n}-`)
      expect([n, buttons]).toEqual([n, surface === 'desktop' ? has : Object.fromEntries(Object.keys(has).map(k => [k, 'none']))])
    }
  })

  test(`a task is added with a description, from either box or the button (${surface})`, async ($, on) => {
    const w = world()
    const { words, press, type, fill, field, openOn, seen } = await open($, on, surface, w)
    await openOn()
    await press('board-new')
    expect(Number((await field('board-note'))!.rows)).toBeGreaterThan(1)
    await fill('board-title', ' Fix the login ')
    await fill('board-note', 'It fails on Safari.\n\nSteps:\n- open it')
    await press('board-add-now')
    await press('board-new')
    // Enter in one takes what is in the other.
    await fill('board-note', 'Second')
    await type('board-title', 'Two')
    await press('board-new')
    await fill('board-title', 'Three')
    await type('board-note', 'Third')
    expect(seen.asks).toEqual([
      { on: 'general', add: [{ title: 'Fix the login', note: 'It fails on Safari.\n\nSteps:\n- open it' }] },
      { on: 'general', add: [{ title: 'Two', note: 'Second' }] },
      { on: 'general', add: [{ title: 'Three', note: 'Third' }] },
    ])
    await press('bd-1-q')
    for (const t of ['It fails on Safari.', 'Steps:', '- open it']) expect(await words()).toContain(t)
  })

  test(`a description with no title is kept until it has one, and nothing left over goes on the next task (${surface})`, async ($, on) => {
    const w = world()
    const { press, type, fill, field, openOn, seen } = await open($, on, surface, w)
    await openOn()
    await press('board-new')
    await type('board-note', 'Just this')
    expect(seen.asks).toEqual([])
    expect(seen.toasts.at(-1)).toContain('title')
    expect(await field('board-note')).toBeTruthy()
    // Closed and opened again, it is a new one.
    await press('board-new')
    await press('board-new')
    await fill('board-title', 'One')
    await press('board-add-now')
    expect(seen.asks).toEqual([{ on: 'general', add: [{ title: 'One' }] }])
  })

  test(`whoever may changes a task's title and description, and only what changed is sent (${surface})`, async ($, on) => {
    const w = world(['Maya', { id: 'a', title: 'One', note: 'First\nSecond' }], ['Bea', { id: 'b', title: 'Two', note: 'Hers' }])
    const { keys, words, press, fill, field, openOn, seen } = await open($, on, surface, w)
    await openOn()
    await press('bd-2-q')
    expect(await keys()).not.toContain('bd-2-edit')
    await press('bd-1-q')
    await press('bd-1-edit')
    // Both boxes hold what it says now.
    expect([(await field('bd-1-title'))!.value, (await field('bd-1-note'))!.value]).toEqual(['One', 'First\nSecond'])
    await fill('bd-1-note', 'First\nThird')
    await press('bd-1-save')
    expect(await words()).toContain('Third')
    expect(await field('bd-1-note')).toBeFalsy()
    expect(seen.asks).toEqual([{ number: 1, note: 'First\nThird' }])
  })

  test(`Enter saves a title alone, an emptied description goes, and nothing changed sends nothing (${surface})`, async ($, on) => {
    const w = world(['Maya', { id: 'a', title: 'One', note: 'First' }])
    const { press, type, fill, field, openOn, seen } = await open($, on, surface, w)
    await openOn()
    await press('bd-1-q')
    await press('bd-1-edit')
    await type('bd-1-title', 'Uno')
    await press('bd-1-edit')
    await fill('bd-1-note', '')
    await press('bd-1-save')
    expect(seen.asks).toEqual([{ number: 1, title: 'Uno' }, { number: 1, note: '' }])
    expect([tasks(w)[0]!.title, tasks(w)[0]!.note]).toEqual(['Uno', undefined])
    await press('bd-1-edit')
    await press('bd-1-save')
    expect([seen.asks.length, await field('bd-1-title')]).toEqual([2, undefined])
  })

  test(`a change that is refused leaves what was typed to try again (${surface})`, async ($, on) => {
    const w = world(['Maya', { id: 'a', title: 'One' }])
    const { press, fill, field, openOn, seen } = await open($, on, surface, w)
    await openOn()
    await press('bd-1-q')
    await press('bd-1-edit')
    await fill('bd-1-note', 'x'.repeat(NOTE_MAX + 1))
    await press('bd-1-save')
    expect(seen.toasts.at(-1)).toContain('a description is')
    expect(await field('bd-1-note')).toBeTruthy()
    await fill('bd-1-title', 'Uno')
    await fill('bd-1-note', 'Short')
    await press('bd-1-save')
    expect([tasks(w)[0]!.title, tasks(w)[0]!.note]).toEqual(['Uno', 'Short'])
  })

  test(`every link in a task's title or description has a button named by its address, one each (${surface})`, async ($, on) => {
    const w = world(['Bea', { id: 'a', title: 'Broken -> https://x.slack.com/archives/C1/p1?thread_ts=1.2&cid=C1', link: 'https://example.com/1', note: 'See https://github.com/a/b/pull/12, https://example.com/1 and\nhttps://x.slack.com/archives/C1/p2.', who: 'Maya' }])
    const { keys, label, press, openOn, seen } = await open($, on, surface, w, true)
    await openOn()
    await press('bd-1-q')
    expect((await keys()).filter(k => k.startsWith('bd-1-open'))).toEqual(['bd-1-open', 'bd-1-open-2', 'bd-1-open-3', 'bd-1-open-4'])
    const said = await Promise.all(['', '-2', '-3', '-4'].map(n => label(`bd-1-open${n}`)))
    expect(said.map(s => s.split(',')[0])).toEqual(['Open example.com', 'Open in Slack', 'Open PR #12', 'Open in Slack (2)'])
    await press('bd-1-open-3')
    expect(seen.opened.at(-1)).toContain('https://github.com/a/b/pull/12')
    // The same ones where it is the person's, in Home.
    await press('bd-1-task')
    expect((await keys()).filter(k => k.startsWith('td-board_a-open'))).toEqual(['td-board_a-open', 'td-board_a-open-2', 'td-board_a-open-3', 'td-board_a-open-4'])
  })

  test(`one Claude closed is shown with why, and opens again (${surface})`, async ($, on) => {
    const w = world(['Bea', { id: 'a', title: 'One' }])
    w.rows[0] = { ...w.rows[0]!, state: 'closed', why: 'Not this quarter' }
    const { words, press, seen, openOn } = await open($, on, surface, w)
    await openOn()
    await press('board-closed')
    await press('bd-1-q')
    expect(await words()).toContain('Closed: Not this quarter')
    await press('bd-1-reopen')
    expect([seen.asks, tasks(w)[0]!.state]).toEqual([[{ number: 1, state: 'open' }], 'open'])
  })

  test(`one added by mistake is taken off only on a second press (${surface})`, async ($, on) => {
    const w = world(['Maya', { id: 'a', title: 'One' }], ['Maya', { id: 'b', title: 'Two' }])
    const { keys, press, seen, openOn } = await open($, on, surface, w)
    await openOn()
    await press('bd-2-q')
    await press('bd-2-remove')
    expect(tasks(w).length).toBe(2)
    await press('bd-2-remove-now')
    expect(tasks(w).length).toBe(1)
    expect(seen.asks).toEqual([{ number: 2, remove: true }])
    expect(await keys()).toContain('board-new')
  })

  test(`Remove is a cross at the end of an opened task's line, and still asks before it goes for everyone (${surface})`, async ($, on) => {
    const w = world(['Maya', { id: 'a', title: 'One' }], ['Bea', { id: 'b', title: 'Two' }], ['Maya', { id: 'c', title: 'Three' }])
    w.rows[2] = { ...w.rows[2]!, state: 'done' }
    const { keys, label, words, press, openOn } = await open($, on, surface, w)
    const its = async (n: number) => (await keys()).filter(k => k.startsWith(`bd-${n}-`))
    await openOn()
    // Not on one that is closed up: it is a press too many to hit by mistake.
    expect(await its(1)).toEqual(['bd-1-q'])
    await press('bd-1-q')
    // Beside the title, ahead of the buttons, with no word of its own.
    expect((await its(1)).slice(0, 2)).toEqual(['bd-1-q', 'bd-1-remove'])
    expect(await label('bd-1-remove')).toBe('Take “One” off its board')
    expect(` ${await words()} `).not.toContain(' Remove ')
    if (surface === 'terminal') expect(await words()).toContain('×')
    await press('bd-1-remove')
    expect(await words()).toContain('It goes for everyone, for good')
    expect(tasks(w).length).toBe(3)
    await press('bd-1-remove-now')
    expect(tasks(w).map(r => r.title)).toEqual(['Two', 'Three'])
    // Bea's has none, and one that is done has it in the same place.
    await press('bd-2-q')
    expect(await its(2)).not.toContain('bd-2-remove')
    await press('board-done')
    await press('bd-3-q')
    expect((await its(3)).slice(0, 2)).toEqual(['bd-3-q', 'bd-3-remove'])
  })

  test(`someone else claimed it first: the pane says who has it (${surface})`, async ($, on) => {
    const w = world(['Bea', { id: 'a', title: 'One' }])
    w.before = () => void (w.rows[0]!.version === 1 && put(w, 'Bea', { task: 'a', version: 1, state: 'assigned', assignee: 'Bea' }))
    const { press, seen, openOn } = await open($, on, surface, w)
    await openOn()
    await press('bd-1-q')
    await press('bd-1-give')
    await press('bd-1-for-me')
    expect(seen.toasts.join(' ')).toContain('Bea has #1')
    expect(tasks(w)[0]!.who).toBe('Bea')
  })

  test(`one a teammate has can still be taken over (${surface})`, async ($, on) => {
    const w = world(['Bea', { id: 'a', title: 'One', who: 'Bea' }])
    const { press, seen, openOn } = await open($, on, surface, w)
    await openOn()
    await press('bd-1-q')
    await press('bd-1-give')
    await press('bd-1-for-me')
    expect(seen.asks).toEqual([{ number: 1, for: 'me' }])
    expect(tasks(w)[0]!.who).toBe('Maya')
  })

  test(`one assigned to the person is first on its board and not in Home, and is worked on from there (${surface})`, async ($, on) => {
    const w = world(['Bea', { id: 'b', title: 'Not mine' }], ['Bea', { id: 'a', title: 'Fix the login', who: 'Maya' }], ['Bea', { id: 'c', title: 'Theirs', who: 'Bea' }])
    const { label, keys, words, press, openOn, seen } = await open($, on, surface, w)
    await press('tab-decisions')
    expect(await words()).not.toContain('Fix the login')
    expect(await words()).toContain('Nothing is waiting on you.')
    expect(await keys()).not.toContain('todo-new')
    await openOn()
    const t = await words()
    const at = ['Assigned to you', 'Fix the login', 'Not mine', 'Theirs'].map(x => t.indexOf(x))
    expect([at.every(x => x >= 0), at]).toEqual([true, [...at].sort((x, y) => x - y)])
    await press('bd-2-q')
    expect((await keys()).filter(k => k.startsWith('bd-2-') && k !== 'bd-2-q')).toEqual(['bd-2-work', 'bd-2-give', 'bd-2-done'])
    await press('bd-2-work')
    if (surface === 'desktop') expect([String(seen.started[0]!.prompt).includes('Fix the login'), await label('bd-2-work')]).toEqual([true, expect.stringMatching(/^Open session/)])
    else expect(seen.said[0]).toContain('Fix the login')
    expect(seen.asks).toEqual([])
  })

  test(`with todos in Home turned on, one assigned to the person is under Todos there, worked on like any todo and never changed (${surface})`, async ($, on) => {
    const w = made(world(['Bea', { id: 'a', title: 'Fix the login', link: 'https://example.com/1', who: 'Maya', board: 'bugs' }], ['Bea', { id: 'b', title: 'Not mine' }]), ['bugs', 'Bugs', 'Bea'])
    const { label, keys, words, press, seen } = await open($, on, surface, w, true)
    await press('tab-decisions')
    const t = await words()
    expect(t.indexOf('Todos')).toBeGreaterThan(-1)
    expect(t.indexOf('Fix the login')).toBeGreaterThan(t.indexOf('Todos'))
    expect(t).not.toContain('Not mine')
    expect(t).toContain('on Bugs')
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
      expect(await words()).toContain('Open session')
    } else {
      expect(seen.said.length).toBe(1)
      expect(seen.said[0]).toContain('Fix the login')
    }
    // Shown on the board it is on, both opened, in the list of them.
    await press(`${k}-board`)
    expect(await keys()).toContain('bd-1-give')
    expect(await words()).not.toContain('Not mine')
    const list = async () => (await keys()).filter(x => /^bo-|^bd-\d+-q$/.test(x))
    expect(await list()).toEqual(['bo-general', 'bo-bugs', 'bd-1-q'])
    await press('bo-bugs')
    expect(await list()).toEqual(['bo-general', 'bo-bugs'])
    expect(seen.asks).toEqual([])
  })

  test(`with nothing assigned to the person, Home is what it is with no boards (${surface})`, async ($, on) => {
    const w = world(['Bea', { id: 'a', title: 'Fix the login' }])
    const { keys, words, press } = await open($, on, surface, w)
    await press('tab-decisions')
    expect(await words()).not.toContain('on General')
    expect((await keys()).filter(k => /^td-|^board-/.test(k))).toEqual([])
  })
}

test('links are read out of words without the punctuation around them, https alone, each once', () => {
  expect(linksIn('(see https://a.example/x_(y)), https://a.example/x_(y). [b](https://b.example/z) http://c.example <https://d.example>')).toEqual(['https://a.example/x_(y)', 'https://b.example/z', 'https://d.example'])
  // One that reads as another site than it opens gets no button.
  expect(linksIn('https://github.com@evil.example/x https://')).toEqual([])
  expect(linksIn('https://medium.com/@maya/post')).toEqual(['https://medium.com/@maya/post'])
})

test('the pane takes a description as long as the server does, with its lines', () => {
  const note = `One\n\n${'x'.repeat(NOTE_MAX - 5)}`
  const board = { me: 'Maya', people: [], boards: [{ id: 'general', name: 'General' }], tasks: [{ id: 'a', num: 1, state: 'open', title: 'A\nB', note: `${note}yyy`, board: 'general' }] }
  const [r] = boardOf({ board } as unknown as Parameters<typeof boardOf>[0])!.tasks
  expect([r!.title, r!.note]).toEqual(['A B', note])
})

test('Claude reads the boards freely, and changes them only in a turn the person typed', () => {
  // Every change the server takes is one here, or it would go with nobody there.
  for (const k of CHANGES) expect([k, boardCheck({ [k]: 'x' }, undefined, true)]).toEqual([k, 'nobody'])
  expect(boardCheck({ on: 'Launch' }, undefined, true)).toBe('on')
  expect(boardWords({ on: 'Launch', move_to: 'Bugs', new_board: 'Docs', rename_board: 'Papers' })).toEqual(['Docs', 'Papers'])
  expect(boardCheck({}, undefined, true)).toBe('on')
  expect(boardCheck({ number: 1, claim: true }, undefined, true)).toBe('nobody')
  expect(boardCheck({ number: 1, claim: true }, 'agent-1', false)).toBe('nobody')
})
