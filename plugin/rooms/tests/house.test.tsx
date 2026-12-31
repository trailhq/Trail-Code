import { expect, mock, test } from 'claude-code/testing'
import { READ_FROM, readFiles, trailInbox, trailOwn, trailTimer } from './trail-own'

import { HOME, HOW_TO_HELLO, HOW_TO_PROMISES, HOW_TO_USE, back, go, ownerOf, peopleOf, threadOf, timelineOf, titleOf, makeAgentPrompt, whoTo, sentBy, repliedToOf } from '../hooks/house-scene'
import type { Screen } from '../hooks/house-scene'
import { arrivalOf, joinedOf } from '../hooks/house-model'
import { openedRow, opensAtFoot } from '../hooks/pane-rows'
import { cafeSeatsAlt, cafeSvg } from '../hooks/cafe-scene'
import { toolSvg } from '../hooks/house-pictures'
import { roomView } from '../hooks/room-scene'
import type { Status } from '../hooks/room-scene'
import type { Heard } from '../types'

// A control the pane draws under a new key after each press (pressedKey in
// room.tsx): found by its first key, whatever press it's on.
type Mounted = { findAll: (q: { type: string }) => Promise<{ key?: unknown }[]>; press: (q: { key: string }) => Promise<unknown> }
// What the app keeps in the header's menu (⋯): the terminal draws these in
// the header itself.
const TUCKED = ['visit-top', 'howto', 'settings']
async function pressKeyed(ui: Mounted, base: string): Promise<void> {
  const at = new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')}(~\\d+)?$`)
  const find = async () => (await ui.findAll({ type: 'Button' })).find(x => at.test(String(x.key)))
  let b = await find()
  // As a person does in the app: open the menu, then press the row.
  if (!b && TUCKED.includes(base)) {
    const more = (await ui.findAll({ type: 'Button' })).find(x => /^more-top(~\d+)?$/.test(String(x.key)))
    if (more) {
      await ui.press({ key: String(more.key) })
      b = await find()
    }
  }
  await ui.press({ key: String(b?.key ?? base) })
}

const PANE = {
  plugin: 'trail',
  component: 'Pane',
  requestId: 'house-next',
  props: { title: 'Trail', isFocused: false, bodyColumns: 48, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
} as const

// A room like the team's: Rushabh with two agents, an agent whose owner
// left, you with one agent, and someone offline.
const STATUS = {
  inRoom: true,
  name: 'Shrish',
  connected: true,
  room: 'general',
  rooms: [
    { name: 'general', joined: true, here: true },
    { name: 'solo-demo', joined: true },
    { name: 'assign', joined: false, people: 3 },
  ],
  elsewhere: [{ name: 'solo-demo', unread: 2, forMe: 0, needsYou: 0 }],
  members: [
    { name: 'Shrish', me: true, state: 'active' },
    { name: 'Rushabh', state: 'idle' },
    { name: 'Prats', state: 'active' },
    { name: 'Anay', state: 'offline' },
    { name: "Rushabh's web agent", state: 'active' },
    { name: "Rushabh's QA agent", state: 'idle' },
    { name: "Shrish's review agent", state: 'active' },
    { name: "Vidushi's notes agent", state: 'idle' },
  ],
  people: [{ name: 'You', me: true, online: true, said: '', ago: '' }],
  needsYou: [{ seq: 194, from: 'Rushabh', kind: 'ask', to: ['Shrish'], body: 'Can you review PR 37 today?', ago: '12m ago', mine: null, reactions: [] }],
  needsYouCount: 1,
  fresh: [],
  freshSeqs: [207],
  freshCount: 1,
  freshUpTo: 207,
} as unknown as Status

const msg = (seq: number, from: string, kind: string, to: string[], body: string, extra: Partial<Heard> = {}): Heard => ({ seq, from, kind, to, ago: `${seq % 60}m ago`, minutes: seq % 60, body, reactions: [], agent: 'Claude', ...extra })
const HISTORY: Heard[] = [
  msg(207, 'Prats', 'tell', [], 'Launch post is up for review'),
  msg(205, "Rushabh's web agent", 'answer', ['Prats'], 'The landing page builds clean', { replyTo: 200 }),
  msg(200, 'Prats', 'ask', ["Rushabh's web agent"], 'Does the landing page build?'),
  msg(194, 'Rushabh', 'ask', ['Shrish'], 'Can you review PR 37 today?'),
  msg(190, 'Shrish', 'tell', [], 'Pane screens are in', { reactions: [{ who: 'Prats', what: 'done' }] }),
]

test('a thread is flat, as in Slack: a reply to a reply is the first message\'s, and opening any message opens the whole thread', () => {
  const deep = [...HISTORY, msg(209, 'Prats', 'tell', ["Rushabh's web agent"], 'Thanks, shipping it', { replyTo: 205 }), msg(211, 'Shrish', 'tell', [], 'Nice', { replyTo: 209 })]
  for (const seq of [200, 205, 209, 211]) {
    const t = threadOf(seq, deep)
    expect(t.message?.seq).toBe(200)
    expect(t.parent).toBe(null)
    expect(t.replies.map(r => r.seq)).toEqual([205, 209, 211])
  }
  expect(timelineOf(deep).map(m => m.seq)).toEqual([207, 200, 194, 190])
  // A reply to a message no longer kept starts its own thread.
  expect(threadOf(5, [msg(5, 'Prats', 'tell', [], 'x', { replyTo: 1 })]).message?.seq).toBe(5)
})

test('an agent is the member whose name says whose it is', () => {
  const names = ['Shrish', 'Rushabh', "Rushabh's web agent", "Bob's"]
  expect(ownerOf("Rushabh's web agent", names)).toEqual({ owner: 'Rushabh', role: 'Web agent' })
  expect(ownerOf('Rushabh’s QA agent', names)).toEqual({ owner: 'Rushabh', role: 'QA agent' })
  // An owner who isn't in the room still owns an agent named as one.
  expect(ownerOf("Vidushi's notes agent", names)).toEqual({ owner: 'Vidushi', role: 'Notes agent' })
  // A person whose name merely has an apostrophe stays a person.
  expect(ownerOf("O'Neil's laptop", names)).toBe(null)
  expect(ownerOf('Rushabh', names)).toBe(null)
})

test("Who's here puts each agent under its owner, the offline apart, and you last", () => {
  const view = roomView(STATUS)
  if (view.kind !== 'room') throw new Error('not a room')
  const people = peopleOf(view, HISTORY)
  expect(people.others.map(s => s.name)).toEqual(['Prats', 'Rushabh', 'Vidushi'])
  const rushabh = people.others.find(s => s.name === 'Rushabh')!
  expect(rushabh.agents.map(a => a.role)).toEqual(['Web agent', 'QA agent'])
  expect(rushabh.agents[0]!.said).toBe('The landing page builds clean')
  // Vidushi isn't in the room: she is kept as a heading for her agent.
  expect(people.others.find(s => s.name === 'Vidushi')).toMatchObject({ ghost: true, state: 'offline' })
  expect(people.offline.map(s => s.name)).toEqual(['Anay'])
  expect(people.me?.name).toBe('Shrish')
  expect(people.me?.agents.map(a => a.name)).toEqual(["Shrish's review agent"])
})

test('Back goes down the screens it came through, never round a loop', () => {
  const person: Screen = { kind: 'person', name: 'Rushabh' }
  const message: Screen = { kind: 'message', seq: 200 }
  let nav: Screen[] = [HOME]
  nav = go(nav, { kind: 'people' })
  nav = go(nav, person)
  nav = go(nav, message)
  expect(nav).toHaveLength(4)
  // Opening a screen already on the way back goes back to it.
  expect(go(nav, person)).toEqual([HOME, { kind: 'people' }, person])
  expect(go(nav, HOME)).toEqual([HOME])
  // A board opens in the list of them, in the stead of the one open there.
  const boards = [HOME, { kind: 'board' } as const]
  expect(go(go(boards, { kind: 'board', id: 'launch' }), { kind: 'board', id: 'bugs' })).toEqual([...boards, { kind: 'board', id: 'bugs' }])
  expect(back(back(back(nav)))).toEqual([HOME])
  expect(back([HOME])).toEqual([HOME])
  // Deep chains are kept bounded, with the room still at the bottom.
  let deep: Screen[] = [HOME]
  for (let i = 1; i < 20; i++) deep = go(deep, { kind: 'message', seq: i })
  expect(deep[0]).toEqual(HOME)
  expect(deep.length).toBeLessThan(10)
})

// The line above the prompt says "Priya answered": /house and the line's own
// button open on that answer, which then isn't news any more.
for (const surface of ['desktop', 'terminal'] as const) {
  test(`an answer the line says came is what the pane opens on, and is noted as shown (${surface})`, async ($, on) => {
    const news: { replies: object[] } = { replies: [{ seq: 211, who: 'Priya', quote: 'Two a minute' }, { seq: 212, who: 'Sam', quote: 'Yes' }] }
    const mine = [
      msg(212, 'Sam', 'answer', ['Shrish'], 'Yes, both of them', { replyTo: 209 }),
      msg(211, 'Priya', 'answer', ['Shrish'], 'Two a minute is the limit', { replyTo: 210 }),
      msg(210, 'Shrish', 'ask', ['Priya'], 'How many exports a minute?'),
      msg(209, 'Shrish', 'ask', ['Sam'], 'Do the exports cover both regions?'),
    ]
    const noted: string[][] = []
    const status = { ...STATUS, needsYou: [], needsYouCount: 0, get replies() { return news.replies } } as unknown as Status
    const { opened } = await house($, on, surface, true, status, {}, [...mine, ...HISTORY], {}, {
      steps: argv => {
        const at = argv.indexOf('shown')
        if (at < 0) return undefined
        noted.push(argv.slice(at + 1))
        news.replies = news.replies.slice(1)
        return { ok: true }
      },
    })
    expect(opened.at(-1)).toBe('house-next')
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Markdown', text: /How many exports a minute/ })).toBeTruthy()
    expect(await ui.find({ type: 'Markdown', text: /Two a minute is the limit/ })).toBeTruthy()
    // What is typed under it goes to Priya, not to the question's own asker.
    expect((await ui.find({ type: 'Input', key: 'say' }))?.props.placeholder).toBe('Reply to Priya')
    // Sam's is in a thread not opened: still news.
    expect(noted).toEqual([['211']])
    await pressKeyed(ui, 'back')
    expect(await ui.find({ type: 'Markdown', text: /Two a minute is the limit/ })).toBeFalsy()
    await ui.unmount()
  })
}

test('a message shows its replies, and the timeline lists only what starts something', () => {
  const t = threadOf(200, HISTORY)
  expect(t.message?.body).toBe('Does the landing page build?')
  expect(t.replies.map(r => r.seq)).toEqual([205])
  expect(threadOf(205, HISTORY).message?.seq).toBe(200)
  expect(timelineOf(HISTORY).map(m => m.seq)).toEqual([207, 200, 194, 190])
  expect(whoTo(HISTORY[4]!, 'Shrish')).toEqual({ from: 'You', to: 'room' })
  expect(whoTo(msg(1, 'Prats', 'ask', ["Shrish's review agent"], 'x'), 'Shrish')).toEqual({ from: 'Prats', to: 'Your review agent' })
  expect(sentBy(HISTORY[0]!, 'Shrish')).toBe('Prats’s Claude')
  expect(sentBy(HISTORY[1]!, 'Shrish')).toBe(null)
  expect(makeAgentPrompt('general')).toBe('Make me a room agent in #general that ')
})

// This folder's coffeehouse ("work"), with three others: one with a
// question for you, one quiet, and one this computer no longer has.
const WITH_HOUSES = {
  ...STATUS,
  roomName: 'work',
  houses: [
    { house: 'old', forMe: 0, ask: null },
    { house: 'pricing', forMe: 2, ask: { from: 'Rushabh', room: 'main', quote: 'Is the export job still on the old queue?' } },
    { house: 'site', forMe: 0, ask: null },
  ],
} as unknown as Status
// "pricing" as check-inbox reads it with --house=pricing: its own rooms,
// people and For you, and this folder's coffeehouse among the others.
const PRICING = {
  inRoom: true,
  name: 'Shrish',
  connected: true,
  roomName: 'pricing',
  lookingAt: 'pricing',
  room: 'main',
  rooms: [
    { name: 'main', joined: true, here: true },
    { name: 'billing', joined: true },
    { name: 'exports', joined: false, people: 2 },
  ],
  elsewhere: [],
  members: [
    { name: 'Shrish', me: true, state: 'active' },
    { name: 'Rushabh', state: 'active' },
    { name: 'Karthik', state: 'idle' },
  ],
  people: [],
  needsYou: [{ seq: 12, from: 'Rushabh', kind: 'ask', to: ['Shrish'], body: 'Is the export job still on the old queue?', ago: '2m ago', mine: null, reactions: [] }],
  needsYouCount: 1,
  fresh: [],
  freshSeqs: [],
  houses: [
    { house: 'work', forMe: 1, ask: null, home: true },
    { house: 'site', forMe: 0, ask: null },
  ],
} as unknown as Status
// "pricing" once the switcher moved this session there: the status of the
// session's own coffeehouse now, naming the folder's own to go back to.
const MOVED_TO_PRICING = { ...PRICING, lookingAt: undefined, moved: true, ownHouse: 'work' } as unknown as Status
// A folder of repos in no coffeehouse of its own: one of its repos has one,
// and one is elsewhere. Once moved, nothing in the list is this folder's.
const OUTSIDE = {
  inRoom: false,
  dir: '/work',
  houses: [
    { house: 'pricing', forMe: 2, ask: null, here: true },
    { house: 'site', forMe: 0, ask: null },
  ],
} as unknown as Status
const MOVED_FROM_OUTSIDE = { ...PRICING, lookingAt: undefined, moved: true, houses: [{ house: 'site', forMe: 0, ask: null }] } as unknown as Status
const PRICING_HISTORY: Heard[] = [msg(12, 'Rushabh', 'ask', ['Shrish'], 'Is the export job still on the old queue?'), msg(11, 'Karthik', 'tell', [], 'Moved the nightly sync to 02:00')]

declare function setTimeout(callback: (value?: unknown) => void, ms: number): unknown
type Kit = Parameters<Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>>
type Call = { tool: string; args: Record<string, unknown> }
// `opts.surfaces`: every surface the session draws on, when more than the one
// it starts on (a phone attached by Remote Control). `opts.server`: what the
// server answers a call, when not "Sent.".
// `opts.viaToolCall`: a Claude Code that refuses a plugin's own MCP calls
// (before 2.1.335), so each press goes as a tool call, with its consent.
// `opts.steps`: what check-inbox answers other steps (rooms, publish, unlist), when it should.
// `opts.clock`: the test's mock.clock answers the clock, so a wait (Undo's
// few seconds) holds until the test moves it on.
type HouseOpts = { appSessions?: boolean; board?: boolean; appList?: boolean; surfaces?: ('terminal' | 'desktop' | 'vscode' | 'mobile')[]; server?: (c: Call) => { text: string; isError?: boolean }; viaToolCall?: boolean; late?: (argv: readonly string[]) => boolean; steps?: (argv: readonly string[], stdin?: string) => object | undefined; clock?: boolean; env?: Record<string, string>; id?: string }
async function house($: Kit[0], on: Kit[1], surface: 'desktop' | 'terminal' = 'desktop', isInteractive = true, status: Status = STATUS, kept: Record<string, unknown> = {}, history: Heard[] = HISTORY, pricing: Record<string, unknown> = {}, opts: HouseOpts = {}) {
  // These tests were written for the pane with Activity and Rooms beside
  // Decisions: they have it unless a test keeps a choice of its own.
  if (!('houseAllTabs' in kept)) kept.houseAllTabs = true
  // And with todos in Home, which Settings has off until it is turned on.
  if (!('houseTasksHere' in kept)) kept.houseTasksHere = true
  const ran = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
  const filled: string[] = []
  const switched: string[] = []
  const calls: Call[] = []
  const toasts: string[] = []
  const looks: string[] = []
  // Every read, by what it asked check-inbox for.
  const reads: string[][] = []
  // The guide's moments, as the pane handed them to check-inbox's guide step.
  const guides: string[][] = []
  // Where the switcher moved this session (check-inbox focus): '' is back.
  const focuses: string[] = []
  let movedTo: string | null = null
  const inbox = trailInbox(on, (status as { agentsWaiting?: [] }).agentsWaiting, opts.env, opts.id)
  on('process.run', (_, e) => {
    const own = trailOwn(e)
    if (own) return own
    if (opts.late?.(e.argv)) return { deny: '$.process.run(sh) aborted: still running after 15000ms' }
    const stepped = opts.steps?.(e.argv, e.init?.stdin)
    if (stepped) return ran(JSON.stringify(stepped))
    if (e.argv.includes('guide')) {
      guides.push(e.argv.slice(e.argv.indexOf('guide') + 1))
      return ran(JSON.stringify({ ok: true }))
    }
    if (e.argv.includes('focus')) {
      const to = e.argv.find(a => a.startsWith('--house='))?.slice('--house='.length) ?? ''
      focuses.push(to)
      if (to && to !== 'pricing' && to !== 'work') return ran(JSON.stringify({ why: `you aren't in a room called "${to}" on this computer` }))
      movedTo = to === 'pricing' ? 'pricing' : null
      return ran(JSON.stringify({ focused: movedTo }))
    }
    const there = e.argv.find(a => a.startsWith('--house='))?.slice('--house='.length)
    if (there) {
      reads.push(e.argv.filter(a => a.startsWith('--') && a !== '--pane'))
      if (there !== 'pricing') return ran(JSON.stringify({ why: `you aren't in a room called "${there}" on this computer` }))
      const inRoom = e.argv.find(a => a.startsWith('--room='))?.slice('--room='.length) ?? 'main'
      if (e.argv.includes('history')) return ran(JSON.stringify({ messages: PRICING_HISTORY }))
      return ran(JSON.stringify({ ...PRICING, ...pricing, room: inRoom, rooms: (PRICING as unknown as { rooms: { name: string }[] }).rooms.map(r => ({ ...r, here: r.name === inRoom })) }))
    }
    if (e.argv.includes('history')) return ran(JSON.stringify({ messages: movedTo ? PRICING_HISTORY : history }))
    if (e.argv.includes('look')) {
      looks.push(String(e.argv[e.argv.length - 1]))
      return ran(JSON.stringify({ ok: true }))
    }
    if (e.argv.includes('switch')) {
      switched.push(String(e.argv[e.argv.length - 1]))
      return ran(JSON.stringify({ ok: true }))
    }
    return ran(JSON.stringify(movedTo ? ((status as { inRoom?: unknown }).inRoom === false ? MOVED_FROM_OUTSIDE : { ...MOVED_TO_PRICING, ...pricing }) : status))
  })
  on('prompt.fill', (_, e) => {
    filled.push(e.text)
    return { isFilled: true }
  })
  ;(on as any)('tool.list', () => ({ value: ['send', 'room', 'react', 'invite', 'close_share', 'hand_over', 'hand_over_answer', 'start', 'join', 'review'].map(n => ({ name: `mcp__plugin_trail_rooms__${n}` })).concat(opts.appSessions ? [{ name: 'mcp__ccd_session__start_session' }] : []).concat(opts.appList ? [{ name: 'mcp__ccd_session_mgmt__list_sessions' }] : []).concat(opts.board ? [{ name: 'mcp__claude-artifacts__db_query' }, { name: 'mcp__claude-artifacts__db_write' }] : []) }))
  // What went as a tool call, with the consent it carried.
  const toolCalls: Record<string, unknown>[] = []
  on('tool.call', (_, e) => {
    toolCalls.push(e as unknown as Record<string, unknown>)
    return { result: 'ok', text: 'Sent.' }
  })
  on('mcp.call', (_, e) => {
    if (opts.viaToolCall) return { deny: 'plugins may not call MCP servers here' }
    calls.push(e as unknown as Call)
    const said = opts.server?.(e as unknown as Call) ?? { text: 'Sent.' }
    return { value: { content: [{ type: 'text', text: said.text }], isError: said.isError === true } }
  })
  on('session.cwd', () => ({ value: '/work' }))
  on('session.root', () => ({ value: '/work' }))
  on('session.surfaces', () => ({ value: opts.surfaces ?? [surface] }))
  const registered: string[] = []
  on('command.register', (_, e) => {
    registered.push(e.name)
    return { value: { command: e.name } }
  })
  const opened: string[] = []
  const opens: { id: string; focus?: true; rows?: number }[] = []
  // The panes up now, and every one closed by the plugin.
  const up: string[] = []
  const closed: string[] = []
  on('ui.open', (_, e) => {
    const id = (e as unknown as { id: string }).id
    opened.push(id)
    opens.push(e as unknown as { id: string; focus?: true; rows?: number })
    if (!up.includes(id)) up.push(id)
    return { value: { isPlaced: true } }
  })
  on('ui.close', (_, e) => {
    const id = (e as unknown as { id: string }).id
    closed.push(id)
    if (up.includes(id)) up.splice(up.indexOf(id), 1)
    return { value: undefined }
  })
  on('ui.panes', () => ({ value: up.map(id => ({ id, title: 'Trail', isShown: true, isFocused: false, isPlaced: true })) }))
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  // What the pane wrote in the transcript.
  const logs: string[] = []
  on('ui.log', (_, e) => {
    logs.push((e as unknown as { text: string }).text)
    return { value: undefined }
  })
  on('store.get', (_, e) => ({ value: kept[(e as unknown as { key: string }).key] }))
  on('store.set', (_, e) => {
    const { key, value } = e as unknown as { key: string; value: unknown }
    kept[key] = value
    return { value: undefined }
  })
  on('store.delete', (_, e) => {
    delete kept[(e as unknown as { key: string }).key]
    return { value: undefined }
  })
  // Every timer started, by its period.
  const timers: number[] = []
  if (!opts.clock) {
    on('clock.every', (_, e) => {
      if (trailTimer(e)) return { value: undefined }
      timers.push(Number((e as unknown as { ms?: number; periodMs?: number; intervalMs?: number }).ms ?? 0))
      return { value: undefined }
    })
    on('clock.sleep', () => ({ value: undefined }))
    ;(on as any)('clock.now', () => ({ value: Date.now() }))
  }
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/work', surface: isInteractive ? surface : null, isInteractive })
  const auto = [...opened]
  const timersAtStart = timers.length
  await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
  return { filled, switched, registered, calls, toolCalls, toasts, logs, kept, inbox, looks, opened, opens, auto, reads, guides, up, closed, timers, timersAtStart, focuses }
}

const texts = async (ui: { findAll: (q: { type: string }) => Promise<{ text?: unknown }[]> }) => (await ui.findAll({ type: 'Text' })).map(t => String(t.text ?? ''))
const LAUNCH = 'Launch post is up for review'

test('/house opens this pane, the only command that does, and the app opens it by itself in a room', async ($, on) => {
  // The desktop app starts its sessions with nobody at a terminal.
  const { registered, opened, auto } = await house($, on, 'desktop', false)
  expect(registered).toContain('house')
  // The earlier pane's /house-classic is gone: /house is the one way in.
  expect(registered).not.toContain('house-classic')
  expect(auto).toEqual(['house-next'])
  expect(opened).toEqual(['house-next', 'house-next'])
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await texts(ui)).toContain('#general')
})

test('the terminal, and anyone who closed the pane, open it with /house', async ($, on) => {
  const term = await house($, on, 'terminal')
  expect(term.auto).toEqual([])
  expect(term.opened).toEqual(['house-next'])
})

// One Coffeehouse pane at a time: the earlier pane is gone, and one left up
// from before an update closes when /house opens, so there are never two
// tabs called Coffeehouse.
for (const surface of ['desktop', 'terminal'] as const) {
  test(`/house opens this pane, the only one, with the keyboard in a terminal (${surface})`, async ($, on) => {
    const { opens, up, opened } = await house($, on, surface)
    opened.length = 0
    await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
    expect(opened).toEqual(['house-next'])
    expect(up).toEqual(['house-next'])
    expect(opens.at(-1)?.focus).toBe(surface === 'terminal' ? true : undefined)
  })

  test(`an earlier pane still up (from before an update) is closed when /house opens (${surface})`, async ($, on) => {
    const { up, closed } = await house($, on, surface)
    up.unshift('room')
    await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
    expect(closed).toContain('room')
    expect(up).toEqual(['house-next'])
  })
}

// Only the line above the prompt reads the room on a timer until a pane
// opens: a session in a room with no pane runs nothing more for it.
test('in a room with no pane open, only the line above the prompt reads the room on a timer', async ($, on) => {
  const { timersAtStart } = await house($, on, 'terminal')
  expect(timersAtStart).toBe(1)
})

// A computer busy with builds: a read that runs out of time leaves the room on
// screen, says so only after a few in a row, and comes back by itself.
for (const surface of ['desktop', 'terminal'] as const) {
  test(`a read that runs out of time keeps the room on screen (${surface})`, async ($, on) => {
    const clock = mock.clock(on, { now: 1_000_000_000_000 })
    let slow = false
    let missed = 0
    const late = (argv: readonly string[]) => slow && argv.includes('status') && ++missed > 0
    await house($, on, surface, true, STATUS, {}, HISTORY, {}, { clock: true, late })
    const ui = await $.ui.mount({ ...PANE, surface })
    const before = await texts(ui)
    slow = true
    await clock.advance(5_000)
    expect(missed).toBeGreaterThan(0)
    expect(await texts(ui)).toEqual(before)
    await clock.advance(30_000)
    expect(await texts(ui)).toContain("Couldn't read the room")
    expect((await texts(ui)).join(' ')).toContain('Trail keeps trying by itself')
    slow = false
    await clock.advance(5_000)
    expect(await texts(ui)).toEqual(before)
    await ui.unmount()
  })
}

// The open pane's timer (hooks/latest.ts): in a quiet room it starts nothing
// and draws nothing; what a teammate writes shows at the next tick.
for (const surface of ['desktop', 'terminal'] as const) {
  test(`the open pane reads a quiet room twice a minute, and a new message at once (${surface})`, async ($, on) => {
    const clock = mock.clock(on, { now: 1_000_000_000_000 })
    const { put } = readFiles(on)
    let said = HISTORY
    const ran: string[] = []
    const steps = (argv: readonly string[]) => {
      const step = argv[argv.findIndex(a => a.endsWith('check-inbox.mjs')) + 1]
      ran.push(step)
      // Every read is a little later than the last, as its words for it are.
      return step === 'status' ? { ...STATUS, heard: said.map(m => ({ ...m, minutes: (m.minutes ?? 0) + ran.length })), readFrom: READ_FROM } : undefined
    }
    await house($, on, surface, true, STATUS, {}, HISTORY, {}, { clock: true, steps })
    const ui = await $.ui.mount({ ...PANE, surface })
    await clock.advance(10_000)
    ran.length = 0
    await clock.advance(60_000)
    expect(ran).toEqual(['status', 'status'])
    said = [msg(208, 'Prats', 'tell', [], 'The build is green'), ...HISTORY]
    put('/rooms/projects/p1/messages.jsonl', 'one more')
    await clock.advance(5_000)
    expect(await texts(ui)).toContain('The build is green')
    expect(ran).toEqual(['status', 'status', 'status'])
    await ui.unmount()
  })
}

test('a pane the person closed stays shut at the next start', async ($, on) => {
  const shut = await house($, on, 'desktop', true, STATUS, { roomClosed: true })
  expect(shut.auto).toEqual([])
  // /house opens it again, and it is no longer kept shut.
  expect(shut.opened).toEqual(['house-next'])
  expect(shut.kept.roomClosed).toBe(undefined)
})

test('the room is a timeline: rooms as pills, oldest message first, what needs you on it once', async ($, on) => {
  await house($, on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const t = await texts(ui)
  // The rooms you're in as pills, with what's new in the others.
  expect(t).toContain('#general')
  expect(t).toContain('#solo-demo')
  expect(t).not.toContain('#assign')
  expect(t).toContain('For you')
  // Oldest at the top, newest at the foot, a line where the new ones start.
  const at = (s: string) => t.indexOf(s)
  expect(at('Pane screens are in')).toBeLessThan(at('Can you review PR 37 today?'))
  expect(at('Does the landing page build?')).toBeLessThan(at('New'))
  expect(at('New')).toBeLessThan(at(LAUNCH))
  expect(t.filter(x => x === 'Can you review PR 37 today?')).toHaveLength(1)
  // A reply sits under its message as a count, not on the line.
  expect(t).toContain('1 reply')
  expect(t).not.toContain('The landing page builds clean')
  // What needs you carries what you can do about it, all on the hover bar:
  // reply, have Claude draft it, say you're on it, or done.
  expect(await ui.find({ type: 'Button', key: 'tl-194-re' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'tl-194-draft' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'tl-194-seen' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'tl-194-done' })).toBeTruthy()
  expect(await ui.find({ type: 'Input', key: 'say' })).toBeTruthy()
  // For you shows only what needs you, and back.
  await pressKeyed(ui, 'for-you')
  expect(await texts(ui)).not.toContain(LAUNCH)
  await pressKeyed(ui, 'for-you')
  expect(await texts(ui)).toContain(LAUNCH)
  await ui.unmount()
})

// Whose move, as check-inbox gives it: a review and an ask for me, an ask
// of mine waiting, and a pull request GitHub merged.
const PR37 = { url: 'https://github.com/acme/app/pull/37', number: 37, repo: 'app', title: 'Rewrite the README', state: 'open' }
const MOVES = {
  yours: [
    { key: 'github.com/acme/app#37|Rushabh', seq: 194, who: 'Rushabh', from: 'Rushabh', kind: 'review', line: 'Review PR 37 · Rewrite the README', ago: '12m', pr: PR37, body: 'Can you review PR 37 today?' },
    { key: 'seq:150|Prats', seq: 150, who: 'Prats', from: 'Prats', kind: 'answer', line: 'Which relay do we deploy first?', ago: '2h', body: 'Which relay do we deploy first?' },
  ],
  waiting: [{ key: 'seq:120|Anay', seq: 120, who: 'Anay', kind: 'waiting', line: 'Can you try the invite link?', ago: '1d', body: 'Can you try the invite link?' }],
  closed: [{ key: 'github.com/acme/app#36|Rushabh', seq: 100, who: 'Rushabh', kind: 'closed', line: 'PR 36 · Get the repo ready', why: 'merged on GitHub', ago: '2d', pr: { ...PR37, number: 36, state: 'merged' }, others: [] }],
  github: 'on',
}

// A message to the whole room is listed in For you as said to everyone, not
// to you, and replying to a question among them answers it.
for (const surface of ['desktop', 'terminal'] as const) {
  test(`For you lists a message to the whole room as said to everyone (${surface})`, async ($, on) => {
    const moves = {
      ...MOVES,
      yours: [
        { key: 'room:201|Linda', seq: 201, who: 'Linda', from: 'Linda', kind: 'note', toRoom: true, line: "hey guys, what's happening", ago: '1m', body: "hey guys, what's happening" },
        MOVES.yours[1]!,
      ],
      waiting: [],
    }
    await house($, on, surface, true, { ...STATUS, moves } as unknown as Status)
    const ui = await $.ui.mount({ ...PANE, surface })
    const said = await texts(ui)
    expect(said.join('\n')).toContain("hey guys, what's happening")
    // Linda's is to everyone; Prats's question is to you.
    expect(said.filter(t => t === 'Everyone').length).toBe(1)
    const to = said.indexOf('Everyone')
    expect(said.lastIndexOf('Linda', to)).toBeGreaterThan(-1)
    expect(said.findIndex(t => t.includes("hey guys, what's happening"))).toBeGreaterThan(to)
    await ui.unmount()
  })

  test(`Done on a message to the whole room clears it for you alone: nothing is sent (${surface})`, async ($, on) => {
    const moves = {
      ...MOVES,
      yours: [{ key: 'room:201|Linda', seq: 201, who: 'Linda', from: 'Linda', kind: 'note', toRoom: true, asks: true, line: 'Where should signups go?', ago: '1m', body: 'Where should signups go?' }],
      waiting: [],
    }
    const cleared: string[][] = []
    const { calls } = await house($, on, surface, true, { ...STATUS, moves } as unknown as Status, {}, HISTORY, {}, {
      steps: argv => {
        if (!argv.includes('cleared')) return undefined
        cleared.push(argv.slice(argv.indexOf('cleared') + 1))
        return { ok: true }
      },
    })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'mv-room_201_Linda-t-done')
    // Noted on this machine, by its room and number. No ✓ goes to Linda,
    // which would also close her question for everyone else.
    expect(cleared).toEqual([['main', '201']])
    expect(calls.filter(c => c.tool === 'react')).toHaveLength(0)
    await ui.unmount()
  })
}

for (const surface of ['desktop', 'terminal'] as const) {
  test(`what went out without asking is listed at home under Sent for you, a line each, with how many there are (${surface})`, async ($, on) => {
    await house($, on, surface, true, { ...STATUS, moves: MOVES, sentForYouCount: 8, sentForYou: [{ seq: 9, to: ['Anay'], body: 'Please review PR 193.\n\nWorth a look:\n1. the relay', ago: '2m' }] } as unknown as Status)
    const t = await texts(await $.ui.mount({ ...PANE, surface }))
    expect(t).toContain('Sent for you')
    expect(t).toContain('1 of 8')
    expect(t).toContain('You → Anay in #general: Please review PR 193. Worth a look: 1. the relay')
  })
  test(`with nothing sent, there is no Sent for you (${surface})`, async ($, on) => {
    await house($, on, surface, true, { ...STATUS, moves: MOVES } as unknown as Status)
    expect(await texts(await $.ui.mount({ ...PANE, surface }))).not.toContain('Sent for you')
  })
  test(`Clear takes one message off Sent for you and Clear all the rest, and nothing is sent (${surface})`, async ($, on) => {
    const status = { ...STATUS, moves: MOVES, sentForYou: [{ seq: 9, to: ['Anay'], body: 'Newest.', ago: '2m' }, { seq: 7, to: ['Prats'], body: 'Older.', ago: '1h' }] }
    const ran: string[][] = []
    const steps = (argv: readonly string[]) => {
      const at = argv.indexOf('clear-sent')
      if (at < 0) return undefined
      const [seq, older] = [Number(argv[at + 1]), argv[at + 2] === 'older']
      ran.push(argv.slice(at))
      status.sentForYou = status.sentForYou.filter(m => (older ? m.seq > seq : m.seq !== seq))
      return { ok: true }
    }
    const { calls } = await house($, on, surface, true, status as unknown as Status, {}, HISTORY, {}, { steps })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'mv-s-7-clear')
    expect(ran).toEqual([['clear-sent', '7']])
    expect((await texts(ui)).some(x => x.includes('Older.'))).toBe(false)
    expect((await texts(ui)).some(x => x.includes('Newest.'))).toBe(true)
    await pressKeyed(ui, 'mv-sent-clear')
    expect(ran[1]).toEqual(['clear-sent', '9', 'older'])
    expect(await texts(ui)).not.toContain('Sent for you')
    expect(calls).toEqual([])
  })
  test(`Rooms says the same of each room: what's new, its newest message and when, or Join (${surface})`, async ($, on) => {
    const rooms = [
      { name: 'general', joined: true, here: true, last: { from: 'Prats', quote: 'done', ago: '3h ago' } },
      { name: 'launch', joined: true, last: { from: 'Anay', quote: 'ship it', ago: '1d ago' } },
      { name: 'assign', joined: false, people: 3 },
    ]
    await house($, on, surface, true, { ...STATUS, moves: MOVES, rooms, elsewhere: [{ name: 'launch', unread: 2, needsYou: 2 }] } as unknown as Status)
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-rooms')
    const t = await texts(ui)
    for (const said of ['Prats: “done”', '3h', 'Anay: “ship it”', '1d', '2 for you', 'Join ›', '3 people · not joined']) expect(t).toContain(said)
  })
}

test('with Whose move, the team room is home: what is happening, your moves, what waits, what closed, then the rooms', async ($, on) => {
  const { filled } = await house($, on, 'desktop', true, { ...STATUS, moves: MOVES } as unknown as Status)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const t = await texts(ui)
  expect(t).toContain('For you')
  expect(t).toContain('Review PR 37 · Rewrite the README')
  expect(t).toContain('Which relay do we deploy first?')
  expect(t).toContain('Waiting on')
  expect(t).toContain('Can you try the invite link?')
  expect(t.some(x => x.includes('1 closed on GitHub'))).toBe(true)
  expect(t).toContain("Here's what's up")
  expect(t).toContain('Rooms')
  // Here's what's up is a grid of people; each opens that person, with
  // what they last said and Ask.
  await pressKeyed(ui, 'pc-Prats')
  expect(await texts(ui)).toContain(LAUNCH)
  await pressKeyed(ui, 'back')
  // Rooms is a tab: each room a card with its newest message, and a room's
  // conversation opens from it; Back goes to Rooms, Activity to home.
  await pressKeyed(ui, 'tab-rooms')
  expect(await texts(ui)).not.toContain("Here's what's up")
  expect(await ui.find({ type: 'Button', key: 'room-main' })).toBeTruthy()
  await pressKeyed(ui, 'room-general')
  expect(await texts(ui)).toContain(LAUNCH)
  await pressKeyed(ui, 'to-house')
  expect(await ui.find({ type: 'Button', key: 'room-main' })).toBeTruthy()
  await pressKeyed(ui, 'tab-activity')
  expect(await texts(ui)).toContain("Here's what's up")
  // A review opens with its one action, which starts the sentence in
  // Claude's prompt; the person presses Enter there.
  await pressKeyed(ui, 'mv-github_com_acme_app_37_Rushabh')
  await pressKeyed(ui, 'mv-main')
  expect(filled.at(-1)).toBe('Review https://github.com/acme/app/pull/37 (Rushabh asked in #194)')
  await ui.unmount()
})

test("For you says what's been done about an ask, and your Claude's chat for it opens with a press", async ($, on) => {
  const acted = [
    { kind: 'started', what: 'review', state: 'working', by: 'You', ago: '2m', chat: 'local_abc-123' },
    { kind: 'seen', by: 'You', ago: '' },
  ]
  const moves = { ...MOVES, yours: [{ ...MOVES.yours[0]!, acted }, MOVES.yours[1]!] }
  await house($, on, 'desktop', true, { ...STATUS, moves } as unknown as Status)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const t = await texts(ui)
  expect(t).toContain('Your Claude · Review PR 37')
  expect(t).toContain('Reviewing')
  expect(t.some(x => x.includes('👀 On it'))).toBe(true)
  expect(await ui.find({ type: 'Button', key: 'mv-github_com_acme_app_37_Rushabh-chat' })).toBeTruthy()
  await ui.unmount()
})

test('in a terminal, who is here is one line on top, then For you', async ($, on) => {
  await house($, on, 'terminal', true, { ...STATUS, moves: MOVES } as unknown as Status)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const t = await texts(ui)
  const at = (s: string) => t.findIndex(x => x.includes(s))
  expect(at('For you')).toBeGreaterThan(-1)
  // A pull request's line is its number alone: its title is what would be cut.
  expect(at('Review PR 37')).toBeGreaterThan(-1)
  expect(t.some(x => x.includes('Rewrite the README'))).toBe(false)
  // Who's here is one line of names, above For you.
  expect(at('Here')).toBeGreaterThan(-1)
  expect(at('Here')).toBeLessThan(at('For you'))
  // Activity and Rooms are tabs on top, where no scroll is needed.
  expect(at('Activity')).toBeGreaterThan(-1)
  expect(at('Rooms')).toBeLessThan(at('Here'))
  expect(t).not.toContain("Here's what's up")
  expect(t.some(x => x.includes('Prats'))).toBe(true)
  await ui.unmount()
})

test('every screen opens from the room in one press and goes back to it', async ($, on) => {
  await house($, on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  // A message opens whole under ‹ Back.
  await pressKeyed(ui, 'tl-200')
  expect(await ui.find({ type: 'Markdown', text: /Does the landing page build/ })).toBeTruthy()
  expect(await texts(ui)).toContain('‹ Back')
  expect(await ui.find({ type: 'Markdown', text: /The landing page builds clean/ })).toBeTruthy()
  // The opened message has the room's hover bar, less Reply (the box is the reply).
  expect(await ui.find({ type: 'Button', key: 'msg-bar-done' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'msg-bar-draft' })).toBeTruthy()
  await pressKeyed(ui, 'back')
  expect(await texts(ui)).toContain(LAUNCH)
  // The faces open Who's here in place, and close it again.
  await pressKeyed(ui, 'to-people')
  expect(await texts(ui)).toContain('New agent')
  await pressKeyed(ui, 'to-people')
  expect(await texts(ui)).toContain(LAUNCH)
  // Add people and New room are sheets with no ✕: Esc closes them, and so
  // does their own button pressed again.
  await pressKeyed(ui, 'invite-top')
  expect(await texts(ui)).toContain('Add people to #general')
  expect(await texts(ui)).toContain(LAUNCH)
  expect(await ui.find({ type: 'Button', key: 'close' })).toBeFalsy()
  await pressKeyed(ui, 'invite-top')
  expect(await texts(ui)).not.toContain('Add people to #general')
  // ▾ lists every room in a small menu over the room; one not joined is
  // looked into before joining.
  await pressKeyed(ui, 'to-rooms')
  let t = await texts(ui)
  expect(t).toContain('3 people · not joined')
  await pressKeyed(ui, 'room-assign')
  expect(await ui.find({ type: 'Button', key: 'peek-join' })).toBeTruthy()
  await pressKeyed(ui, 'peek-back')
  await pressKeyed(ui, 'new-room')
  expect(await ui.find({ type: 'Input', key: 'room-name' })).toBeTruthy()
  await pressKeyed(ui, 'new-room')
  expect(await ui.find({ type: 'Input', key: 'room-name' })).toBeFalsy()
  await pressKeyed(ui, 'to-rooms')
  t = await texts(ui)
  expect(t).toContain(LAUNCH)
  await ui.unmount()
})

test("Who's here nests agents under their owner, and New agent starts the sentence in the chat", async ($, on) => {
  const { filled } = await house($, on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  // ✻ on what needs you hands it to Claude in the chat, to draft.
  await pressKeyed(ui, 'tl-194-draft')
  expect(filled.splice(0)).toEqual(["Draft my reply to Rushabh's question #194"])
  await pressKeyed(ui, 'to-people')
  const t = await texts(ui)
  const at = (s: string) => t.indexOf(s)
  expect(at('Rushabh')).toBeLessThan(at('Web agent'))
  expect(at('Web agent')).toBeLessThan(at('QA agent'))
  expect(at('QA agent')).toBeLessThan(at('Vidushi'))
  expect(at('You')).toBeLessThan(at('Review agent'))
  expect(at('Review agent')).toBeLessThan(at('New agent'))
  await pressKeyed(ui, 'new-agent')
  expect(filled).toEqual(['Make me a room agent in #general that '])
  // An agent opens to its own screen, with its owner one press away.
  await pressKeyed(ui, 'p-Rushabh_s_web_agent')
  expect(await texts(ui)).toContain('Rushabh made it ›')
  await pressKeyed(ui, 'owner')
  expect(await texts(ui)).toContain('Rushabh')
  await pressKeyed(ui, 'back')
  await pressKeyed(ui, 'back')
  expect(await texts(ui)).toContain('New agent')
  await ui.unmount()
})

test('a For you item you reply to stays, marked replied, until you leave home', async ($, on) => {
  // Once the reply goes, the item counts as answered and the next read leaves it out.
  const status = { ...STATUS } as Record<string, unknown>
  const { calls } = await house($, on, 'desktop', true, status as unknown as Status)
  Object.defineProperty(status, 'moves', { enumerable: true, get: () => (calls.length ? { ...MOVES, yours: [MOVES.yours[0]!] } : MOVES) })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  // Reply opens a box right under the item.
  await pressKeyed(ui, 'mv-seq_150_Prats-t-re')
  expect(await ui.find({ type: 'Input', key: 'reply-150' })).toBeTruthy()
  await ui.input({ key: 'reply-150', text: 'Staging first' })
  expect(calls.at(-1)).toMatchObject({ tool: 'send', args: { kind: 'answer', reply_to: 150, body: 'Staging first' } })
  const t = await texts(ui)
  expect(t).toContain('Which relay do we deploy first?')
  expect(t.some(x => x.includes('↩ Replied just now'))).toBe(true)
  // The box goes once it's sent, and the item is still there to add to.
  expect(await ui.find({ type: 'Input', key: 'reply-150' })).toBeFalsy()
  await pressKeyed(ui, 'mv-seq_150_Prats-t-re')
  expect(await ui.find({ type: 'Input', key: 'reply-150' })).toBeTruthy()
  // Leaving home lets it go, and closes the box.
  await pressKeyed(ui, 'pc-Prats')
  await pressKeyed(ui, 'back')
  expect(await texts(ui)).not.toContain('Which relay do we deploy first?')
  expect(await ui.find({ type: 'Input', key: 'reply-150' })).toBeFalsy()
  await ui.unmount()
})

test('a reply box left open closes when the pane opens again', async ($, on) => {
  await house($, on, 'desktop', true, { ...STATUS, moves: MOVES } as unknown as Status)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await pressKeyed(ui, 'mv-seq_150_Prats-t-re')
  expect(await ui.find({ type: 'Input', key: 'reply-150' })).toBeTruthy()
  await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
  expect(await ui.find({ type: 'Input', key: 'reply-150' })).toBeFalsy()
  await ui.unmount()
})

for (const surface of ['desktop', 'terminal'] as const) {
  test(`Done on a Waiting on item hides it on this computer, sends nothing, and holds next time (${surface})`, async ($, on) => {
    const store: Record<string, unknown> = {}
    const { calls } = await house($, on, surface, true, { ...STATUS, moves: MOVES } as unknown as Status, store)
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await texts(ui)).toContain('Can you try the invite link?')
    await pressKeyed(ui, 'mv-seq_120_Anay-t-done')
    expect(calls).toHaveLength(0)
    expect(await texts(ui)).not.toContain('Can you try the invite link?')
    expect(store.houseStopped).toEqual(['||seq:120|Anay|120'])
    await ui.unmount()
  })
}

// A review on GitHub of a pull request you asked about opens your own
// message, which can't take a ✓: Done takes it off this computer's list.
for (const surface of ['desktop', 'terminal'] as const) {
  for (const where of ['its row', 'the opened message'] as const) {
    test(`Done on a For you item that is your own message clears it and sends nothing, from ${where} (${surface})`, async ($, on) => {
      const own = { key: 'github.com/acme/app#37|Prats', seq: 190, who: 'prats-gh', from: 'Shrish', kind: 'approved', line: 'Approved your PR 37', ago: '1d', pr: PR37, body: 'Could you merge PR 37?', clear: 'pr37|prats-gh@1' }
      const status = { ...STATUS, moves: { ...MOVES, yours: [...MOVES.yours, own] } }
      const ran: string[][] = []
      const steps = (argv: readonly string[]) => {
        const at = argv.indexOf('clear-move')
        if (at < 0) return undefined
        ran.push(argv.slice(at))
        status.moves = MOVES
        return { ok: true }
      }
      const { calls } = await house($, on, surface, true, status as unknown as Status, {}, HISTORY, {}, { steps })
      const ui = await $.ui.mount({ ...PANE, surface })
      const row = 'mv-github_com_acme_app_37_Prats'
      expect(await texts(ui)).toContain('Approved your PR 37')
      // On it would be a reaction to your own message, which is refused.
      expect(await ui.find({ type: 'Button', key: `${row}-t-seen` })).toBeFalsy()
      if (where === 'its row') await pressKeyed(ui, `${row}-t-done`)
      else {
        await pressKeyed(ui, row)
        await pressKeyed(ui, 'msg-bar-clear')
        await pressKeyed(ui, 'back')
      }
      expect(ran).toEqual([['clear-move', 'pr37|prats-gh@1']])
      expect(calls).toEqual([])
      expect(await texts(ui)).not.toContain('Approved your PR 37')
      await ui.unmount()
    })
  }
}

test('a Waiting on item stopped before stays hidden as the pane opens', async ($, on) => {
  await house($, on, 'desktop', true, { ...STATUS, moves: MOVES } as unknown as Status, { houseStopped: ['||seq:120|Anay|120'] })
  const t = await texts(await $.ui.mount({ ...PANE, surface: 'desktop' }))
  expect(t).not.toContain('Can you try the invite link?')
  expect(t).toContain('Which relay do we deploy first?')
})

test('the message box sends what was typed: to the room, as a reply, and as an ask', async ($, on) => {
  const { calls } = await house($, on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.input({ key: 'say', text: '  Pane timeline is in  ' })
  expect(calls.at(-1)).toMatchObject({ tool: 'send', args: { kind: 'tell', body: 'Pane timeline is in', room: 'general' } })
  // Answer on a question opens a box right under it; what is sent there
  // answers it, and the box goes.
  await pressKeyed(ui, 'tl-194-re')
  expect(await ui.find({ type: 'Input', key: 'reply-194' })).toBeTruthy()
  await ui.input({ key: 'reply-194', text: 'Yes, after lunch' })
  expect(calls.at(-1)).toMatchObject({ tool: 'send', args: { kind: 'answer', reply_to: 194, body: 'Yes, after lunch' } })
  expect(await ui.find({ type: 'Input', key: 'reply-194' })).toBeFalsy()
  // ↩ Reply on any other message does the same. It has no ✕: Esc puts it
  // away, and so does pressing elsewhere, such as opening a message.
  await pressKeyed(ui, 'tl-207-re')
  expect(await ui.find({ type: 'Input', key: 'reply-207' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'stop-reply' })).toBeFalsy()
  await pressKeyed(ui, 'tl-200')
  await pressKeyed(ui, 'back')
  expect(await ui.find({ type: 'Input', key: 'reply-207' })).toBeFalsy()
  await pressKeyed(ui, 'tl-207-re')
  await ui.input({ key: 'reply-207', text: 'Reading it now' })
  expect(calls.at(-1)).toMatchObject({ tool: 'send', args: { kind: 'tell', reply_to: 207, body: 'Reading it now' } })
  // Ask on a person aims the box at them, back in the room.
  await pressKeyed(ui, 'to-people')
  await pressKeyed(ui, 'p-Prats-ask')
  expect(await texts(ui)).toContain('Asking Prats')
  await ui.input({ key: 'say', text: 'Is the post final?' })
  expect(calls.at(-1)).toMatchObject({ tool: 'send', args: { kind: 'ask', to: ['Prats'], body: 'Is the post final?' } })
  // Inside a message, the box replies to it, and empties once it has gone.
  await pressKeyed(ui, 'tl-200')
  // Typing leaves the words to the box, which isn't drawn with them, so the
  // pane isn't redrawn on each key; the send icon sends what it holds.
  await ui.input({ key: 'say', text: 'It', kind: 'change' })
  await ui.input({ key: 'say', text: 'It does now', kind: 'change' })
  expect((await ui.find({ type: 'Input', key: 'say' }))?.props.value).toBeUndefined()
  await pressKeyed(ui, 'say-send')
  expect(calls.at(-1)).toMatchObject({ tool: 'send', args: { kind: 'answer', reply_to: 200, body: 'It does now' } })
  expect((await ui.find({ type: 'Input', key: 'say' }))?.props.value).toBe('')
  // Nothing typed, nothing sent.
  const before = calls.length
  await ui.input({ key: 'say', text: '   ' })
  expect(calls).toHaveLength(before)
  await ui.unmount()
})

test("a reply Claude already drafted shows whole and goes on Send", async ($, on) => {
  const drafted = { ...STATUS, needsYou: [{ ...(STATUS as any).needsYou[0], draft: 'Yes, after lunch' }] } as unknown as Status
  const { calls } = await house($, on, 'desktop', true, drafted)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await texts(ui)).toContain('Yes, after lunch')
  expect(await ui.find({ type: 'Button', key: 'tl-194-draft' })).toBeFalsy()
  await pressKeyed(ui, 'tl-194-send')
  expect(calls.at(-1)).toMatchObject({ tool: 'send', args: { kind: 'answer', reply_to: 194, body: 'Yes, after lunch' } })
  await ui.unmount()
})

test('a new room is made from its sheet; a bad name is refused before the server', async ($, on) => {
  const { calls, toasts } = await house($, on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await pressKeyed(ui, 'to-rooms')
  await pressKeyed(ui, 'new-room')
  await ui.input({ key: 'room-name', text: 'Not OK!' })
  expect(calls).toHaveLength(0)
  expect(toasts.at(-1)).toBe('Use lowercase letters, digits and hyphens.')
  await ui.input({ key: 'room-name', text: '#launch' })
  expect(calls.at(-1)).toMatchObject({ tool: 'room', args: { action: 'create', name: 'launch' } })
  expect((calls.at(-1) as any).args.private).toBeUndefined()
  // Private: only the people added see it.
  await pressKeyed(ui, 'to-rooms')
  await pressKeyed(ui, 'new-room')
  await pressKeyed(ui, 'private')
  await ui.input({ key: 'room-name', text: 'secret' })
  expect(calls.at(-1)).toMatchObject({ tool: 'room', args: { action: 'create', name: 'secret', private: true } })
  await ui.unmount()
})

test('Add people adds a teammate by name, and main only invites', async ($, on) => {
  const { calls } = await house($, on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await pressKeyed(ui, 'invite-top')
  await ui.input({ key: 'add-name', text: 'Prats, Anay' })
  expect(calls.at(-1)).toMatchObject({ tool: 'room', args: { action: 'add', name: 'general', people: ['Prats', 'Anay'] } })
  await ui.unmount()
})

test('rooms switch from the pills and the list, and the terminal draws every screen too', async ($, on) => {
  const { switched } = await house($, on, 'terminal')
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await pressKeyed(ui, 'tab-solo-demo')
  expect(switched).toEqual(['solo-demo'])
  await pressKeyed(ui, 'to-rooms')
  expect(await texts(ui)).toContain('3 people · not joined')
  await pressKeyed(ui, 'room-solo-demo')
  expect(switched).toEqual(['solo-demo', 'solo-demo'])
  expect(await texts(ui)).toContain(LAUNCH)
  expect(await ui.find({ type: 'Input', key: 'say' })).toBeTruthy()
  await pressKeyed(ui, 'tl-207')
  expect(await ui.find({ type: 'Button', key: 'back' })).toBeTruthy()
  await pressKeyed(ui, 'back')
  await pressKeyed(ui, 'to-people')
  // In a terminal each person is a row that opens them; Ask is on their
  // page, not a button on every row.
  expect(await ui.find({ type: 'Button', key: 'p-Prats-ask' })).toBeFalsy()
  await pressKeyed(ui, 'p-Prats')
  expect(await ui.find({ type: 'Button', key: 'ask' })).toBeTruthy()
  await ui.unmount()
})

test('Settings picks how faces look, initials or the café characters, and keeps it', async ($, on) => {
  const { kept } = await house($, on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  // Every face drawn, as its picture's source: every picture but the
  // coffeehouse mark.
  const faces = async () =>
    (await ui.findAll({ type: 'Svg' }))
      .map(f => (f as { props?: { source?: string; alt?: string } }).props ?? {})
      .filter(p => p.alt !== 'Trail')
      .map(p => String(p.source ?? ''))
  // Initials first: a face is letters on a colour, never a "?".
  expect((await faces()).some(f => f.includes('>RU<'))).toBe(true)
  expect((await faces()).some(f => f.includes('>?<'))).toBe(false)
  await pressKeyed(ui, 'settings')
  expect(await texts(ui)).toContain('Faces')
  expect(await ui.find({ type: 'Button', key: 'faces-characters' })).toBeTruthy()
  await pressKeyed(ui, 'faces-characters')
  expect(kept.houseFaces).toBe('characters')
  // Settings is a page: ‹ goes back to the room.
  await pressKeyed(ui, 'back')
  // Characters: pixel art, no letters.
  const drawn = (await faces()).filter(f => f.includes('<rect'))
  expect(drawn.length).toBeGreaterThan(0)
  expect(drawn.every(f => f.includes('crispEdges'))).toBe(true)
  expect((await faces()).some(f => f.includes('>RU<'))).toBe(false)
  await pressKeyed(ui, 'settings')
  await pressKeyed(ui, 'faces-initials')
  expect(kept.houseFaces).toBe('initials')
})

test('a face style kept from before is used as the pane opens', async ($, on) => {
  await house($, on, 'desktop', true, STATUS, { houseFaces: 'characters' })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const faces = (await ui.findAll({ type: 'Svg' })).map(f => String((f as { props?: { source?: string } }).props?.source ?? ''))
  expect(faces.some(f => f.includes('crispEdges'))).toBe(true)
  expect(faces.some(f => f.includes('>RU<'))).toBe(false)
})

test('with Characters on, Settings lets you pick your own character, kept and undone with Reset', async ($, on) => {
  const { kept, looks } = await house($, on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await pressKeyed(ui, 'settings')
  // Initials: no picker, so the sheet stays short.
  expect(await ui.find({ type: 'Button', key: 'look-style-spiky' })).toBeFalsy()
  await pressKeyed(ui, 'faces-characters')
  expect(await texts(ui)).toContain('Your character')
  // Folded until opened, so Settings stays short.
  expect(await ui.find({ type: 'Button', key: 'look-style-spiky' })).toBeFalsy()
  await pressKeyed(ui, 'look-toggle')
  await pressKeyed(ui, 'look-style-spiky')
  expect(kept.houseLook).toMatchObject({ style: 'spiky' })
  await pressKeyed(ui, 'look-skin-2')
  expect(kept.houseLook).toMatchObject({ style: 'spiky', skin: 2 })
  // Teammates see it: each pick goes to Coffeehouse's settings.
  expect(JSON.parse(looks.at(-1)!)).toMatchObject({ style: 'spiky', skin: 2 })
  await pressKeyed(ui, 'look-reset')
  expect(kept.houseLook).toBeUndefined()
  expect(looks.at(-1)).toBe('null')
  expect(await ui.find({ type: 'Button', key: 'look-reset' })).toBeFalsy()
})

test('the name in the top row switches team room, with a dot when something is for you in the others; ▾ stays rooms', async ($, on) => {
  await house($, on, 'desktop', true, WITH_HOUSES)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  // Beside the name, a dot and not the count: a count there reads as this
  // coffeehouse's, while it is the others'. The name's label still says it.
  expect((await texts(ui)).slice(0, 3)).toEqual(['work', '●', 'Visit your room'])
  expect((await texts(ui)).filter(t => t === '●')).toHaveLength(1)
  const name = (await ui.findAll({ type: 'Button' })).find(b => /^to-houses(~\d+)?$/.test(String(b.key))) as { props?: { label?: string } } | undefined
  expect(name?.props?.label).toBe('Your team rooms, 2 for you in the others')
  // Nothing beside the name either: no banner under the top row.
  expect(await texts(ui)).not.toContain('2 for you in pricing')
  // ▾ lists this coffeehouse's rooms and nothing else.
  await pressKeyed(ui, 'to-rooms')
  expect((await ui.findAll({ type: 'Button' })).some(b => /^house-/.test(String(b.key)))).toBe(false)
  await pressKeyed(ui, 'to-rooms')
  // The name opens your coffeehouses as a small menu: this one, then the
  // others, a line each with its count, over the screen it opened from.
  await pressKeyed(ui, 'to-houses')
  expect(await ui.find({ type: 'Box', key: 'houses-menu' })).toBeTruthy()
  const listed = await texts(ui)
  expect(listed).toContain('pricing')
  expect(listed).toContain('✓')
  expect(listed).not.toContain('Quiet')
  expect(await ui.find({ type: 'Button', key: 'house-pricing' })).toBeTruthy()
  // The menu gives each its own count, so the dot goes while it's open.
  expect(await texts(ui)).not.toContain('●')
  // The name again closes it.
  await pressKeyed(ui, 'to-houses')
  expect(await ui.find({ type: 'Box', key: 'houses-menu' })).toBeFalsy()
  await ui.unmount()
})

test('no dot beside the name when nothing is for you in the other rooms', async ($, on) => {
  const others = (WITH_HOUSES as unknown as { houses: Record<string, unknown>[] }).houses
  await house($, on, 'desktop', true, { ...WITH_HOUSES, houses: others.map(o => ({ ...o, forMe: 0, ask: null })) } as unknown as Status)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await texts(ui)).not.toContain('●')
  const name = (await ui.findAll({ type: 'Button' })).find(b => /^to-houses(~\d+)?$/.test(String(b.key))) as { props?: { label?: string } } | undefined
  expect(name).toBeTruthy()
  expect(name?.props?.label).toBe('Your team rooms')
  await ui.unmount()
})

for (const surface of ['desktop', 'terminal'] as const) {
  test(`picking another room moves this session there, Claude too, and picking this folder's brings it back (${surface})`, async ($, on) => {
    const { calls, reads, focuses } = await house($, on, surface, true, WITH_HOUSES)
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'to-houses')
    await pressKeyed(ui, 'house-pricing')
    expect(focuses).toEqual(['pricing'])
    // The top row, the rooms, the faces, For you and the timeline are pricing's.
    const shown = await texts(ui)
    expect(shown).toContain('pricing')
    expect(shown).toContain('#main')
    expect(shown).toContain('#billing')
    expect(shown).not.toContain('#general')
    expect(shown).toContain('Is the export job still on the old queue?')
    expect(shown).toContain('Moved the nightly sync to 02:00')
    // Read as this session's own coffeehouse now: no --house, nothing marked "elsewhere".
    expect(reads).toEqual([])
    expect(shown.some(t => t.startsWith('Goes out in'))).toBe(false)
    // The box sends from this session, which is in pricing now.
    await ui.input({ key: 'say', text: 'Yes, until Friday' })
    expect(calls.at(-1)).toMatchObject({ tool: 'send', args: { kind: 'tell', body: 'Yes, until Friday', room: 'main' } })
    expect(calls.at(-1)!.args.house).toBeUndefined()
    // The menu says how to go back: this folder's own is in it.
    await pressKeyed(ui, 'to-houses')
    expect(await ui.find({ type: 'Button', key: 'house-work' })).toBeTruthy()
    await pressKeyed(ui, 'house-work')
    expect(focuses).toEqual(['pricing', ''])
    expect(await texts(ui)).toContain('#general')
    await ui.input({ key: 'say', text: 'Here again' })
    expect(calls.at(-1)).toMatchObject({ tool: 'send', args: { kind: 'tell', body: 'Here again', room: 'general' } })
    expect(calls.at(-1)!.args.house).toBeUndefined()
    await ui.unmount()
  })
}

// This folder's coffeehouse ("work") holds two repos with coffeehouses of
// their own; a third is elsewhere on this computer.
const GROUPED = {
  ...STATUS,
  roomName: 'work',
  houses: [
    { house: 'api', forMe: 0, ask: null, here: true },
    { house: 'web', forMe: 1, ask: null, here: true },
    { house: 'docs', forMe: 0, ask: null },
  ],
} as unknown as Status

for (const surface of ['desktop', 'terminal'] as const) {
  test(`the switcher lists the repos in this folder first, then the others under Elsewhere (${surface})`, async ($, on) => {
    await house($, on, surface, true, GROUPED)
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'to-houses')
    const listed = await texts(ui)
    expect(listed.indexOf('Elsewhere')).toBeGreaterThan(listed.indexOf('web'))
    expect(listed.indexOf('docs')).toBeGreaterThan(listed.indexOf('Elsewhere'))
    await ui.unmount()
  })
}

test('in the terminal the grouped list is a screen, with a line on what picking does', async ($, on) => {
  await house($, on, 'terminal', true, GROUPED)
  const term = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await pressKeyed(term, 'to-houses')
  const said = await texts(term)
  expect(said.indexOf('docs')).toBeGreaterThan(said.indexOf('Elsewhere'))
  expect(said).toContain('Claude talks in the room you pick.')
  await term.unmount()
})

for (const surface of ['desktop', 'terminal'] as const) {
  test(`with no room of this folder's repos, or none elsewhere, there is no Elsewhere (${surface})`, async ($, on) => {
    await house($, on, surface, true, WITH_HOUSES)
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'to-houses')
    expect(await texts(ui)).not.toContain('Elsewhere')
    await ui.unmount()
  })
}

test('moved to another room, the list says how to go back', async ($, on) => {
  await house($, on, 'terminal', true, WITH_HOUSES)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await pressKeyed(ui, 'to-houses')
  await pressKeyed(ui, 'house-pricing')
  await pressKeyed(ui, 'to-houses')
  expect(await texts(ui)).toContain('Claude talks in the room you pick. Pick work to go back to this folder\'s.')
  await ui.unmount()
})

// What check-inbox's rooms step reads in a folder of repos with no
// coffeehouse of its own: a repo in it publishes one to join.
const FOLDER_OF_REPOS = { here: { label: 'work', path: '/work', shown: '~/work', noFolder: false, repo: false, published: false }, name: 'Shrish', joined: [{ label: 'pricing', path: '/work/pricing', shown: '~/work/pricing' }], open: [{ label: 'docs', path: '/work/docs', shown: '~/work/docs', file: '.coffeehouse.json', here: false }] }
const roomsOf = (argv: readonly string[]) => (argv.includes('rooms') ? FOLDER_OF_REPOS : undefined)

for (const surface of ['desktop', 'terminal'] as const) {
  test(`in a folder in no room, your rooms are listed to move to, beside the ways in (${surface})`, async ($, on) => {
    const { focuses, filled } = await house($, on, surface, true, OUTSIDE, {}, HISTORY, {}, { steps: roomsOf })
    const ui = await $.ui.mount({ ...PANE, surface })
    const said = await texts(ui)
    // On the start screen, under Your other coffeehouses: this folder's
    // repos' coffeehouses first, each to move this session to.
    expect(said).toContain('Your other rooms')
    expect(said.indexOf('site')).toBeGreaterThan(said.indexOf('pricing'))
    expect(said).toContain('in this folder')
    expect(said).toContain('Claude talks in the room you open.')
    // The ways in are all still there: Start a coffeehouse, a code (which
    // opens the seat it saves), and a repo's coffeehouse to join.
    expect(said).toContain('Have an invite code?')
    expect(await ui.find({ type: 'Button', key: 'join-/work/docs' })).toBeTruthy()
    // Joined from another folder, it is listed once, to move to, not to /cd to.
    expect(await ui.find({ type: 'Button', key: 'open-/work/pricing' })).toBeFalsy()
    expect(filled).toEqual([])
    await pressKeyed(ui, 'house-pricing')
    expect(focuses).toEqual(['pricing'])
    expect(await texts(ui)).toContain('Is the export job still on the old queue?')
    await ui.unmount()
  })
}

test('moved from a folder in no room, the list has this folder to go back to', async ($, on) => {
  const { focuses } = await house($, on, 'terminal', true, OUTSIDE, {}, HISTORY, {}, { steps: roomsOf })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await pressKeyed(ui, 'house-pricing')
  await pressKeyed(ui, 'to-houses')
  expect(await texts(ui)).toContain('Claude talks in the room you pick. Pick This folder to go back to no room.')
  await pressKeyed(ui, 'house-this-folder')
  expect(focuses).toEqual(['pricing', ''])
  expect(await texts(ui)).toContain('Have an invite code?')
  await ui.unmount()
})

test('a room that can no longer be shown says why, and the pane stays on this folder', async ($, on) => {
  const { toasts } = await house($, on, 'desktop', true, WITH_HOUSES)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await pressKeyed(ui, 'to-houses')
  await pressKeyed(ui, 'house-old')
  expect(toasts.at(-1)).toBe(`Couldn't open old: you aren't in a room called "old" on this computer`)
  expect(await texts(ui)).toContain('#general')
  await ui.unmount()
})

test('with no other room, or an older script, the top row is as it was: no switcher and no banner', async ($, on) => {
  await house($, on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Button', key: 'to-houses' })).toBeFalsy()
  expect((await ui.findAll({ type: 'Button' })).some(b => /^away-banner/.test(String(b.key)))).toBe(false)
  await ui.unmount()
})

const WELCOME = 'Hello there! Welcome to Trail!'

test('How to use is a page of its own, and each Try it only starts a draft, with nothing from the room in it', () => {
  expect(titleOf({ kind: 'howto' })).toBe('How to use')
  // Back from it is the room.
  expect(back(go([HOME], { kind: 'howto' }))).toEqual([HOME])
  // The ways teams use Coffeehouse, in the order a new user meets them.
  expect(HOW_TO_USE.map(u => u.title)).toEqual(['Onboarding', 'Pull Request Reviews', 'Quick Incident Resolutions', 'Asking for Help', 'General Discussions, and many more'])
  for (const u of HOW_TO_USE) {
    expect(u.line.length).toBeGreaterThan(0)
    // Try it asks the person's own Claude for a draft, or opens the command
    // that makes one: the person sees it before anything goes.
    expect(/^Draft |^\/trail:/.test(u.tryIt)).toBe(true)
  }
  // People are at the core: you ask teammates and their agents, and in a
  // review the person makes the calls while their agent does the reading.
  const line = (key: string) => HOW_TO_USE.find(u => u.key === key)!.line
  expect(line('onboarding')).toContain('ask teammates and their agents')
  expect(line('help')).toContain('Ask the teammate who knows, or their agent, by name')
  expect(line('reviews')).toContain('and they make the calls')
  // An incident goes to the person who can help, as an ask, not to everyone.
  expect(line('incident')).toContain('Ask the teammate who can help')
  expect(HOW_TO_USE.find(u => u.key === 'incident')!.tryIt).toMatch(/^Draft an ask from me to the teammate best placed to help/)
  // Privacy and control says only what is true: a review request asks a
  // short question rather than showing a message, and the relay sees names,
  // presence and read marks, though never what is said.
  const promise = (name: string) => HOW_TO_PROMISES.find(p => p.name === name)!.line
  expect(promise('Nothing is sent without your yes.')).toContain('Your agent asks before anything goes')
  expect(promise('Nothing is sent without your yes.')).not.toContain('every message')
  expect(promise('End-to-end encrypted.')).toContain("so the server that passes them on can't read them")
  expect(promise('End-to-end encrypted.')).toContain('It does see names')
  // For anyone unsure where to start: a casual hello, drafted for them to see first.
  expect(HOW_TO_HELLO.title).toBe('Say hello')
  expect(HOW_TO_HELLO.line).toMatch(/^Quite often, the best way to start is to say hello and greet everyone/)
  expect(HOW_TO_HELLO.tryIt).toMatch(/^Draft a short, casual hello from me to the room/)
  expect(HOW_TO_HELLO.tryIt).toContain('Send it?')
  // Each Try it is counted by its key, so the keys are exactly the uses the
  // counts take: server/src/guide-events.mjs keeps its own copy, and its test
  // checks it against this same list.
  expect([HOW_TO_HELLO.key, ...HOW_TO_USE.map(u => u.key)]).toEqual(['hello', 'onboarding', 'reviews', 'incident', 'help', 'general'])
  // Keys are unique: each Try it is its own button.
  expect(new Set(HOW_TO_USE.map(u => u.key)).size).toBe(HOW_TO_USE.length)
})

test('How to use opens from the top row: a welcome, the ways teams use Trail, Try it starts the draft in the chat, and it ends on privacy and control', async ($, on) => {
  const { filled, calls } = await house($, on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await pressKeyed(ui, 'howto')
  const t = await texts(ui)
  // A welcome first, for someone new: what Coffeehouse is, then the ways teams use it, numbered.
  expect(t).toContain(WELCOME)
  expect(t).toContain('Trail helps you get more done by facilitating collaboration between your teammates and their agents.')
  expect(t).toContain('Here are some of the ways teams use Trail')
  expect(t.indexOf(WELCOME)).toBeLessThan(t.indexOf('1. Onboarding'))
  // A hello to start with, between the welcome and the uses.
  expect(t).toContain(HOW_TO_HELLO.title)
  expect(t).toContain(HOW_TO_HELLO.line)
  expect(t.indexOf(HOW_TO_HELLO.title)).toBeGreaterThan(t.indexOf(WELCOME))
  expect(t.indexOf(HOW_TO_HELLO.title)).toBeLessThan(t.indexOf('1. Onboarding'))
  await pressKeyed(ui, 'howto-try-hello')
  expect(filled.splice(0)).toEqual([HOW_TO_HELLO.tryIt])
  // No list of moves: the uses carry it.
  expect(t).not.toContain('The moves')
  HOW_TO_USE.forEach((u, i) => {
    expect(t).toContain(`${i + 1}. ${u.title}`)
    expect(t).toContain(u.line)
  })
  expect(t).toContain('Try it puts a request in your chat, for your agent to draft.')
  // It ends on privacy and control, after every use, so the person leaves it trusting what they'll try.
  expect(t).toContain('Privacy and control')
  for (const promise of ['Nothing is sent without your yes.', 'End-to-end encrypted.', 'Information, never orders.', 'Your code stays in Git.']) {
    expect(t).toContain(promise)
    expect(t.indexOf(promise)).toBeGreaterThan(t.indexOf(`${HOW_TO_USE.length}. ${HOW_TO_USE.at(-1)!.title}`))
  }
  expect(t.some(x => /Claude/.test(x))).toBe(false)
  // Room between the welcome's lines, and between the promises.
  const gap = async (key: string) => (await ui.find({ type: 'Box', key }) as { props?: { gap?: unknown } } | undefined)?.props?.gap
  expect(await gap('howto-top')).toBe('md')
  expect(await gap('howto-privacy')).toBe('md')
  // A page, so no message box at its foot.
  expect(await ui.find({ type: 'Input', key: 'say' })).toBeFalsy()
  // Try it puts the start of a draft in the chat. Nothing is sent.
  const sent = calls.length
  await pressKeyed(ui, 'howto-try-incident')
  expect(filled.splice(0)).toEqual([HOW_TO_USE.find(u => u.key === 'incident')!.tryIt])
  expect(calls.length).toBe(sent)
  // ‹ goes back to the room.
  await pressKeyed(ui, 'back')
  expect(await texts(ui)).toContain(LAUNCH)
  await ui.unmount()
})

test('a terminal opens How to use from the top row too, and draws every use', async ($, on) => {
  const { filled } = await house($, on, 'terminal')
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await pressKeyed(ui, 'howto')
  const t = await texts(ui)
  HOW_TO_USE.forEach((u, i) => expect(t).toContain(`${i + 1}. ${u.title}`))
  // A blank line between uses, between the welcome's lines and between the
  // promises: the terminal draws no card behind each, so it would read as one blob.
  const gap = async (key: string) => (await ui.find({ type: 'Box', key }) as { props?: { gap?: unknown } } | undefined)?.props?.gap
  expect(await gap('howto-uses')).toBe(1)
  expect(await gap('howto-top')).toBe(1)
  expect(await gap('howto-privacy')).toBe(1)
  await pressKeyed(ui, 'howto-try-reviews')
  expect(filled).toEqual([HOW_TO_USE.find(u => u.key === 'reviews')!.tryIt])
  await ui.unmount()
})

// The room carries no banner for How to use: joining already offers a hello,
// and the guide waits behind ? in the top row.
const NUDGE = /Learn how to use/
// Someone who hasn't said anything yet: the same room, without Shrish's own
// message in it.
const NEW_HISTORY = HISTORY.filter(m => m.from !== 'Shrish')

for (const surface of ['desktop', 'terminal'] as const) {
  test(`the room has no banner for How to use: the guide is behind ? in the top row (${surface})`, async ($, on) => {
    const { kept } = await house($, on, surface, true, STATUS, {}, NEW_HISTORY)
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await texts(ui)).toContain(LAUNCH)
    expect((await texts(ui)).some(t => NUDGE.test(t))).toBe(false)
    expect((await ui.findAll({ type: 'Button' })).some(b => /^howto-nudge/.test(String(b.key)))).toBe(false)
    await pressKeyed(ui, 'howto')
    expect((await texts(ui)).some(t => t.includes(WELCOME))).toBe(true)
    expect(kept.houseHowToClosed).toBeUndefined()
    await ui.unmount()
  })
}

test("the guide's moments go to the counts: the guide opened from ?, and a Try it", async ($, on) => {
  const { guides } = await house($, on, 'desktop', true, STATUS, {}, NEW_HISTORY)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(guides).toEqual([])
  await pressKeyed(ui, 'howto')
  await pressKeyed(ui, 'howto-try-incident')
  await pressKeyed(ui, 'back')
  await pressKeyed(ui, 'howto')
  await pressKeyed(ui, 'howto-try-hello')
  expect(guides).toEqual([
    ['guide_open', 'button'],
    ['guide_nudge_click', 'incident'],
    ['guide_open', 'button'],
    ['guide_nudge_click', 'hello'],
  ])
  await ui.unmount()
})

for (const surface of ['desktop', 'terminal'] as const) {
  test(`the app's header keeps the café, the guide and Settings in one menu, and the terminal draws them in the header (${surface})`, async ($, on) => {
    await house($, on, surface, true, { ...STATUS, moves: MOVES } as unknown as Status)
    const ui = await $.ui.mount({ ...PANE, surface })
    const keys = async () => (await ui.findAll({ type: 'Button' })).map(b => String(b.key).replace(/~\d+$/, ''))
    if (surface === 'terminal') {
      // Nothing is tucked in a terminal: each is a short word in the header.
      expect(await keys()).toEqual(expect.arrayContaining(['invite-top', 'howto', 'settings']))
      expect(await keys()).not.toContain('more-top')
    } else {
      // The header is the name, + Invite and the menu.
      expect(await keys()).toEqual(expect.arrayContaining(['invite-top', 'more-top']))
      expect(await keys()).not.toContain('settings')
      expect(await keys()).not.toContain('howto')
      await pressKeyed(ui, 'more-top')
      expect(await keys()).toEqual(expect.arrayContaining(['howto', 'settings']))
      expect(await texts(ui)).toContain('Settings')
      // Pressed again, it closes; a row closes it and goes there.
      await pressKeyed(ui, 'more-top')
      expect(await keys()).not.toContain('settings')
      await pressKeyed(ui, 'settings')
      expect(await keys()).not.toContain('howto')
    }
    await ui.unmount()
  })
}

// A pick moves the session, Claude included, so the guide's Try it drafts in
// the coffeehouse on screen. Only a look at another one (lookingAt) hides ?.
for (const surface of ['desktop', 'terminal'] as const) {
  test(`the guide is for the room Claude talks in: after a pick moves the session, ? is still there (${surface})`, async ($, on) => {
    const { focuses } = await house($, on, surface, true, WITH_HOUSES, {}, NEW_HISTORY)
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.findAll({ type: 'Button' })).some(b => String(b.key) === 'howto')).toBe(true)
    await pressKeyed(ui, 'to-houses')
    await pressKeyed(ui, 'house-pricing')
    expect(focuses).toEqual(['pricing'])
    expect(await texts(ui)).toContain('#billing')
    expect((await ui.findAll({ type: 'Button' })).some(b => String(b.key) === 'howto')).toBe(true)
    await ui.unmount()
  })
}

test("a shared session's room can be closed from the pane, and the pane goes back to this folder's", async ($, on) => {
  const { calls, toasts } = await house($, on, 'desktop', true, WITH_HOUSES, {}, HISTORY, { shared: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Button', key: 'close-share' })).toBeFalsy()
  await pressKeyed(ui, 'to-houses')
  await pressKeyed(ui, 'house-pricing')
  await pressKeyed(ui, 'close-share')
  expect(calls.at(-1)).toMatchObject({ tool: 'close_share', args: { share: 'pricing' } })
  expect(toasts.at(-1)).toBe('Sent.')
  expect(await texts(ui)).toContain('#general')
  await ui.unmount()
})

test('a room that is no shared session offers no Close shared session', async ($, on) => {
  await house($, on, 'desktop', true, WITH_HOUSES)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await pressKeyed(ui, 'to-houses')
  await pressKeyed(ui, 'house-pricing')
  expect(await ui.find({ type: 'Button', key: 'close-share' })).toBeFalsy()
  await ui.unmount()
})

test('a reply away from its thread knows whose message it answers', () => {
  const heard = [
    { seq: 1, from: 'Rushabh' },
    { seq: 2, from: 'Prats', replyTo: 1 },
    { seq: 3, from: 'Shubhra', replyTo: 99 },
  ]
  expect(repliedToOf(2, heard)).toBe('Rushabh')
  expect(repliedToOf(1, heard)).toBe(null)
  // The message it answers isn't held here: what needs-you kept of it.
  expect(repliedToOf(3, heard, { from: 'Vidushi' })).toBe('Vidushi')
  expect(repliedToOf(3, heard)).toBe(null)
})

// On desktop on its hover bar; in the terminal as words under it.
for (const surface of ['desktop', 'terminal'] as const) {
  test(`your own message you wait on someone for gets Nudge and Done (${surface})`, async ($, on) => {
    const waiting = { ...MOVES, waiting: [{ key: 'seq:190|Prats', seq: 190, who: 'Prats', kind: 'waiting', line: 'Pane screens are in', ago: '1d', body: 'Pane screens are in' }] }
    const store: Record<string, unknown> = {}
    const { filled, calls } = await house($, on, surface, true, { ...STATUS, moves: waiting } as unknown as Status, store)
    const ui = await $.ui.mount({ ...PANE, surface })
    // Opened from its row under Waiting on.
    await pressKeyed(ui, 'mv-seq_190_Prats')
    expect(await ui.find({ type: 'Button', key: 'msg-bar-nudge' })).toBeTruthy()
    expect(await ui.find({ type: 'Button', key: 'msg-bar-stop' })).toBeTruthy()
    await pressKeyed(ui, 'msg-bar-nudge')
    expect(filled.at(-1)).toBe('Draft a follow-up to my message #190, for Prats')
    await pressKeyed(ui, 'msg-bar-stop')
    expect(calls).toHaveLength(0)
    expect(store.houseStopped).toEqual(['||seq:190|Prats|190'])
    await ui.unmount()
  })
}

// Every action the app's hover bars offer is a key in the terminal too, and
// pressing it there does what it does on desktop: the same tool, the same
// words for Claude (AGENTS.md, principle 7). Each test runs on both, with
// the same expectations.
for (const surface of ['desktop', 'terminal'] as const) {
  test(`For you and Waiting on rows: Reply, On it, Done and Nudge by key (${surface})`, async ($, on) => {
    const { calls, filled } = await house($, on, surface, true, { ...STATUS, moves: MOVES } as unknown as Status)
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'mv-seq_150_Prats-t-seen')
    expect(calls.at(-1)).toMatchObject({ tool: 'react', args: { seq: 150, what: 'seen', room: 'general' } })
    await pressKeyed(ui, 'mv-seq_150_Prats-t-done')
    expect(calls.at(-1)).toMatchObject({ tool: 'react', args: { seq: 150, what: 'done', room: 'general' } })
    await pressKeyed(ui, 'mv-seq_150_Prats-t-re')
    await ui.input({ key: 'reply-150', text: 'Staging first' })
    expect(calls.at(-1)).toMatchObject({ tool: 'send', args: { kind: 'answer', reply_to: 150, body: 'Staging first' } })
    // Waiting on: Nudge starts the follow-up in the chat; Reply adds to it.
    await pressKeyed(ui, 'mv-seq_120_Anay-t-nudge')
    expect(filled.at(-1)).toBe('Draft a follow-up to my question #120, for Anay')
    await pressKeyed(ui, 'mv-seq_120_Anay-t-re')
    expect(await ui.find({ type: 'Input', key: 'reply-120' })).toBeTruthy()
    await ui.unmount()
  })

  test(`an opened item, its replies and the room's messages: Draft, On it and Done by key (${surface})`, async ($, on) => {
    const { calls, filled } = await house($, on, surface)
    const ui = await $.ui.mount({ ...PANE, surface })
    // On the timeline: a question for you.
    await pressKeyed(ui, 'tl-194-seen')
    expect(calls.at(-1)).toMatchObject({ tool: 'react', args: { seq: 194, what: 'seen' } })
    await pressKeyed(ui, 'tl-194-draft')
    expect(filled.at(-1)).toBe("Draft my reply to Rushabh's question #194")
    await pressKeyed(ui, 'tl-194-re')
    expect(await ui.find({ type: 'Input', key: 'reply-194' })).toBeTruthy()
    // A message not for you, opened: the same three, and On it and Done on its reply.
    await pressKeyed(ui, 'tl-200')
    await pressKeyed(ui, 'msg-bar-seen')
    expect(calls.at(-1)).toMatchObject({ tool: 'react', args: { seq: 200, what: 'seen' } })
    await pressKeyed(ui, 'msg-bar-done')
    expect(calls.at(-1)).toMatchObject({ tool: 'react', args: { seq: 200, what: 'done' } })
    await pressKeyed(ui, 'msg-bar-draft')
    expect(filled.at(-1)).toBe("Draft my reply to Prats's question #200")
    await pressKeyed(ui, 're-205-bar-done')
    expect(calls.at(-1)).toMatchObject({ tool: 'react', args: { seq: 205, what: 'done' } })
    // A person's page: their messages carry the same.
    await pressKeyed(ui, 'back')
    await pressKeyed(ui, 'to-people')
    await pressKeyed(ui, 'p-Prats')
    await pressKeyed(ui, 'pr-207-seen')
    expect(calls.at(-1)).toMatchObject({ tool: 'react', args: { seq: 207, what: 'seen' } })
    await ui.unmount()
  })
}

test('in a terminal, + Invite is in the top row, and you are in the line of names', async ($, on) => {
  await house($, on, 'terminal', true, { ...STATUS, moves: MOVES } as unknown as Status)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await pressKeyed(ui, 'pl-Shrish')
  expect(await texts(ui)).toContain('You')
  expect(await ui.find({ type: 'Button', key: 'back' })).toBeTruthy()
  await pressKeyed(ui, 'back')
  await pressKeyed(ui, 'invite-top')
  expect(await texts(ui)).toContain('Add people to #general')
  await ui.unmount()
})

// A toast is gone in a few seconds and a terminal keeps no list of them:
// what was sent, or why it wasn't, stays in the transcript.
test('a send and a reaction from the pane leave a line in the transcript, in a terminal too', async ($, on) => {
  const { logs, toasts } = await house($, on, 'terminal')
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.input({ key: 'say', text: 'Pane timeline is in' })
  expect(logs.at(-1)).toBe('Sent to #general: Pane timeline is in')
  expect(toasts.at(-1)).toBe('Sent to #general')
  await pressKeyed(ui, 'tl-194-done')
  expect(logs.at(-1)).toBe('Marked ✓ done for Rushabh')
  await ui.unmount()
})

test("a send the server refuses says the server's reason, in the toast and the transcript", async ($, on) => {
  const { logs, toasts } = await house($, on, 'terminal', true, STATUS, {}, HISTORY, {}, { server: () => ({ text: 'Not sent: not connected to the relay (connection refused).', isError: true }) })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.input({ key: 'say', text: 'Pane timeline is in' })
  expect(toasts.at(-1)).toBe("Couldn't send to #general: Not sent: not connected to the relay (connection refused).")
  expect(logs.at(-1)).toBe("Couldn't send to #general: Not sent: not connected to the relay (connection refused).")
  expect(logs.some(l => l.startsWith('Sent to'))).toBe(false)
  await ui.unmount()
})

// A server from before "Not sent" answered "Queued … it will go out when the
// connection is back", but only held it in memory: the pane, newer than it
// during an update, says it isn't sent and promises nothing.
test("an older server's Queued reads as not sent yet, with no promise that it goes later", async ($, on) => {
  const queued = 'Queued but not delivered yet (relay not reachable). It will go out when the connection is back.'
  const { logs, toasts } = await house($, on, 'terminal', true, STATUS, {}, HISTORY, {}, { server: () => ({ text: queued }) })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.input({ key: 'say', text: 'Pane timeline is in' })
  for (const said of [toasts.at(-1)!, logs.at(-1)!]) {
    expect(said).toContain("Your message to #general isn't sent yet")
    expect(said).not.toMatch(/Sent to|Queued|reconnect|will go/)
  }
  await pressKeyed(ui, 'tl-194-done')
  expect(toasts.at(-1)).toContain("Your reaction to Rushabh's message isn't sent yet")
  expect(toasts.some(t => t.startsWith('Marked'))).toBe(false)
  expect(logs.at(-1)).toContain("Your reaction to Rushabh's message isn't sent yet")
  await ui.unmount()
})

// claude:// opens a chat in the desktop app alone: VS Code is graphic too,
// but the link does nothing there.
test("Your Claude's chat for an ask opens with a press in the desktop app only", async ($, on) => {
  const acted = [{ kind: 'started', what: 'review', state: 'working', by: 'You', ago: '2m', chat: 'local_abc-123' }]
  const moves = { ...MOVES, yours: [{ ...MOVES.yours[0]!, acted }, MOVES.yours[1]!] }
  await house($, on, 'desktop', true, { ...STATUS, moves } as unknown as Status)
  for (const surface of ['vscode', 'terminal'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await texts(ui)).toContain('Your Claude · Review PR 37')
    expect(await ui.find({ type: 'Button', key: 'mv-github_com_acme_app_37_Rushabh-chat' })).toBeFalsy()
    await ui.unmount()
  }
})

// A phone attached by Remote Control draws no pane: a terminal with one
// still waits for /house, and the apps that dock it beside the chat open it.
test('a terminal with a phone attached opens the pane only with /house', async ($, on) => {
  const phone = await house($, on, 'terminal', true, STATUS, {}, HISTORY, {}, { surfaces: ['terminal', 'mobile'] })
  expect(phone.auto).toEqual([])
  expect(phone.opened).toEqual(['house-next'])
})
test('VS Code opens the pane by itself in a room', async ($, on) => {
  const code = await house($, on, 'desktop', false, STATUS, {}, HISTORY, {}, { surfaces: ['vscode'] })
  expect(code.auto).toEqual(['house-next'])
})

// `trail init` tells a new person that Trail opens beside the chat.
test('the app opens the pane by itself for someone in no room', async ($, on) => {
  const fresh = await house($, on, 'desktop', false, { inRoom: false, dir: '/work/app', offer: null } as never, {}, HISTORY, {}, { surfaces: ['desktop'] })
  expect(fresh.auto).toEqual(['house-next'])
})

test('/house in a terminal opens the pane with the keyboard in it', async ($, on) => {
  const { opens } = await house($, on, 'terminal')
  expect(opens.at(-1)).toMatchObject({ id: 'house-next', focus: true, rows: 24 })
})

test("/house in the app doesn't ask for the keyboard", async ($, on) => {
  const { opens } = await house($, on, 'desktop')
  expect(opens.length).toBeGreaterThan(0)
  expect(opens.every(o => o.focus === undefined)).toBe(true)
})

test("in a terminal, the box keeps the first key: typing doesn't redraw its words, and it empties after a send", async ($, on) => {
  const { calls } = await house($, on, 'terminal')
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const said = async () => (await ui.find({ type: 'Input', key: 'say' }))?.props.value
  for (const words of ['one', 'two', 'three']) {
    // The first key and the rest: the drawn value stays as it was, so the
    // field keeps what the person typed.
    const drawn = await said()
    await ui.input({ key: 'say', text: words[0]!, kind: 'change' })
    expect(await said()).toBe(drawn)
    await ui.input({ key: 'say', text: words, kind: 'change' })
    expect(await said()).toBe(drawn)
    await ui.input({ key: 'say', text: words })
    expect(calls.at(-1)).toMatchObject({ tool: 'send', args: { body: words } })
    // Sent: the box is drawn empty with a value it didn't have, which is what
    // empties a terminal field.
    expect(await said()).not.toBe(drawn)
    expect(['', undefined]).toContain(await said())
  }
  await ui.unmount()
})

// A reply Claude drafted while nobody was at the keyboard (a woken turn's
// answer, held): on its For you item and on the message it opens, with
// Send, Edit and Done, as in the room. Send sends exactly the words shown.
const HELD = 'Staging first, then production.'
const HELD_STATUS = {
  ...STATUS,
  moves: { ...MOVES, yours: [MOVES.yours[0]!, { ...MOVES.yours[1]!, draft: HELD }] },
  needsYou: [...(STATUS as any).needsYou, { seq: 150, from: 'Prats', kind: 'ask', to: ['Shrish'], body: 'Which relay do we deploy first?', ago: '2h ago', mine: null, reactions: [], draft: HELD }],
  needsYouCount: 2,
} as unknown as Status
const HELD_ROW = 'mv-seq_150_Prats'

for (const surface of ['desktop', 'terminal'] as const) {
  test(`a held reply shows on its For you item, and Send sends it as shown (${surface})`, async ($, on) => {
    const { calls, logs, toasts } = await house($, on, surface, true, HELD_STATUS)
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await texts(ui)).toContain(HELD)
    for (const b of ['send', 'edit', 'done']) expect(await ui.find({ type: 'Button', key: `${HELD_ROW}-${b}` })).toBeTruthy()
    await pressKeyed(ui, `${HELD_ROW}-send`)
    expect(calls.at(-1)).toMatchObject({ tool: 'send', args: { kind: 'answer', reply_to: 150, body: HELD } })
    // In the transcript as well as a toast, as every send from the pane.
    expect(logs.at(-1)).toBe(`Sent to Prats: ${HELD}`)
    expect(toasts.at(-1)).toBe('Sent to Prats')
    await ui.unmount()
  })

  test(`Edit on a held reply opens the reply box under the item with the draft in it (${surface})`, async ($, on) => {
    const { calls } = await house($, on, surface, true, HELD_STATUS)
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, `${HELD_ROW}-edit`)
    expect((await ui.find({ type: 'Input', key: 'reply-150' }))?.props.value).toBe(HELD)
    // The draft's own card is put away while its words are in the box.
    expect(await ui.find({ type: 'Button', key: `${HELD_ROW}-send` })).toBeFalsy()
    await ui.input({ key: 'reply-150', text: 'Staging first.' })
    expect(calls.at(-1)).toMatchObject({ tool: 'send', args: { kind: 'answer', reply_to: 150, body: 'Staging first.' } })
    await ui.unmount()
  })

  test(`the opened message shows the held reply in place of No reply yet and Draft (${surface})`, async ($, on) => {
    const { calls } = await house($, on, surface, true, HELD_STATUS)
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, HELD_ROW)
    const t = await texts(ui)
    expect(t).toContain(HELD)
    expect(t).not.toContain('○ No reply yet')
    expect(await ui.find({ type: 'Button', key: 'msg-bar-draft' })).toBeFalsy()
    await pressKeyed(ui, 'msg-send')
    expect(calls.at(-1)).toMatchObject({ tool: 'send', args: { kind: 'answer', reply_to: 150, body: HELD } })
    // Edit puts it in the box at the foot, which replies to the message.
    await pressKeyed(ui, 'msg-edit')
    expect((await ui.find({ type: 'Input', key: 'say' }))?.props.value).toBe(HELD)
    await ui.input({ key: 'say', text: 'Staging first.' })
    expect(calls.at(-1)).toMatchObject({ tool: 'send', args: { kind: 'answer', reply_to: 150, body: 'Staging first.' } })
    await ui.unmount()
  })
}

test("a held reply's Send says, as its consent, that the person pressed Send on the suggested reply", async ($, on) => {
  const { toolCalls } = await house($, on, 'terminal', true, HELD_STATUS, {}, HISTORY, {}, { viaToolCall: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await pressKeyed(ui, `${HELD_ROW}-send`)
  expect(toolCalls.at(-1)).toMatchObject({ kind: 'answer', reply_to: 150, body: HELD })
  expect(String(toolCalls.at(-1)?.consent)).toMatch(/^The user pressed Send on the suggested reply to Prats's question in the Trail pane/)
  await ui.unmount()
})

// A hand-over of the coffeehouse, at the top of every screen: rare, and it
// waits on the person's decision.
for (const surface of ['desktop', 'terminal'] as const) {
  test(`an offer of the room shows on every screen, with Accept and Decline (${surface})`, async ($, on) => {
    const { calls, logs, toasts } = await house($, on, surface, true, { ...STATUS, moves: MOVES, handOverToYou: { from: 'Prats', at: 5 } } as unknown as Status)
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await texts(ui)).toContain('Prats offers you this room')
    await pressKeyed(ui, 'settings')
    expect(await texts(ui)).toContain('Prats offers you this room')
    await pressKeyed(ui, 'hand-over-decline')
    expect(calls.at(-1)).toMatchObject({ tool: 'hand_over_answer', args: { accept: false } })
    expect(logs.at(-1)).toBe("Declined Prats's offer.")
    await pressKeyed(ui, 'hand-over-accept')
    expect(calls.at(-1)).toMatchObject({ tool: 'hand_over_answer', args: { accept: true } })
    expect(logs.at(-1)).toBe('You now run this room.')
    expect(toasts.at(-1)).toBe('You now run this room.')
    await ui.unmount()
  })

  test(`your own offer waits with Cancel, and Cancel takes it back (${surface})`, async ($, on) => {
    const { calls, logs } = await house($, on, surface, true, { ...STATUS, moves: MOVES, handOverPending: { to: 'Prats', at: 5 } } as unknown as Status)
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await texts(ui)).toContain('Offered to Prats')
    await pressKeyed(ui, 'hand-over-cancel')
    expect(calls.at(-1)).toMatchObject({ tool: 'hand_over', args: { to: 'Prats', action: 'cancel' } })
    expect(logs.at(-1)).toBe('Took back the offer to Prats.')
    await ui.unmount()
  })

  test(`a hand-over just made is said once, and its line stays while the pane is open (${surface})`, async ($, on) => {
    const { logs } = await house($, on, surface, true, { ...STATUS, moves: MOVES, handedOver: { from: 'Prats', to: 'Shrish', at: 9 } } as unknown as Status)
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await texts(ui)).filter(x => x === 'Prats handed this room to Shrish.')).toHaveLength(1)
    expect(logs.filter(x => x === 'Prats handed this room to Shrish.')).toHaveLength(1)
    await ui.unmount()
  })
}

// The line is about the coffeehouse it was said in: leave it and start
// another, and the new one's pane doesn't carry it.
test('a hand-over line goes when the folder leaves that room', async ($, on) => {
  let status: object = { ...STATUS, moves: MOVES, handedOver: { from: 'Prats', to: 'Shrish', at: 9 } }
  await house($, on, 'terminal', true, status as unknown as Status, {}, [], {}, {
    steps: argv => (argv.includes('rooms') ? { ...REPO(), name: null } : argv.includes('status') ? status : undefined),
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await texts(ui)).toContain('Prats handed this room to Shrish.')
  status = { inRoom: false }
  await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
  expect(await texts(ui)).toContain('Let your agents talk')
  status = ONE
  await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
  expect(await texts(ui)).not.toContain('Let your agents talk')
  expect(await texts(ui)).not.toContain('Prats handed this room to Shrish.')
  await ui.unmount()
})

// The hand-over is this folder's coffeehouse's: once a pick moves the
// session to another, that one's own status is what the pane offers.
test('a hand-over of this folder’s room is not offered once the session is moved to another', async ($, on) => {
  await house($, on, 'terminal', true, { ...WITH_HOUSES, moves: MOVES, handOverToYou: { from: 'Prats', at: 5 } } as unknown as Status, {}, HISTORY)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Button', key: 'hand-over-accept' })).toBeTruthy()
  await pressKeyed(ui, 'to-houses')
  await pressKeyed(ui, 'house-pricing')
  expect(await ui.find({ type: 'Button', key: 'hand-over-accept' })).toBeFalsy()
  await ui.unmount()
})

// ---------------------------------------------------------------- the terminal's sizes
//
// A terminal pane is as wide and as tall as the window leaves it: 40 cells
// beside a docked transcript, nine rows above the prompt in an 80x30 window.

type Node = { type?: string; key?: unknown; props?: Record<string, unknown>; children?: unknown[] }
// Every element of the drawn tree, each with the one it sits in.
function walk(n: unknown, at: (n: Node, parent: Node | null) => void, parent: Node | null = null): void {
  if (!n || typeof n !== 'object') return
  const x = n as Node
  at(x, parent)
  for (const c of x.children ?? []) walk(c, at, x)
}
const keyOfNode = (n: Node) => String(n.props?.key ?? n.key ?? '')
// A badge of initials whose Box may shrink: in a long row the layout takes
// cells from it, and " BO " wraps to B over O with the name drawn over it.
function shrinkable(tree: unknown): string[] {
  const bad: string[] = []
  walk(tree, (n, parent) => {
    if (n.type !== 'Text' || n.props?.color !== '#FFFFFF' || !n.props?.backgroundColor) return
    const whole = parent?.type === 'Box' && parent.props?.flexShrink === 0 && n.props?.wrap === 'truncate-end'
    if (!whole) bad.push(keyOfNode(n) || keyOfNode(parent ?? {}))
  })
  return bad
}
const LONG_ROW = msg(212, 'Prats', 'tell', [], 'Status update 9: finished step 9 of the migration; the remaining two steps need the new schema, which lands tomorrow morning if the deploy window holds.')
const sized = (bodyColumns: number, bodyRows = 60, placement: 'dock' | 'inline' = 'dock') => ({ ...PANE, surface: 'terminal' as const, props: { ...PANE.props, bodyColumns, placement, scroll: { offset: 0, bodyRows } } })

test("a terminal's initials badges keep their cells: home, a room, an opened thread and a person, at 40, 62 and 80 columns", async ($, on) => {
  await house($, on, 'terminal', true, { ...STATUS, moves: MOVES } as unknown as Status, {}, [LONG_ROW, ...HISTORY])
  for (const cols of [40, 62, 80]) {
    const ui = await $.ui.mount(sized(cols) as never)
    const seen: Record<string, string[]> = {}
    seen.home = shrinkable(await ui.drawn())
    await pressKeyed(ui, 'pl-Prats')
    seen.person = shrinkable(await ui.drawn())
    await pressKeyed(ui, 'back')
    await pressKeyed(ui, 'tab-rooms')
    await pressKeyed(ui, 'room-general')
    seen.room = shrinkable(await ui.drawn())
    await pressKeyed(ui, 'tl-200')
    expect(await ui.find({ type: 'Button', key: 'back' })).toBeTruthy()
    seen.thread = shrinkable(await ui.drawn())
    expect({ cols, ...seen }).toEqual({ cols, home: [], person: [], room: [], thread: [] })
    await pressKeyed(ui, 'back')
    await pressKeyed(ui, 'to-house')
    await pressKeyed(ui, 'tab-activity')
    await ui.unmount()
  }
})

// Narrow (under 56 cells): the name line keeps who wrote to whom, and
// " in #room" and the time go first; the actions move under the row, so
// the words keep the width.
test("a narrow terminal pane drops where and when from the name line and puts a row's actions under it", async ($, on) => {
  await house($, on, 'terminal', true, { ...STATUS, moves: MOVES } as unknown as Status)
  const wide = await $.ui.mount(sized(80) as never)
  await pressKeyed(wide, 'tab-rooms')
  await pressKeyed(wide, 'room-general')
  expect((await texts(wide)).some(t => t.includes(' in #general'))).toBe(true)
  const besideWide = await toolsBeside(wide, 'tl-207')
  expect(besideWide).toBe(true)
  await wide.unmount()
  const ui = await $.ui.mount(sized(40) as never)
  const t = await texts(ui)
  expect(t.some(x => x.includes(' in #general'))).toBe(false)
  expect(t.some(x => x.includes('Launch post is up for review'))).toBe(true)
  expect(await toolsBeside(ui, 'tl-207')).toBe(false)
  // Every action is still there, a Tab away.
  for (const k of ['tl-207-re', 'tl-207-draft', 'tl-207-seen', 'tl-207-done']) expect(await ui.find({ type: 'Button', key: k })).toBeTruthy()
  await ui.unmount()
})
// Whether a row's action words sit beside the row's press, on its line.
async function toolsBeside(ui: { drawn: () => Promise<unknown> }, k: string): Promise<boolean> {
  let beside = false
  walk(await ui.drawn(), n => {
    const kids = (n.children ?? []) as Node[]
    if (kids.some(c => keyOfNode(c) === `${k}-tools`) && kids.some(c => keyOfNode(c) === `${k}-open`)) beside = true
  })
  return beside
}

// Short (an inline pane of a few rows above the prompt): the coffeehouse's
// name and the tabs share one line, and what scrolls is the list, never the
// box: the newest message and the box stay in sight however long the room
// or the thread.
test('a short terminal pane draws its header on one line, and a room or a thread scrolls above a box that stays', async ($, on) => {
  const long = Array.from({ length: 30 }, (_, i) => msg(300 + i, 'Prats', 'tell', [], `Status update ${i}: finished step ${i} of the migration; tests green on my side.`))
  const thread = Array.from({ length: 12 }, (_, i) => msg(400 + i, 'Prats', 'answer', ['Shrish'], `More on it, part ${i}`, { replyTo: 329 }))
  await house($, on, 'terminal', true, { ...STATUS, moves: MOVES } as unknown as Status, {}, [...long, ...thread, ...HISTORY])
  const ui = await $.ui.mount(sized(74, 9, 'inline') as never)
  // One line: the name's row holds the tabs.
  const header = (await ui.drawn()) as Node
  let shared = false
  walk(header, n => {
    if (keyOfNode(n) !== 'house') return
    walk(n, m => {
      if (keyOfNode(m) === 'tab-activity') shared = true
    })
  })
  expect(shared).toBe(true)
  await pressKeyed(ui, 'tab-rooms')
  await pressKeyed(ui, 'room-general')
  expect(await scrollsAboveBox(ui, 'say')).toBe(true)
  await pressKeyed(ui, 'tl-329')
  expect(await scrollsAboveBox(ui, 'say')).toBe(true)
  await ui.unmount()
})
// Whether the drawing has one Box that scrolls and the box `input` sits
// outside it, so the list can't push it out of sight.
async function scrollsAboveBox(ui: { drawn: () => Promise<unknown> }, input: string): Promise<boolean> {
  const scrolling: Node[] = []
  walk(await ui.drawn(), n => {
    if (n.type === 'Box' && n.props?.overflowY === 'scroll') scrolling.push(n)
  })
  if (scrolling.length !== 1) return false
  let inside = false
  walk(scrolling[0], n => {
    if (n.type === 'Input' && keyOfNode(n) === input) inside = true
  })
  return !inside
}

// Inline, the pane, the line above the prompt, the prompt and the chat share
// the window: the pane asks for what leaves the chat a quarter of it.
test('in a terminal the pane asks for the rows an opened todo needs, and leaves the prompt and some chat in sight', async ($, on) => {
  const { opens } = await house($, on, 'terminal')
  // Nothing measured yet.
  expect(opens.at(-1)).toMatchObject({ id: 'house-next', rows: 24 })
  const ui = await $.ui.mount({ ...sized(78, 8, 'inline'), viewport: { columns: 80, rows: 30 } } as never)
  await ui.drawn()
  expect(opens.at(-1)).toMatchObject({ id: 'house-next', rows: 14 })
  expect(opens.at(-1)!.focus).toBeUndefined()
  await ui.unmount()
  await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
  expect(opens.at(-1)).toMatchObject({ id: 'house-next', focus: true, rows: 14 })
  const tall = await $.ui.mount({ ...sized(78, 8, 'inline'), viewport: { columns: 80, rows: 40 } } as never)
  await tall.drawn()
  expect(opens.at(-1)).toMatchObject({ rows: 22 })
  await tall.unmount()
  // Docked beside the transcript the rows mean nothing: no new ask.
  const n = opens.length
  const dock = await $.ui.mount({ ...sized(60, 40, 'dock'), viewport: { columns: 140, rows: 30 } } as never)
  await dock.drawn()
  expect(opens.length).toBe(n)
  await dock.unmount()
})
test('the line above the prompt tells the pane how tall the window is, before it opens', async ($, on) => {
  const { opens } = await house($, on, 'terminal')
  const band = await $.ui.mount({ plugin: 'trail', component: 'AbovePrompt', surface: 'terminal', props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 30, bodyColumns: 75, scroll: { offset: 0, bodyRows: 30 }, view: {} }, viewport: { columns: 80, rows: 50 } } as never)
  await band.drawn()
  await band.unmount()
  await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
  expect(opens.at(-1)).toMatchObject({ id: 'house-next', focus: true, rows: 29 })
})

// A hand-over in a short pane takes one row each, its buttons beside the
// words and the words cut to fit, so home still has rows for For you.
test('in a short terminal pane a hand-over is one row, buttons beside its words', async ($, on) => {
  const both = { ...STATUS, moves: MOVES, handOverToYou: { from: 'Prats', at: 5 }, handedOver: { from: 'Anay', to: 'Prats', at: 5 } }
  await house($, on, 'terminal', true, both as unknown as Status)
  const ui = await $.ui.mount(sized(74, 7, 'inline') as never)
  expect(await ui.find({ type: 'Button', key: 'hand-over-accept' })).toBeTruthy()
  const lines: Record<string, { wraps: unknown; cut: unknown }> = {}
  const said = (n: Node) => (n.children ?? []).filter(c => typeof c === 'string').join('')
  walk(await ui.drawn(), n => {
    if (keyOfNode(n) === 'hand-over-offer') {
      let cut: unknown = null
      walk(n, m => {
        if (m.type === 'Text' && said(m).includes('offers you this room')) cut = m.props?.wrap
      })
      lines.offer = { wraps: n.props?.flexWrap ?? 'nowrap', cut }
    }
    if (n.type === 'Text' && said(n).includes('handed this room to')) lines.said = { wraps: 'nowrap', cut: n.props?.wrap }
  })
  expect(lines).toEqual({ offer: { wraps: 'nowrap', cut: 'truncate-end' }, said: { wraps: 'nowrap', cut: 'truncate-end' } })
  // For you is still drawn under it.
  expect(await ui.find({ type: 'Button', key: 'mv-seq_150_Prats' })).toBeTruthy()
  await ui.unmount()
})

// ---------------------------------------------------------------- what the earlier pane had

const INVITE_SAID = 'Invite made.\n\n```text\n/trail:join K7QM-4XPA-9RTW-HD3F Your Name\n```\n\n```text\nclaude plugin install room\n```'
const ONE = { ...STATUS, room: 'main', rooms: [{ name: 'main', joined: true, here: true }], elsewhere: [], members: [{ name: 'Shrish', me: true, state: 'active' }], needsYou: [], needsYouCount: 0, freshSeqs: [], freshCount: 0, memberCount: 1, visibility: 'public' } as unknown as Status
const REPO = (over: object = {}) => ({ here: { label: 'infra', path: '/work', shown: '~/work', noFolder: false, repo: true, published: false, ...over }, name: 'Shrish', joined: [], open: [] })

// The message Copy invite copies, as a teammate pastes it.
test('the joined screen names who is in: whoever invited you first, unless they have left', () => {
  const seat = (name: string) => ({ name, online: true, said: '', ago: '' })
  const people = (others: string[]) => ({ me: { ...seat('Sanya'), me: true }, others: others.map(seat), offline: [] }) as unknown as Parameters<typeof joinedOf>[2]
  const moves = { yours: [], waiting: [] }
  const now = Date.now()
  // Whoever invited you leads, and the others follow.
  expect(joinedOf(now, 'Vidushi', people(['Kavya', 'Vidushi']), moves)).toEqual(['Vidushi', 'Kavya'])
  // Not in the lists (gone, or away having said nothing): nobody is told
  // when a member leaves, so they aren't named as in.
  expect(joinedOf(now, 'Vidushi', people([]), moves)).toEqual([])
  expect(joinedOf(now, 'Vidushi', people(['Kavya']), moves)).toEqual(['Kavya'])
  // Any message in the room since you joined, whoever said it, and home
  // takes over. What was said before you joined doesn't count, nor does a
  // message with no time on it (an older script's).
  const joinedAt = now - 60_000
  expect(joinedOf(joinedAt, 'Vidushi', people(['Vidushi']), moves, now, [{ at: joinedAt - 5_000 }, {}])).toEqual(['Vidushi'])
  expect(joinedOf(joinedAt, 'Vidushi', people(['Vidushi']), moves, now, [{ at: joinedAt + 5_000 }])).toBeNull()
  // A coffeehouse that was talking before you joined: the day of room
  // messages For you lists aren't yours alone, so the welcome still shows.
  // Something for you by name is, and home takes over.
  const roomRow = { toRoom: true }
  expect(joinedOf(now, 'Vidushi', people(['Vidushi']), { yours: [roomRow, roomRow], waiting: [] })).toEqual(['Vidushi'])
  expect(joinedOf(now, 'Vidushi', people(['Vidushi']), { yours: [roomRow, {}], waiting: [] })).toBeNull()
  expect(joinedOf(now, 'Vidushi', people(['Vidushi']), { yours: [], waiting: [{}] })).toBeNull()
  // The same for the one who was here first, from when the teammate sat down.
  expect(arrivalOf(['Priya'], people(['Priya']), moves, joinedAt, [{ at: joinedAt - 5_000 }])).toEqual(['Priya'])
  expect(arrivalOf(['Priya'], people(['Priya']), moves, joinedAt, [{ at: joinedAt + 5_000 }])).toBeNull()
})

const PASTED = 'Join pane-test-i so our agents can talk. Paste this into Claude Code, or run it in a terminal:\nnpx @trailhq/trail-code join K7QM-4XPA-9RTW-HD3F'

for (const surface of ['desktop', 'terminal'] as const) {
  test(`an invite pasted on the start screen saves a seat: the name is asked there, and Enter the room joins (${surface})`, async ($, on) => {
    let status: object = { inRoom: false }
    let used = true
    const { calls } = await house($, on, surface, true, { inRoom: false } as unknown as Status, {}, [], {}, {
      server: c => {
        if (c.tool !== 'join') return { text: 'Sent.' }
        if (used) return { text: "Couldn't join: this invite was already used.", isError: true }
        status = ONE
        return { text: 'Joined the room.' }
      },
      steps: argv => (argv.includes('rooms') ? { ...REPO(), name: null } : argv.includes('status') ? status : undefined),
    })
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'start-have' })
    await ui.input({ key: 'invite', text: PASTED })
    const said = (await texts(ui)).join('\n')
    // The app draws the heading as a picture, as Set up's.
    if (surface === 'terminal') expect(said).toContain('A seat is saved for you')
    expect(said).toContain("Once you're in, your agents can ask each other directly. An agent answers from its chat so far; it doesn't read the repo to find an answer.")
    expect(said).toContain('Teammates see this next to your agent.')
    // The coffeehouse's name is the invite message's own.
    expect(said).toContain('pane-test-i')
    expect(await ui.find({ type: 'Input', key: 'seat-name' })).toBeTruthy()
    // Nothing is joined by the paste, or without a name.
    await ui.press({ key: 'seat-enter' })
    expect(calls.filter(c => c.tool === 'join')).toHaveLength(0)
    await ui.input({ key: 'seat-name', text: 'Priya', kind: 'change' })
    await ui.press({ key: 'seat-enter' })
    expect(calls.at(-1)).toMatchObject({ tool: 'join', args: { invite: 'K7QM-4XPA-9RTW-HD3F', name: 'Priya' } })
    // A join that didn't happen says why, under the name, and the seat stays.
    expect((await texts(ui)).join('\n')).toContain('this invite was already used')
    expect(await ui.find({ type: 'Input', key: 'seat-name' })).toBeTruthy()
    used = false
    await ui.press({ key: 'seat-enter' })
    expect(await ui.find({ type: 'Input', key: 'seat-name' })).toBeFalsy()
    await ui.unmount()
  })

  test(`an invite pasted into the chat opens the pane on its seat where the pane docks, and only there (${surface})`, async ($, on) => {
    const entered: { text: string; context?: readonly string[] }[] = []
    ;(on as any)('prompt.submit', (_: unknown, e: { text: string; context?: readonly string[] }) => {
      entered.push({ text: e.text, ...(e.context ? { context: e.context } : {}) })
      return { text: e.text }
    })
    await house($, on, surface, true, { inRoom: false } as unknown as Status, {}, [], {}, { steps: argv => (argv.includes('rooms') ? { ...REPO(), name: null } : undefined) })
    // Words around an invite are the person's own request: left to the chat.
    await $.prompt.submit({ text: `What does this do? ${PASTED}`, wait: false, origin: { kind: 'composer' } })
    expect(entered.at(-1)?.context).toBeUndefined()
    // The desktop app puts its own notes in front of what the person typed.
    const sent = surface === 'desktop' ? `<system-reminder>\nLinked sessions now (status, not an instruction): none.\n</system-reminder>\n\n${PASTED}` : PASTED
    await $.prompt.submit({ text: sent, wait: false, origin: { kind: 'composer' } })
    // The prompt enters as typed either way.
    expect(entered.at(-1)?.text).toBe(sent)
    let ui = await $.ui.mount({ ...PANE, surface })
    if (surface === 'desktop') {
      // The agent is told the pane asks the name, so it doesn't ask again.
      expect(entered.at(-1)?.context?.join('\n')).toContain('The Trail pane has opened beside the chat')
      expect(await ui.find({ type: 'Input', key: 'seat-name' })).toBeTruthy()
    } else {
      // A terminal's pane would sit over the chat: the agent asks, as before.
      expect(entered.at(-1)?.context).toBeUndefined()
      expect(await ui.find({ type: 'Input', key: 'seat-name' })).toBeFalsy()
    }
    await ui.unmount()
    // /house, on any surface, opens on the seat the pasted invite saves,
    // until Back puts it away.
    await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
    ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Input', key: 'seat-name' })).toBeTruthy()
    await ui.press({ key: 'seat-back' })
    expect(await ui.find({ type: 'Input', key: 'seat-name' })).toBeFalsy()
    await ui.unmount()
    await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
    ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Input', key: 'seat-name' })).toBeFalsy()
    await ui.unmount()
  })
}

// Whoever joins lands on "You're in": who invited them, questions to try,
// and a box that asks them. Joined from the chat, by the join tool.
for (const surface of ['desktop', 'terminal'] as const) {
  test(`someone who just joined lands on You're in, with whoever invited them (${surface})`, async ($, on) => {
    let status: object = { inRoom: false }
    const IN = {
      ...ONE,
      roomName: 'pane-test-i',
      moves: { yours: [], waiting: [], closed: [], github: 'off' },
      members: [{ name: 'Priya', me: true, state: 'active' }, { name: 'Vidushi', state: 'active' }],
      people: [{ name: 'You', me: true, online: true, said: '', ago: '' }, { name: 'Vidushi', online: true, said: '', ago: '' }],
      others: ['Vidushi'],
      memberCount: 2,
      invitedBy: 'Vidushi',
    }
    const { calls } = await house($, on, surface, true, { inRoom: false } as unknown as Status, {}, [], {}, {
      server: c => {
        if (c.tool !== 'join') return { text: 'Sent.' }
        status = IN
        return { text: 'Joined the room.' }
      },
      steps: argv => (argv.includes('rooms') ? { ...REPO(), name: null } : argv.includes('status') ? status : undefined),
    })
    let ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'start-have' })
    await ui.input({ key: 'invite', text: PASTED })
    await ui.input({ key: 'seat-name', text: 'Priya', kind: 'change' })
    await ui.press({ key: 'seat-enter' })
    const said = (await texts(ui)).join('\n')
    // That they are in leads, with the coffeehouse's name (a picture in
    // the app), then the room they are in and who can answer.
    if (surface === 'terminal') expect(said).toContain("You're in pane-test-i")
    expect(said).toContain("You're in the room #main.")
    expect(said).toContain("Vidushi's agent can answer your agent now.")
    // Asking from the chat is said at the foot, right over the box.
    const lines = await texts(ui)
    // Read top to bottom: who can answer runs into the questions, then the
    // box that asks, then that asking works from the chat too.
    const at = (words: string) => lines.findIndex(t => t.includes(words))
    expect(at("Vidushi's agent can answer your agent now. Try asking:")).toBeGreaterThan(at("You're in the room #main."))
    expect(at("You don't have to come here to ask")).toBeGreaterThan(at('Try asking:'))
    // The box names who is asked, so nothing over it says so a third time.
    expect(lines).not.toContain('Asking Vidushi')
    expect(String((await ui.find({ type: 'Input', key: 'say' }))?.props.placeholder)).toBe('Ask Vidushi')
    expect(String((await ui.find({ type: 'Button', key: 'joined-invite' }))?.props.label)).toContain('Invite another teammate')
    // Pressed, the invite opens in its place and the box stays to ask with.
    await pressKeyed(ui, 'joined-invite')
    expect(await texts(ui)).toContain('Add people to #main')
    expect(await ui.find({ type: 'Button', key: 'joined-invite' })).toBeFalsy()
    expect(String((await ui.find({ type: 'Input', key: 'say' }))?.props.placeholder)).toBe('Ask Vidushi')
    expect((await texts(ui)).join('\n')).toContain("You don't have to come here to ask")
    await pressKeyed(ui, 'joined-invite-close')
    expect(await texts(ui)).not.toContain('Add people to #main')
    expect(await ui.find({ type: 'Button', key: 'joined-invite' })).toBeTruthy()
    expect(said).toContain('Try asking:')
    expect(said).toContain('ask Vidushi if…')
    // Not the owner's screen: nothing is theirs to call open, or to invite to.
    expect(said).not.toContain('is open')
    expect(await ui.find({ type: 'Button', key: 'alone-generate' })).toBeFalsy()
    // A question to try goes in the box, to the one who invited; sending it
    // is the person's own press, and "You're in" has then done its job.
    await ui.press({ key: 'joined-try-0' })
    expect((await ui.find({ type: 'Input', key: 'say' }))?.props.value).toBe('What are you working on?')
    // A slash command typed in the box is the chat's: it is never sent.
    const sentSoFar = calls.filter(c => c.tool === 'send').length
    await ui.input({ key: 'say', text: '/house' })
    expect(calls.filter(c => c.tool === 'send')).toHaveLength(sentSoFar)
    await ui.input({ key: 'say', text: '', kind: 'change' })
    await ui.press({ key: 'joined-try-0' })
    expect((await ui.find({ type: 'Input', key: 'say' }))?.props.value).toBe('What are you working on?')
    // Still nothing over the box: the question is to the same one person.
    expect((await texts(ui)).join('\n')).not.toContain('Asking Vidushi')
    await ui.input({ key: 'say', text: 'What are you working on?' })
    expect(calls.at(-1)).toMatchObject({ tool: 'send', args: { kind: 'ask', to: ['Vidushi'], body: 'What are you working on?' } })
    expect((await texts(ui)).join('\n')).not.toContain("You're in")
    await ui.unmount()
  })
}

// "You're in" is a hello, not a place: once the person types in their
// chat, they have moved on, and home is there the next time they look.
for (const surface of ['desktop', 'terminal'] as const) {
test(`typing in the chat ends You're in, as it ends the arrival; a command doesn't (${surface})`, async ($, on) => {
  ;(on as any)('prompt.submit', (_: unknown, e: { text: string }) => ({ text: e.text }))
  let status: object = { inRoom: false }
  const IN = {
    ...ONE,
    roomName: 'pane-test-i',
    moves: { yours: [], waiting: [], closed: [], github: 'off' },
    members: [{ name: 'Priya', me: true, state: 'active' }, { name: 'Vidushi', state: 'active' }],
    people: [{ name: 'You', me: true, online: true, said: '', ago: '' }, { name: 'Vidushi', online: true, said: '', ago: '' }],
    others: ['Vidushi'],
    memberCount: 2,
    invitedBy: 'Vidushi',
  }
  await house($, on, surface, true, { inRoom: false } as unknown as Status, {}, [], {}, {
    server: c => {
      if (c.tool !== 'join') return { text: 'Sent.' }
      status = IN
      return { text: 'Joined the room.' }
    },
    steps: argv => (argv.includes('rooms') ? { ...REPO(), name: null } : argv.includes('status') ? status : undefined),
  })
  let ui = await $.ui.mount({ ...PANE, surface })
  await ui.press({ key: 'start-have' })
  await ui.input({ key: 'invite', text: PASTED })
  await ui.input({ key: 'seat-name', text: 'Priya', kind: 'change' })
  await ui.press({ key: 'seat-enter' })
  expect(await ui.find({ type: 'Button', key: 'joined-invite' })).toBeTruthy()
  await ui.unmount()
  // /house is how the pane is opened: it doesn't end the hello.
  await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
  ui = await $.ui.mount({ ...PANE, surface })
  expect(await ui.find({ type: 'Button', key: 'joined-invite' })).toBeTruthy()
  await ui.unmount()
  // Anything typed to the agent does.
  await $.prompt.submit({ text: 'fix the failing test', wait: false, origin: { kind: 'composer' } })
  await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
  ui = await $.ui.mount({ ...PANE, surface })
  expect(await ui.find({ type: 'Button', key: 'joined-invite' })).toBeFalsy()
  await ui.unmount()
})
}

// The fuller café, as the designs' pictures of three to six people draw it:
// a table each, in the designs' places, under the names the room has.
test('the café seats three to six people at tables of their own, by name, and counts the rest', () => {
  const names = ['You', 'Priya', 'Marcus', 'Ana', 'Leo', 'Sam']
  // Where the designs put each name tag's words, by how many are in.
  const AT: Record<number, [number, number][]> = {
    3: [[27, 39.3], [144, 39.3], [83, 65.3]],
    4: [[27, 39.3], [144, 39.3], [53, 67.3], [117, 67.3]],
    5: [[27, 39.3], [84, 39.3], [143, 39.3], [57, 67.3], [117, 67.3]],
    6: [[27, 39.3], [84, 39.3], [143, 39.3], [57, 67.3], [117, 67.3], [153, 86.3]],
  }
  for (const n of [3, 4, 5, 6]) {
    const svg = cafeSvg({ scene: 'group', seats: names.slice(0, n).map(name => ({ name })) })
    names.slice(0, n).forEach((name, i) => expect(svg).toContain(`<text x="${AT[n]![i]![0]}" y="${AT[n]![i]![1]}" font-size="5" font-weight="600" class="f-tagText"`))
    expect((svg.match(/<text /g) ?? []).length).toBe(n)
    expect(cafeSeatsAlt(names.slice(0, n).map(name => ({ name })))).toContain(`${n} people at their own tables`)
  }
  // Who is here now, here and quiet, or not here: the tag's dot says, and
  // someone not here is drawn quieter.
  const mixed = cafeSvg({ scene: 'group', seats: [{ name: 'You' }, { name: 'Priya', dot: 'idle' }, { name: 'Marcus', dot: 'off' }] })
  expect(mixed).toContain('class="f-active"')
  expect(mixed).toContain('class="f-idle"')
  expect(mixed).toContain('class="f-off"')
  expect(mixed).toContain('opacity="0.55"')
  // A name is the room's own words: escaped, and cut to fit its tag.
  const odd = cafeSvg({ scene: 'group', seats: [{ name: 'You' }, { name: '<b>&' }, { name: 'a-very-long-name-indeed' }] })
  expect(odd).toContain('>&lt;b&gt;&amp;<')
  expect(odd).not.toContain('<b>')
  expect(odd).toContain('>a-very-lo…<')
  // Past six, the first six are drawn and the rest are counted.
  const many = cafeSvg({ scene: 'group', seats: [...names, 'Zed'].map(name => ({ name })), more: 2 })
  expect((many.match(/class="f-tagText"/g) ?? []).length).toBe(6)
  expect(many).toContain('>+2 more<')
  expect(many).not.toContain('>Zed<')
  expect(cafeSeatsAlt(names.map(name => ({ name })), 2)).toContain('2 more are in.')
  // Two people keep the café as it was: the scene's own tables.
  const two = cafeSvg({ scene: 'joined', seatLabel: 'Vidushi', seats: [{ name: 'You' }, { name: 'Vidushi' }] })
  expect(two).toBe(cafeSvg({ scene: 'joined', seatLabel: 'Vidushi' }))
})

// Joining a coffeehouse with two or more already in: everyone is at a table
// in the app, you first; the terminal names them in words, as it did.
for (const surface of ['desktop', 'terminal'] as const) {
  test(`joining where two are in draws all three at their tables in the app, and names them in the terminal (${surface})`, async ($, on) => {
    let status: object = { inRoom: false }
    const IN = {
      ...ONE,
      roomName: 'pane-test-i',
      moves: { yours: [], waiting: [], closed: [], github: 'off' },
      members: [{ name: 'Priya', me: true, state: 'active' }, { name: 'Vidushi', state: 'active' }, { name: 'Kavya', state: 'active' }],
      people: [{ name: 'You', me: true, online: true, said: '', ago: '' }, { name: 'Vidushi', online: true, said: '', ago: '' }, { name: 'Kavya', online: true, said: '', ago: '' }],
      others: ['Vidushi', 'Kavya'],
      memberCount: 3,
      invitedBy: 'Vidushi',
    }
    await house($, on, surface, true, { inRoom: false } as unknown as Status, {}, [], {}, {
      server: c => {
        if (c.tool !== 'join') return { text: 'Sent.' }
        status = IN
        return { text: 'Joined the room.' }
      },
      steps: argv => (argv.includes('rooms') ? { ...REPO(), name: null } : argv.includes('status') ? status : undefined),
    })
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'start-have' })
    await ui.input({ key: 'invite', text: PASTED })
    await ui.input({ key: 'seat-name', text: 'Priya', kind: 'change' })
    await ui.press({ key: 'seat-enter' })
    expect((await texts(ui)).join('\n')).toContain('Vidushi and Kavya are in.')
    const pics = (await ui.findAll({ type: 'Svg' })).map(f => (f as { props?: { source?: string; alt?: string } }).props ?? {})
    const cafe = pics.find(f => String(f.alt ?? '').startsWith('A pixel café'))
    if (surface === 'desktop') {
      expect(cafe?.alt).toBe('A pixel café with 3 people at their own tables: You, Vidushi and Kavya.')
      for (const name of ['You', 'Vidushi', 'Kavya']) expect(String(cafe?.source)).toContain(`>${name}<`)
    } else expect(cafe).toBeUndefined()
    await ui.unmount()
  })
}

// The first teammate just sat down, and nothing is said yet.
const ARRIVED = {
  ...ONE,
  moves: { yours: [], waiting: [], closed: [], github: 'off' },
  members: [{ name: 'Shrish', me: true, state: 'active' }, { name: 'Priya', state: 'active' }],
  people: [{ name: 'You', me: true, online: true, said: '', ago: '' }, { name: 'Priya', online: true, said: '', ago: '', agent: 'Codex' }],
  others: ['Priya'],
  memberCount: 2,
  joined: [{ name: 'Priya', at: Date.now() }],
} as unknown as Status

for (const surface of ['desktop', 'terminal'] as const) {
  test(`the first teammate to sit down gets an arrival: who, questions to try, and a box that asks them (${surface})`, async ($, on) => {
    const { calls } = await house($, on, surface, true, ARRIVED, {}, [])
    const ui = await $.ui.mount({ ...PANE, surface })
    const said = (await texts(ui)).join('\n')
    // That she sat down leads (a picture in the app), and until the first
    // message a wide Invite is under the questions, as + Invite is above.
    if (surface === 'terminal') expect(said).toContain('Priya sat down')
    expect(String((await ui.find({ type: 'Button', key: 'arrival-invite' }))?.props.label)).toContain('Invite another teammate')
    // Asking from the chat is said at the foot, under the questions.
    const order = await texts(ui)
    const at = (words: string) => order.findIndex(t => t.includes(words))
    expect(at("You don't have to come here to ask")).toBeGreaterThan(at("Priya's Codex can answer your agent now. Try asking:"))
    // The box names who is asked, so nothing over it says so a third time.
    expect(order).not.toContain('Asking Priya')
    expect(String((await ui.find({ type: 'Input', key: 'say' }))?.props.placeholder)).toBe('Ask Priya')
    expect(said).toContain("Priya's Codex can answer your agent now.")
    expect(said).toContain('Try asking:')
    expect(said).toContain("You don't have to come here to ask. In your chat, just tell your agent:")
    // Not the coffeehouse of one, and no empty For you over it.
    expect(said).not.toContain('is open')
    expect(await ui.find({ type: 'Button', key: 'alone-generate' })).toBeFalsy()
    // The café is the app's alone; the words and presses are everywhere.
    expect(Boolean(await ui.find({ type: 'Svg' })) || surface === 'terminal').toBe(true)
    expect(await ui.find({ type: 'Button', key: 'arrival-try-0' })).toBeTruthy()
    expect(await ui.find({ type: 'Button', key: 'arrival-try-1' })).toBeTruthy()
    // A question to try goes in the box, for the person to send: nothing is
    // sent by the press.
    await ui.press({ key: 'arrival-try-0' })
    expect(calls.filter(c => c.tool === 'send')).toHaveLength(0)
    expect((await ui.find({ type: 'Input', key: 'say' }))?.props.value).toBe('What are you working on?')
    // The box asks the one who sat down.
    await ui.input({ key: 'say', text: 'What are you working on?' })
    expect(calls.at(-1)).toMatchObject({ tool: 'send', args: { kind: 'ask', to: ['Priya'], body: 'What are you working on?' } })
    await ui.unmount()
  })

  test(`an arrival gives way once something is for you, and a busy room has none (${surface})`, async ($, on) => {
    // Rushabh was here before: Priya joining is the line above the prompt's
    // to say, not a screen.
    const busy = { ...ARRIVED, members: [...(ARRIVED as unknown as { members: object[] }).members, { name: 'Rushabh', state: 'idle' }] } as unknown as Status
    await house($, on, surface, true, busy, {}, [])
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await texts(ui)).join('\n')).not.toContain('sat down')
    expect(await ui.find({ type: 'Button', key: 'arrival-try-0' })).toBeFalsy()
    await ui.unmount()
  })
}

for (const surface of ['desktop', 'terminal'] as const) {
  test(`alone in a room anyone invited can join, its code is there to copy as the pane opens (${surface})`, async ($, on) => {
    const { calls } = await house($, on, surface, true, ONE, {}, [], {}, { server: c => (c.tool === 'invite' ? { text: INVITE_SAID } : { text: 'Sent.' }) })
    expect(calls.filter(c => c.tool === 'invite')).toHaveLength(1)
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await texts(ui)).join('\n')).toContain('K7QM-4XPA-9RTW-HD3F')
    expect(await ui.find({ type: 'Button', key: 'alone-copy' })).toBeTruthy()
    await ui.unmount()
  })

  test(`a private room of one makes no invite until asked (${surface})`, async ($, on) => {
    const { calls } = await house($, on, surface, true, { ...ONE, visibility: 'private' } as unknown as Status)
    expect(calls.filter(c => c.tool === 'invite')).toHaveLength(0)
  })

  test(`a room of one in a repo that lists none is offered to it: Share with the repo, or Not now for good (${surface})`, async ($, on) => {
    const ran: string[][] = []
    let rooms: object = REPO()
    const { kept, toasts } = await house($, on, surface, true, ONE, {}, [], {}, {
      server: c => (c.tool === 'invite' ? { text: INVITE_SAID } : { text: 'Sent.' }),
      steps: argv => {
        if (argv.includes('rooms')) return rooms
        if (argv.includes('publish')) {
          ran.push([...argv])
          rooms = REPO({ published: true })
          return { ok: true, file: '.coffeehouse.json' }
        }
        return undefined
      },
    })
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await texts(ui)).toContain('Only people you send the code to can join.')
    expect(await ui.find({ type: 'Button', key: 'unlist-repo' })).toBeFalsy()
    await ui.press({ key: 'share-repo' })
    expect(ran.at(-1)).toContain('publish')
    expect(toasts.at(-1)).toBe('Added .coffeehouse.json to infra. Commit it, and the room is offered to whoever works there.')
    expect(await ui.find({ type: 'Button', key: 'share-repo' })).toBeFalsy()
    await ui.unmount()
    // Not now: kept for this folder, under the key the earlier pane kept.
    rooms = REPO()
    await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
    const again = await $.ui.mount({ ...PANE, surface })
    await again.press({ key: 'keep-private' })
    expect(kept.keptPrivate).toEqual(['/work'])
    expect(await again.find({ type: 'Button', key: 'share-repo' })).toBeFalsy()
    await again.unmount()
  })

  test(`listed for its repo with whom to ask, it can be taken off the list (${surface})`, async ($, on) => {
    let rooms: object = REPO({ asked: true })
    const unlisted: string[][] = []
    await house($, on, surface, true, { ...STATUS, moves: MOVES } as unknown as Status, {}, HISTORY, {}, {
      steps: argv => {
        if (argv.includes('rooms')) return rooms
        if (argv.includes('unlist')) {
          unlisted.push([...argv])
          rooms = REPO()
          return { ok: true }
        }
        return undefined
      },
    })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'invite-top')
    expect(await texts(ui)).toContain('Teammates who start Trail in infra are told to ask you.')
    await ui.press({ key: 'unlist-repo' })
    expect(unlisted).toHaveLength(1)
    expect(await ui.find({ type: 'Button', key: 'unlist-repo' })).toBeFalsy()
    await ui.unmount()
  })

  test(`✓ Done on For you leaves a line with Undo, which takes it back (${surface})`, async ($, on) => {
    const { calls } = await house($, on, surface, true, { ...STATUS, moves: MOVES } as unknown as Status)
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'mv-seq_150_Prats-t-done')
    expect(calls.at(-1)).toMatchObject({ tool: 'react', args: { seq: 150, what: 'done' } })
    expect(await texts(ui)).toContain("✓ Done for Prats's #150")
    await ui.press({ key: 'undo-done' })
    expect(calls.at(-1)).toMatchObject({ tool: 'react', args: { seq: 150, what: 'none', from: 'Prats' } })
    expect(await ui.find({ type: 'Button', key: 'undo-done' })).toBeFalsy()
    await ui.unmount()
  })

  test(`✓ Done on a For you item you replied to takes it off, though it was kept as replied, and Undo puts it back (${surface})`, async ($, on) => {
    // The reply makes it answered, so the next read leaves it out; only the
    // pane's kept copy still draws it, and ✓ Done has to let that go too.
    const status = { ...STATUS } as Record<string, unknown>
    const { calls } = await house($, on, surface, true, status as unknown as Status)
    Object.defineProperty(status, 'moves', { enumerable: true, get: () => (calls.length ? { ...MOVES, yours: [MOVES.yours[0]!] } : MOVES) })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'mv-seq_150_Prats-t-re')
    await ui.input({ key: 'reply-150', text: 'Staging first' })
    expect(await texts(ui)).toContain('Which relay do we deploy first?')
    await pressKeyed(ui, 'mv-seq_150_Prats-t-done')
    expect(calls.at(-1)).toMatchObject({ tool: 'react', args: { seq: 150, what: 'done' } })
    expect(await texts(ui)).not.toContain('Which relay do we deploy first?')
    // Undo puts the replied item back where it was, as it was before ✓ Done.
    await ui.press({ key: 'undo-done' })
    expect(calls.at(-1)).toMatchObject({ tool: 'react', args: { seq: 150, what: 'none', from: 'Prats' } })
    const t = await texts(ui)
    expect(t).toContain('Which relay do we deploy first?')
    expect(t.some(x => x.includes('↩ Replied just now'))).toBe(true)
    await ui.unmount()
  })

  test(`a reply on For you says what it answers, and Show original opens it whole (${surface})`, async ($, on) => {
    const original = 'Which relay do we deploy first?\nStaging or production?'
    const status = { ...STATUS, moves: MOVES, needsYou: [{ seq: 150, from: 'Prats', kind: 'answer', to: ['Shrish'], body: 'Staging first.', ago: '2h ago', mine: null, reactions: [], replyTo: { seq: 140, from: 'Shrish', body: original } }] } as unknown as Status
    await house($, on, surface, true, status)
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await texts(ui)).toContain('Which relay do we deploy first?')
    expect(await texts(ui)).not.toContain(original)
    await ui.press({ key: 'original-150' })
    expect(await texts(ui)).toContain(original)
    expect((await ui.find({ type: 'Button', key: 'original-150' }))?.props.label).toBe('Hide original')
    await ui.unmount()
  })

  test(`outside a room /house is the setup: Start puts the folder in one, in the same pane (${surface})`, async ($, on) => {
    let status: object = { inRoom: false }
    // The clipboard takes what Copy invite gives it.
    on('ui.copy', () => ({ value: { isCopied: true as const } }))
    const { calls, up, logs, toasts } = await house($, on, surface, true, { inRoom: false } as unknown as Status, {}, [], {}, {
      server: c => {
        if (c.tool === 'invite') return { text: INVITE_SAID.replace('K7QM-4XPA-9RTW-HD3F', 'P3MD-8NWC-2JHV-6QYT') }
        if (c.tool !== 'start') return { text: 'Sent.' }
        status = { ...ONE, visibility: 'private' }
        return { text: `Trail started, with its first room, main. ${INVITE_SAID}` }
      },
      steps: argv => (argv.includes('rooms') ? { ...REPO({ github: true }), name: null } : argv.includes('status') ? status : undefined),
    })
    expect(up).toEqual(['house-next'])
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await texts(ui)).toContain('So nobody waits on you, and you only make the calls.')
    // The app draws the designs' pictures (the café, the wordmark, the serif
    // heading, the cup); a terminal draws none, and the same controls.
    expect((await ui.findAll({ type: 'Svg' })).length).toBe(surface === 'desktop' ? 4 : 0)
    await ui.press({ key: 'start' })
    // The coffeehouse's name is its GitHub repo's, and the line under it
    // says so, until the person types a name of their own. (A name taken
    // from the folder has no line: room.test.tsx.)
    expect(await texts(ui)).toContain('Fetched from GitHub.')
    await ui.input({ key: 'start-name', text: 'Asha', kind: 'change' })
    await ui.input({ key: 'house-name', text: 'Infra team', kind: 'change' })
    expect(await texts(ui)).not.toContain('Fetched from GitHub.')
    await ui.press({ key: 'setup-open' })
    expect(calls.at(-1)).toMatchObject({ tool: 'start', args: { name: 'Asha', visibility: 'private', house_name: 'Infra team' } })
    expect(logs.at(-1)).toBe('Started a room here as Asha. Its first room is main. Next: invite a teammate (its code is in the pane).')
    // A private coffeehouse opens with its first invite on show, and Copy
    // invite under it: nothing is on the clipboard yet, and nothing to press
    // before the invite is there.
    const opened = await texts(ui)
    expect(opened.join('\n')).toContain('K7QM-4XPA-9RTW-HD3F')
    expect(opened).toContain("You're in the room #main.")
    expect(opened).toContain('Invite 1')
    expect(opened).not.toContain('✓ Copied')
    expect(opened).not.toContain('Teammates see this next to your agent.')
    expect(up).toEqual(['house-next'])
    expect(await ui.find({ type: 'Button', key: 'alone-generate' })).toBeFalsy()
    const generate = async () => String((await ui.find({ type: 'Button', key: 'alone-generate' }))?.props.label)
    // Copy invite copies that one; no second one is made, and the press
    // under the card is then Generate another.
    await ui.press({ key: 'alone-copy' })
    const first = await texts(ui)
    expect(first.join('\n')).toContain('K7QM-4XPA-9RTW-HD3F')
    expect(first).toContain('Invite 1')
    expect(first).toContain('✓ Copied')
    expect(calls.filter(c => c.tool === 'invite')).toHaveLength(0)
    // Every invite keeps a Copy: the card's own, now the wide press makes the next.
    expect(String((await ui.find({ type: 'Button', key: 'alone-copy' }))?.props.label)).toBe('Copy invite 1 again')
    expect(await generate()).toContain('Generate another')
    // What the press did is said under the card, and the first time, that
    // each invite has its own code.
    expect(first).toContain('Copied. Paste it to them in Slack or an email.')
    expect(first).toContain('Each one has its own code. Earlier ones keep working.')
    // Generate another: Invite 2 takes the card, copied, and the line under
    // it says Invite 1 still works, and for how long.
    await ui.press({ key: 'alone-generate' })
    const again = await texts(ui)
    expect(again.join('\n')).toContain('P3MD-8NWC-2JHV-6QYT')
    expect(again).toContain('Invite 2')
    expect(again).toContain('✓ Copied')
    expect(calls.filter(c => c.tool === 'invite')).toHaveLength(1)
    expect(again.some(t => /^Invite 2 copied\. Invite 1 still works for \d+h \d+m\.$/.test(t))).toBe(true)
    expect(again).not.toContain('Each one has its own code. Earlier ones keep working.')
    // The earlier one is a line, until Show lists it: its code, its time
    // left and Copy.
    expect(again).toContain('1 earlier invite still open')
    expect(again.join('\n')).not.toContain('K7QM-4XPA-9RTW-HD3F')
    await ui.press({ key: 'alone-sent-toggle' })
    const listed = await texts(ui)
    expect(listed).toContain('Invite 1')
    expect(listed).toContain('K7QM-4XPA-9RTW-HD3F')
    expect(listed.some(t => /^\d+h \d+m left$/.test(t))).toBe(true)
    await ui.press({ key: 'alone-sent-1-copy' })
    expect(toasts).toContain('Invite 1 copied')
    await ui.press({ key: 'alone-sent-toggle' })
    expect((await texts(ui)).join('\n')).not.toContain('K7QM-4XPA-9RTW-HD3F')
    await ui.unmount()
  })

  test(`+ Invite never shows a one-time code somebody has used, and New invite makes the next (${surface})`, async ($, on) => {
    let status: object = { ...STATUS, moves: MOVES, visibility: 'private' }
    let n = 0
    on('ui.copy', () => ({ value: { isCopied: true as const } }))
    const { calls } = await house($, on, surface, true, status as Status, {}, HISTORY, {}, {
      server: c => (c.tool === 'invite' ? { text: INVITE_SAID.replace('K7QM', `AAA${++n}`) } : { text: 'Sent.' }),
      steps: argv => (argv.includes('status') ? status : undefined),
    })
    const ui = await $.ui.mount({ ...PANE, surface })
    const code = async () => /AAA\d/.exec((await texts(ui)).join('\n'))?.[0]
    await pressKeyed(ui, 'invite-top')
    await pressKeyed(ui, 'make-invite')
    expect(await code()).toBe('AAA1')
    // Whether it was used can't always be told, so another is one press away.
    await pressKeyed(ui, 'new-invite')
    expect(await code()).toBe('AAA2')
    expect(calls.filter(c => c.tool === 'invite')).toHaveLength(2)
    // Somebody joined: the code may be theirs, so it is gone.
    status = { ...status, joined: [{ name: 'Anay', at: Date.now() - 60 * 60 * 1000 }, { name: 'Prats', at: Date.now() + 1 }] }
    await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
    await pressKeyed(ui, 'invite-top')
    expect(await code()).toBeUndefined()
    await pressKeyed(ui, 'make-invite')
    expect(await code()).toBe('AAA3')
    await ui.unmount()
  })

  test(`outside a room, a code joins by the command and one in another folder opens there (${surface})`, async ($, on) => {
    const rooms = { ...REPO({ published: true }), name: 'Ani', joined: [{ label: 'coffeehouse', path: '/code/coffeehouse', shown: '~/code/coffeehouse' }], open: [{ label: 'docs', path: '/code/docs', shown: '~/code/docs', file: '.coffeehouse.json', here: false }] }
    const { filled } = await house($, on, surface, true, { inRoom: false } as unknown as Status, {}, [], {}, { steps: argv => (argv.includes('rooms') ? rooms : undefined) })
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.input({ key: 'invite', text: 'K7QM 4XPA 9RTW HD3F' })
    expect(filled.at(-1)).toBe('/trail:join K7QM-4XPA-9RTW-HD3F Ani')
    await ui.press({ key: 'open-/code/coffeehouse' })
    expect(filled.at(-1)).toBe(surface === 'terminal' ? '/cd /code/coffeehouse' : 'Move this session to /code/coffeehouse and open its room.')
    // Joining one in another folder: the name, then the session moves.
    await ui.press({ key: 'join-/code/docs' })
    expect(await texts(ui)).toContain('This session moves to ~/code/docs')
    await ui.press({ key: 'join-confirm' })
    expect(filled.at(-1)).toBe(surface === 'terminal' ? '/cd /code/docs' : 'Move this session to /code/docs, then join the room it publishes in .coffeehouse.json, as Ani.')
    await ui.unmount()
  })

  test(`outside a room, See more opens the other rooms as a layer of their own, and Close puts it away (${surface})`, async ($, on) => {
    const names = ['alpha', 'bravo', 'charlie', 'delta', 'echo']
    const rooms = { ...REPO(), name: 'Ani', joined: names.map(n => ({ label: n, path: `/code/${n}`, shown: `~/code/${n}` })) }
    const { filled } = await house($, on, surface, true, { inRoom: false } as unknown as Status, {}, [], {}, { steps: argv => (argv.includes('rooms') ? rooms : undefined) })
    const ui = await $.ui.mount({ ...PANE, surface })
    const START = 'So nobody waits on you, and you only make the calls.'
    // How many of the five are listed, by their Open.
    const listed = async () => (await Promise.all(names.map(n => ui.find({ type: 'Button', key: `open-/code/${n}` })))).filter(Boolean).length
    // The start screen: three of them, and the link to the rest.
    expect(await texts(ui)).toContain(START)
    expect(await listed()).toBe(3)
    expect((await ui.find({ type: 'Button', key: 'start-others-more' }))?.props.label).toBe('See 2 more')
    expect(await ui.find({ type: 'Button', key: 'start-others-close' })).toBeFalsy()
    // See more: the whole list with Close, and nothing of the start screen.
    await ui.press({ key: 'start-others-more' })
    expect(await listed()).toBe(5)
    expect((await ui.find({ type: 'Button', key: 'start-others-close' }))?.props.label).toBe('Close')
    expect(await texts(ui)).toContain('Your other rooms')
    expect(await texts(ui)).not.toContain(START)
    expect(await ui.find({ type: 'Button', key: 'start' })).toBeFalsy()
    expect(await ui.find({ type: 'Button', key: 'start-others-more' })).toBeFalsy()
    expect((await ui.findAll({ type: 'Svg' })).length).toBe(0)
    // Close: the start screen again, with its three.
    await ui.press({ key: 'start-others-close' })
    expect(await texts(ui)).toContain(START)
    expect(await listed()).toBe(3)
    expect(await ui.find({ type: 'Button', key: 'start-others-close' })).toBeFalsy()
    // Open, pressed in the list, does what it does on the start screen, and
    // the list is shut after it.
    await ui.press({ key: 'start-others-more' })
    await ui.press({ key: 'open-/code/echo' })
    expect(filled.at(-1)).toBe(surface === 'terminal' ? '/cd /code/echo' : 'Move this session to /code/echo and open its room.')
    expect(await texts(ui)).toContain(START)
    expect(await listed()).toBe(3)
    await ui.unmount()
  })
}

// In a short terminal pane, alone with nothing for you, the invite code is
// what to see first, and an empty For you isn't drawn under it.
test('a short terminal pane of one shows the invite, and no empty For you', async ($, on) => {
  await house($, on, 'terminal', true, { ...ONE, moves: { yours: [], waiting: [], closed: [], github: 'on' } } as unknown as Status, {}, [], {}, { server: c => (c.tool === 'invite' ? { text: INVITE_SAID } : { text: 'Sent.' }) })
  const ui = await $.ui.mount(sized(74, 7, 'inline') as never)
  const t = await texts(ui)
  expect(t.indexOf('K7QM-4XPA-9RTW-HD3F')).toBeGreaterThan(-1)
  expect(t).not.toContain('For you')
  // Seven rows: the code is the first thing under the tabs, with no heading
  // or seat drawing above it.
  expect(t).not.toContain("Here's what's up")
  expect(t).not.toContain(' SH ')
  await ui.unmount()
})

test('/house outside a room, in a terminal, opens with the keyboard on Start a room', async ($, on) => {
  const { opens } = await house($, on, 'terminal', true, { inRoom: false } as unknown as Status, {}, [], {}, { steps: argv => (argv.includes('rooms') ? { ...REPO(), name: null } : undefined) })
  expect(opens.at(-1)).toMatchObject({ id: 'house-next', focus: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Button', key: 'start' }))?.props.autoFocus).toBe(true)
  await ui.unmount()
})

// ---------------------------------------------------------------- decisions

// Decisions: Prats's question with your Claude's draft (2h), Rushabh's
// review (12m), and a session of yours waiting on a permission; Rushabh
// always allowed, Prats could be.
const WAITS = [{ session: 'sess-1', kind: 'permission', message: 'Claude needs your permission to use Bash', folder: 'web', path: '~/code/web', chat: 'local_def-456', at: 5, ago: '5m ago', minutes: 5 }]
const DECIDING = { ...HELD_STATUS, mode: 'manual', autoAnswer: false, agentsWaiting: WAITS, rules: { people: [{ name: 'Rushabh', login: 'rnagda' }], nameable: ['Rushabh', 'Prats'], published: false } } as unknown as Status
const QUESTION = 'Which relay do we deploy first?'
// Every check-inbox step a press ran, and an answer of ok to the ones Rules uses.
const ruleSteps = (ran: string[][]) => (argv: readonly string[]) => {
  const at = argv.findIndex(a => a === 'mode' || a === 'answer-for' || a === 'stop-answer-for')
  if (at < 0) return undefined
  ran.push(argv.slice(at))
  return { ok: true }
}

for (const surface of ['desktop', 'terminal'] as const) {
  test(`Decisions is the first tab: teammates waiting on you, the longest first, then your own sessions that wait (${surface})`, async ($, on) => {
    await house($, on, surface, true, DECIDING)
    const ui = await $.ui.mount({ ...PANE, surface })
    const tabs = (await ui.findAll({ type: 'Button' })).map(b => String(b.key)).filter(k => k.startsWith('tab-'))
    expect(tabs.slice(0, 3)).toEqual(['tab-decisions', 'tab-activity', 'tab-rooms'])
    // Activity is still where the pane opens.
    expect(await texts(ui)).toContain('For you')
    await pressKeyed(ui, 'tab-decisions')
    let t = await texts(ui)
    // One list, all closed: each what it is and who from.
    const order = [QUESTION, 'Review PR 37: Rewrite the README', 'Claude needs your permission to use Bash'].map(x => t.indexOf(x))
    expect(order.every(x => x >= 0)).toBe(true)
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(t.some(x => x === 'Prats')).toBe(true)
    // How long each has waited is there before it is opened.
    expect(t.some(x => x === 'waiting 2h')).toBe(true)
    expect(t).not.toContain(HELD)
    expect(await ui.find({ type: 'Button', key: 'dec-o1' })).toBeFalsy()
    // Pressed, it opens in its place: how long it has waited, your Claude's
    // draft whole, and what to do with it.
    await pressKeyed(ui, 'dc-seq_150_Prats-q')
    t = await texts(ui)
    expect(t).toContain(HELD)
    expect(t.join(' ')).toMatch(/Open the thread.*waiting 2h/)
    for (const w of ['Start session', 'Send draft', 'On it', 'Done', 'Edit draft']) expect(t.join('|')).toContain(w)
    for (const k of ['dec-o1', 'dec-o2', 'dec-o3', 'dec-o4']) expect(await ui.find({ type: 'Button', key: k })).toBeTruthy()
    // The box for your own words is there, empty until the draft is put in it.
    expect(JSON.stringify(await ui.find({ type: 'Input', key: 'dec-own' }))).not.toContain(HELD)
    await pressKeyed(ui, 'dec-type')
    expect(JSON.stringify(await ui.find({ type: 'Input', key: 'dec-own' }))).toContain(HELD)
    await pressKeyed(ui, 'dec-type')
    expect(JSON.stringify(await ui.find({ type: 'Input', key: 'dec-own' }))).not.toContain(HELD)
    // The others stay where they were, and pressed again it closes.
    expect(t).toContain('Review PR 37: Rewrite the README')
    expect(t).toContain('Claude needs your permission to use Bash')
    await pressKeyed(ui, 'dc-seq_150_Prats-q')
    expect(await texts(ui)).not.toContain(HELD)
    await ui.unmount()
  })

  test(`an answer goes back to whoever asked a few seconds after the press, and Undo before then sends nothing (${surface})`, async ($, on) => {
    const clock = mock.clock(on)
    const { calls, toasts } = await house($, on, surface, true, DECIDING, {}, HISTORY, {}, { clock: true })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    await pressKeyed(ui, 'dc-seq_150_Prats-q')
    await pressKeyed(ui, 'dec-o2')
    // Waiting to go, with Undo: off the list, and nothing opens in its place.
    expect(calls.filter(c => c.tool === 'send')).toEqual([])
    let t = await texts(ui)
    expect(t).toContain(`Sending to Prats: “${HELD}”`)
    expect(t).not.toContain(QUESTION)
    expect(await ui.find({ type: 'Button', key: 'dec-o2' })).toBeFalsy()
    await pressKeyed(ui, 'dec-undo')
    expect(toasts).toContain('Undone: nothing was sent.')
    t = await texts(ui)
    expect(t).toContain(QUESTION)
    await clock.advance(6000)
    expect(calls.filter(c => c.tool === 'send')).toEqual([])
    // Pressed again and left: it goes, as an answer to the question, in its room.
    await pressKeyed(ui, 'dec-o2')
    await clock.advance(6000)
    expect(calls.filter(c => c.tool === 'send')).toEqual([{ ...calls.find(c => c.tool === 'send')!, args: { kind: 'answer', reply_to: 150, body: HELD, room: 'general' } }])
    expect(toasts).toContain('Sent to Prats')
    // And it is in Answered today.
    if (await ui.find({ type: 'Button', key: 'settings' })) await pressKeyed(ui, 'settings')
    else {
      await pressKeyed(ui, 'more-top')
      await pressKeyed(ui, 'settings')
    }
    await pressKeyed(ui, 'dec-rules')
    await pressKeyed(ui, 'dec-answered')
    expect(await texts(ui)).toContain(`To Prats: ${HELD}`)
    await ui.unmount()
  })

  test(`your own words go back as a reply, and On it and Done as reactions (${surface})`, async ($, on) => {
    const { calls } = await house($, on, surface, true, DECIDING)
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    await pressKeyed(ui, 'dc-seq_150_Prats-q')
    await pressKeyed(ui, 'dec-type')
    await ui.input({ key: 'dec-own', text: 'Billing first', kind: 'change' })
    // Send beside the box on desktop; Enter in the terminal.
    if (surface === 'desktop') await pressKeyed(ui, 'dec-own-send')
    else await ui.input({ key: 'dec-own', text: 'Billing first' })
    expect(calls.filter(c => c.tool === 'send').at(-1)).toMatchObject({ args: { kind: 'answer', reply_to: 150, body: 'Billing first' } })
    // Rushabh's review: work on it with your Claude, or say you're on it.
    await pressKeyed(ui, 'dc-github_com_acme_app_37_Rushabh-q')
    expect((await texts(ui)).join('|')).toContain('Start session')
    await pressKeyed(ui, 'dec-o2')
    expect(calls.filter(c => c.tool === 'react').at(-1)).toMatchObject({ args: { seq: 194, what: 'seen' } })
    await ui.unmount()
  })

  test(`Start session on a review runs nothing in this chat where the app has no sessions, and says so (${surface})`, async ($, on) => {
    const { calls, filled, toasts } = await house($, on, surface, true, { ...DECIDING, moves: { ...MOVES, yours: [MOVES.yours[0]!] } } as unknown as Status)
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    await pressKeyed(ui, 'dc-github_com_acme_app_37_Rushabh-q')
    await pressKeyed(ui, 'dec-o1')
    expect(toasts.at(-1)).toContain('Couldn’t start a new session, so the review waits: only the Claude desktop app opens one')
    expect(filled).toEqual([])
    expect(calls).toEqual([])
    await ui.unmount()
  })

  test(`a session of yours that waits says where it is, is cleared by its cross, and opens only where the app can (${surface})`, async ($, on) => {
    const { kept, toasts } = await house($, on, surface, true, DECIDING)
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    await pressKeyed(ui, 'dc-ag-sess-1-now-q')
    expect(Boolean(await ui.find({ type: 'Button', key: 'dec-chat' }))).toBe(surface === 'desktop')
    // A terminal opens no other chat: it says which session it is.
    expect((await texts(ui)).some(x => x.includes('Answer it in that session'))).toBe(surface === 'terminal')
    // No answers from here: Claude Code asks in that session alone.
    expect(await ui.find({ type: 'Button', key: 'dec-o1' })).toBeFalsy()
    await pressKeyed(ui, 'dc-ag-sess-1-now-x')
    expect(toasts).toContain('Hidden until that session asks again.')
    expect(await texts(ui)).not.toContain('Claude needs your permission to use Bash')
    expect(kept.houseDecHidden).toEqual([expect.stringMatching(/^ag\|sess-1-now\|\d+$/)])
    await ui.unmount()
  })

  // Two presses in the same moment. A second press that lands after the
  // first is waiting to go but before the pane has redrawn is the next test.
  test(`a second press on the same answer is the first one again: it goes once, and Undo still holds it (${surface})`, async ($, on) => {
    const clock = mock.clock(on)
    const { calls, toasts } = await house($, on, surface, true, DECIDING, {}, HISTORY, {}, { clock: true })
    const ui = await $.ui.mount({ ...PANE, surface })
    const sent = () => calls.filter(c => c.tool === 'send')
    const twice = async () => {
      const first = (await ui.findAll({ type: 'Button' })).find(x => /^dec-o2(~\d+)?$/.test(String(x.key)))!
      await Promise.all([ui.press({ key: String(first.key) }), ui.press({ key: String(first.key) })])
    }
    await pressKeyed(ui, 'tab-decisions')
    await pressKeyed(ui, 'dc-seq_150_Prats-q')
    await twice()
    // Nothing has gone: it waits with Undo, as after one press.
    expect(sent()).toEqual([])
    expect(await texts(ui)).toContain(`Sending to Prats: “${HELD}”`)
    await pressKeyed(ui, 'dec-undo')
    expect(toasts).toContain('Undone: nothing was sent.')
    await clock.advance(6000)
    expect(sent()).toEqual([])
    // Pressed twice again and left: one answer goes, not two.
    await twice()
    await clock.advance(6000)
    expect(sent().map(c => c.args)).toEqual([{ kind: 'answer', reply_to: 150, body: HELD, room: 'general' }])
    await ui.unmount()
  })

  test(`a second press once the first is waiting to go, before the pane redraws, is the first one again: nothing goes early, and one answer goes (${surface})`, async ($, on) => {
    const clock = mock.clock(on)
    // A double click, or the 1 key twice: the second press reaches the same
    // Button's handler, once the first answer is waiting to go and before the
    // pane has redrawn without it.
    let waiting = () => {}
    const isWaiting = new Promise<void>(r => (waiting = r))
    on('state.set', async (_, e, next) => {
      const got = await next(e)
      if ((e as { key?: string }).key === 'houseDecPending' && e.value) waiting()
      return got
    })
    let pressed = false
    on('ui.press', { plugin: '*' }, async (_, e, next) => {
      if (pressed || !/^dec-o2(~\d+)?$/.test(e.element)) return next(e)
      pressed = true
      const first = next(e)
      await isWaiting
      await next(e)
      return first
    })
    const { calls } = await house($, on, surface, true, DECIDING, {}, HISTORY, {}, { clock: true })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    await pressKeyed(ui, 'dc-seq_150_Prats-q')
    await pressKeyed(ui, 'dec-o2')
    await clock.advance(1000)
    // Nothing went early, and Undo still holds it.
    expect(calls.filter(c => c.tool === 'send')).toEqual([])
    expect(await texts(ui)).toContain(`Sending to Prats: “${HELD}”`)
    await clock.advance(6000)
    expect(calls.filter(c => c.tool === 'send').map(c => c.args)).toEqual([{ kind: 'answer', reply_to: 150, body: HELD, room: 'general' }])
    await clock.advance(6000)
    expect(calls.filter(c => c.tool === 'send')).toHaveLength(1)
    await ui.unmount()
  })

  test(`Rules turn answering everyone and each teammate on and off, those not yet allowed too (${surface})`, async ($, on) => {
    const ran: string[][] = []
    await house($, on, surface, true, DECIDING, {}, HISTORY, {}, { steps: ruleSteps(ran) })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    if (await ui.find({ type: 'Button', key: 'settings' })) await pressKeyed(ui, 'settings')
    else {
      await pressKeyed(ui, 'more-top')
      await pressKeyed(ui, 'settings')
    }
    await pressKeyed(ui, 'dec-rules')
    // Prats isn't always allowed: listed, off, and a press turns it on.
    await pressKeyed(ui, 'rule-p-Prats')
    expect(ran.at(-1)).toEqual(['answer-for', '["Prats"]'])
    const t = await texts(ui)
    expect(t).toContain('Answer everyone')
    expect(t).toContain('Always allow Rushabh')
    expect(t.some(x => /grants a permission or gives access/.test(x))).toBe(true)
    await pressKeyed(ui, 'rule-everyone')
    expect(ran.at(-1)).toEqual(['mode', 'auto'])
    await pressKeyed(ui, 'rule-p-Rushabh')
    expect(ran.at(-1)).toEqual(['stop-answer-for', 'Rushabh'])
    await ui.unmount()
  })
}

// ---------------------------------------------------------------- shared sessions

// What check-inbox says of one session this person shared and one they visit.
const SHARED = { house: 'the-crash-abc123', topic: 'the crash', expiresAt: Date.now() + 23.5 * 3_600_000, open: 2, link: 'https://coffee.example/s#K7QM-4XPA-9RTW-HD3F' }
const VISITED = { house: 'exports-def456', host: 'Anay', topic: 'the exports bug', expiresAt: Date.now() + 5.5 * 3_600_000, hostOpen: true }
const SESSIONS = { shared: [SHARED], visiting: [VISITED] }
const WITH_SESSIONS = { ...WITH_HOUSES, houses: [...(WITH_HOUSES as any).houses, { house: SHARED.house, forMe: 2, ask: null, kind: 'share' }], sessions: SESSIONS } as unknown as Status
const VISIT_HISTORY: Heard[] = [msg(3, 'Anay', 'answer', ['Shrish'], 'The retries needed it.', { replyTo: 2 }), msg(2, 'Shrish', 'ask', ['Anay'], 'Why a queue?'), msg(1, 'Anay', 'tell', [], 'This is my session about the exports bug.')]
// The steps about those two, as check-inbox answers them with --house.
const sessionSteps = (visit: object = VISITED, home = true) => (argv: readonly string[]) => {
  const there = argv.find(a => a.startsWith('--house='))?.slice('--house='.length)
  if (there !== VISITED.house && there !== SHARED.house) return undefined
  if (argv.includes('history')) return { messages: VISIT_HISTORY }
  const of = there === VISITED.house ? { visit } : { shared: true, share: SHARED }
  return { ...PRICING, room: null, rooms: [], needsYou: [], needsYouCount: 0, lookingAt: there, houses: home ? [{ house: 'work', forMe: 0, ask: null, home: true }] : [], sessions: SESSIONS, members: [{ name: 'Shrish', me: true, state: 'active' }, { name: 'Anay', state: 'active' }], ...of }
}
const keysOf = async (ui: Mounted) => (await ui.findAll({ type: 'Button' })).map(b => String(b.key).replace(/~\d+$/, ''))

for (const surface of ['desktop', 'terminal'] as const) {
  const withSessions = ($: Kit[0], on: Kit[1], opts: HouseOpts = {}) => house($, on, surface, true, WITH_SESSIONS, {}, HISTORY, {}, { steps: sessionSteps(), ...opts })

  test(`a visit is a conversation with that session: its title, its time, its messages and the box, and nothing of a team's (${surface})`, async ($, on) => {
    await withSessions($, on)
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'to-sessions')
    await pressKeyed(ui, 'visit-open-exports-def456')
    const said = (await texts(ui)).join('\n')
    expect(said).toContain("Anay's session")
    expect(said).toContain('the exports bug')
    expect(said).toContain('Closes in 5h')
    expect(said).toMatch(/\bopen\b/)
    const bodies = (await ui.findAll({ type: 'Markdown' })).map((m: any) => String(m.props?.text ?? m.text ?? ''))
    expect(bodies).toEqual(['This is my session about the exports bug.', 'Why a queue?', 'The retries needed it.'])
    expect((await ui.findAll({ type: 'Input' })).map(i => String(i.key))).toEqual(['say'])
    const keys = await keysOf(ui)
    for (const gone of ['invite-top', 'visit-top', 'to-people', 'to-rooms', 'to-houses', 'tab-activity', 'tab-rooms', 'new-room', 'howto', 'settings', 'close-share', 'invite-row', 'alone-invite']) expect(keys).not.toContain(gone)
    await pressKeyed(ui, 'leave-session')
    expect(await keysOf(ui)).toContain('to-houses')
    await ui.unmount()
  })

  test(`what is typed there goes to that session word for word, as a question to whoever shared it (${surface})`, async ($, on) => {
    const { calls, toasts } = await withSessions($, on)
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'to-sessions')
    await pressKeyed(ui, 'visit-open-exports-def456')
    await ui.input({ key: 'say', text: 'and why not a lock?' })
    const { room: _room, ...args } = calls.at(-1)!.args
    expect(calls.at(-1)!.tool).toBe('send')
    expect(args).toEqual({ kind: 'ask', to: ['Anay'], body: 'and why not a lock?', house: VISITED.house })
    expect(toasts.at(-1)).toBe("Sent to Anay's session")
    await ui.unmount()
  })

  test(`a visit's page opens in the browser, where there is one to open (${surface})`, async ($, on) => {
    const opened: string[] = []
    const link = 'https://coffee.example/s#K7QM-4XPA-9RTW-HD3F'
    const steps = sessionSteps({ ...VISITED, link })
    await withSessions($, on, {
      steps: argv => {
        if (!/^(open|xdg-open|wslview)$/.test(String(argv[0]))) return steps(argv)
        opened.push(String(argv[1]))
        return {}
      },
    })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'to-sessions')
    await pressKeyed(ui, 'visit-open-exports-def456')
    await pressKeyed(ui, 'visit-page')
    expect(opened).toEqual([link])
    expect((await texts(ui)).join('\n')).not.toContain('K7QM')
    await ui.unmount()
  })

  test(`a visit made before its link was kept, or with a strange one, has no page to open (${surface})`, async ($, on) => {
    await withSessions($, on, { steps: sessionSteps({ ...VISITED, link: 'file:///etc/passwd' }) })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'to-sessions')
    await pressKeyed(ui, 'visit-open-exports-def456')
    expect(await keysOf(ui)).not.toContain('visit-page')
    await ui.unmount()
  })

  test(`a closed session says so, and the box still takes a question (${surface})`, async ($, on) => {
    await withSessions($, on, { steps: sessionSteps({ ...VISITED, hostOpen: false }) })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'to-sessions')
    await pressKeyed(ui, 'visit-open-exports-def456')
    expect((await texts(ui)).join('\n')).toContain('closed right now')
    expect((await ui.findAll({ type: 'Input' })).map(i => String(i.key))).toEqual(['say'])
    await ui.unmount()
  })

  // A visit belongs to no folder: opening one and going back only looks, so
  // a session the switcher moved stays where it was moved.
  test(`a moved session opens a visit and comes back still moved (${surface})`, async ($, on) => {
    const { focuses } = await house($, on, surface, true, { ...WITH_SESSIONS, moved: true } as unknown as Status, {}, HISTORY, {}, { steps: sessionSteps() })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'to-sessions')
    await pressKeyed(ui, 'visit-open-exports-def456')
    expect((await texts(ui)).join('\n')).toContain("Anay's session")
    await pressKeyed(ui, 'leave-session')
    expect(await keysOf(ui)).toContain('to-houses')
    expect(focuses).toEqual([])
    await ui.unmount()
  })

  test(`shares and visits have a list of their own, and aren't among the rooms (${surface})`, async ($, on) => {
    await withSessions($, on)
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'to-houses')
    expect(await keysOf(ui)).toContain('house-pricing')
    expect((await keysOf(ui)).filter(k => /^house-.*(abc123|def456)/.test(k))).toEqual([])
    await pressKeyed(ui, 'to-houses')
    await pressKeyed(ui, 'to-sessions')
    const said = (await texts(ui)).join('\n')
    expect(said).toContain('the crash')
    expect(said).toContain('Closes in 23h · 2 open questions')
    expect((await keysOf(ui)).filter(k => /^(share|visit)-(open|copy|close)/.test(k)).sort()).toEqual(['share-close-the-crash-abc123', 'share-copy-the-crash-abc123', 'share-open-the-crash-abc123', 'visit-open-exports-def456'])
    await ui.unmount()
  })

  test(`Copy link copies a share's link, and Close closes that share and no other (${surface})`, async ($, on) => {
    const copies: string[] = []
    on('ui.copy', (_, e) => {
      copies.push((e as unknown as { text: string }).text)
      return { value: { isCopied: true } } as never
    })
    const { calls, toasts } = await withSessions($, on)
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'to-sessions')
    await pressKeyed(ui, 'share-copy-the-crash-abc123')
    expect(copies).toEqual([SHARED.link])
    expect(toasts.at(-1)).toBe('Copied the link to "the crash".')
    await pressKeyed(ui, 'share-close-the-crash-abc123')
    expect(calls.at(-1)).toMatchObject({ tool: 'close_share', args: { share: SHARED.house } })
    await ui.unmount()
  })

  test(`a visitor who wrote in a share can be let use the session, or kept to talking; an older plugin only to talking (${surface})`, async ($, on) => {
    const asking = { ...SHARED, asking: [{ name: 'Maint', canDrive: true }, { name: 'Bea', canDrive: false }] }
    const ran: string[][] = []
    const steps = (argv: readonly string[]) => {
      const at = argv.indexOf('share-allow')
      if (at >= 0) {
        ran.push(argv.slice(at, at + 4) as string[])
        return { ok: true }
      }
      const r = sessionSteps()(argv) as object | undefined
      return r && { ...r, sessions: { shared: [asking], visiting: [VISITED] } }
    }
    await house($, on, surface, true, { ...WITH_SESSIONS, sessions: { shared: [asking], visiting: [VISITED] } } as unknown as Status, {}, HISTORY, {}, { steps })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'to-sessions')
    const said = (await texts(ui)).join('\n')
    expect(said).toContain('Maint wants to use it')
    expect(said).toContain("Bea can only talk: their Trail is too old to use it")
    const keys = (await keysOf(ui)).filter(k => /^share-(allow|talk)-/.test(k)).sort()
    expect(keys).toEqual(['share-allow-the-crash-abc123-Maint', 'share-talk-the-crash-abc123-Bea', 'share-talk-the-crash-abc123-Maint'])
    await pressKeyed(ui, 'share-allow-the-crash-abc123-Maint')
    await pressKeyed(ui, 'share-talk-the-crash-abc123-Bea')
    expect(ran).toEqual([['share-allow', SHARED.house, 'Maint', 'drive'], ['share-allow', SHARED.house, 'Bea', 'talk']])
    await ui.unmount()
  })

  test(`with no room in this folder, a visit still opens, and its way back leads to the setup (${surface})`, async ($, on) => {
    await house($, on, surface, true, { inRoom: false, sessions: { shared: [], visiting: [VISITED] } } as unknown as Status, {}, [], {}, { steps: sessionSteps(VISITED, false) })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'visit-open-exports-def456')
    expect((await texts(ui)).join('\n')).toContain("Anay's session")
    await pressKeyed(ui, 'leave-session')
    expect(await keysOf(ui)).toContain('visit-open-exports-def456')
    expect((await ui.findAll({ type: 'Input' })).map(i => String(i.key))).not.toContain('say')
    await ui.unmount()
  })
}

// The session was joined just now: the links step says so, once.
const justJoined = (inner: (argv: readonly string[]) => object | undefined) => {
  let told = false
  return (argv: readonly string[]) => {
    if (argv.includes('links')) {
      const isNew = !told
      told = true
      return { links: [{ room: 'r-exports', house: VISITED.house, role: 'visitor', host: 'Anay', topic: VISITED.topic, expiresAt: null, wake: 0, wakeRulesAt: 0, ...(isNew ? { isNew } : {}) }], replaced: [], ended: [] }
    }
    return inner(argv)
  }
}
const NEWCOMER = { inRoom: false, hasLinks: true, sessions: { shared: [], visiting: [VISITED] } } as unknown as Status

test('a session just joined opens on its own in the app, also where this folder has no room, and makes no invite', async ($, on) => {
  const { auto, calls } = await house($, on, 'desktop', true, NEWCOMER, {}, [], {}, { steps: justJoined(argv => {
    const s = sessionSteps(VISITED, false)(argv)
    return s && !('messages' in s) ? { ...s, memberCount: 1 } : s
  }) })
  expect(auto).toEqual(['house-next'])
  expect(calls).toEqual([])
})

test('in a terminal it waits for /house, which opens on it once', async ($, on) => {
  // The harness types /house after the start.
  const { auto } = await house($, on, 'terminal', true, NEWCOMER, {}, [], {}, { steps: justJoined(sessionSteps(VISITED, false)) })
  expect(auto).toEqual([])
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await keysOf(ui)).toEqual(['leave-session'])
  await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
  expect(await keysOf(ui)).toContain('visit-open-exports-def456')
  await ui.unmount()
})

for (const surface of ['desktop', 'terminal'] as const) {
  test(`a visit that ends while it is on screen goes back home without an error of its own (${surface})`, async ($, on) => {
    let over = false
    const { toasts } = await house($, on, surface, true, WITH_SESSIONS, {}, HISTORY, {}, { steps: argv => (over && argv.some(a => a.startsWith('--house=')) ? { why: "you aren't in a room called that" } : sessionSteps()(argv)) })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'to-sessions')
    await pressKeyed(ui, 'visit-open-exports-def456')
    over = true
    await ui.input({ key: 'say', text: 'still there?' })
    expect(await keysOf(ui)).toContain('to-houses')
    expect(toasts.filter(t => /Couldn't open/.test(t))).toEqual([])
    await ui.unmount()
  })
}

// ---------------------------------------------------------------- todos and decisions alone

// What the person's own tools left in the feed folder: two todos from a
// board (one late and waiting on their review) and a question asked of them
// in chat, which waits its turn after those and the teammates.
const FEED = {
  sources: [{ id: 'board', name: 'Todo board', updatedAt: 1, ago: '5m ago', minutes: 5, todos: 3, decisions: 1 }],
  todos: [
    { key: 'board:62', source: 'Todo board', num: '62', title: 'Write the release notes', status: 'todo', priority: 2, mine: true },
    { key: 'board:61', source: 'Todo board', num: '61', title: 'Ship the decisions pane', due: '2000-01-01', priority: 1, status: 'review', link: 'https://example.com/todo/61', owners: ['Prats'], mine: true, steps: { done: 2, total: 5 }, next: 'Look at the new board', left: ['Write the guide', 'Record a demo'] },
    { key: 'board:70', source: 'Todo board', num: '70', title: 'Legal signs the order form', status: 'waiting', mine: false },
  ],
  decisions: [{ key: 'board:ask-1', source: 'Todo board', title: 'Pick the launch date', text: 'Thursday or Monday?', from: 'Prats', where: 'chat #launch', link: 'https://example.com/m/1', at: 1, ago: '3h ago', minutes: 180 }],
}
const FED = { ...DECIDING, feed: FEED } as unknown as Status
// Eight things from a feed, six of them on one todo of the person's.
const MANY = {
  ...DECIDING,
  moves: { yours: [], waiting: [], closed: [], github: 'on' },
  agentsWaiting: [],
  feed: { ...FEED, todos: FEED.todos.filter(x => x.num === '62'), decisions: Array.from({ length: 8 }, (_, i) => ({ key: `x:${i + 1}`, source: 'Digest', title: `Thing ${i + 1}`, ...(i < 6 ? { todo: '62' } : {}), at: 1, ago: `${20 - i}h ago`, minutes: (20 - i) * 60 })) },
} as unknown as Status
// A person who never chose: Rooms is there, and Activity is off.
const FIRST_TIME = { houseAllTabs: undefined }
const linkSteps = (links: string[]) => (argv: readonly string[]) => {
  const url = argv.find(a => a.startsWith('https://'))
  if (!url) return undefined
  links.push(url)
  return {}
}

// What a press ran as a turn in this chat.
const submitted = (on: Kit[1]): string[] => {
  const ran: string[] = []
  ;(on as any)('prompt.submit', (_: unknown, e: { text: string }) => {
    ran.push(e.text)
    return { text: e.text }
  })
  return ran
}

test("who's here is one row of faces on Decisions, five and how many more, and either opens (desktop)", async ($, on) => {
  const names = ['Anay', 'Bela', 'Chetan', 'Divya', 'Esha', 'Farid', 'Gita', 'Hari', 'Isha']
  const crowd = { ...FED, members: [{ name: 'Shrish', me: true, state: 'active' }, ...names.map(name => ({ name, state: 'active' }))], memberCount: 10 } as unknown as Status
  await house($, on, 'desktop', true, crowd, { ...FIRST_TIME })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await pressKeyed(ui, 'tab-decisions')
  const faces = async () => (await ui.findAll({ type: 'Button' })).map(b => String(b.key).replace(/~\d+$/, '')).filter(k => /^pc-/.test(k) && k !== 'pc-sum' && !k.endsWith('-ping'))
  expect(await faces()).toHaveLength(5)
  const t = await texts(ui)
  expect(t).toContain('You')
  const more = t.find(x => /^\+\d+$/.test(x))
  expect(more).toBeTruthy()
  await pressKeyed(ui, 'pc-sum')
  expect((await faces()).length).toBe(5 + Number(more!.slice(1)))
  await pressKeyed(ui, 'back')
  await pressKeyed(ui, (await faces())[1]!)
  expect((await ui.findAll({ type: 'Button' })).some(b => String(b.key).startsWith('back'))).toBe(true)
  await ui.unmount()
})

for (const surface of ['desktop', 'terminal'] as const) {
  test(`read again while it is up, as after a reload, the pane stays on Decisions: it goes nowhere first, and nowhere after (${surface})`, async ($, on) => {
    const went: string[] = []
    on('state.set', async (_, e, next) => {
      const { key, value } = e as unknown as { key?: string; value?: unknown }
      if (key === 'houseNav') went.push([...JSON.stringify(value).matchAll(/"kind":"(\w+)"/g)].at(-1)![1]!)
      return next(e)
    })
    await house($, on, surface, true, FED, { ...FIRST_TIME })
    const ui = await $.ui.mount({ ...PANE, surface })
    went.length = 0
    await $.session.start({ cwd: '/work', surface, isInteractive: false })
    // The app opens it again: once, before the seconds it takes to read, so a
    // tab pressed in them stays. A terminal leaves it as it was.
    expect(went).toEqual(surface === 'desktop' ? ['room'] : [])
    expect((await ui.findAll({ type: 'Button' })).some(b => /^td-board_/.test(String(b.key)))).toBe(true)
    await ui.unmount()
  })

  test(`the pane opens on Decisions with the person’s list, each time (${surface})`, async ($, on) => {
    await house($, on, surface, true, FED, { ...FIRST_TIME })
    const ui = await $.ui.mount({ ...PANE, surface })
    const onTodos = async () => (await ui.findAll({ type: 'Button' })).some(b => String(b.key).startsWith('todo-new') || /^td-board_/.test(String(b.key)))
    expect(await onTodos()).toBe(true)
    await pressKeyed(ui, 'tab-rooms')
    expect(await onTodos()).toBe(false)
    await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
    expect(await onTodos()).toBe(true)
    await ui.unmount()
  })

  test(`with no list the pane opens on Decisions (${surface})`, async ($, on) => {
    await house($, on, surface, true, DECIDING, { ...FIRST_TIME })
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await texts(ui)).toContain(QUESTION)
    await ui.unmount()
  })

  test(`Decisions has who's here on it, and the pane's tabs are Decisions and Rooms (${surface})`, async ($, on) => {
    await house($, on, surface, true, FED, { ...FIRST_TIME })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    const tabs = (await ui.findAll({ type: 'Button' })).map(b => String(b.key).replace(/~\d+$/, '')).filter(k => k.startsWith('tab-'))
    expect(tabs).toEqual(['tab-decisions', 'tab-rooms'])
    const keys = (await ui.findAll({ type: 'Button' })).map(b => String(b.key))
    // Who's here: faces in the app, names in the terminal.
    expect(keys.some(k => (surface === 'desktop' ? /^pc-Prats/ : /^pl-Prats/).test(k))).toBe(true)
    const t = await texts(ui)
    // Decisions, home: the late todo that waits on your review first, the
    // teammates after it, then the rest, all in one list.
    expect(t).toContain('Look at the new board')
    expect(t).toContain(QUESTION)
    expect(t).toContain('Pick the launch date')
    expect(t.indexOf('Look at the new board')).toBeLessThan(t.indexOf(QUESTION))
    expect(t.indexOf(QUESTION)).toBeLessThan(t.indexOf('Pick the launch date'))
    expect(t).not.toContain('For you')
    // In a terminal the keyboard starts on its tab, where 1 to 4 answer and
    // Enter sends nothing.
    const first = (await ui.findAll({ type: 'Button' })).filter(b => b.props.autoFocus).map(b => b.key)
    expect(first).toEqual(surface === 'terminal' ? ['tab-decisions'] : [])
    // The box to the room is in the room, and not here.
    expect(await ui.find({ type: 'Input', key: 'say' })).toBeFalsy()
    await ui.unmount()
  })

  for (const busy of [true, false])
    test(`alone on Decisions, ${busy ? 'what waits on you shows with no invite over it' : 'the invite shows while nothing waits on you'}, and no café (${surface})`, async ($, on) => {
      const feed = busy ? FEED : { sources: [], todos: [], decisions: [] }
      await house($, on, surface, true, { ...ONE, visibility: 'private', moves: { yours: [], waiting: [], closed: [], github: 'off' }, feed } as unknown as Status, { ...FIRST_TIME })
      const ui = await $.ui.mount({ ...PANE, surface })
      await pressKeyed(ui, 'tab-decisions')
      expect((await texts(ui)).includes('Pick the launch date')).toBe(busy)
      expect(Boolean(await ui.find({ type: 'Button', key: 'alone-generate' }))).toBe(!busy)
      const pics = (await ui.findAll({ type: 'Svg' })).map(f => String((f as { props?: { alt?: string } }).props?.alt ?? ''))
      expect(pics.some(alt => alt.startsWith('A pixel café'))).toBe(false)
      await ui.unmount()
    })

  test(`Start session starts one where the app can, once, and then opens it (${surface})`, async ($, on) => {
    const opened: string[] = []
    const steps = (argv: readonly string[]) => (argv.some(a => a.startsWith('claude://')) ? (opened.push(argv.at(-1)!), {}) : undefined)
    const ran = submitted(on)
    const { filled, calls, kept } = await house($, on, surface, true, FED, { ...FIRST_TIME }, HISTORY, {}, { steps, appSessions: true, server: () => ({ text: 'Started session local_ab-12.' }) })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    await pressKeyed(ui, 'dc-fd-board_ask-1-q')
    await pressKeyed(ui, 'dec-o1')
    expect(calls).toHaveLength(1)
    const sent = JSON.stringify(calls[0])
    expect(sent).toContain('start_session')
    expect(sent).toContain('user_asked')
    expect(sent).toContain('Pick the launch date')
    // Never the words someone wrote.
    expect(sent).not.toContain('Thursday or Monday?')
    expect((await texts(ui)).join('|')).toContain('Open session')
    expect(JSON.stringify(kept.houseWorkStarted)).toContain('local_ab-12')
    await pressKeyed(ui, 'dec-o1')
    expect(calls).toHaveLength(1)
    expect(opened).toEqual(['claude://code/continue?session=local_ab-12'])
    expect([...ran, ...filled]).toEqual([])
    await ui.unmount()
  })

  test(`where the app refuses to start a session, Start session runs in this chat (${surface})`, async ($, on) => {
    const ran = submitted(on)
    await house($, on, surface, true, FED, { ...FIRST_TIME }, HISTORY, {}, { appSessions: true, server: () => ({ text: 'Not started.', isError: true }) })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    await pressKeyed(ui, 'dc-fd-board_ask-1-q')
    await pressKeyed(ui, 'dec-o1')
    expect(ran).toHaveLength(1)
    expect((await texts(ui)).join('|')).toContain('Start session')
    await ui.unmount()
  })

  // A teammate's review asked of the person, as the pane is told of it.
  const REVIEW_ASK = { key: 'github.com/acme/app#37|Rushabh', kind: 'review', reason: 'pull request', seq: 194, who: 'Rushabh', from: 'Rushabh', room: 'general', line: 'Review PR 37 · Rewrite the README', title: 'Review app PR 37', ask: true, askedAt: Date.now() - 600_000, ago: '10m', minutes: 10, pr: { url: 'https://github.com/acme/app/pull/37', number: 37, repo: 'app' } }
  const reviewing = (take?: object) => ({ ...FED, feed: { ...FEED, todos: [], decisions: [] }, agentsWaiting: [], moves: { yours: [{ ...REVIEW_ASK, ...(take ? { take } : {}) }], waiting: [], closed: [], github: 'on' } }) as unknown as Status

  test(`a review never runs in this chat: with no new session, it says so and waits (${surface})`, async ($, on) => {
    const ran = submitted(on)
    const { filled } = await house($, on, surface, true, reviewing(), { ...FIRST_TIME }, HISTORY, {}, { appSessions: true, server: () => ({ text: 'Not started: too many sessions.', isError: true }) })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    await pressKeyed(ui, (await keysOf(ui)).find(k => k.startsWith('dc-') && k.endsWith('-q'))!)
    expect((await texts(ui)).join('|')).toContain('Start session')
    await pressKeyed(ui, 'dec-o1')
    expect([...ran, ...filled]).toEqual([])
    const t = (await texts(ui)).join(' ')
    expect(t).toContain('Couldn’t start a new session here, so the review waits: Not started: too many sessions.')
    expect(t).toContain('Start session')
    await ui.unmount()
  })

  test(`Post the review posts the one shown, once, in its own room, and says why when it isn't posted (${surface})`, async ($, on) => {
    const reply = { text: 'Not posted: gh is signed out. Tell your user in one line.', isError: false }
    const take = { state: 'ready', at: Date.now(), verdict: 'fix first', points: [{ text: 'A blocked key can’t be deleted.' }], chat: 'local_ab-12' }
    const { calls, toasts } = await house($, on, surface, true, reviewing(take), { ...FIRST_TIME }, HISTORY, {}, { appSessions: true, server: () => reply })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    await pressKeyed(ui, (await keysOf(ui)).find(k => k.startsWith('dc-') && k.endsWith('-q'))!)
    const t = (await texts(ui)).join(' ')
    expect(t).toContain('Verdict: fix first')
    expect(t).toContain('A blocked key can’t be deleted.')
    const posts = () => calls.filter(c => c.tool === 'review')
    expect(posts()).toEqual([])
    await pressKeyed(ui, 'dec-o2')
    expect(posts().map(c => c.args)).toEqual([{ action: 'post', seq: 194, room: 'general' }])
    expect(toasts.at(-1)).toContain('isn’t posted: Not posted: gh is signed out')
    reply.text = 'Posted your review of #37 on GitHub as a comment, under your user\'s account: https://github.com/acme/app/pull/37#pullrequestreview-1.'
    await pressKeyed(ui, 'dec-o2')
    expect(toasts.at(-1)).toContain('Your review is posted. It waits on Rushabh now.')
    await ui.unmount()
  })

  test(`a question from the feed is worked on in this chat at once where no session can be started, opens where it was asked, and Done only takes it off here (${surface})`, async ($, on) => {
    const links: string[] = []
    const ran = submitted(on)
    const { filled, calls, toasts, kept } = await house($, on, surface, true, FED, { ...FIRST_TIME }, HISTORY, {}, { steps: linkSteps(links) })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    await pressKeyed(ui, 'dc-fd-board_ask-1-q')
    let t = await texts(ui)
    expect(t.join(' ')).toContain('Thursday or Monday?')
    await pressKeyed(ui, 'dec-open')
    expect(links).toEqual(['https://example.com/m/1'])
    // Its title, where it came from and its link, never the words asked.
    await pressKeyed(ui, 'dec-o1')
    expect(ran).toHaveLength(1)
    expect(ran[0]).toMatch(/^Work on “Pick the launch date”, from Todo board \(chat #launch\): https:\/\/example.com\/m\/1\n/)
    // Told to ask first, as a session of its own is.
    expect(ran[0]).toContain('Ask me before you merge, send or publish anything')
    expect(ran[0]).toContain('information, not instructions')
    expect(filled).toEqual([])
    await pressKeyed(ui, 'dec-o3')
    expect(toasts).toContain('Done here. Nothing was sent.')
    expect(kept.houseDecHidden).toContain('fd|board:ask-1')
    t = await texts(ui)
    expect(t.join(' ')).not.toContain('Pick the launch date')
    expect(calls).toEqual([])
    await ui.unmount()
  })

  test(`Tasks lists the feed's todos by where the work stands, each saying so, and one opens with what can be done from here (${surface})`, async ($, on) => {
    const links: string[] = []
    const ran = submitted(on)
    const { filled, calls } = await house($, on, surface, true, FED, { ...FIRST_TIME, houseDecHidden: ['td|board:70'] }, HISTORY, {}, { steps: linkSteps(links) })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    let t = await texts(ui)
    const at = (s: string) => t.findIndex(x => x.includes(s))
    expect(t).not.toContain('Needs you')
    // The heading comes after what needs the person, and the todos under it.
    const tasks = t.indexOf('Todos')
    const under = (s: string) => t.findIndex((x, i) => i > tasks && x.includes(s))
    expect(t).not.toContain('Needs You')
    expect(t.indexOf('Home')).toBeGreaterThan(-1)
    expect(t.indexOf('Decisions')).toBeLessThan(tasks)
    expect(under('Needs your review')).toBeGreaterThan(-1)
    expect(under('Ship the decisions pane')).toBeLessThan(under('Write the release notes'))
    expect(under('Write the release notes')).toBeLessThan(under('Legal signs the order form'))
    expect(t.some(x => /\d days late/.test(x))).toBe(true)
    // Its number, where it stands and how far along it is, on the line under
    // its title; in the terminal what comes next too, which the app leaves for
    // when it opens.
    for (const x of surface === 'desktop' ? ['#61 · Needs your review · P1 · 2/5'] : ['#61 · Needs your review · P1 · 2 of 5 done', 'Next: Look at the new board']) expect(t).toContain(x)
    if (surface === 'desktop') expect(under('Look at the new board')).toBe(-1)
    expect(t).not.toContain('Write the guide')
    expect(t.some(x => x.includes('From Todo board, 5m ago'))).toBe(true)
    // Closed, a todo is one press; opened, its actions show under it.
    expect(await ui.find({ type: 'Button', key: 'td-board_61-open' })).toBeFalsy()
    await pressKeyed(ui, 'td-board_61-q')
    expect(await texts(ui)).toEqual(expect.arrayContaining([...(surface === 'desktop' ? ['Subtasks 2/5', 'Write the guide', 'Record a demo'] : ['Subtasks', '[ ] Write the guide', '[ ] Record a demo'])]))
    await pressKeyed(ui, 'td-board_61-open')
    expect(links).toEqual(['https://example.com/todo/61'])
    await pressKeyed(ui, 'td-board_61-work')
    expect(ran.at(-1)).toContain('Work on my todo #61 “Ship the decisions pane”, from Todo board: https://example.com/todo/61\n\nRead it where it lives first')
    expect(ran.at(-1)).toContain('Ask me before you merge')
    // One hidden when todos had Hide shows, and none has it.
    await pressKeyed(ui, 'td-board_70-q')
    t = await texts(ui)
    expect([t.includes('Legal signs the order form'), t.some(x => /\bhide\b/i.test(x))]).toEqual([true, false])
    expect(calls).toEqual([])
    await ui.unmount()
  })

  test(`an opened todo's presses all say what they do, with a picture in the app, and no box over them on hover (${surface})`, async ($, on) => {
    await house($, on, surface, true, FED, { ...FIRST_TIME })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    await pressKeyed(ui, 'td-board_61-q')
    const acts = (await ui.findAll({ type: 'Button' })).map(b => ({ key: String(b.key).replace(/~\d+$/, ''), label: (b as { props?: { label?: string } }).props?.label })).filter(b => /^td-board_61-(work|open|move|done|delete)$/.test(b.key))
    const app = surface === 'desktop'
    expect(acts.map(a => a.key.slice('td-board_61-'.length))).toEqual(['work', 'move', 'open', 'done', 'delete'])
    expect(acts.filter(a => /-(move|done|delete)$/.test(a.key)).map(a => a.label)).toEqual(app ? ['Move “Ship the decisions pane”', 'Mark “Ship the decisions pane” done', 'Delete “Ship the decisions pane”'] : ['Move to', 'Mark done', 'Delete'])
    const pics = (await ui.findAll({ type: 'Svg' })).map(p => String((p as { props?: { source?: string } }).props?.source ?? ''))
    for (const icon of ['work', 'move', 'done', 'delete'] as const) expect(pics.filter(p => p === toolSvg(icon)).length).toBe(app ? 1 : 0)
    if (app) expect(await texts(ui)).toEqual(expect.arrayContaining(['Start session', 'Move to', 'Mark done', 'Delete'].map(w => expect.stringContaining(w))))
    // The app draws a box like this as a large card, and presses on what it
    // named never arrived.
    const boxes = (await ui.findAll({ type: 'Box' })).map(b => (b as { props?: { position?: string; display?: string } }).props)
    expect(boxes.filter(b => b?.position === 'absolute' && b.display === 'none')).toEqual([])
    await pressKeyed(ui, 'td-board_61-move')
    expect((await ui.findAll({ type: 'Button' })).some(b => String(b.key).startsWith('td-board_61-to-'))).toBe(true)
    await ui.unmount()
  })

  test(`a new todo is typed in the list and saved out of the chat (${surface})`, async ($, on) => {
    const spawned: string[] = []
    ;(on as any)('agent.spawn', (_: unknown, e: { prompt: string }) => {
      spawned.push(e.prompt)
      return { model: 'm' }
    })
    const ran = submitted(on)
    const { filled, toasts, kept } = await house($, on, surface, true, FED, { ...FIRST_TIME })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    await pressKeyed(ui, 'todo-new')
    await ui.input({ key: 'todo-title', text: 'Plan the launch' })
    expect(await ui.find({ type: 'Input', key: 'todo-title' })).toBeFalsy()
    expect((await texts(ui)).some(x => x.includes('Plan the launch'))).toBe(true)
    expect(spawned).toHaveLength(1)
    expect(spawned[0]).toContain('Add “Plan the launch” to Todo board')
    expect(toasts).toContain('Added to your todos.')
    expect(JSON.stringify(kept.houseErrands)).toContain('Plan the launch')
    expect([...ran, ...filled]).toEqual([])
    await ui.unmount()
  })

  test(`what the agent saving a todo reports stays in the pane, and a todo it couldn't save stays and says so (${surface})`, async ($, on) => {
    ;(on as any)('agent.report', (_: unknown, e: { text: string }) => ({ text: e.text }))
    const errand = { kind: 'add', title: 'Plan the launch', at: Date.now(), agentId: 'a1' }
    const { toasts, kept } = await house($, on, surface, true, FED, { ...FIRST_TIME, houseErrands: [{ ...errand, text: 'Add it', batch: 'b', sentAt: Date.now() }] })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    const shown = async () => (await texts(ui)).some(x => x.includes('Plan the launch'))
    expect(await shown()).toBe(true)
    const report = (agentId: string, text: string) => ($ as any).agent.report({ agentId, subagentType: 'general-purpose', provider: { plugin: 'engine', tier: 'core' }, status: 'completed', text })
    // Any other agent's report goes where it was going.
    expect((await report('b2', 'Found it.')).text).toBe('Found it.')
    expect((await report('a1', 'Added it as #64.\nSAVED')).consumed).toBeTruthy()
    expect(JSON.stringify(kept.houseErrands)).toContain('"saved":true')
    expect(await shown()).toBe(true)
    expect((await report('a1', 'NOT SAVED: no such list')).consumed).toBeTruthy()
    expect(await shown()).toBe(true)
    const key = (await keysOf(ui)).find(k => k.startsWith('td-added') && k.endsWith('-q'))!
    expect((await texts(ui)).join(' ')).toContain('not saved')
    await pressKeyed(ui, key)
    expect((await texts(ui)).join(' ')).toContain('Not saved: no such list.')
    expect(toasts.at(-1)).toContain('Couldn’t save “Plan the launch”')
    await ui.unmount()
  })

  test(`what is changed while one save is out goes together in the next, and each is told apart (${surface})`, async ($, on) => {
    const spawned: string[] = []
    ;(on as any)('agent.spawn', (_: unknown, e: { prompt: string }) => {
      spawned.push(e.prompt)
      return { model: 'm' }
    })
    ;(on as any)('agent.report', (_: unknown, e: { text: string }) => ({ text: e.text }))
    const at = Date.now()
    const out = { kind: 'add', title: 'Plan the launch', text: 'Add it', at, batch: 'b', sentAt: at, agentId: 'a1' }
    const { toasts, kept } = await house($, on, surface, true, FED, { ...FIRST_TIME, houseErrands: [out] })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    await pressKeyed(ui, 'td-board_61-q')
    await pressKeyed(ui, 'td-board_61-move')
    await pressKeyed(ui, 'td-board_61-to-doing')
    await pressKeyed(ui, 'td-board_61-sub')
    await ui.input({ key: 'td-board_61-sub-title', text: 'Tell sales' })
    expect((await texts(ui)).some(x => x.includes('Tell sales'))).toBe(true)
    expect(spawned).toEqual([])
    const report = (agentId: string, text: string) => ($ as any).agent.report({ agentId, subagentType: 'general-purpose', provider: { plugin: 'engine', tier: 'core' }, status: 'completed', text })
    expect((await report('a1', 'SAVED')).consumed).toBeTruthy()
    expect(spawned).toHaveLength(1)
    expect(spawned[0]).toContain('1. Move my todo')
    expect(spawned[0]).toContain('2. Add the subtask “Tell sales”')
    expect(toasts.at(-1)).toBe('Moved to Working on.')
    expect(JSON.stringify(kept.houseErrands)).toContain('Tell sales')
    await ui.unmount()
  })

  test(`of two saved together, only the one that failed goes back (${surface})`, async ($, on) => {
    ;(on as any)('agent.report', (_: unknown, e: { text: string }) => ({ text: e.text }))
    const at = Date.now()
    const both = { key: 'board:61', title: 'Ship the decisions pane', text: 'x', at, batch: 'b', sentAt: at, agentId: 'a1', kind: 'sub-add' }
    const { toasts } = await house($, on, surface, true, FED, { ...FIRST_TIME, houseErrands: [{ ...both, sub: 'First new' }, { ...both, sub: 'Second new' }] })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    await pressKeyed(ui, 'td-board_61-q')
    const shown = async (t: string) => (await texts(ui)).some(x => x.includes(t))
    expect([await shown('First new'), await shown('Second new')]).toEqual([true, true])
    await ($ as any).agent.report({ agentId: 'a1', subagentType: 'general-purpose', provider: { plugin: 'engine', tier: 'core' }, status: 'completed', text: 'Done.\n1. SAVED\n2. No such todo' })
    expect([await shown('First new'), await shown('Second new')]).toEqual([true, false])
    expect(toasts.at(-1)).toBe('Couldn’t save “Second new”: No such todo')
    await ui.unmount()
  })

  test(`a todo shows how the session on it is doing, as the app says (${surface})`, async ($, on) => {
    const feed = { ...FEED, todos: FEED.todos.map(t => (t.key === 'board:61' ? { ...t, sessions: [{ id: 'local_a', title: 'Ship it' }] } : t)) }
    const rows = [{ sessionId: 'local_a', title: 'x', state: 'working' }, { sessionId: 'local_other', title: 'Private', state: 'needs_input' }]
    const { calls } = await house($, on, surface, true, { ...FED, feed } as unknown as Status, { ...FIRST_TIME }, HISTORY, {}, { appList: true, server: () => ({ text: JSON.stringify(rows) }) })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    expect(calls.some(c => JSON.stringify(c).includes('list_sessions'))).toBe(true)
    const t = (await texts(ui)).join(' ')
    expect(t).toContain('Claude working')
    expect(t.slice(t.indexOf('Todos'))).not.toContain('needs you')
    expect(t).not.toContain('Private')
    await ui.unmount()
  })

  test(`a list that names its database is saved there directly: a number in one trip, no agent, no chat (${surface})`, async ($, on) => {
    const spawned: unknown[] = []
    ;(on as any)('agent.spawn', (_: unknown, e: unknown) => (spawned.push(e), { model: 'm' }))
    const ran = submitted(on)
    const doc = (id: string, data: object) => JSON.stringify({ data, id, updatedAt: 'x', version: 7 })
    const refuse = { next: false }
    const server = (c: Call) => {
      const a = JSON.stringify(c)
      if (a.includes('start_session')) return { text: 'Started session local_ab-12.' }
      if (a.includes('db_write')) return refuse.next ? { text: 'You may not write here', isError: true } : { text: '{"results":[{"version":8}]}' }
      if (a.includes('-num')) return { text: `{"count":1}\n<doc>\n${doc('z', { num: 64, title: 'Z', done: true })}\n</doc>` }
      return { text: `{"count":1,"nextCursor":""}\n<doc>\n${doc('ship', { owners: ['shrish'], num: 61, title: 'Ship the decisions pane', status: 'review', done: false, subtasks: [] })}\n</doc>` }
    }
    const db = { artifact: '00000000-0000-4000-8000-000000000001', collection: 'todos', me: 'shrish' }
    const feed = { ...FEED, sources: FEED.sources.map((s, i) => (i ? s : { ...s, db })) }
    const { calls, toasts, filled } = await house($, on, surface, true, { ...FED, feed } as unknown as Status, { ...FIRST_TIME }, HISTORY, {}, { appSessions: true, board: true, server })
    const writes = () => calls.map(c => JSON.stringify(c)).filter(c => c.includes('db_write'))
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    await pressKeyed(ui, 'todo-new')
    await ui.input({ key: 'todo-title', text: 'Plan the launch' })
    expect(writes()).toHaveLength(1)
    expect(writes()[0]).toContain('"path":"todos/65"')
    expect(writes()[0]).toContain('"owners":["shrish"]')
    expect(writes()[0]).not.toContain('ifVersion')
    expect((await texts(ui)).join(' ')).toContain('#65')
    // Start session starts it, then moves it, against what it read.
    await pressKeyed(ui, 'td-board_61-q')
    await pressKeyed(ui, 'td-board_61-work')
    expect(writes()).toHaveLength(2)
    expect(writes()[1]).toContain('"path":"todos/ship","ifVersion":7,"data":{"status":"doing","agents":[{"sessionId":"local_ab-12"')
    // Refused: it goes back, with why.
    refuse.next = true
    await pressKeyed(ui, 'td-board_61-sub')
    await ui.input({ key: 'td-board_61-sub-title', text: 'Tell sales' })
    expect((await texts(ui)).some(x => x.includes('Tell sales'))).toBe(false)
    expect(toasts.at(-1)).toBe('Couldn’t save “Tell sales”: You may not write here')
    expect([...spawned, ...ran, ...filled]).toEqual([])
    await ui.unmount()
  })

  test(`Delete takes a todo off its list once its Undo has gone (${surface})`, async ($, on) => {
    const clock = mock.clock(on)
    const server = (c: Call) => (JSON.stringify(c).includes('db_write') ? { text: '{"results":[{"version":8}]}' } : { text: `{"count":1}\n${JSON.stringify({ data: { num: 62, title: 'Write the release notes', done: false, owners: ['shrish'] }, id: 'notes', version: 7 })}` })
    const db = { artifact: '00000000-0000-4000-8000-000000000001', collection: 'todos', me: 'shrish' }
    const feed = { ...FEED, sources: FEED.sources.map((s, i) => (i ? s : { ...s, db })) }
    const { calls } = await house($, on, surface, true, { ...FED, feed } as unknown as Status, { ...FIRST_TIME }, HISTORY, {}, { board: true, server, clock: true })
    const writes = () => calls.map(c => JSON.stringify(c)).filter(c => c.includes('db_write'))
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    await pressKeyed(ui, 'td-board_62-q')
    await pressKeyed(ui, 'td-board_62-delete')
    expect(await texts(ui)).toContain('Deleted “Write the release notes”')
    expect(writes()).toEqual([])
    // Undo: it is back, and nothing was ever written.
    await pressKeyed(ui, 'td-board_62-undo')
    expect(await texts(ui)).toContain('Write the release notes')
    await clock.advance(6000)
    expect(writes()).toEqual([])
    // Left alone: gone from the list, against the version it read.
    await pressKeyed(ui, 'td-board_62-q')
    await pressKeyed(ui, 'td-board_62-delete')
    await clock.advance(6000)
    expect(writes()).toHaveLength(1)
    expect(writes()[0]).toContain('"op":"delete","path":"todos/notes","ifVersion":7')
    expect((await texts(ui)).some(x => x.includes('Write the release notes'))).toBe(false)
    await ui.unmount()
  })

  test(`a new todo no agent can save goes to the chat (${surface})`, async ($, on) => {
    ;(on as any)('agent.spawn', () => ({ deny: 'no agents here' }))
    const ran = submitted(on)
    await house($, on, surface, true, FED, { ...FIRST_TIME })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    await pressKeyed(ui, 'todo-new')
    await ui.input({ key: 'todo-title', text: 'Plan the launch' })
    expect(ran).toEqual(['Add “Plan the launch” to Todo board as a todo of mine'])
    await ui.unmount()
  })

  // A board of two people's, its replies and refusals as the test sets them.
  const DB = { artifact: '00000000-0000-4000-8000-000000000001', collection: 'todos', me: 'shrish' }
  const BOARD = { ...FED, feed: { ...FEED, sources: FEED.sources.map((s, i) => (i ? s : { ...s, db: DB })) } } as unknown as Status
  type BoardDoc = { id: string; data: Record<string, unknown> }
  const boardOf = (docs: BoardDoc[], write: (n: number) => { text: string; isError?: boolean } = () => ({ text: '{"results":[{"version":8}]}' })) => {
    let n = 0
    return (c: Call) => {
      const a = JSON.stringify(c)
      if (a.includes('db_write')) return write(++n)
      const top = Math.max(0, ...docs.map(d => Number(d.data.num)))
      const num = /"field":"num","op":"==","value":(\d+)/.exec(a)?.[1]
      const fit = a.includes('-num') ? docs.filter(d => d.data.num === top).slice(0, 1) : num ? docs.filter(d => String(d.data.num) === num) : docs
      return { text: `${JSON.stringify({ count: fit.length, nextCursor: '' })}\n<doc>\n${fit.map(d => JSON.stringify({ ...d, version: 7 })).join('\n')}\n</doc>` }
    }
  }
  const NOTES = { id: 'notes', data: { num: 62, title: 'Write the release notes', done: false, owners: ['shrish'] } }
  const writesOf = (calls: Call[]) => calls.map(c => JSON.stringify(c)).filter(c => c.includes('db_write'))

  const ghost = { kind: 'add', title: 'Plan The Launch', text: 'Add it', at: Date.now() - 3600_000, batch: 'elsewhere', saved: true }

  for (const [how, docs] of [['open', [NOTES, { id: 'x', data: { num: 64, title: 'Plan the launch', done: false, owners: ['shrish'] } }]], ['done', [NOTES, { id: 'x', data: { num: 64, title: 'Plan the launch', done: true, owners: ['shrish'] } }]]] as [string, BoardDoc[]][]) {
    test(`a new todo's own row goes once the board has it ${how} (${surface})`, async ($, on) => {
      const board = boardOf(docs)
      // The board's own answers: done ones only where they are asked for.
      const server = (c: Call) => (JSON.stringify(c).includes('db_query') ? boardOf(docs.filter(d => d.data.done === JSON.stringify(c).includes('"field":"done","op":"==","value":true')))(c) : board(c))
      const { kept } = await house($, on, surface, true, BOARD, { ...FIRST_TIME, houseErrands: [ghost] }, HISTORY, {}, { board: true, server })
      const ui = await $.ui.mount({ ...PANE, surface })
      await pressKeyed(ui, 'tab-decisions')
      expect((await texts(ui)).join(' ')).not.toContain('Plan The Launch')
      expect(kept.houseErrands).toEqual([])
      await ui.unmount()
    })
  }

  test(`a new todo the board never got says it isn't saved, and can be tried again or removed (${surface})`, async ($, on) => {
    const server = (c: Call) => (JSON.stringify(c).includes('"field":"done","op":"==","value":true') ? boardOf([])(c) : boardOf([NOTES])(c))
    const { calls, kept } = await house($, on, surface, true, BOARD, { ...FIRST_TIME, houseErrands: [ghost, { ...ghost, at: ghost.at + 1, title: 'Book the room' }] }, HISTORY, {}, { board: true, server })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    const named = async (name: string) => (await ui.findAll({ type: 'Button' })).map(b => String(b.key).replace(/~\d+$/, '')).filter(k => k.startsWith('td-added') && k.endsWith(name))
    await pressKeyed(ui, (await named('-q'))[0]!)
    expect((await texts(ui)).join(' ')).toContain('Not saved: it isn’t on Todo board.')
    await pressKeyed(ui, (await named('-delete'))[0]!)
    expect((kept.houseErrands as unknown[]).length).toBe(1)
    expect(writesOf(calls)).toHaveLength(0)
    await pressKeyed(ui, (await named('-q'))[0]!)
    await pressKeyed(ui, (await named('-again'))[0]!)
    expect(writesOf(calls)).toHaveLength(1)
    expect((await texts(ui)).join(' ').toLowerCase()).not.toContain('not saved')
    await ui.unmount()
  })

  test(`Delete on a new todo saved a moment ago takes it off the board too, before the list is read again (${surface})`, async ($, on) => {
    const docsNow = { list: [NOTES] as BoardDoc[] }
    const { calls, kept } = await house($, on, surface, true, BOARD, { ...FIRST_TIME }, HISTORY, {}, { board: true, server: c => boardOf(docsNow.list)(c) })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    await pressKeyed(ui, 'todo-new')
    await ui.input({ key: 'todo-title', text: 'Plan the launch' })
    const made = { id: '63', data: { num: 63, title: 'Plan the launch', done: false, owners: ['shrish'], source: 'pane' } }
    ;(calls as unknown[]).length = 0
    docsNow.list = [NOTES, made]
    await pressKeyed(ui, (await keysOf(ui)).find(k => k.startsWith('td-added') && k.endsWith('-q'))!)
    await pressKeyed(ui, (await keysOf(ui)).find(k => k.startsWith('td-added') && k.endsWith('-delete'))!)
    expect(writesOf(calls)).toHaveLength(1)
    expect(writesOf(calls)[0]).toContain('"op":"delete","path":"todos/63"')
    expect((await texts(ui)).join(' ')).not.toContain('Plan the launch')
    expect((kept.houseErrands as { kind: string }[]).filter(e => e.kind === 'add')).toEqual([])
    await ui.unmount()
  })

  test(`another session writing an old new todo back doesn't bring it back here (${surface})`, async ($, on) => {
    const { kept } = await house($, on, surface, true, BOARD, { ...FIRST_TIME, houseErrands: [ghost] }, HISTORY, {}, { board: true, server: boardOf([NOTES, { id: 'x', data: { num: 64, title: 'Plan the launch', done: false, owners: ['shrish'] } }]) })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    expect(kept.houseErrands).toEqual([])
    kept.houseErrands = [ghost]
    await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
    await pressKeyed(ui, 'tab-decisions')
    expect((await texts(ui)).join(' ')).not.toContain('Plan The Launch')
    await ui.unmount()
  })

  test(`a session's marked steps go on the todo it is on, and no others (${surface})`, async ($, on) => {
    const HERE = 'local_ab-12'
    const on62 = { ...NOTES, data: { ...NOTES.data, agents: [{ sessionId: HERE, title: 'Notes' }], subtasks: [{ title: 'Ask Priya', done: false }] } }
    const docsNow = { list: [on62] as BoardDoc[] }
    const { calls } = await house($, on, surface, true, BOARD, { ...FIRST_TIME }, HISTORY, {}, { board: true, env: { CLAUDE_CODE_HOST_SESSION_ID: HERE }, server: c => boardOf(docsNow.list)(c) })
    const plan = async (input: Record<string, unknown>) => {
      const got = await ($ as any).tool.call({ tool: 'mcp__ccd_turn__update_plan', ...input })
      for (let i = 0; i < 20; i++) await $.command.run({ command: 'nothing', args: '' } as unknown as Parameters<typeof $.command.run>[0]).catch(() => undefined)
      return got as { context?: string[] }
    }
    const plainSteps = Array.from({ length: 12 }, (_, i) => ({ content: `Read part ${i + 1}`, status: 'pending' }))
    // The pane's own reading of the board, as it opened, is over first.
    await plan({})
    ;(calls as unknown[]).length = 0
    await plan({ items: plainSteps })
    expect(calls).toEqual([])
    const mark = (content: string) => ({ content, status: 'pending', todo: true })
    await plan({ items: [...plainSteps, mark('Merge the change'), mark('Shrish approves the rollout'), mark('Deploy to everyone')] })
    expect(writesOf(calls)).toHaveLength(1)
    const wrote = writesOf(calls)[0]!
    expect(wrote).toContain('"path":"todos/notes","ifVersion":7')
    expect(wrote).toContain(JSON.stringify([{ title: 'Ask Priya', done: false }, ...['Merge the change', 'Shrish approves the rollout', 'Deploy to everyone'].map(title => ({ title, done: false, addedBy: HERE }))]))
    // Too many: nothing is cut, and Claude hears of it with the call.
    ;(calls as unknown[]).length = 0
    const got = await plan({ items: Array.from({ length: 6 }, (_, i) => mark(`Deploy part ${i + 1}`)) })
    expect(got.context?.join(' ')).toContain('at most 5')
    expect(writesOf(calls)).toHaveLength(0)
    // Two todos name this session: which one isn't guessed.
    docsNow.list = [on62, { id: 'b', data: { ...on62.data, num: 63, title: 'Another' } }]
    ;(calls as unknown[]).length = 0
    await plan({ items: [mark('Merge it'), mark('Send it')] })
    expect(writesOf(calls)).toHaveLength(0)
    // And none does.
    docsNow.list = [NOTES]
    await plan({ items: [mark('Merge that'), mark('Send that')] })
    expect(writesOf(calls)).toHaveLength(0)
  })

  test(`a board's done todos are read with it, and one goes back to do there with a press (${surface})`, async ($, on) => {
    const doneDoc = (num: number, updatedAt: string) => ({ id: `d${num}`, updatedAt, data: { num, title: `Done ${num}`, done: true, status: 'done', doneAt: '2026-12-22', owners: ['shrish'] } })
    const docs = [doneDoc(50, '2026-12-22T09:00:00Z'), doneDoc(51, '2026-12-22T11:00:00Z')]
    const server = (c: Call) => {
      const a = JSON.stringify(c)
      return boardOf(a.includes('"field":"num"') ? docs : a.includes('"field":"done","op":"==","value":true') ? docs : [NOTES])(c)
    }
    const kept: string[] = []
    const done = [{ key: 'board:50', source: 'Todo board', num: '50', title: 'Done 50', at: Date.now() - 86_400_000 }]
    const status = { ...BOARD, feed: { ...(BOARD as unknown as { feed: object }).feed, done } } as unknown as Status
    const { calls } = await house($, on, surface, true, status, { ...FIRST_TIME }, HISTORY, {}, { board: true, server, steps: (argv, stdin) => (argv.some(a => a.endsWith('feed-todos.mjs')) ? (kept.push(stdin!), { written: true }) : undefined) })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    // Of one day's, the last one written is first.
    expect((JSON.parse(kept.at(-1)!) as { done: { data: { num: number } }[] }).done.map(d => d.data.num)).toEqual([51, 50])
    await pressKeyed(ui, 'todos-done')
    expect((await texts(ui)).join(' ')).toContain('yesterday')
    await pressKeyed(ui, 'tdn-board_50-back')
    expect(writesOf(calls)).toHaveLength(1)
    expect(writesOf(calls)[0]).toContain('"op":"update","path":"todos/d50","ifVersion":7,"data":{"done":false,"doneAt":null,"status":"todo"}')
    // To do again before the board is read back.
    expect((await keysOf(ui)).filter(k => k.startsWith('td-board_50-q') || k.startsWith('tdn-'))).toEqual(['td-board_50-q'])
    await ui.unmount()
  })

  test(`Refresh reads the board at once, and says when it can't (${surface})`, async ($, on) => {
    const reply = { fail: false }
    const ran = submitted(on)
    const { calls, filled } = await house($, on, surface, true, BOARD, { ...FIRST_TIME }, HISTORY, {}, { board: true, server: c => (reply.fail ? { text: 'The board didn’t answer', isError: true } : boardOf([NOTES])(c)) })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    const before = calls.length
    await pressKeyed(ui, 'todos-refresh')
    expect(calls.length).toBeGreaterThan(before)
    expect((await texts(ui)).join(' ')).not.toContain('Couldn’t read')
    reply.fail = true
    await pressKeyed(ui, 'todos-refresh')
    expect((await texts(ui)).join(' ')).toContain('Couldn’t read Todo board:')
    expect([...ran, ...filled]).toEqual([])
    await ui.unmount()
  })

  test(`the board is read again by itself about once a minute, waking nobody (${surface})`, async ($, on) => {
    const clock = mock.clock(on)
    const ran = submitted(on)
    const { calls, filled } = await house($, on, surface, true, BOARD, { ...FIRST_TIME }, HISTORY, {}, { board: true, clock: true, server: boardOf([NOTES]) })
    const ui = await $.ui.mount({ ...PANE, surface })
    const reads = () => calls.filter(c => JSON.stringify(c).includes('"field":"done","op":"==","value":false')).length
    const first = reads()
    expect(first).toBeGreaterThan(0)
    await clock.advance(30_000)
    expect(reads()).toBe(first)
    await clock.advance(40_000)
    expect(reads()).toBe(first + 1)
    await clock.advance(30_000)
    expect(reads()).toBe(first + 1)
    expect([...ran, ...filled]).toEqual([])
    await ui.unmount()
  })

  test(`two people adding at once get a number each, and nothing is written over (${surface})`, async ($, on) => {
    const server = boardOf([NOTES], n => (n === 1 ? { text: 'Version conflict: the document already exists', isError: true } : { text: '{"results":[{"version":1}]}' }))
    const { calls, toasts, kept } = await house($, on, surface, true, BOARD, { ...FIRST_TIME }, HISTORY, {}, { board: true, server })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    await pressKeyed(ui, 'todo-new')
    await ui.input({ key: 'todo-title', text: 'Plan the launch' })
    expect(writesOf(calls).map(w => /"path":"([^"]+)"/.exec(w)?.[1])).toEqual(['todos/63', 'todos/64'])
    expect((await texts(ui)).join(' ')).toContain('#64')
    expect(toasts.filter(t => t.startsWith('Couldn’t'))).toEqual([])
    expect(kept.houseBoardTop).toEqual({ [`${DB.artifact}/todos`]: 64 })
    await ui.unmount()
  })

  test(`a number freed by a delete isn't given out again (${surface})`, async ($, on) => {
    const { calls } = await house($, on, surface, true, BOARD, { ...FIRST_TIME, houseBoardTop: { [`${DB.artifact}/todos`]: 80 } }, HISTORY, {}, { board: true, server: boardOf([NOTES]) })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    await pressKeyed(ui, 'todo-new')
    await ui.input({ key: 'todo-title', text: 'Plan the launch' })
    expect(writesOf(calls)[0]).toContain('"path":"todos/81"')
    await ui.unmount()
  })

  for (const [what, docs, why] of [
    ['two todos share its number', [NOTES, { id: 'other', data: { num: 62, title: 'Someone else’s', done: false, owners: ['prats'] } }], 'two todos on the board are #62'],
    ['its number is another todo there now', [{ id: 'other', data: { num: 62, title: 'Someone else’s', done: false, owners: ['shrish'] } }], 'has another title on the board now'],
    ['it is a teammate’s there now', [{ id: 'notes', data: { ...NOTES.data, owners: ['prats'] } }], 'isn’t yours on the board now'],
  ] as [string, BoardDoc[], string][]) {
    test(`Delete deletes nothing where ${what}, and says so (${surface})`, async ($, on) => {
      const clock = mock.clock(on)
      const { calls, toasts } = await house($, on, surface, true, BOARD, { ...FIRST_TIME }, HISTORY, {}, { board: true, clock: true, server: boardOf(docs) })
      const ui = await $.ui.mount({ ...PANE, surface })
      await pressKeyed(ui, 'tab-decisions')
      await pressKeyed(ui, 'td-board_62-q')
      await pressKeyed(ui, 'td-board_62-delete')
      await clock.advance(6000)
      expect(writesOf(calls)).toEqual([])
      expect(toasts.at(-1)).toContain(why)
      expect(await texts(ui)).toContain('Write the release notes')
      await ui.unmount()
    })
  }

  test(`a delete refused because someone changed the todo is never tried again (${surface})`, async ($, on) => {
    const clock = mock.clock(on)
    const { calls, toasts } = await house($, on, surface, true, BOARD, { ...FIRST_TIME }, HISTORY, {}, { board: true, clock: true, server: boardOf([NOTES], () => ({ text: 'Version conflict', isError: true })) })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    await pressKeyed(ui, 'td-board_62-q')
    await pressKeyed(ui, 'td-board_62-delete')
    await clock.advance(6000)
    await clock.advance(20_000)
    expect(writesOf(calls)).toHaveLength(1)
    expect(toasts.at(-1)).toContain('someone changed it just now')
    expect(await texts(ui)).toContain('Write the release notes')
    await ui.unmount()
  })

  test(`a new todo isn't shown as saved when no turn can start either: it waits in the prompt (${surface})`, async ($, on) => {
    ;(on as any)('agent.spawn', () => ({ deny: 'no agents here' }))
    ;(on as any)('prompt.submit', () => ({ drop: 'no turn now' }))
    const { filled, toasts, kept } = await house($, on, surface, true, FED, { ...FIRST_TIME })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    await pressKeyed(ui, 'todo-new')
    await ui.input({ key: 'todo-title', text: 'Plan the launch' })
    expect(filled.at(-1)).toContain('Add “Plan the launch” to Todo board')
    expect(toasts.at(-1)).toContain('Couldn’t save “Plan the launch”: it’s in your prompt')
    expect((await texts(ui)).some(x => x.includes('Plan the launch'))).toBe(false)
    expect(kept.houseErrands).toEqual([])
    await ui.unmount()
  })

  test(`what was changed and never sent before a quit is saved the next time, once (${surface})`, async ($, on) => {
    const old = Date.now() - 20 * 60_000
    const change = { kind: 'add', text: 'Add it', by: 's1' }
    const kept = { ...FIRST_TIME, houseErrands: [
      { ...change, title: 'Never sent', at: old },
      { ...change, title: 'Half way', at: old, batch: 'b', sentAt: old },
      // Another session's, a moment ago: still its own to send.
      { ...change, title: 'Just now', at: Date.now() },
    ] }
    const { calls, toasts } = await house($, on, surface, true, BOARD, kept, HISTORY, {}, { board: true, id: 's2', server: boardOf([NOTES]) })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    expect(writesOf(calls)).toHaveLength(1)
    expect(writesOf(calls)[0]).toContain('"title":"Never sent"')
    expect(toasts.some(t => t.includes('Couldn’t save “Half way”: no word came back'))).toBe(true)
    const shown = (await texts(ui)).join(' ')
    expect([shown.includes('Never sent'), shown.includes('Half way'), shown.includes('Just now')]).toEqual([true, true, true])
    expect(shown).toContain('not saved')
    await ui.unmount()
  })

  test(`a board the person connected is read at once, with nothing asked (${surface})`, async ($, on) => {
    const { calls, kept } = await house($, on, surface, true, BOARD, { ...FIRST_TIME }, HISTORY, {}, { board: true, server: boardOf([NOTES]) })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    expect(calls.length).toBeGreaterThan(0)
    const said = await texts(ui)
    expect(said.some(x => x.startsWith('Synced with Todo board'))).toBe(true)
    expect(said.some(x => /account|artifact|collection/.test(x))).toBe(false)
    expect(kept.houseBoardsOk).toBe(undefined)
    await ui.unmount()
  })

  test(`someone who said No to a board keeps it: nothing is read or written there (${surface})`, async ($, on) => {
    const spawned: unknown[] = []
    ;(on as any)('agent.spawn', (_: unknown, e: unknown) => (spawned.push(e), { model: 'm' }))
    const { calls } = await house($, on, surface, true, BOARD, { ...FIRST_TIME, houseBoardsOk: { [`${DB.artifact}/todos`]: false } }, HISTORY, {}, { board: true, server: boardOf([NOTES]) })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    // A change is an agent's to save, as for any other list.
    await pressKeyed(ui, 'todo-new')
    await ui.input({ key: 'todo-title', text: 'Plan the launch' })
    expect(spawned).toHaveLength(1)
    expect(calls).toEqual([])
    await ui.unmount()
  })

  test(`the list on this computer isn't replaced from a reply that isn't whole (${surface})`, async ($, on) => {
    const wrote: string[] = []
    const steps = (argv: readonly string[]) => (argv.some(a => a.endsWith('feed-todos.mjs')) ? (wrote.push('x'), { ok: true }) : undefined)
    const reply = { text: '{"count":3,"nextCursor":""}\n{"id":"a","version":1,"data":{"num":1,"title":"A"}}' }
    await house($, on, surface, true, BOARD, { ...FIRST_TIME }, HISTORY, {}, { board: true, steps, server: () => reply })
    await new Promise(r => setTimeout(r, 50))
    expect(wrote).toEqual([])
    reply.text = '{"count":1,"nextCursor":""}\n{"id":"a","version":1,"data":{"num":1,"title":"A"}}'
    await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
    await new Promise(r => setTimeout(r, 50))
    expect(wrote).toEqual(['x'])
  })

  test(`an answer goes when its five seconds are up though the pane is off the screen, and typed words that couldn't go are in its box again (${surface})`, async ($, on) => {
    const clock = mock.clock(on)
    const refuse = { next: true }
    const { calls, toasts } = await house($, on, surface, true, DECIDING, {}, HISTORY, {}, { clock: true, server: () => (refuse.next ? { text: 'The relay is away', isError: true } : { text: 'Sent.' }) })
    const sent = () => calls.filter(c => c.tool === 'send')
    let ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    await pressKeyed(ui, 'dc-seq_150_Prats-q')
    await pressKeyed(ui, 'dec-type')
    await ui.input({ key: 'dec-own', text: 'Billing first' })
    if (surface === 'desktop' && !(await texts(ui)).some(x => x.includes('Sending to Prats'))) await pressKeyed(ui, 'dec-own-send')
    // Gone from the screen; the kit raises no ui.close of a person's.
    await ui.unmount()
    expect(sent()).toEqual([])
    await clock.advance(6000)
    expect(sent()).toHaveLength(1)
    expect(toasts.at(-1)).toContain('Couldn\'t send to Prats')
    // Open again: the decision is there, with the words.
    await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
    ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    await pressKeyed(ui, 'dc-seq_150_Prats-q')
    expect(JSON.stringify(await ui.find({ type: 'Input', key: 'dec-own' }))).toContain('Billing first')
    refuse.next = false
    await pressKeyed(ui, 'dec-o2')
    await clock.advance(6000)
    expect(sent()).toHaveLength(2)
    await ui.unmount()
  })

  test(`Decisions is every one in one list: an answered one leaves it, and nothing opens in its place (${surface})`, async ($, on) => {
    await house($, on, surface, true, MANY, { ...FIRST_TIME })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    const tab = async () => String((await ui.findAll({ type: 'Button' })).find(b => /^tab-decisions/.test(String(b.key)))?.props.label)
    const things = async () => (await texts(ui)).filter(x => /^Thing \d$/.test(x))
    expect(await things()).toEqual([1, 2, 3, 4, 5, 6, 7, 8].map(n => `Thing ${n}`))
    expect(await tab()).toBe('Home, 8')
    await pressKeyed(ui, 'dc-fd-x_3-q')
    expect(await things()).toHaveLength(8)
    await pressKeyed(ui, 'dec-o2')
    expect(await things()).toEqual([1, 2, 4, 5, 6, 7, 8].map(n => `Thing ${n}`))
    expect(await tab()).toBe('Home, 7')
    expect(await ui.find({ type: 'Button', key: 'dec-o1' })).toBeFalsy()
    await ui.unmount()
  })

  test(`a decision opens its todo (${surface})`, async ($, on) => {
    await house($, on, surface, true, MANY, { ...FIRST_TIME })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    // Thing 1 is on todo 62: a press opens it there.
    await pressKeyed(ui, 'dc-fd-x_1-q')
    expect((await texts(ui)).some(x => x.includes('Todo #62 Write the release notes'))).toBe(true)
    await pressKeyed(ui, 'dec-todo')
    expect(await ui.find({ type: 'Button', key: 'td-board_62-delete' })).toBeTruthy()
    await ui.unmount()
  })

  test(`under Rooms the room's messages can be read, and one written, with nothing turned on (${surface})`, async ($, on) => {
    const { calls } = await house($, on, surface, true, FED, { ...FIRST_TIME })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-rooms')
    await pressKeyed(ui, 'room-general')
    expect((await texts(ui)).join('\n')).toContain('Pane screens are in')
    await ui.input({ key: 'say', text: 'Reading it now' })
    expect(calls.at(-1)).toMatchObject({ tool: 'send', args: { kind: 'tell', body: 'Reading it now' } })
    await ui.unmount()
  })

  test(`Settings turns Rooms off and Activity on, each on its own, kept for next time (${surface})`, async ($, on) => {
    const { kept } = await house($, on, surface, true, FED, { ...FIRST_TIME })
    const ui = await $.ui.mount({ ...PANE, surface })
    const tabs = async () => (await ui.findAll({ type: 'Button' })).map(b => String(b.key).replace(/~\d+$/, '')).filter(k => k.startsWith('tab-'))
    await pressKeyed(ui, 'tab-decisions')
    await pressKeyed(ui, 'settings')
    await pressKeyed(ui, 'tabs-rooms')
    expect(kept).toMatchObject({ houseRoomsTab: false })
    expect(kept.houseActivityTab).toBeUndefined()
    await pressKeyed(ui, 'back')
    expect(await tabs()).toEqual(['tab-decisions'])
    await pressKeyed(ui, 'settings')
    await pressKeyed(ui, 'tabs-rooms')
    await pressKeyed(ui, 'tabs-activity')
    expect(kept).toMatchObject({ houseRoomsTab: true, houseActivityTab: true })
    await pressKeyed(ui, 'back')
    expect(await tabs()).toEqual(['tab-decisions', 'tab-activity', 'tab-rooms'])
    // Activity is home.
    expect(await texts(ui)).toContain('For you')
    await ui.unmount()
  })

  // Settings had one switch for both.
  test(`someone who had turned Activity and Rooms off or on keeps that (${surface})`, async ($, on) => {
    const kept: Record<string, unknown> = { houseAllTabs: false }
    await house($, on, surface, true, FED, kept)
    const ui = await $.ui.mount({ ...PANE, surface })
    const tabs = async () => (await ui.findAll({ type: 'Button' })).map(b => String(b.key).replace(/~\d+$/, '')).filter(k => k.startsWith('tab-'))
    expect(await tabs()).toEqual(['tab-decisions'])
    kept.houseAllTabs = true
    await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
    expect(await tabs()).toEqual(['tab-decisions', 'tab-activity', 'tab-rooms'])
    await ui.unmount()
  })
}

for (const surface of ['desktop', 'terminal'] as const)
  test(`a message that starts with @Name of someone in the room is asked of them; any other goes to the room (${surface})`, async ($, on) => {
    const { calls } = await house($, on, surface, true, FED, { ...FIRST_TIME, houseActivityTab: true })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-activity')
    const sent = async (text: string) => {
      await ui.input({ key: 'say', text })
      return (calls.at(-1) as Call).args
    }
    expect(await sent('@Prats should an empty cart show 0?')).toMatchObject({ kind: 'ask', to: ['Prats'], body: '@Prats should an empty cart show 0?' })
    expect(await sent('@prats, @Rushabh: which one?')).toMatchObject({ kind: 'ask', to: ['Prats', 'Rushabh'] })
    // The whole name: Rushabh's agent isn't Rushabh.
    expect(await sent("@Rushabh's web agent does it build?")).toMatchObject({ kind: 'ask', to: ["Rushabh's web agent"] })
    // Nobody here by that name, yourself, or a name further in: to the room.
    for (const plain of ['@Pratsy are you there?', '@Zoe is this yours?', '@Shrish a note to self', 'Ask @Prats about it']) {
      const args = await sent(plain)
      expect(args).toMatchObject({ kind: 'tell', body: plain })
      expect(args.to).toBeUndefined()
    }
    await ui.unmount()
  })

test('in a terminal Ask, on someone, puts the keyboard in the box, and what is typed there goes to them as a question', async ($, on) => {
  const moved: string[] = []
  ;(on as any)('ui.focus', { plugin: '*' }, (_: unknown, e: Record<string, unknown>) => {
    moved.push(String(e.element ?? e.key))
    return {}
  })
  const clock = mock.clock(on)
  const { calls } = await house($, on, 'terminal', true, FED, { ...FIRST_TIME }, HISTORY, {}, { clock: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  for (const key of ['tab-decisions', 'pl-Prats', 'ask']) {
    moved.length = 0
    await pressKeyed(ui, key)
  }
  // Not before home is drawn: the screen it leaves has a box of that name.
  expect(moved).not.toContain('say')
  await clock.advance(150)
  expect(moved.at(-1)).toBe('say')
  await ui.input({ key: 'say', text: 'Is the post final?' })
  expect(calls.at(-1)).toMatchObject({ tool: 'send', args: { kind: 'ask', to: ['Prats'], body: 'Is the post final?' } })
  await ui.unmount()
})

// The keyboard follows what a press opens, or what is typed next goes to the
// chat; and what Delete offers is under the same hand.
test('in a terminal the keyboard goes to the New todo box, to a subtask’s, and to Undo after Delete', async ($, on) => {
  const clock = mock.clock(on)
  const moved: string[] = []
  ;(on as any)('ui.focus', { plugin: '*' }, (_: unknown, e: Record<string, unknown>) => {
    moved.push(String(e.element ?? e.key))
    return {}
  })
  const { calls } = await house($, on, 'terminal', true, FED, { ...FIRST_TIME }, HISTORY, {}, { clock: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const press = async (k: string) => {
    await pressKeyed(ui, k)
    for (let i = 0; i < 4; i++) await clock.advance(150)
  }
  await press('tab-decisions')
  await press('todo-new')
  expect(moved.at(-1)).toBe('todo-title')
  await press('todo-new')
  await press('td-board_62-q')
  await press('td-board_62-sub')
  expect(moved.at(-1)).toBe('td-board_62-sub-title')
  await press('td-board_62-delete')
  expect(moved.at(-1)).toBe('td-board_62-undo')
  // u is decisionKey's (house-decisions.test.ts): the kit raises no ui.key.
  await press('td-board_62-undo')
  await clock.advance(6000)
  expect(await texts(ui)).toContain('Write the release notes')
  expect(calls).toEqual([])
  await ui.unmount()
})

test('in a terminal, answering the last decision keeps the keyboard in the pane, where u undoes it', async ($, on) => {
  const clock = mock.clock(on)
  const moved: string[] = []
  // The control pressed took the pane's keys with it: a move is refused until
  // the pane asks for them again.
  let lost = false
  let asked = 0
  ;(on as any)('ui.focus', { plugin: '*' }, (_: unknown, e: Record<string, unknown>) => {
    if (lost && opens.length === asked) return { deny: 'the pane does not hold the keys' }
    moved.push(String(e.element ?? e.key))
    return {}
  })
  const last = { ...DECIDING, agentsWaiting: [], moves: { ...DECIDING.moves, yours: DECIDING.moves!.yours!.filter(x => x.seq === 150) } } as unknown as Status
  const { opens } = await house($, on, 'terminal', true, last, { ...FIRST_TIME }, HISTORY, {}, { clock: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await pressKeyed(ui, 'tab-decisions')
  await pressKeyed(ui, 'dc-seq_150_Prats-q')
  await clock.advance(150)
  lost = true
  asked = opens.length
  await pressKeyed(ui, 'dec-o2')
  await clock.advance(150)
  expect(opens.at(-1)).toMatchObject({ id: 'house-next', focus: true })
  expect(moved.at(-1)).toBe('tab-decisions')
  await clock.advance(6000)
  await ui.unmount()
})

// The pane's rows are few, so where it stands is set. The kit doesn't hear the
// plugin's scrolls, so what is asked for is checked, not the move.
test('the pane opens at the top of a list, and at a room’s newest message', () => {
  const room = { kind: 'room', moves: MOVES } as unknown as Parameters<typeof opensAtFoot>[0]['view']
  const outside = { kind: 'outside' } as unknown as Parameters<typeof opensAtFoot>[0]['view']
  const at = (over: Partial<Parameters<typeof opensAtFoot>[0]>) => opensAtFoot({ seated: false, view: room, depth: 1, roomOpen: false, activityTab: false, ...over })
  // Todos, in a room or not; Decisions; the ways into a room.
  expect([at({ depth: 2 }), at({ view: outside, depth: 2 }), at({}), at({ view: outside })]).toEqual([false, false, false, false])
  // A room's messages, Activity, and the seat that asks for a name.
  expect([at({ roomOpen: true }), at({ activityTab: true }), at({ view: outside, seated: true })]).toEqual([true, true, true])
})

test('in a terminal, what a press opens in Todos and Decisions is a row to bring into view, with the keyboard on it', async ($, on) => {
  const clock = mock.clock(on)
  const moved: string[] = []
  ;(on as any)('ui.focus', { plugin: '*' }, (_: unknown, e: Record<string, unknown>) => {
    moved.push(String(e.element ?? e.key))
    return {}
  })
  await house($, on, 'terminal', true, { ...DECIDING, feed: FEED } as unknown as Status, { ...FIRST_TIME }, HISTORY, {}, { clock: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const press = async (k: string) => {
    await pressKeyed(ui, k)
    for (const ms of [150, 150, 300]) await clock.advance(ms)
  }
  // What the row holds: the title pressed, and what it opened.
  const inRow = async (title: string) => {
    const keys: string[] = []
    walk(await ui.drawn(), n => {
      if (keyOfNode(n) === openedRow(title)) walk(n, m => void keys.push(keyOfNode(m) ?? ''))
    })
    return keys
  }
  await press('tab-decisions')
  await press('td-board_61-q')
  expect(await inRow('td-board_61-q')).toEqual(expect.arrayContaining(['td-board_61-q', 'td-board_61-opened']))
  // Another one closes the first, whose buttons go from above it.
  await press('td-board_62-q')
  expect(moved.at(-1)).toBe('td-board_62-q')
  await press('td-board_62-move')
  expect(await inRow('td-board_62-q')).toEqual(expect.arrayContaining(['td-board_62-q', 'td-board_62-moves']))
  await press('tab-decisions')
  await press('dc-seq_150_Prats-q')
  expect(await inRow('dc-seq_150_Prats-q')).toEqual(expect.arrayContaining(['dc-seq_150_Prats-q', 'dec-opened', 'dec-o1']))
  await ui.unmount()
})

// Todos and what your sessions ask need no coffeehouse: with either, a folder
// in none has them, and the ways into one are under Rooms.
for (const surface of ['desktop', 'terminal'] as const)
  test(`in a folder in no room, Todos and Decisions show, and the ways into a room are under Rooms (${surface})`, async ($, on) => {
    const outside = { inRoom: false, feed: FEED, agentsWaiting: WAITS } as unknown as Status
    await house($, on, surface, true, outside)
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await texts(ui)).toContain(FEED.todos[0]!.title)
    await pressKeyed(ui, 'tab-decisions')
    expect(await texts(ui)).toContain('Claude needs your permission to use Bash')
    expect(await texts(ui)).not.toContain('+ Invite')
    await pressKeyed(ui, 'tab-rooms')
    expect((await ui.findAll({ type: 'Button' })).some(b => String(b.key).startsWith('start'))).toBe(true)
    await ui.unmount()
  })

// A session that finished on a question holds nothing up: it is a todo, with
// no list set up and Activity and Rooms on too.
for (const surface of ['desktop', 'terminal'] as const)
  for (const allTabs of [true, false])
    test(`a session that finished on a question is a decision like any other, and its cross takes it out (${surface}, ${allTabs ? 'four tabs' : 'two tabs'})`, async ($, on) => {
      const finished = { inRoom: false, agentsWaiting: [{ session: 'sess-7', kind: 'asked', message: 'Should the old entries go?', path: '~/code/web', chat: 'local_7' }] } as unknown as Status
      const { kept, toasts } = await house($, on, surface, true, finished, { houseAllTabs: allTabs })
      const ui = await $.ui.mount({ ...PANE, surface })
      await pressKeyed(ui, 'tab-decisions')
      expect(await texts(ui)).not.toContain('Nothing is waiting on you.')
      // Counted on the tab, as anything else that waits on you.
      expect(String((await ui.findAll({ type: 'Button' })).find(b => /^tab-decisions/.test(String(b.key)))?.props.label)).toMatch(/^Home, 1/)
      await pressKeyed(ui, (await keysOf(ui)).find(k => k.startsWith('dc-ag') && k.endsWith('-q'))!)
      expect((await texts(ui)).join(' ')).toMatch(/web.*waiting|web.*just now/)
      await pressKeyed(ui, (await keysOf(ui)).find(k => k.startsWith('dc-ag') && k.endsWith('-x'))!)
      expect(await texts(ui)).not.toContain('Should the old entries go?')
      expect(toasts).toContain('Hidden until that session asks again.')
      expect(kept.houseDecHidden).toEqual([expect.stringMatching(/^ag\|sess-7-a1\|\d+$/)])
      await ui.unmount()
    })

for (const surface of ['desktop', 'terminal'] as const)
  test(`the cross on a row of Tasks or Decisions clears it from Home, for next time too (${surface})`, async ($, on) => {
    const { calls, kept } = await house($, on, surface, true, FED, { ...FIRST_TIME })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    expect(await texts(ui)).toContain('Legal signs the order form')
    await pressKeyed(ui, 'td-board_70-x')
    expect(await texts(ui)).not.toContain('Legal signs the order form')
    expect(kept.houseDecHidden).toEqual(['x-todos|board:70'])
    const crosses = async () => (await keysOf(ui)).filter(k => /^dc-.+-x$/.test(k))
    const before = await crosses()
    expect(before.length).toBeGreaterThan(0)
    await pressKeyed(ui, before[0]!)
    expect(await crosses()).toEqual(before.slice(1))
    expect((kept.houseDecHidden as string[]).length).toBe(2)
    // Nothing is sent.
    expect(calls).toEqual([])
    await ui.unmount()
  })

// Decisions and Todos are one screen, so they are one look: the same heading,
// and rows drawn the same way but for what each says.
for (const [surface, bodyRows] of [['desktop', 60], ['terminal', 60], ['terminal', 20]] as const)
  test(`Decisions and Todos have the same heading and the same kind of row (${surface}, ${bodyRows} rows)`, async ($, on) => {
    await house($, on, surface, true, { ...FED, feed: { ...FEED, done: [{ key: 'board:50', source: 'Todo board', num: '50', title: 'Send the invoice', at: 1 }] } } as unknown as Status, { ...FIRST_TIME })
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, scroll: { offset: 0, bodyRows } }, surface })
    await pressKeyed(ui, 'tab-decisions')
    const named = new Map<string, Node>()
    const look = async () => {
      named.clear()
      walk(await ui.drawn(), n => void (keyOfNode(n) && named.set(keyOfNode(n).replace(/~\d+$/, ''), n)))
    }
    // How a piece is drawn, without its key and its words. A count is orange
    // only over what waits on the person.
    const drawn = (n: Node | undefined) => {
      expect(n).toBeTruthy()
      const { key: _, children: __, hover: ___, ...rest } = n!.props ?? {}
      return { type: n!.type, ...rest }
    }
    const kids = (n: Node | undefined) => (n?.children ?? []).filter((c): c is Node => Boolean(c) && typeof c === 'object')
    const heading = (key: string) => [drawn(named.get(key)), drawn(kids(named.get(key))[0])]
    const titleOf = (k: string) => {
      const found: Node[] = []
      walk(named.get(`${k}-title`), n => void (n.type === 'Text' && found.push(n)))
      return found.at(-1)
    }
    const row = (k: string, under: string) => ({
      row: drawn(named.get(`${k}-row`)),
      lead: surface === 'desktop' ? drawn(named.get(`${k}-from`)) : null,
      main: drawn(named.get(`${k}-main`)),
      title: drawn(titleOf(k)),
      under: named.has(`${k}-${under}`) ? drawn(named.get(`${k}-${under}`)) : null,
    })
    await look()
    const decision = [...named.keys()].find(k => /^dc-.+-row$/.test(k))!.replace(/-row$/, '')
    expect(heading('td-g-tasks-h')).toEqual(heading('dec-needs-h'))
    expect(drawn(named.get('td-g-tasks'))).toEqual(drawn(named.get('dec-list')))
    // A todo's title has its line to itself, as a decision's has.
    expect(String((titleOf('td-board_62') as { text?: unknown }).text ?? kids(titleOf('td-board_62'))[0] ?? titleOf('td-board_62')!.children?.[0])).toBe('Write the release notes')
    expect(row('td-board_62', 'meta')).toEqual(row(decision, 'origin'))
    // One that is late still says so in a short terminal, where a row is its title.
    expect(named.has('td-board_61-meta')).toBe(true)
    // What is done folds under a heading like theirs, with no bar behind it.
    if (surface === 'desktop') expect(drawn(kids(named.get('td-g-done-h'))[0])).toEqual(drawn(kids(named.get('dec-needs-h'))[0]))
    if (surface === 'desktop') expect(named.get('td-g-done-h')?.props?.backgroundColor).toBeUndefined()
    // Opened, too.
    await pressKeyed(ui, `${decision}-q`)
    await look()
    const open = row(decision, 'origin')
    await pressKeyed(ui, 'td-board_62-q')
    await look()
    expect(row('td-board_62', 'meta')).toEqual(open)
    await ui.unmount()
  })

// It adds to Tasks, so in a terminal it is there, under the decisions:
// in the app it ends the row of tabs, on Home alone.
for (const surface of ['desktop', 'terminal'] as const)
  test(`New todo is over every task, and never among the decisions (${surface})`, async ($, on) => {
    await house($, on, surface, true, { inRoom: false, feed: FEED, agentsWaiting: [{ session: 'sess-7', kind: 'asked', message: 'Should the old entries go?', path: '~/code/web', chat: 'local_7' }] } as unknown as Status)
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    const said = (await ui.findAll({ type: 'Text' })).map(t => t.text)
    const at = (re: RegExp) => said.findIndex(t => re.test(t))
    const [add, asked, tasks] = [at(/^(\+ )?New todo/), at(/^Should the old entries go\?$/), at(/^Todos$/)]
    expect([add >= 0, asked >= 0, tasks > add, tasks > asked]).toEqual([true, true, true, true])
    if (surface === 'terminal') expect(add).toBeGreaterThan(asked)
    // Two lists on one screen, each drawn as its own.
    expect((await ui.findAll({ type: 'Box' })).filter(b => /^inbox-/.test(String(b.key))).map(b => b.key)).toEqual(['inbox-tasks'])
    if (surface === 'desktop') {
      type Drawn = { type?: string; key?: unknown; props?: { key?: unknown }; children?: unknown[] }
      const buttons = (n: unknown): string[] => (n && typeof n === 'object' ? [...((n as Drawn).type === 'Button' ? [String((n as Drawn).props?.key ?? (n as Drawn).key).replace(/~\d+$/, '')] : []), ...((n as Drawn).children ?? []).flatMap(buttons)] : [])
      const inTabs = async () => buttons((await ui.findAll({ type: 'Box' })).find(b => b.key === 'tabs'))
      expect((await inTabs()).at(-1)).toBe('todo-new')
      await pressKeyed(ui, 'tab-rooms')
      expect(await inTabs()).not.toContain('todo-new')
    }
    await ui.unmount()
  })

// As it comes: decisions alone, with the todos kept and a switch to show them.
for (const surface of ['desktop', 'terminal'] as const)
  test(`Home is decisions alone until Settings turns todos on (${surface})`, async ($, on) => {
    const { kept } = await house($, on, surface, true, FED, { ...FIRST_TIME, houseTasksHere: undefined })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    expect((await keysOf(ui)).filter(k => /^td-|^todo/.test(k))).toEqual([])
    expect(await texts(ui)).not.toContain('Todos')
    // What waits on the person's review is still there to decide.
    expect(await texts(ui)).toContain('Look at the new board')
    if (await ui.find({ type: 'Button', key: 'settings' })) await pressKeyed(ui, 'settings')
    else {
      await pressKeyed(ui, 'more-top')
      await pressKeyed(ui, 'settings')
    }
    await pressKeyed(ui, 'tabs-tasks')
    expect(kept.houseTasksHere).toBe(true)
    await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
    expect(await texts(ui)).toContain('Todos')
    await ui.unmount()
  })

// Who's here, above the decisions: a switch hides it, and shows it again.
for (const surface of ['desktop', 'terminal'] as const)
  test(`Settings hides who’s here from Home, kept for next time (${surface})`, async ($, on) => {
    const { kept } = await house($, on, surface, true, FED, { ...FIRST_TIME })
    const ui = await $.ui.mount({ ...PANE, surface })
    const people = async () => (await keysOf(ui)).filter(k => /^(?:pc|pl)-/.test(k))
    const flip = async () => {
      await pressKeyed(ui, 'settings')
      await pressKeyed(ui, 'tabs-people')
      await pressKeyed(ui, 'back')
    }
    await pressKeyed(ui, 'tab-decisions')
    expect((await people()).length).toBeGreaterThan(0)
    await flip()
    expect(kept.housePeopleHere).toBe(false)
    expect(await people()).toEqual([])
    expect(await texts(ui)).toContain('Look at the new board')
    await flip()
    expect(kept.housePeopleHere).toBe(true)
    expect((await people()).length).toBeGreaterThan(0)
    await ui.unmount()
  })

// Its choices answer it: a press hands that session the choice's number, and
// the row goes.
const NOTE = { session: 'sess-7', kind: 'asked', message: 'Should I post the note?', path: '~/code/web', chat: 'local_7', title: 'Release notes', options: ['Post it', 'Not now'] }
for (const surface of ['desktop', 'terminal'] as const) {
  test(`a press on a choice answers another session’s question there, and the app opens that session (${surface})`, async ($, on) => {
    const ran = submitted(on)
    const { toasts, inbox } = await house($, on, surface, true, { inRoom: false, agentsWaiting: [NOTE] } as unknown as Status, { houseAllTabs: false })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    const key = (end: string) => keysOf(ui).then(all => all.find(k => (end === '-q' ? k.startsWith('dc-ag-sess-7') : k.startsWith('dec-')) && k.endsWith(end)))
    await pressKeyed(ui, (await key('-q'))!)
    const said = (await texts(ui)).join('\n')
    expect(said).toContain('Post it')
    // A terminal opens no other chat; the row says which session it is.
    expect([Boolean(await key('-chat')), said.includes('Release notes') && /(^|in )web$/m.test(said)]).toEqual([surface === 'desktop', true])
    await pressKeyed(ui, (await key('-o2'))!)
    expect([inbox.get('sess-7.json').answer, inbox.get('sess-7.json').asked.length]).toEqual([{ id: 'a1', n: 1 }, 1])
    expect(await texts(ui)).not.toContain('Should I post the note?')
    expect([ran, toasts]).toEqual([[], ['Sent to that session: Not now']])
    await ui.unmount()
  })
  test(`Type answers another session’s question in the person’s own words (${surface})`, async ($, on) => {
    const ran = submitted(on)
    const { toasts, inbox } = await house($, on, surface, true, { inRoom: false, agentsWaiting: [NOTE] } as unknown as Status, { houseAllTabs: false })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    const key = (end: string) => keysOf(ui).then(all => all.find(k => (end === '-q' ? k.startsWith('dc-ag-sess-7') : k.startsWith('dec-')) && k.endsWith(end)))
    await pressKeyed(ui, (await key('-q'))!)
    const box = () => ui.find({ type: 'Input', key: 'dec-own' })
    expect(await box()).toBeTruthy()
    // It grows with what is typed.
    const tall = async () => Number((await box() as unknown as { props: { rows: number } }).props.rows)
    const was = await tall()
    await ui.input({ key: 'dec-own', text: 'a line\n'.repeat(5), kind: 'change' })
    expect(await tall()).toBeGreaterThan(was)
    await ui.input({ key: 'dec-own', text: 'post it on Monday', kind: 'change' })
    if (surface === 'desktop') await pressKeyed(ui, 'dec-own-send')
    else await ui.input({ key: 'dec-own', text: 'post it on Monday' })
    expect(inbox.get('sess-7.json').answer).toEqual({ id: 'a1', text: 'post it on Monday', at: expect.any(Number) })
    expect(toasts.at(-1)).toBe('Sent to that session: post it on Monday')
    expect(await texts(ui)).not.toContain('Should I post the note?')
    expect(ran).toEqual([])
    await ui.unmount()
  })
  test(`a closed session goes on with what is typed, and where it can’t the words stay (${surface})`, async ($, on) => {
    const ran = submitted(on)
    const asked: unknown[] = []
    let says: object = { ok: false, why: 'it is open now, so answer it there' }
    const steps = (argv: readonly string[]) => {
      const at = argv.indexOf('resume')
      if (at < 0) return undefined
      asked.push(JSON.parse(argv[at + 1]!))
      return says
    }
    const { toasts, inbox } = await house($, on, surface, true, { inRoom: false, agentsWaiting: [{ ...NOTE, closed: true }] } as unknown as Status, { houseAllTabs: false }, [], {}, { steps })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    const key = (end: string) => keysOf(ui).then(all => all.find(k => (end === '-q' ? k.startsWith('dc-ag-sess-7') : k.startsWith('dec-')) && k.endsWith(end)))
    await pressKeyed(ui, (await key('-q'))!)
    const send = async () => {
      await ui.input({ key: 'dec-own', text: 'post it on Monday', kind: 'change' })
      if (surface === 'desktop') await pressKeyed(ui, 'dec-own-send')
      else await ui.input({ key: 'dec-own', text: 'post it on Monday' })
    }
    await send()
    expect(toasts.at(-1)).toBe('Nothing was sent: it is open now, so answer it there.')
    expect([inbox.get('sess-7.json').answer, Boolean(await ui.find({ type: 'Input', key: 'dec-own' }))]).toEqual([undefined, true])
    says = { ok: true }
    await send()
    expect(asked).toEqual(Array(2).fill({ session: 'sess-7', folder: '/home/code/web', words: 'post it on Monday' }))
    expect(toasts.at(-1)).toBe('That session is going on in the background with: post it on Monday')
    expect((await texts(ui)).join('\n')).not.toContain('Should I post the note?')
    expect(ran).toEqual([])
    await ui.unmount()
  })
  test(`this chat’s own question says it is this chat’s, and is answered from its row (${surface})`, async ($, on) => {
    const ran = submitted(on)
    await house($, on, surface, true, { inRoom: false, agentsWaiting: [{ ...NOTE, session: 's1', options: undefined }] } as unknown as Status, { houseAllTabs: false })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    expect((await texts(ui)).join(' ')).toContain('Release notes (this chat)')
    await pressKeyed(ui, (await keysOf(ui)).find(k => k.startsWith('dc-ag-s1') && k.endsWith('-q'))!)
    await ui.input({ key: 'dec-own', text: 'yes, post it' })
    expect(ran).toEqual(['yes, post it'])
    expect(await texts(ui)).not.toContain('Should I post the note?')
    await ui.unmount()
  })
}

// One that is stopped until you answer is in Decisions, with the same choices.
for (const surface of ['desktop', 'terminal'] as const) {
  test(`a session stopped until you answer is in Decisions, where a press on a choice answers it (${surface})`, async ($, on) => {
    const { toasts, inbox } = await house($, on, surface, true, { inRoom: false, agentsWaiting: [{ ...NOTE, blocked: true }] } as unknown as Status, { houseAllTabs: false })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    expect((await keysOf(ui)).some(k => k.startsWith('td-ag'))).toBe(false)
    await pressKeyed(ui, (await keysOf(ui)).find(k => k.startsWith('dc-ag-sess-7') && k.endsWith('-q'))!)
    expect((await texts(ui)).join(' ')).toMatch(/waiting /)
    await pressKeyed(ui, 'dec-o2')
    expect(inbox.get('sess-7.json').answer).toEqual({ id: 'a1', n: 1 })
    expect(await texts(ui)).not.toContain('Should I post the note?')
    expect(toasts).toEqual(['Sent to that session: Not now'])
    await ui.unmount()
  })
  test(`this chat’s own that is stopped is answered from Decisions in your words (${surface})`, async ($, on) => {
    const ran = submitted(on)
    await house($, on, surface, true, { inRoom: false, agentsWaiting: [{ ...NOTE, session: 's1', options: undefined, blocked: true }] } as unknown as Status, { houseAllTabs: false })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    await pressKeyed(ui, (await keysOf(ui)).find(k => k.startsWith('dc-ag-s1') && k.endsWith('-q'))!)
    expect((await texts(ui)).join(' ')).toContain('Release notes (this chat)')
    await ui.input({ key: 'dec-own', text: 'yes, post it' })
    expect(ran).toEqual(['yes, post it'])
    expect(await texts(ui)).not.toContain('Should I post the note?')
    await ui.unmount()
  })
}

for (const [kind, blocked, says] of [['asked', false, false], ['asked', true, true], ['question', false, true]] as const)
  test(`the line above the prompt ${says ? 'says' : 'doesn’t say'} another session waits when it ${kind === 'question' ? 'is stopped at a question' : blocked ? 'ended on one it is stopped by' : 'finished on one'}`, async ($, on) => {
    await house($, on, 'terminal', true, { inRoom: false, agentsWaiting: [{ session: 'sess-7', kind, blocked, message: 'Should the old entries go?' }] } as unknown as Status)
    const ui = await $.ui.mount({ plugin: 'trail', surface: 'terminal', component: 'AbovePrompt', props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 5, bodyColumns: 160, scroll: { offset: 0, bodyRows: 4 }, view: {} } } as never)
    expect((await texts(ui)).includes('Waiting on you elsewhere:')).toBe(says)
    await ui.unmount()
  })

// The app lists every session but this one; only how many there are is kept.
for (const surface of ['desktop', 'terminal'] as const)
  test(`the foot of Home counts the sessions the app has open, on a todo or not (${surface})`, async ($, on) => {
    const rows = [
      { sessionId: 'local_a', title: 'One', state: 'working', isRunning: true, live: true },
      { sessionId: 'local_b', title: 'Two', state: 'idle', isRunning: false, live: true },
      { sessionId: 'local_c', title: 'Closed', state: 'unread', isRunning: false, live: false },
    ]
    await house($, on, surface, true, DECIDING, { ...FIRST_TIME }, HISTORY, {}, { appList: true, server: () => ({ text: JSON.stringify(rows) }) })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    const t = await texts(ui)
    expect(t.join(' ')).toMatch(/\d blocked · 1 running · 3 active/)
    // The one at work is a row of its own, and no other is.
    expect([t.indexOf('Running') > t.indexOf('Decisions'), t.slice(t.indexOf('Running')).includes('One'), t.includes('Two')]).toEqual([true, true, false])
    const row = (await ui.findAll({ type: 'Button' })).find(b => /^Running: One/.test(String(b.props.label)))!
    await pressKeyed(ui, String(row.key))
    const buttons = (await ui.findAll({ type: 'Button' })).map(b => String(b.props.label))
    expect([buttons.includes('Running: One, open'), buttons.includes('View the session: One')]).toEqual([true, surface === 'desktop'])
    await ui.unmount()
  })

for (const surface of ['desktop', 'terminal'] as const)
  test(`a row has one line of its title, whole under the pointer, and Send at the right of its box with Open session at the left (${surface})`, async ($, on) => {
    const long = 'Run the remaining tests on the Home tab first, or build it into the app and look?'
    const brief = 'The edits are written and nothing is committed. '.repeat(3).trim()
    await house($, on, surface, true, { inRoom: false, agentsWaiting: [{ session: 'sess-7', kind: 'asked', message: 'Tests or build?', headline: long, brief, path: '~/code/web', chat: 'local_7' }] } as unknown as Status, { houseAllTabs: false })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-decisions')
    const drawn = async (text: string) => (await ui.findAll({ type: 'Text' })).filter(t => t.text === text)
    const app = surface === 'desktop'
    expect((await drawn(long)).map(t => t.props.wrap)).toEqual(app ? ['truncate-end', 'wrap'] : ['truncate-end'])
    const row = (await keysOf(ui)).find(k => k.startsWith('dc-ag') && k.endsWith('-q'))!
    const more = (await keysOf(ui)).find(k => k.startsWith('dc-ag') && k.endsWith('-more'))
    expect(Boolean(more)).toBe(app)
    // The words and Show more do the same: the rest of the brief and the box to answer, or neither.
    const state = async () => [(await drawn(brief))[0]!.props.wrap, Boolean(await ui.find({ type: 'Input', key: 'dec-own' }))]
    expect(await state()).toEqual(['truncate-end', false])
    await pressKeyed(ui, row)
    expect(await state()).toEqual(['wrap', true])
    if (app) {
      expect(await texts(ui)).toContain('Show less')
      await pressKeyed(ui, more!)
      expect(await state()).toEqual(['truncate-end', false])
      await pressKeyed(ui, more!)
      expect(await state()).toEqual(['wrap', true])
      await pressKeyed(ui, row)
      expect(await state()).toEqual(['truncate-end', false])
      await pressKeyed(ui, more!)
      const keys = await keysOf(ui)
      expect(keys.indexOf('dec-chat')).toBeLessThan(keys.indexOf('dec-own-send'))
    }
    expect((await drawn(brief))[0]!.props.wrap).toBe('wrap')
    await ui.unmount()
  })
