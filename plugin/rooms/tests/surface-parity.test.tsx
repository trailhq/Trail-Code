import { expect, test } from 'claude-code/testing'
import { trailInbox, trailOwn } from './trail-own'

import type { Status } from '../hooks/room-scene'
import type { Heard } from '../types'
import ALLOW from './surface-allowlist'

// Every action in the desktop app has a way in by keyboard in the terminal
// (AGENTS.md, principle 7). This walks each pane's screens twice, on
// 'desktop' and on 'terminal', with the same room, and lists the actions on
// each screen: every Button and Input the pane draws there, by its key less
// the press count (`~N`, hooks/pressed.ts), an Input as `input:<key>`. An
// action drawn on desktop must be drawn on the same screen in the terminal,
// under the same key or under one of SAME_ACTION's, unless
// surface-allowlist.ts lists it: `appOnly` for good (pictures, or a link
// only the app can open), `gap` until a later change adds the terminal way.
// An entry that no longer excuses anything fails too, so the list only
// shrinks as gaps are fixed.

type Kit = Parameters<Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>>
type Found = { key?: unknown }
type Mounted = { findAll: (q: { type: string }) => Promise<Found[]>; press: (q: { key: string }) => Promise<unknown>; unmount: () => Promise<unknown> }
type Surface = 'desktop' | 'terminal'
type Entry = { action: string; screens?: string[]; reason: string }
type Lists = { appOnly: Entry[]; gap: Entry[] }

// The same action drawn under another key in the terminal, on the same
// screen. Not an exemption: the terminal's key must be there.
const SAME_ACTION: { desktop: RegExp; terminal: string[]; why: string }[] = [
  { desktop: /^(.+)-send$/, terminal: ['input:$1'], why: "the round send icon beside a field; the terminal's field sends on Enter, under its own Send label" },
  { desktop: /^pc-(.+)$/, terminal: ['pl-$1', 'p-$1', 'me-$1'], why: "a face in Here's what's up opens that person; the terminal's names do" },
  // The one entry whose terminal way is a press further: the name opens the
  // person, whose page has Ask (held to parity on "person, from activity"),
  // as the rows of Who's here do. An Ask beside every name would be noise in
  // a line of names.
  { desktop: /^pc-(.+)-ping$/, terminal: ['pl-$1'], why: "Ask from a face: the terminal's name opens the person, and Ask is on their page" },
]

const PANE = {
  plugin: 'trail',
  component: 'Pane',
  props: { title: 'Trail', isFocused: false, bodyColumns: 48, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
} as const

const msg = (seq: number, from: string, kind: string, to: string[], body: string, extra: Partial<Heard> = {}): Heard => ({ seq, from, kind, to, ago: `${seq % 60}m ago`, minutes: seq % 60, body, reactions: [], agent: 'Claude', ...extra })
// A room with a message for you, one not for you with a reply, and one of
// yours you wait on an answer to.
const HISTORY: Heard[] = [
  msg(207, 'Prats', 'tell', [], 'Launch post is up for review'),
  msg(205, "Rushabh's web agent", 'answer', ['Prats'], 'The landing page builds clean', { replyTo: 200 }),
  msg(200, 'Prats', 'ask', ["Rushabh's web agent"], 'Does the landing page build?'),
  msg(194, 'Rushabh', 'ask', ['Shrish'], 'Can you review PR 37 today?'),
  msg(190, 'Shrish', 'ask', ['Prats'], 'Can you try the invite link?'),
]
const PR37 = { url: 'https://github.com/acme/app/pull/37', number: 37, repo: 'app', title: 'Rewrite the README', state: 'open' }
// Whose move: a review for you that your Claude is working on (with its
// chat), an ask for you, your own ask you wait on, and one sent for you.
const MOVES = {
  yours: [
    { key: 'github.com/acme/app#37|Rushabh', seq: 194, who: 'Rushabh', from: 'Rushabh', kind: 'review', line: 'Review PR 37 · Rewrite the README', ago: '12m', pr: PR37, body: 'Can you review PR 37 today?', acted: [{ kind: 'started', what: 'review', state: 'working', by: 'You', ago: '2m', chat: 'local_abc-123' }] },
    { key: 'seq:207|Prats', seq: 207, who: 'Prats', from: 'Prats', kind: 'answer', line: 'Launch post is up for review', ago: '2h', body: 'Launch post is up for review' },
  ],
  waiting: [{ key: 'seq:190|Prats', seq: 190, who: 'Prats', kind: 'waiting', line: 'Can you try the invite link?', ago: '1d', body: 'Can you try the invite link?' }],
  closed: [],
  github: 'on',
}
const ROOM = {
  inRoom: true,
  name: 'Shrish',
  connected: true,
  room: 'general',
  rooms: [
    { name: 'general', joined: true, here: true },
    { name: 'solo-demo', joined: true },
    { name: 'assign', joined: false, people: 3 },
  ],
  elsewhere: [{ name: 'solo-demo', unread: 2, needsYou: 0 }],
  members: [
    { name: 'Shrish', me: true, state: 'active' },
    { name: 'Rushabh', state: 'idle' },
    { name: 'Prats', state: 'active' },
    { name: "Rushabh's web agent", state: 'active' },
  ],
  people: [{ name: 'You', me: true, online: true, said: '', ago: '' }],
  needsYou: [{ seq: 194, from: 'Rushabh', kind: 'ask', to: ['Shrish'], body: 'Can you review PR 37 today?', ago: '12m ago', mine: null, reactions: [] }],
  needsYouCount: 1,
  fresh: [],
  freshSeqs: [207],
  freshCount: 1,
  freshUpTo: 207,
  houses: [{ house: 'pricing', forMe: 1, ask: null }],
}
// Today's check-inbox, with Whose move: Activity is home.
const ACTIVITY = { ...ROOM, moves: MOVES, sentForYou: [{ seq: 9, to: ['Rushabh'], body: 'Please review PR 193.', ago: '2m' }] } as unknown as Status
// An older check-inbox, without it: the room is home, with For you.
const ROOM_HOME = ROOM as unknown as Status
// A reply Claude drafted while nobody was at the keyboard, held on the ask
// for you, with its Send, Edit and Done.
const HELD = 'Yes, it is up on staging.'
const HELD_ACTIVITY = {
  ...ROOM,
  moves: { ...MOVES, yours: [MOVES.yours[0]!, { ...MOVES.yours[1]!, draft: HELD }] },
  needsYou: [...ROOM.needsYou, { seq: 207, from: 'Prats', kind: 'ask', to: ['Shrish'], body: 'Launch post is up for review', ago: '2h ago', mine: null, reactions: [], draft: HELD }],
  needsYouCount: 2,
} as unknown as Status
// Decisions: a question with your Claude's draft from a teammate, and a
// session of yours waiting on a permission, which the desktop app can open;
// one teammate always allowed, another who could be.
const WAITS = [{ session: 'sess-1', kind: 'permission', message: 'Claude needs your permission to use Bash', folder: 'web', path: '~/code/web', chat: 'local_def-456', at: 5, ago: '5m ago', minutes: 5 }]
const DECIDING = { ...HELD_ACTIVITY, mode: 'manual', autoAnswer: false, agentsWaiting: WAITS, rules: { people: [{ name: 'Rushabh', login: 'rnagda' }], nameable: ['Rushabh', 'Prats'], published: false } } as unknown as Status
// The person's own list and what waits on them elsewhere, from a feed (a
// todo board, a mail digest), on the pane as it opens: Todos, Decisions and
// Rooms, without Activity (`__kept`: what the plugin's store holds).
const FEED = {
  sources: [{ id: 'board', name: 'Todo board', updatedAt: 1, ago: '5m ago', minutes: 5, todos: 2, decisions: 1 }],
  todos: [
    { key: 'board:61', source: 'Todo board', num: '61', title: 'Ship the decisions pane', due: '2000-01-01', priority: 1, status: 'review', link: 'https://example.com/todo/61', mine: true },
    { key: 'board:62', source: 'Todo board', num: '62', title: 'Write the release notes', status: 'todo', mine: true },
  ],
  decisions: [{ key: 'board:ask-1', source: 'Todo board', title: 'Pick the launch date', text: 'Thursday or Monday?', from: 'Prats', where: 'chat #launch', link: 'https://example.com/m/1', at: 1, ago: '1h ago', minutes: 60 }],
}
// More than fit at once, six of them on one todo: three in front of you, the
// rest folded, by todo.
const MANY = {
  ...ACTIVITY,
  moves: { ...MOVES, yours: [] },
  feed: {
    ...FEED,
    todos: [{ ...FEED.todos[1]!, next: 'Draft them', left: ['Draft them', 'Send them'] }],
    decisions: Array.from({ length: 8 }, (_, i) => ({ key: `x:${i + 1}`, source: 'Digest', title: `Thing ${i + 1}`, ...(i < 6 ? { todo: '62' } : {}), at: 1, ago: `${20 - i}h ago`, minutes: (20 - i) * 60 })),
  },
  __kept: { houseAllTabs: undefined },
} as unknown as Status
const AS_IT_OPENS = { ...DECIDING, feed: FEED, __kept: { houseAllTabs: undefined } } as unknown as Status
const NONE = { done: 0, closed: 0 }
const BOARD = { ...AS_IT_OPENS, board: { me: 'Shrish', people: ['Prats'], boards: [{ id: 'general', name: 'General', by: '', mayEdit: false, ended: { done: 30, closed: 0 } }, { id: 'launch', name: 'Launch', by: 'Shrish', mayEdit: true, ended: NONE }, { id: 'bugs', name: 'Bugs', by: 'Prats', mayEdit: false, ended: NONE }], tasks: [
  { num: 4, id: 'd', title: 'Pick a date', board: 'launch', who: '', state: 'open', by: 'Prats', mayEdit: false },
  { num: 1, id: 'a', title: 'Fix the login', note: 'On Safari', link: 'https://example.com/1', who: '', state: 'open', by: 'Shrish', mayEdit: true },
  { num: 2, id: 'b', title: 'Write the notes', link: 'https://example.com/2', who: 'Shrish', state: 'assigned', by: 'Prats', mayEdit: false },
  { num: 3, id: 'c', title: 'Ship it', who: 'Prats', state: 'done', by: 'Prats', mayEdit: false },
] } } as unknown as Status
const DONE = { ...AS_IT_OPENS, feed: { ...FEED, done: [{ key: 'board:58', source: 'Todo board', num: '58', title: 'Draft the post', at: 1 }] } } as unknown as Status
// Two sessions that ended on a question: one of the others, and this chat.
const ENDED = { ...AS_IT_OPENS, agentsWaiting: ['sess-7', 's1'].map(session => ({ session, kind: 'asked', message: 'Should I post the note?', path: '~/code/web', chat: 'local_7', options: ['Post it', 'Not now'] })) } as unknown as Status
// The same asks, by name.
const ASKS = { ...AS_IT_OPENS, moves: { ...MOVES, yours: MOVES.yours.slice(0, 2).map((x, i) => ({ ...x, ask: true, askedAt: 1, ...(i ? { looksDone: 9 } : { urgent: true }) })) } } as unknown as Status
const SUBTASKS = { ...AS_IT_OPENS, sessionQuestions: [{ chat: 'local_t', ask: 'Which plan first?', about: 'Two plans are written.', at: 1, ago: '2h' }], feed: { ...FEED, todos: FEED.todos.map(t => (t.key === 'board:61' ? { ...t, subtasks: [{ title: 'Write it', done: true }, { title: 'Ship it', done: false, session: 'local_s' }], sessions: [{ id: 'local_t', title: 'Plan it' }] } : t)) } } as unknown as Status
// A hand-over of the coffeehouse: offered to you, and your own offer waiting.
const OFFERED = { ...ROOM, moves: MOVES, handOverToYou: { from: 'Prats', at: 5 } } as unknown as Status
const OFFERING = { ...ROOM, moves: MOVES, handOverPending: { to: 'Prats', at: 5 } } as unknown as Status
// One just made, said in a line that stays until the pane closes.
const HANDED = { ...ROOM, moves: MOVES, handedOver: { from: 'Prats', to: 'Shrish', at: 5 } } as unknown as Status

// The ways in, from check-inbox's `rooms`: carried on the status as
// `__rooms` for the harness to answer with. Outside a coffeehouse: start
// here, a code, one to join from its repo and one you're in elsewhere.
const ROOMS = {
  here: { label: 'infra', path: '/work', shown: '~/work', noFolder: false, repo: true, published: false },
  name: null,
  joined: [{ label: 'coffeehouse', path: '/code/coffeehouse', shown: '~/code/coffeehouse' }],
  open: [{ label: 'docs', path: '/code/docs', shown: '~/code/docs', file: '.coffeehouse.json', here: false }],
}
const SETUP = { inRoom: false, __rooms: ROOMS } as unknown as Status
// The relay lists a coffeehouse for this repo: join it in place of starting one.
const LISTED = { inRoom: false, __rooms: { ...ROOMS, listed: [{ index: 0, label: 'acme/payments', visibility: 'public', joinable: true, ask: [], members: 3 }] } } as unknown as Status
// A coffeehouse of one, in a repo that lists none: offered to it.
const ONE = { ...ROOM, room: 'main', rooms: [{ name: 'main', joined: true, here: true }], elsewhere: [], members: [{ name: 'Shrish', me: true, state: 'active' }], needsYou: [], needsYouCount: 0, freshSeqs: [], freshCount: 0, memberCount: 1, visibility: 'public', __rooms: { ...ROOMS, name: 'Shrish' } } as unknown as Status
// Listed for its repo with whom to ask, with others in it.
const ASKED = { ...ACTIVITY, __rooms: { ...ROOMS, name: 'Shrish', here: { ...ROOMS.here, asked: true } } } as unknown as Status
// A reply to you, with the message it answers.
const REPLY = { ...ACTIVITY, needsYou: [...ROOM.needsYou, { seq: 207, from: 'Prats', kind: 'answer', to: ['Shrish'], body: 'Launch post is up for review', ago: '2h ago', mine: null, reactions: [], replyTo: { seq: 150, from: 'Shrish', body: 'Is the launch post ready?' } }] } as unknown as Status

// A session the person shared, and one they visit, each also on screen.
const SHARE_HERE = { house: 'the-crash-abc123', topic: 'the crash', expiresAt: null, open: 1, link: 'https://coffee.example/s#K7QM' }
const VISIT_HERE = { house: 'exports-def456', host: 'Prats', topic: 'the exports bug', expiresAt: null, hostOpen: true, link: 'https://coffee.example/s#K7QM' }
const SESSIONS = { ...ACTIVITY, sessions: { shared: [SHARE_HERE], visiting: [VISIT_HERE] } } as unknown as Status
const ON_VISIT = { ...SESSIONS, __there: { visit: VISIT_HERE } } as unknown as Status
const ON_SHARE = { ...SESSIONS, __there: { shared: true, share: SHARE_HERE } } as unknown as Status
const OUTSIDE_SESSIONS = { ...SETUP, sessions: { shared: [SHARE_HERE], visiting: [VISIT_HERE] } } as unknown as Status

// One session per test (the kit's hooks are set before the first $), so
// each screen is its own test on each surface.
async function house($: Kit[0], on: Kit[1], surface: Surface, status: Status, command: string, requestId: string, props: { bodyColumns?: number; placement?: string; scroll?: { offset: number; bodyRows: number } } = {}) {
  const ran = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
  on('process.run', (_, e) => {
    const own = trailOwn(e)
    if (own) return own
    if (e.argv.includes('rooms')) return ran(JSON.stringify((status as { __rooms?: object }).__rooms ?? status))
    if (e.argv.includes('history')) return ran(JSON.stringify({ messages: HISTORY }))
    if (e.argv.some(a => a.startsWith('--house='))) return ran(JSON.stringify({ ...status, ...(status as { __there?: object }).__there, lookingAt: e.argv.find(a => a.startsWith('--house='))!.slice('--house='.length), houses: [{ house: 'work', forMe: 0, ask: null, home: true }] }))
    if (['look', 'switch', 'guide'].some(w => e.argv.includes(w))) return ran(JSON.stringify({ ok: true }))
    return ran(JSON.stringify(status))
  })
  trailInbox(on, (status as { agentsWaiting?: [] }).agentsWaiting)
  on('prompt.fill', () => ({ isFilled: true }))
  ;(on as any)('tool.list', () => ({ value: ['send', 'room', 'react', 'invite', 'close_share', 'hand_over', 'hand_over_answer'].map(n => ({ name: `mcp__plugin_trail_rooms__${n}` })).concat([{ name: 'mcp__ccd_session_mgmt__list_sessions' }]) }))
  on('mcp.call', (_, e) => ({ value: { content: [{ type: 'text', text: JSON.stringify(e).includes('list_sessions') ? JSON.stringify([{ sessionId: 'local_s', state: 'working' }, { sessionId: 'local_t', state: 'needs_input' }]) : 'Sent.' }], isError: false } }))
  on('session.cwd', () => ({ value: '/work' }))
  on('session.root', () => ({ value: '/work' }))
  on('session.surfaces', () => ({ value: [surface] }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.toast', () => ({ value: undefined }))
  // Activity and Rooms beside Decisions, unless the status keeps otherwise.
  const kept: Record<string, unknown> = { houseAllTabs: true, ...(status as { __kept?: Record<string, unknown> }).__kept }
  on('store.get', (_, e) => ({ value: { houseTasksHere: true, ...kept }[(e as unknown as { key: string }).key] }))
  on('store.set', (_, e) => {
    const { key, value } = e as unknown as { key: string; value: unknown }
    kept[key] = value
    return { value: undefined }
  })
  on('store.delete', (_, e) => {
    delete kept[(e as unknown as { key: string }).key]
    return { value: undefined }
  })
  on('clock.every', () => ({ value: undefined }))
  on('clock.sleep', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/work', surface, isInteractive: true })
  await $.command.run({ command, args: '' } as unknown as Parameters<typeof $.command.run>[0])
  return (await $.ui.mount({ ...PANE, props: { ...PANE.props, ...props }, requestId, surface } as never)) as unknown as Mounted
}

// A question a session ended on is keyed by when it was asked, too.
const actionId = (key: unknown) => String(key).replace(/~\d+$/, '').replace(/^(td-ag_.+)_\d{13}-/, '$1-')
async function actionsOn(ui: Mounted): Promise<string[]> {
  const buttons = (await ui.findAll({ type: 'Button' })).map(b => actionId(b.key))
  const inputs = (await ui.findAll({ type: 'Input' })).map(b => `input:${actionId(b.key)}`)
  return [...new Set([...buttons, ...inputs])].sort()
}
async function pressAction(ui: Mounted, id: string): Promise<boolean> {
  const b = (await ui.findAll({ type: 'Button' })).find(x => actionId(x.key) === id)
  if (!b) return false
  await ui.press({ key: String(b.key) })
  return true
}

// A screen and the presses that reach it from where the pane opens. `over`:
// on desktop this screen is a menu drawn over that one, whose actions stay
// in reach under it, so they aren't counted again here. `terminalPath`: the
// terminal's way there, where it differs (the way itself is checked on the
// screens it passes).
type Step = { screen: string; status: Status; path: string[]; terminalPath?: string[]; over?: string }
type Pane = { name: string; command: string; requestId: string; steps: Step[] }

const PANES: Pane[] = [
  {
    name: 'house-next',
    command: 'house',
    requestId: 'house-next',
    steps: [
      { screen: 'activity', status: ACTIVITY, path: [] },
      { screen: 'for you, opened (a review)', status: ACTIVITY, path: ['mv-github_com_acme_app_37_Rushabh'] },
      { screen: 'for you, opened (an ask)', status: ACTIVITY, path: ['mv-seq_207_Prats'] },
      { screen: 'waiting on, opened', status: ACTIVITY, path: ['mv-seq_190_Prats'] },
      { screen: 'person, from activity', status: ACTIVITY, path: ['pc-Prats'], terminalPath: ['pl-Prats'] },
      { screen: 'rooms', status: ACTIVITY, path: ['tab-rooms'] },
      { screen: 'room timeline', status: ACTIVITY, path: ['tab-rooms', 'room-general'] },
      { screen: 'message for you, opened', status: ACTIVITY, path: ['tab-rooms', 'room-general', 'tl-194'] },
      { screen: 'message not for you, opened', status: ACTIVITY, path: ['tab-rooms', 'room-general', 'tl-200'] },
      { screen: 'settings', status: ACTIVITY, path: ['more-top', 'settings'], terminalPath: ['settings'] },
      { screen: 'settings, characters', status: ACTIVITY, path: ['more-top', 'settings', 'faces-characters'], terminalPath: ['settings', 'faces-characters'] },
      { screen: 'guide', status: ACTIVITY, path: ['more-top', 'howto'], terminalPath: ['howto'] },
      // The app keeps the café, the guide and Settings in the header's menu;
      // the terminal draws them in the header, so the open menu is held to it.
      { screen: 'activity, the header menu open', status: ACTIVITY, path: ['more-top'], terminalPath: [] },
      { screen: 'your rooms', status: ACTIVITY, path: ['to-houses'], over: 'activity' },
      { screen: 'another room', status: ACTIVITY, path: ['to-houses', 'house-pricing'] },
      { screen: 'shared sessions', status: SESSIONS, path: ['to-sessions'] },
      { screen: 'a session visited', status: ON_VISIT, path: ['to-sessions', 'visit-open-exports-def456'] },
      { screen: 'a session shared, opened', status: ON_SHARE, path: ['to-sessions', 'share-open-the-crash-abc123'] },
      { screen: 'setup, with shared sessions', status: OUTSIDE_SESSIONS, path: [] },
      { screen: 'activity, a held reply', status: HELD_ACTIVITY, path: [] },
      { screen: 'activity, editing a held reply', status: HELD_ACTIVITY, path: ['mv-seq_207_Prats-edit'] },
      { screen: 'for you, opened (a held reply)', status: HELD_ACTIVITY, path: ['mv-seq_207_Prats'] },
      { screen: 'activity, offered the room', status: OFFERED, path: [] },
      { screen: 'settings, offered the room', status: OFFERED, path: ['more-top', 'settings'], terminalPath: ['settings'] },
      { screen: 'activity, your offer waiting', status: OFFERING, path: [] },
      { screen: 'activity, handed over', status: HANDED, path: [] },
      // Without Whose move (an older check-inbox): the room is home.
      { screen: 'room home', status: ROOM_HOME, path: [] },
      { screen: 'room home, for you only', status: ROOM_HOME, path: ['for-you'] },
      { screen: 'room home, message for you opened', status: ROOM_HOME, path: ['tl-194'] },
      { screen: "who's here", status: ROOM_HOME, path: ['to-people'] },
      { screen: 'person', status: ROOM_HOME, path: ['to-people', 'p-Prats'] },
      { screen: 'agent', status: ROOM_HOME, path: ['to-people', 'p-Rushabh_s_web_agent'] },
      { screen: 'all rooms', status: ROOM_HOME, path: ['to-rooms'], over: 'room home' },
      { screen: 'a room not joined', status: ROOM_HOME, path: ['to-rooms', 'room-assign'] },
      { screen: 'new room', status: ROOM_HOME, path: ['to-rooms', 'new-room'], over: 'room home' },
      { screen: 'add people', status: ROOM_HOME, path: ['invite-top'], over: 'room home' },
      // What the earlier pane alone had, in this pane now.
      { screen: 'setup', status: SETUP, path: [] },
      { screen: 'setup, joining from a repo', status: SETUP, path: ['join-/code/docs'] },
      { screen: 'setup, listed for the repo', status: LISTED, path: [] },
      { screen: 'alone, offered to the repo', status: ONE, path: [] },
      { screen: 'activity, listed with whom to ask', status: ASKED, path: [] },
      { screen: 'add people, listed with whom to ask', status: ASKED, path: ['invite-top'], over: 'activity, listed with whom to ask' },
      { screen: 'activity, just marked done', status: ACTIVITY, path: ['mv-seq_207_Prats-t-done'] },
      { screen: 'activity, a reply', status: REPLY, path: [] },
      { screen: 'activity, a reply, original opened', status: REPLY, path: ['original-207'] },
      { screen: 'decisions', status: DECIDING, path: ['tab-decisions'] },
      { screen: 'decisions, your session open', status: DECIDING, path: ['tab-decisions', 'dc-ag-sess-1-now-q'] },
      { screen: 'decisions, changing the draft', status: DECIDING, path: ['tab-decisions', 'dc-seq_207_Prats-q', 'dec-o2'] },
      { screen: 'rules', status: DECIDING, path: ['more-top', 'settings', 'dec-rules'], terminalPath: ['settings', 'dec-rules'] },
      { screen: 'answered today', status: DECIDING, path: ['more-top', 'settings', 'dec-rules', 'dec-answered'], terminalPath: ['settings', 'dec-rules', 'dec-answered'] },
      // With no Activity: Decisions is home, with who's here on it.
      { screen: 'decisions home', status: AS_IT_OPENS, path: ['tab-decisions'] },
      { screen: 'decisions home, one from the feed open', status: AS_IT_OPENS, path: ['tab-decisions', 'dc-fd-board_ask-1-q'] },
      { screen: 'decisions home, one on a todo open', status: MANY, path: ['tab-decisions', 'dc-fd-x_1-q'] },
      { screen: 'todos', status: AS_IT_OPENS, path: ['tab-decisions'] },
      { screen: 'todos, typing a new one', status: AS_IT_OPENS, path: ['tab-decisions', 'todo-new'] },
      { screen: 'todos, one opened', status: AS_IT_OPENS, path: ['tab-decisions', 'td-board_61-q'] },
      { screen: 'todos, a teammate asked', status: ASKS, path: ['tab-decisions', 'dc-seq_207_Prats-q'] },
      { screen: 'todos, moving one', status: AS_IT_OPENS, path: ['tab-decisions', 'td-board_61-q', 'td-board_61-move'] },
      { screen: 'todos, adding a subtask', status: SUBTASKS, path: ['tab-decisions', 'td-board_61-q', 'td-board_61-sub'] },
      { screen: 'todos, a subtask done and one left', status: SUBTASKS, path: ['tab-decisions', 'td-board_61-q'] },
      { screen: 'decisions, a session’s question with choices', status: ENDED, path: ['tab-decisions', 'dc-ag-sess-7-a1-q'] },
      { screen: 'decisions, this chat’s question', status: ENDED, path: ['tab-decisions', 'dc-ag-s1-a1-q'] },
      { screen: 'todos, what is done', status: DONE, path: ['tab-decisions', 'todos-done'] },
      { screen: 'boards', status: BOARD, path: ['tab-board'] },
      { screen: 'boards, making one', status: BOARD, path: ['tab-board', 'board-make'] },
      { screen: 'board', status: BOARD, path: ['tab-board', 'bo-general'] },
      { screen: 'board, adding one', status: BOARD, path: ['tab-board', 'bo-general', 'board-new'] },
      { screen: 'board, an open one', status: BOARD, path: ['tab-board', 'bo-general', 'bd-1-q', 'bd-1-remove'] },
      { screen: 'board, saying who it is for', status: BOARD, path: ['tab-board', 'bo-general', 'bd-2-q', 'bd-2-give'] },
      { screen: 'board, changing yours', status: BOARD, path: ['tab-board', 'bo-general', 'bd-1-q', 'bd-1-edit'] },
      { screen: 'board, moving one', status: BOARD, path: ['tab-board', 'bo-general', 'bd-1-q', 'bd-1-move'] },
      { screen: 'board, what is done', status: BOARD, path: ['tab-board', 'bo-general', 'board-done', 'bd-3-q'] },
      { screen: 'board, renaming yours', status: BOARD, path: ['tab-board', 'bo-launch', 'board-rename'] },
      { screen: 'board, taking yours off', status: BOARD, path: ['tab-board', 'bo-launch', 'board-drop'] },
      { screen: 'decisions, one from the Board', status: BOARD, path: ['tab-decisions', 'td-board_b-q'] },
      { screen: 'settings, as it opens', status: AS_IT_OPENS, path: ['more-top', 'settings'], terminalPath: ['settings'] },
    ],
  },
]

type Seen = string[] | { missing: string }
const SEEN: Record<string, Record<Surface, Seen | undefined>> = {}
const lists = (pane: string): Lists => (ALLOW as unknown as Record<string, Lists>)[pane]!
const matches = (e: Entry, screen: string, action: string) => new RegExp(`^(?:${e.action})$`).test(action) && (!e.screens || e.screens.includes(screen))
// What the terminal lacks on a screen, after SAME_ACTION.
function lacking(desktop: string[], terminal: string[]): string[] {
  const t = new Set(terminal)
  return desktop.filter(a => !t.has(a) && !SAME_ACTION.some(s => s.desktop.test(a) && s.terminal.some(w => t.has(a.replace(s.desktop, w)))))
}
// Every place an entry excused something, so a stale one shows.
const USED = new Set<Entry>()

for (const pane of PANES) {
  for (const step of pane.steps) {
    const id = `${pane.name}: ${step.screen}`
    SEEN[id] = { desktop: undefined, terminal: undefined }
    for (const surface of ['desktop', 'terminal'] as const) {
      test(`parity: ${id} (${surface})`, async ($, on) => {
        const ui = await house($, on, surface, step.status, pane.command, pane.requestId)
        let missing: string | null = null
        for (const p of surface === 'terminal' ? (step.terminalPath ?? step.path) : step.path) {
          if (!(await pressAction(ui, p))) {
            missing = p
            break
          }
        }
        SEEN[id]![surface] = missing ? { missing } : await actionsOn(ui)
        await ui.unmount()
        if (surface === 'desktop') {
          // The walk itself is right: each press is there on desktop.
          expect(missing).toBe(null)
          return
        }
        const d = SEEN[id]!.desktop
        if (!Array.isArray(d)) throw new Error(`${id}: the desktop walk didn't get there`)
        const t = SEEN[id]!.terminal!
        if (!Array.isArray(t)) throw new Error(`${id}: the terminal can't get to this screen: nothing to press for "${t.missing}". Every screen the app has needs a way in by keyboard (AGENTS.md, principle 7).`)
        const under = step.over ? SEEN[`${pane.name}: ${step.over}`]?.desktop : undefined
        const shown = Array.isArray(under) ? d.filter(a => !under.includes(a)) : d
        const { appOnly, gap } = lists(pane.name)
        const unexcused: string[] = []
        for (const a of lacking(shown, t)) {
          const e = [...appOnly, ...gap].find(x => matches(x, step.screen, a))
          if (e) USED.add(e)
          else unexcused.push(a)
        }
        if (unexcused.length) {
          throw new Error(
            `${id}: the desktop app has ${unexcused.map(a => `"${a}"`).join(', ')} here and the terminal doesn't. ` +
              'Give the terminal a way to do it by keyboard on this screen (AGENTS.md, principle 7). If it is only presentation, or a link only the app can open, ' +
              `add it to plugin/tests/surface-allowlist.ts under "${pane.name}".appOnly with its reason.`,
          )
        }
      })
    }
    // The same screen in a small terminal: 40 cells across and seven rows
    // above the prompt (an 80x30 window). Narrow and short only move things
    // about: every action the terminal has is still there, by the same way
    // in, with nothing excused.
    if (pane.name !== 'house-next') continue
    test(`parity: ${id} (terminal, narrow and short)`, async ($, on) => {
      const ui = await house($, on, 'terminal', step.status, pane.command, pane.requestId, { bodyColumns: 40, placement: 'inline', scroll: { offset: 0, bodyRows: 7 } })
      let missing: string | null = null
      for (const p of step.terminalPath ?? step.path) {
        if (!(await pressAction(ui, p))) {
          missing = p
          break
        }
      }
      const small = missing ? null : await actionsOn(ui)
      await ui.unmount()
      if (!small) throw new Error(`${id}: a small terminal can't get to this screen: nothing to press for "${missing}" (AGENTS.md, principle 7).`)
      const t = SEEN[id]!.terminal
      if (!Array.isArray(t)) throw new Error(`${id}: the terminal walk didn't get there`)
      const lost = t.filter(a => !small.includes(a))
      if (lost.length) throw new Error(`${id}: a small terminal loses ${lost.map(a => `"${a}"`).join(', ')}: narrow and short may move an action, never drop it (AGENTS.md, principle 7).`)
    })
  }
  test(`parity: ${pane.name}: every allowlist entry still excuses something`, () => {
    // Run after the walk above; a screen that failed leaves its entries unused.
    const { appOnly, gap } = lists(pane.name)
    const stale = [...appOnly.map(e => ['appOnly', e] as const), ...gap.map(e => ['gap', e] as const)].filter(([, e]) => !USED.has(e))
    if (stale.length)
      throw new Error(
        `plugin/tests/surface-allowlist.ts, "${pane.name}": ${stale.map(([k, e]) => `${k} "${e.action}"${e.screens ? ` on ${e.screens.join(', ')}` : ''}`).join('; ')} no longer matches anything the terminal lacks. ` +
          'If the terminal has it now, remove the entry: gaps only shrink.',
      )
  })
}
