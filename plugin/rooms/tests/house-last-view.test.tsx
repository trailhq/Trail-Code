import { expect, mock, test } from 'claude-code/testing'
import { lastViewOf, readLastView } from '../hooks/house-last-view'

// Opening another session leaves its pane on the view the person was just
// using. The kit runs one session at a time, so another session's is what its
// presses kept in the plugin's store, which every session shares: here the
// pane writes it by real presses, moves on, and has it put back as another
// session would have left it.

type Kit = Parameters<Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>>
type Mounted = { findAll: (q: { type: string }) => Promise<{ key?: unknown; text?: unknown }[]>; press: (q: { key: string }) => Promise<unknown> }
type Surface = 'desktop' | 'vscode' | 'terminal'
declare function setTimeout(callback: (value?: unknown) => void, ms: number): unknown

const PANE = { plugin: 'trail', component: 'Pane', requestId: 'house-next', props: { title: 'Trail', isFocused: false, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} } } as const
const HERE = 'https://relay.example#work'
const task = (num: number, id: string, title: string, board: string) => ({ board, num, id, title, state: 'open', who: '', by: 'Bea', mayEdit: true })
const BOARD = { me: 'Maya', people: ['Maya', 'Bea'], boards: [{ id: 'general', name: 'General', done: 0, closed: 0 }, { id: 'launch', name: 'Launch', done: 0, closed: 0 }], tasks: [task(1, 'a', 'Pick a date', 'launch')] }
const rooms = (here: string) => ['main', 'design'].map(name => ({ name, joined: true, here: name === here }))
const ROOM = { inRoom: true, name: 'Maya', roomName: 'work', houseKey: HERE, connected: true, room: 'main', rooms: rooms('main'), elsewhere: [], members: [{ name: 'Maya', me: true, state: 'active' }, { name: 'Bea', state: 'idle' }], people: [], needsYou: [], needsYouCount: 0, fresh: [], freshSeqs: [], freshCount: 0, moves: { yours: [], waiting: [], closed: [], github: 'on' }, board: BOARD }
const SAID = [{ seq: 7, from: 'Bea', kind: 'tell', to: [], body: 'The relay is up again', ago: '2m ago', reactions: [] }]
// What another session's pane kept, on the board Launch.
const LAUNCH = { house: HERE, room: 'main', nav: [{ kind: 'room' }, { kind: 'board' }, { kind: 'board', id: 'launch' }], roomOpen: false, task: null }
const at = (over: object) => ({ ...LAUNCH, ...over })
const HOME = at({ nav: [{ kind: 'room' }] })
const MESSAGE = [{ kind: 'room' }, { kind: 'message', seq: 7 }]

// `status`: what the room says, changed by a test as the session goes on.
// `timed`: the test's mock.clock answers the clock.
async function session($: Kit[0], on: Kit[1], surface: Surface, kept: Record<string, unknown> = {}, over: object = {}, timed = false) {
  const any = on as any
  const now = { status: { ...ROOM, ...over } as Record<string, unknown> }
  const writes: unknown[] = []
  const looked: string[] = []
  const ran = (o: unknown) => ({ value: { exitCode: 0, stdout: JSON.stringify(o), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
  on('process.run', (_, e) => {
    const house = e.argv.find(a => a.startsWith('--house='))?.slice('--house='.length)
    if (e.argv.includes('history')) return ran({ messages: SAID })
    if (e.argv.includes('status')) {
      if (house) looked.push(house)
      return ran(house ? { ...now.status, roomName: house, houseKey: 'https://relay.example#crash', lookingAt: house } : now.status)
    }
    return ran({ ok: true })
  })
  any('mcp.call', () => ({ value: { content: [{ type: 'text', text: 'ok' }], isError: false } }))
  any('tool.list', () => ({ value: [{ name: 'mcp__plugin_trail_rooms__board' }] }))
  any('session.id', () => ({ value: 'here' }))
  any('env.get', () => ({ value: undefined }))
  any('fs.exists', () => ({ value: false }))
  on('session.cwd', () => ({ value: '/work' }))
  on('session.root', () => ({ value: '/work' }))
  on('session.surfaces', () => ({ value: [surface] }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.close', () => ({ value: undefined }))
  on('ui.panes', () => ({ value: [] }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  any('store.get', (_: unknown, e: { key: string }) => ({ value: kept[e.key] }))
  any('store.set', (_: unknown, e: { key: string; value: unknown }) => {
    if (e.key === 'houseLastView') writes.push(e.value)
    kept[e.key] = e.value
    return { value: undefined }
  })
  any('store.delete', (_: unknown, e: { key: string }) => (delete kept[e.key], { value: undefined }))
  if (!timed) {
    on('clock.every', () => ({ value: undefined }))
    on('clock.sleep', () => ({ value: undefined }))
    any('clock.now', () => ({ value: Date.now() }))
  }
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  any('session.attach', (_: unknown, e: { clientId: string }) => ({ clientId: e.clientId }))
  any('session.detach', (_: unknown, e: { clientId: string }) => ({ clientId: e.clientId }))
  await $.session.start({ cwd: '/work', surface: surface === 'terminal' ? surface : null, isInteractive: surface === 'terminal' })
  if (surface === 'terminal') await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
  const ui = (await $.ui.mount({ ...PANE, surface })) as unknown as Mounted
  const all = async (type: string) => ui.findAll({ type })
  const keys = async () => (await all('Button')).map(b => String(b.key).replace(/~\d+$/, ''))
  // Which screen it is on.
  const screen = async () => {
    const k = await keys()
    // Launch's one task shows only while that board is open.
    if (k.includes('bd-1-q')) return 'launch'
    if (k.includes('bo-launch')) return 'boards'
    if (k.includes('tab-board')) return 'tab'
    const said = [...(await all('Text')), ...(await all('Markdown'))].map(t => String(t.text ?? '')).join(' ')
    return said.includes('The relay is up again') ? 'message' : 'other'
  }
  const settle = () => new Promise(r => setTimeout(r, 40))
  // What a press or a switch started goes on after it: waited for, so a slow
  // machine only takes longer.
  const until = async (read: () => unknown, wanted: unknown) => {
    for (let i = 0; i < 25 && JSON.stringify(await read()) !== JSON.stringify(wanted); i++) await settle()
    expect(await read()).toEqual(wanted)
  }
  const shows = (name: string) => until(screen, name)
  const keeps = (last: unknown) => until(() => kept.houseLastView, last)
  const press = (key: string) => ui.press({ key })
  const comes = async (clientId = 'window') => {
    await $.session.attach({ surface, clientId })
    await settle()
  }
  const goes = (clientId = 'window') => $.session.detach({ surface, clientId, reason: 'detach' })
  // The person was in another session meanwhile, whose pane kept `last`.
  const elsewhere = async (last: unknown) => {
    await goes()
    kept.houseLastView = last
    await comes()
  }
  return { all, kept, now, writes, looked, keys, press, comes, goes, elsewhere, shows, keeps, until, settle }
}

test('/house opens on Home, wherever another session was', async ($, on) => {
  const s = await session($, on, 'terminal', { houseLastView: LAUNCH })
  await s.shows('tab')
})

for (const surface of ['desktop', 'vscode'] as const) {
  test(`a session opened again shows the view just used in another, not the one it was left on (${surface})`, async ($, on) => {
    const s = await session($, on, surface)
    await s.comes()
    await s.press('tab-board')
    await s.press('bo-launch')
    await s.keeps(LAUNCH)
    const theirs = s.kept.houseLastView
    // This session's own pane is left on Home.
    await s.press('tab-decisions')
    await s.keeps(HOME)
    await s.elsewhere(theirs)
    await s.shows('launch')
  })

  test(`a new session's pane opens on the view just used in another (${surface})`, async ($, on) => {
    const s = await session($, on, surface, { houseLastView: LAUNCH })
    await s.shows('launch')
  })
}

test('a message opened in another session is open here too, in the same room', async ($, on) => {
  const s = await session($, on, 'desktop')
  await s.elsewhere(at({ nav: MESSAGE }))
  await s.shows('message')
})

test('a message of another room of the team room is not opened here', async ($, on) => {
  const s = await session($, on, 'desktop')
  await s.elsewhere(at({ nav: MESSAGE, room: 'design' }))
  await s.settle()
  await s.shows('tab')
})

test('the folder moved to another room from the other session: the pane reads that before it opens a message', async ($, on) => {
  const s = await session($, on, 'desktop')
  s.now.status = { ...s.now.status, room: 'design', rooms: rooms('design') }
  await s.elsewhere(at({ nav: MESSAGE, room: 'design' }))
  await s.shows('message')
})

test('from another team room only the tab is taken, and this session’s own room stays, even if the two have one name', async ($, on) => {
  const s = await session($, on, 'desktop')
  await s.elsewhere(at({ house: 'https://relay.example#theirs' }))
  await s.shows('boards')
  await s.elsewhere(at({ house: 'https://relay.example#theirs', nav: MESSAGE }))
  await s.shows('tab')
  expect(s.looked).toEqual([])
})

test('a script too old to say which team room it is in gets the tab only', async ($, on) => {
  const s = await session($, on, 'desktop', {}, { houseKey: undefined })
  await s.elsewhere(at({ house: null }))
  await s.shows('boards')
})

test('a pane left on another team room goes back to its own when the last one used is not that one', async ($, on) => {
  const s = await session($, on, 'desktop', {}, { sessions: { shared: [{ house: 'crash', topic: 'the crash', left: '20h', open: 0, link: null }], visiting: [] } })
  await s.comes()
  await s.press('to-sessions')
  await s.press('share-open-crash')
  await s.until(() => s.looked.length > 0, true)
  await s.elsewhere(LAUNCH)
  await s.shows('launch')
  const looked = s.looked.length
  await s.press('tab-board')
  await s.settle()
  expect(s.looked.length).toBe(looked)
})

test('a team room with no boards stays where it is when Boards was in use elsewhere', async ($, on) => {
  const s = await session($, on, 'desktop', {}, { board: undefined })
  await s.comes()
  await s.press('tab-rooms')
  const was = await s.keys()
  await s.elsewhere(LAUNCH)
  await s.settle()
  expect(await s.keys()).toEqual(was)
})

test('a box left open for words keeps its session where it is', async ($, on) => {
  const s = await session($, on, 'desktop')
  await s.comes()
  await s.press('tab-board')
  await s.press('board-make')
  await s.elsewhere(HOME)
  await s.settle()
  expect((await s.all('Input')).map(i => String(i.key))).toContain('board-name')
})

test('a pane on screen stays put when the app attaches again, or a second window shows it', async ($, on) => {
  const s = await session($, on, 'desktop')
  await s.comes()
  await s.press('tab-board')
  await s.keeps(at({ nav: [{ kind: 'room' }, { kind: 'board' }] }))
  // Another session, on screen beside it, is used after it.
  s.kept.houseLastView = HOME
  await s.comes()
  await s.comes('second')
  await s.goes('second')
  await s.settle()
  await s.shows('boards')
})

test('beside another in use, a pane keeps its view again only once it is pressed', async ($, on) => {
  const clock = mock.clock(on)
  const s = await session($, on, 'desktop', {}, {}, true)
  await s.comes()
  await s.press('tab-board')
  await s.keeps(at({ nav: [{ kind: 'room' }, { kind: 'board' }] }))
  s.kept.houseLastView = HOME
  // The other one moves the folder to another room, which this one reads.
  s.now.status = { ...s.now.status, room: 'design', rooms: rooms('design') }
  await clock.advance(5_000)
  await s.settle()
  expect(s.kept.houseLastView).toEqual(HOME)
  await s.press('bo-launch')
  await s.keeps({ ...LAUNCH, room: 'design' })
})

test('a pane nobody has pressed since it came on screen keeps nothing', async ($, on) => {
  const s = await session($, on, 'desktop')
  await s.elsewhere(LAUNCH)
  await s.shows('launch')
  expect(s.writes).toEqual([])
})

test('what another version kept, or nothing sensible, is no view', () => {
  for (const odd of [undefined, null, 'boards', {}, { nav: [] }, { nav: [{ kind: 'board' }] }, { nav: [{ kind: 'room' }, null] }]) expect(readLastView(odd)).toBe(null)
  expect(readLastView(LAUNCH)).toEqual(LAUNCH)
})

test('an invite, a room being made and the list of team rooms are left out of what is kept', () => {
  const v = { kind: 'outside' } as const
  for (const kind of ['invite', 'newroom', 'houses'] as const) expect(lastViewOf(v, { nav: [{ kind: 'room' }, { kind: 'settings' }, { kind }], roomOpen: false, task: null }).nav).toEqual([{ kind: 'room' }, { kind: 'settings' }])
})
