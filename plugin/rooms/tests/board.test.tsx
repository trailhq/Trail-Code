import { boardCheck, boardWords } from '../hooks/board-asks'
import { expect, test } from 'claude-code/testing'

// The boards in the pane: their tab, one opened, and what is assigned to the
// person in their Decisions. What it says after a press is the real one's code
// (server/src/board.mjs), with no files, and the relay's part of it in put().
import { CHANGES, boardChange, boardView, type BoardAsk, type BoardPut, type BoardTask, type MadeBoard } from '../server/src/board.mjs'
import { TOOL_PATHS, toolSvg } from '../hooks/house-pictures'
import type { ToolIcon } from '../hooks/house-model'

type Kit = Parameters<Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>>
type Mounted = { findAll: (q: { type: string }) => Promise<{ key?: unknown; text?: unknown }[]>; press: (q: { key: string }) => Promise<unknown>; input: (q: { key: string; text: string }) => Promise<unknown>; drawn: () => Promise<unknown> }
type Drawn = { type?: string; key?: unknown; props?: { key?: unknown; source?: unknown; color?: unknown }; children?: unknown[] }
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
  const next = { ...(had ?? { board: 'general', id: p.task, num: w.rows.length + 1, by, at: 0 }), ...(p.board ? { board: p.board } : {}), ...p.words, version: p.version + 1, state: p.state, who: p.assignee ?? '', changedBy: by, changedAt: Date.now() } as BoardTask
  w.rows = had ? w.rows.map(r => (r === had ? next : r)) : [...w.rows, next]
}

// `todos`: Settings has todos in Home on.
async function open($: Kit[0], on: Kit[1], surface: 'desktop' | 'terminal', w: World, todos = false) {
  const seen = { toasts: [] as string[], asks: [] as object[], started: [] as Record<string, unknown>[], said: [] as string[] }
  const ran = (o: unknown) => ({ value: { exitCode: 0, stdout: JSON.stringify(o), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
  on('process.run', (_, e) => {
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
  // A second goes by before each press, but for the second click of a double one.
  let now = Date.now()
  any('clock.now', () => ({ value: now }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/work', surface, isInteractive: true })
  await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
  const ui = (await $.ui.mount({ ...PANE, surface })) as unknown as Mounted
  // Typed in a box, and Enter.
  const type = async (key: string, text: string) => void (await ui.input({ key, text }))
  const plain = (k: unknown) => String(k).replace(/~\d+$/, '')
  const keys = async () => (await ui.findAll({ type: 'Button' })).map(b => plain(b.key))
  const words = async () => (await ui.findAll({ type: 'Text' })).map(t => String(t.text ?? '')).join(' ')
  const press = async (key: string, after = 1000) => {
    now += after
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
  // The words of a colour, in the order they are drawn.
  const inColour = async (colour: string) => under(await ui.drawn()).filter(n => n.type === 'Text' && n.props?.color === colour).map(n => (n.children ?? []).join(''))
  // To one board, from the list of them.
  const openOn = async (board = 'general') => {
    await press('tab-board')
    await press(`bo-${board}`)
  }
  return { ui, seen, label, keys, words, press, type, openOn, pictures, inColour }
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
    // It is seen to go, so nothing says so. Back in the list, and nothing on
    // it is lost.
    expect(seen.toasts).toEqual(['It has its new name.'])
    expect(await words()).not.toContain('Launch week')
    expect((await keys()).filter(k => k.startsWith('bo-'))).toEqual(['bo-general'])
    await press('bo-general')
    expect(await words()).toContain('Pick a date')
    expect((await keys()).filter(k => k === 'board-rename' || k === 'board-drop')).toEqual([])
  })

  test(`Remove on a board is asked again in its own place, in red, and Cancel puts it back (${surface})`, async ($, on) => {
    const w = made(world(), ['launch', 'Launch', 'Maya'])
    const { keys, words, press, openOn, inColour, seen } = await open($, on, surface, w)
    await openOn('launch')
    const its = async () => (await keys()).filter(k => k.startsWith('board-') && k !== 'board-make')
    expect(await its()).toEqual(['board-rename', 'board-drop', 'board-new'])
    expect(await inColour('error')).toEqual([])
    await press('board-drop')
    expect(await its()).toEqual(['board-rename', 'board-drop-now', 'board-drop-cancel', 'board-new'])
    expect(await inColour('error')).toEqual(['Remove it'])
    expect(await words()).toContain('Launch will be removed for everyone.')
    await press('board-drop-cancel')
    expect(await its()).toEqual(['board-rename', 'board-drop', 'board-new'])
    expect(await words()).not.toContain('will be removed')
    expect([seen.asks, w.boards.length]).toEqual([[], 1])
  })

  test(`a double click on Remove asks, and removes nothing (${surface})`, async ($, on) => {
    const w = made(world(['Maya', { id: 'a', title: 'One' }]), ['launch', 'Launch', 'Maya'])
    const { press, openOn, seen } = await open($, on, surface, w)
    await openOn('launch')
    await press('board-drop')
    await press('board-drop-now', 200)
    expect([seen.asks, w.boards.length]).toEqual([[], 1])
    await press('board-drop-now')
    expect([seen.asks, w.boards.length]).toEqual([[{ on: 'launch', remove_board: true }], 0])
    await press('bo-general')
    await press('bd-1-q')
    await press('bd-1-remove')
    await press('bd-1-remove-now', 200)
    expect(tasks(w).length).toBe(1)
    await press('bd-1-remove-now')
    expect(tasks(w).length).toBe(0)
  })

  test(`a board that couldn't be removed stays in the list, and the person is told why (${surface})`, async ($, on) => {
    const w = made(world(), ['launch', 'Launch', 'Maya'])
    const { keys, press, openOn, seen } = await open($, on, surface, w)
    await openOn('launch')
    await press('board-drop')
    // Someone else's by the time it is pressed.
    w.before = () => void (w.boards = w.boards.map(b => ({ ...b, by: 'Bea' })))
    await press('board-drop-now')
    expect(seen.toasts.at(-1)).toMatch(/^Nothing changed: /)
    expect(await keys()).toContain('bo-launch')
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
    const w = made(world(['Bea', { id: 'a', title: 'One', link }], ['Bea', { id: 'b', title: 'Two', link, who: 'Maya' }], ['Bea', { id: 'c', title: 'Three', link, who: 'Bea' }], ['Bea', { id: 'd', title: 'Four', link }]), ['launch', 'Launch', 'Bea'])
    w.rows[3] = { ...w.rows[3]!, state: 'done' }
    const { press, openOn, pictures } = await open($, on, surface, w, true)
    await openOn()
    await press('board-done')
    const its = { give: 'assign', move: 'move', done: 'done', open: 'open' }
    for (const [n, has] of [[1, its], [2, { work: 'work', task: 'home', ...its }], [3, its], [4, { reopen: 'reply', open: 'open' }]] as const) {
      await press(`bd-${n}-q`)
      const { q: _, ...buttons } = await pictures(`bd-${n}-`)
      expect([n, buttons]).toEqual([n, surface === 'desktop' ? has : Object.fromEntries(Object.keys(has).map(k => [k, 'none']))])
    }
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
    const { keys, label, words, press, openOn, inColour } = await open($, on, surface, w)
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
    // Asked where the cross was, in red at the line's end.
    expect((await its(1)).slice(0, 3)).toEqual(['bd-1-q', 'bd-1-remove-cancel', 'bd-1-remove-now'])
    expect(await inColour('error')).toEqual(['Remove it'])
    expect(await words()).toContain('It goes for everyone, for good')
    await press('bd-1-remove-cancel')
    expect((await its(1)).slice(0, 2)).toEqual(['bd-1-q', 'bd-1-remove'])
    await press('bd-1-remove')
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

test('Claude reads the boards freely, and changes them only in a turn the person typed', () => {
  // Every change the server takes is one here, or it would go with nobody there.
  for (const k of CHANGES) expect([k, boardCheck({ [k]: 'x' }, undefined, true)]).toEqual([k, 'nobody'])
  expect(boardCheck({ on: 'Launch' }, undefined, true)).toBe('on')
  expect(boardWords({ on: 'Launch', move_to: 'Bugs', new_board: 'Docs', rename_board: 'Papers' })).toEqual(['Docs', 'Papers'])
  expect(boardCheck({}, undefined, true)).toBe('on')
  expect(boardCheck({ number: 1, claim: true }, undefined, true)).toBe('nobody')
  expect(boardCheck({ number: 1, claim: true }, 'agent-1', false)).toBe('nobody')
})
