import { expect, test } from 'claude-code/testing'
import { itemsFrom } from './waits'
import type { RenderNode } from 'claude-code'

import type { Actions, El, HouseData } from '../hooks/house-model'
import { contextOf, homeModel, openedModel, roomModel, roomsModel } from '../hooks/house-model'
import { kitOf } from '../hooks/house-kit'
import { terminalDecisions, terminalHome, terminalMessage, terminalRoom, terminalRooms } from '../hooks/house-terminal'
import { appDecisions, appHome, appMessage, appRoom, appRooms } from '../hooks/house-app'
import { answeredModel, decisionsModel, hiddenItem, rulesModel } from '../hooks/house-decisions'
import { peopleOf } from '../hooks/house-scene'
import type { InRoom, Screen } from '../hooks/house-scene'
import { roomView } from '../hooks/room-scene'
import type { Status } from '../hooks/room-scene'
import { abilitiesOf } from '../hooks/surface'
import type { Heard } from '../types'

// Whether an action exists is decided once, in a screen's model
// (house-model.ts); each look's renderer only draws it (AGENTS.md,
// principle 7). This draws each split screen's model straight through both
// renderers, with no pane around them, and checks that every action the
// model has is drawn in the terminal (wide, narrow and short) and in the
// app, and that neither renderer draws an action the model doesn't have.
// The only actions one look leaves out are the ones it can't draw, each
// listed below with why (and in plugin/tests/surface-allowlist.ts where the
// pane walk meets them).

const APP_ONLY: { id: RegExp; why: string }[] = [
  { id: /-chat$/, why: "the chat working on an item opens by a claude:// link, which only the desktop app opens" },
]
// Drawn in place of the bar's icons by an app that has none to draw: the
// same three as the bar, so not drawn by one that has them, nor the terminal.
const NO_ICONS_ONLY = /^tl-\d+-reply$/
// Not actions of a model: the reply box's field and its send icon, and
// Decisions' box for your own words and its send icon.
// A row's session name jumps to that session, by a link only the app opens;
// Show more is the app's, as a terminal has the whole brief once a row is open.
const GO = /^dc-.+-(go|more)$/
const FIELD = /^(input:reply-\d+|reply-\d+-send|input:dec-own|dec-own-send)$/

const msg = (seq: number, from: string, kind: string, to: string[], body: string, extra: Partial<Heard> = {}): Heard => ({ seq, from, kind, to, ago: `${seq % 60}m ago`, minutes: seq % 60, body, reactions: [], agent: 'Claude', ...extra })
const HISTORY: Heard[] = [
  msg(207, 'Prats', 'tell', [], 'Launch post is up for review'),
  msg(205, "Rushabh's web agent", 'answer', ['Prats'], 'The landing page builds clean', { replyTo: 200 }),
  msg(200, 'Prats', 'ask', ["Rushabh's web agent"], 'Does the landing page build?'),
  msg(194, 'Rushabh', 'ask', ['Shrish'], 'Can you review PR 37 today?'),
  msg(190, 'Shrish', 'ask', ['Prats'], 'Can you try the invite link?'),
]
const PR37 = { url: 'https://github.com/acme/app/pull/37', number: 37, repo: 'app', title: 'Rewrite the README', state: 'open' }
const MOVES = {
  yours: [
    { key: 'github.com/acme/app#37|Rushabh', seq: 194, who: 'Rushabh', from: 'Rushabh', kind: 'review', line: 'Review PR 37 · Rewrite the README', ago: '12m', pr: PR37, body: 'Can you review PR 37 today?', acted: [{ kind: 'started', what: 'review', state: 'working', by: 'You', ago: '2m', chat: 'local_abc-123' }] },
    { key: 'seq:207|Prats', seq: 207, who: 'Prats', from: 'Prats', kind: 'answer', line: 'Launch post is up for review', ago: '2h', body: 'Launch post is up for review', draft: 'Yes, it is up on staging.' },
  ],
  waiting: [{ key: 'seq:190|Prats', seq: 190, who: 'Prats', kind: 'waiting', line: 'Can you try the invite link?', ago: '1d', body: 'Can you try the invite link?' }],
  closed: [{ key: 'github.com/acme/app#12|x', seq: 0, who: 'GitHub', kind: 'closed', line: 'PR 12 · Fix the build', ago: '3h', why: 'merged' }],
  github: 'on',
}
const STATUS = {
  inRoom: true,
  name: 'Shrish',
  connected: true,
  room: 'general',
  rooms: [{ name: 'general', joined: true, here: true }],
  elsewhere: [],
  members: [
    { name: 'Shrish', me: true, state: 'active' },
    { name: 'Rushabh', state: 'idle' },
    { name: 'Prats', state: 'active' },
  ],
  people: [{ name: 'You', me: true, online: true, said: '', ago: '' }],
  needsYou: [
    { seq: 194, from: 'Rushabh', kind: 'ask', to: ['Shrish'], body: 'Can you review PR 37 today?', ago: '12m ago', mine: 'seen', reactions: [] },
    { seq: 207, from: 'Prats', kind: 'answer', to: ['Shrish'], body: 'Launch post is up for review', ago: '2h ago', mine: null, reactions: [], replyTo: { seq: 150, from: 'Shrish', body: 'Is the launch post ready?' } },
  ],
  needsYouCount: 2,
  fresh: [],
  freshSeqs: [207],
  freshCount: 1,
  freshUpTo: 207,
  moves: MOVES,
  sentForYou: [{ seq: 9, to: ['Rushabh'], body: 'Please review PR 193.', ago: '2m' }],
} as unknown as Status

// Decisions: the room above, with a review asked of you that nobody has
// started, a session of yours waiting on a permission (its chat opens in the
// desktop app), one teammate always allowed and another who could be.
const PR41 = { url: 'https://github.com/acme/app/pull/41', number: 41, repo: 'app', title: 'Fix the build', state: 'open' }
const WAITS = [{ session: 'sess-1', kind: 'permission', message: 'Claude needs your permission to use Bash', folder: 'web', path: '~/code/web', chat: 'local_def-456', at: 5, ago: '5m ago', minutes: 5 }]
const ITEMS = itemsFrom(WAITS as never)
const DRAFTED = 'dc-seq_207_Prats#207'
const DECIDING = {
  ...STATUS,
  moves: { ...MOVES, yours: [...MOVES.yours, { key: 'github.com/acme/app#41|Prats', seq: 215, who: 'Prats', from: 'Prats', kind: 'review', line: 'Review PR 41 · Fix the build', ago: '30m', pr: PR41, body: 'Can you review PR 41?' }] },
  mode: 'manual',
  autoAnswer: false,
  agentsWaiting: WAITS,
  rules: { people: [{ name: 'Rushabh', login: 'rnagda' }], nameable: ['Rushabh', 'Prats'], published: false },
} as unknown as Status
const NOTHING = { ...STATUS, moves: { ...MOVES, yours: [] }, agentsWaiting: [], rules: { people: [], nameable: [], published: false } } as unknown as Status
const deciding = (status: Status, over: Partial<HouseData> = {}): Partial<HouseData> => {
  const view = roomView(status) as InRoom
  return { view, people: peopleOf(view, HISTORY), nav: [{ kind: 'room' }, { kind: 'decisions' }] as Screen[], items: status === NOTHING ? [] : ITEMS, ...over }
}

// Which session of Shrish's sent #190, and one that says it sent Prats's #200.
const traced = (more: object = {}): Partial<HouseData> => ({
  view: roomView({ ...STATUS, traces: [{ seq: 190, session: 'sess-1', folder: '/work/web', chat: 'local_def-456' }, { seq: 200, session: 'sess-1', folder: '/work/web' }], ...more } as unknown as Status) as InRoom,
  sessionInfo: { names: { 'local_def-456': 'Invite links' }, gone: [] },
})

const EL = { Box: 'Box', Text: 'Text', Button: 'Button', Markdown: 'Markdown', Input: 'Input' } as unknown as El
const APP_EL = { ...EL, Svg: 'Svg' } as unknown as El
// Every action a press can run, doing nothing.
const ACT = new Proxy({}, { get: () => () => undefined }) as Actions

type Surface = { name: string; el: El; e: Parameters<typeof abilitiesOf>[0] }
const TERMINALS: Surface[] = [
  { name: 'terminal', el: EL, e: { surface: 'terminal', props: { bodyColumns: 100, scroll: { bodyRows: 40 } } } },
  { name: 'terminal, narrow and short', el: EL, e: { surface: 'terminal', props: { bodyColumns: 40, placement: 'inline', scroll: { bodyRows: 7 } } } },
]
const APP: Surface = { name: 'desktop', el: APP_EL, e: { surface: 'desktop', props: { bodyColumns: 100 } } }

function data(s: Surface, over: Partial<HouseData> = {}): HouseData {
  const view = roomView(STATUS) as InRoom
  return {
    can: abilitiesOf(s.e, s.el),
    nav: [{ kind: 'room' }] as Screen[],
    view,
    heard: HISTORY,
    people: peopleOf(view, HISTORY),
    me: 'Shrish',
    shown: 20,
    offlineOpen: false,
    making: false,
    invite: null,
    copied: false,
    drawnDraft: null,
    hasDraft: false,
    longDraft: false,
    to: null,
    replyTo: null,
    sending: false,
    forYouOnly: false,
    roomOpen: false,
    closedOpen: true,
    faces: 'initials',
    look: null,
    drawnReply: null,
    hasReply: false,
    roomName: '',
    lookOpen: false,
    roomPrivate: false,
    addName: '',
    cafe: false,
    originals: [207],
    ...over,
  }
}

// The ids of a model's actions: anything shaped as one, however deep.
function modelIds(model: unknown): string[] {
  const ids: string[] = []
  const walk = (x: unknown) => {
    if (Array.isArray(x)) return x.forEach(walk)
    if (!x || typeof x !== 'object') return
    const o = x as Record<string, unknown>
    if (typeof o.id === 'string' && typeof o.run === 'function') ids.push(o.id)
    for (const v of Object.values(o)) walk(v)
  }
  walk(model)
  return [...new Set(ids)].sort()
}
// The ids of what a drawing lets a person press or type in, as
// surface-parity.test.tsx counts them.
function drawnIds(node: unknown): string[] {
  const ids: string[] = []
  const walk = (x: unknown) => {
    if (Array.isArray(x)) return x.forEach(walk)
    if (!x || typeof x !== 'object') return
    const n = x as { type?: string; props?: { key?: unknown }; children?: unknown[] }
    if (n.type === 'Button') ids.push(String(n.props?.key).replace(/~\d+$/, ''))
    if (n.type === 'Input') ids.push(`input:${String(n.props?.key)}`)
    walk(n.children)
  }
  walk(node)
  return [...new Set(ids)].sort()
}

type Screen_ = { name: string; over?: Partial<HouseData>; model: (d: HouseData) => unknown; terminal: (d: HouseData, m: never) => unknown; app: (d: HouseData, m: never) => unknown }
// Who's here, drawn by house-screens.tsx: nothing here.
const none = (): RenderNode => ''
const SCREENS: Screen_[] = [
  {
    name: 'activity',
    model: d => homeModel(contextOf(d), ACT),
    terminal: (d, m) => terminalHome(EL, kitOf(EL, contextOf(d), ACT), d.can, m, none),
    app: (d, m) => appHome(APP_EL, kitOf(APP_EL, contextOf(d), ACT), d.can, m, none),
  },
  {
    name: 'activity, replying to an item',
    over: { replyTo: { seq: 190, from: 'Shrish', kind: 'ask' } },
    model: d => homeModel(contextOf(d), ACT),
    terminal: (d, m) => terminalHome(EL, kitOf(EL, contextOf(d), ACT), d.can, m, none),
    app: (d, m) => appHome(APP_EL, kitOf(APP_EL, contextOf(d), ACT), d.can, m, none),
  },
  ...[194, 200, 190, 207].map(seq => ({
    name: `message ${seq}, opened`,
    over: { nav: [{ kind: 'room' }, { kind: 'message', seq }] as Screen[] },
    model: (d: HouseData) => openedModel(contextOf(d), ACT, seq),
    terminal: (d: HouseData, m: never) => terminalMessage(EL, kitOf(EL, contextOf(d), ACT), m),
    app: (d: HouseData, m: never) => appMessage(APP_EL, kitOf(APP_EL, contextOf(d), ACT), m),
  })),
  {
    name: 'message 190, opened, with the session that sent it',
    over: { ...traced(), nav: [{ kind: 'room' }, { kind: 'message', seq: 190 }] as Screen[] },
    model: d => openedModel(contextOf(d), ACT, 190),
    terminal: (d, m) => terminalMessage(EL, kitOf(EL, contextOf(d), ACT), m),
    app: (d, m) => appMessage(APP_EL, kitOf(APP_EL, contextOf(d), ACT), m),
  },
  {
    name: 'rooms',
    over: { nav: [{ kind: 'room' }, { kind: 'rooms' }] as Screen[] },
    model: d => roomsModel(contextOf(d), ACT),
    terminal: (d, m) => terminalRooms(EL, kitOf(EL, contextOf(d), ACT), d.can, m),
    app: (d, m) => appRooms(APP_EL, kitOf(APP_EL, contextOf(d), ACT), m),
  },
  ...[
    { name: 'decisions, none open', over: deciding(DECIDING) },
    { name: 'decisions, a question with a draft open', over: deciding(DECIDING, { decFocus: DRAFTED }) },
    { name: 'decisions, a review open', over: deciding(DECIDING, { decFocus: 'dc-github_com_acme_app_41_Prats#215' }) },
    { name: 'decisions, your session open', over: deciding(DECIDING, { decFocus: hiddenItem(ITEMS[0]!) }) },
    { name: 'decisions, typing over the draft', over: deciding(DECIDING, { decFocus: DRAFTED, decDrawn: 'Yes, it is up on staging.', typing: DRAFTED }) },
    { name: 'decisions, nothing waits', over: deciding(NOTHING) },
  ].map(x => ({
    ...x,
    model: (d: HouseData) => decisionsModel(contextOf(d), ACT),
    terminal: (d: HouseData, m: never) => terminalDecisions(EL, kitOf(EL, contextOf(d), ACT), d.can, m),
    app: (d: HouseData, m: never) => appDecisions(APP_EL, kitOf(APP_EL, contextOf(d), ACT), d.can, m),
  })),
  ...[
    { name: 'rules', over: deciding(DECIDING, { nav: [{ kind: 'room' }, { kind: 'decisions' }, { kind: 'rules' }] as Screen[], rulesOff: ['Prats'] }) },
    { name: 'rules, in another room', over: deciding({ ...DECIDING, lookingAt: 'pricing' } as unknown as Status, { nav: [{ kind: 'room' }, { kind: 'decisions' }, { kind: 'rules' }] as Screen[] }) },
  ].map(x => ({
    ...x,
    model: (d: HouseData) => rulesModel(contextOf(d), ACT),
    terminal: (d: HouseData, m: never) => kitOf(EL, contextOf(d), ACT).rulesPage(m),
    app: (d: HouseData, m: never) => kitOf(APP_EL, contextOf(d), ACT).rulesPage(m),
  })),
  {
    name: 'answered today',
    over: deciding(DECIDING, { nav: [{ kind: 'room' }, { kind: 'decisions' }, { kind: 'answered' }] as Screen[], decLog: [{ at: Date.now(), text: 'To Prats: Yes, it is up on staging.', by: 'you' }] }),
    model: d => answeredModel(contextOf(d), ACT),
    terminal: (d, m) => kitOf(EL, contextOf(d), ACT).answeredPage(m),
    app: (d, m) => kitOf(APP_EL, contextOf(d), ACT).answeredPage(m),
  },
  {
    name: 'room timeline',
    over: { roomOpen: true, shown: 3 },
    model: d => roomModel(contextOf(d), ACT),
    terminal: (d, m) => terminalRoom(EL, kitOf(EL, contextOf(d), ACT), d.can, m, none, none),
    app: (d, m) => appRoom(APP_EL, kitOf(APP_EL, contextOf(d), ACT), m, none, none),
  },
  {
    name: 'room timeline, replying',
    over: { roomOpen: true, replyTo: { seq: 194, from: 'Rushabh', kind: 'ask' } },
    model: d => roomModel(contextOf(d), ACT),
    terminal: (d, m) => terminalRoom(EL, kitOf(EL, contextOf(d), ACT), d.can, m, none, none),
    app: (d, m) => appRoom(APP_EL, kitOf(APP_EL, contextOf(d), ACT), m, none, none),
  },
]

for (const screen of SCREENS) {
  for (const s of [...TERMINALS, APP]) {
    test(`each action of the ${screen.name} model is drawn, and only those (${s.name})`, () => {
      const d = data(s, screen.over)
      const m = screen.model(d) as never
      const model = modelIds(m)
      // With nothing waiting, Home has nothing to press.
      if (screen.name !== 'decisions, nothing waits') expect(model.length).toBeGreaterThan(0)
      const drawn = drawnIds(s === APP ? screen.app(d, m) : screen.terminal(d, m))
      const leftOut = model.filter(id => !drawn.includes(id) && !NO_ICONS_ONLY.test(id) && !(s !== APP && (GO.test(id) || APP_ONLY.some(a => a.id.test(id)))))
      expect(leftOut).toEqual([])
      const added = drawn.filter(id => !model.includes(id) && !FIELD.test(id))
      expect(added).toEqual([])
    })
  }
}

test('the actions one look leaves out are ones a model really has, so the lists only name what exists', () => {
  const home = modelIds(homeModel(contextOf(data(APP)), ACT))
  for (const a of APP_ONLY) expect(home.some(id => a.id.test(id))).toBe(true)
  const room = modelIds(roomModel(contextOf(data(APP, { roomOpen: true })), ACT))
  expect(room.some(id => NO_ICONS_ONLY.test(id))).toBe(true)
})

test('a message of yours says which session sent it, and goes back there: its chat in the app, its command in a terminal', () => {
  const did: unknown[][] = []
  const act = new Proxy({}, { get: (_, name) => (...args: unknown[]) => void did.push([name, ...args]) }) as Actions
  const at = (s: Surface, seq: number, more: Partial<HouseData> = {}, status: object = {}) => {
    const m = openedModel(contextOf(data(s, { ...traced(status), ...more })), act, seq)
    return m.root!.trace
  }
  const app = at(APP, 190)!
  expect([app.words, app.open!.name]).toEqual(['You asked this in “Invite links” · web', 'Open session'])
  app.open!.run()
  expect(did.at(-1)).toEqual(['openChat', 'local_def-456'])
  at(TERMINALS[0]!, 190)!.open!.run()
  expect(did.at(-1)).toEqual(['copyCommand', 'cd /work/web && claude --resume sess-1'])
  // Not in the app any more: the command, and its folder where it has no name.
  const gone = at(APP, 190, { sessionInfo: { names: {}, gone: ['local_def-456'] } })!
  expect(gone.words).toBe('You asked this in a session in web')
  gone.open!.run()
  expect(did.at(-1)![0]).toBe('copyCommand')
  // Never on a teammate's message, nor in another room, nor from a folder with a line break in it.
  expect(at(APP, 200)).toBe(null)
  expect(at(APP, 190, {}, { lookingAt: 'pricing' })).toBe(null)
  expect(at(APP, 190, {}, { traces: [{ seq: 190, session: 'sess-1', folder: '/work\nrm' }] })).toBe(null)
})

test('a reply to what you asked says where you asked it, where your question is too old to be over it', () => {
  const heard = [msg(208, 'Prats', 'answer', ['Shrish'], 'The link works', { replyTo: 190 }), ...HISTORY.filter(m => m.seq !== 190)]
  const asked = (more: Partial<HouseData>) => roomModel(contextOf(data(APP, { heard, ...more })), ACT)
  expect(JSON.stringify(asked(traced()))).toContain('You asked this in “Invite links” · web')
  expect(JSON.stringify(asked({}))).not.toContain('You asked this in')
})
