import { expect, mock, test } from 'claude-code/testing'

import { cardHead } from '../hooks/house-heads'
import type { Item } from '../../hooks/asks'
import { fromSvg } from '../hooks/house-pictures'
import { trailInbox, trailOwn } from './trail-own'

// The Minimal view of Home, which Settings has under View: a card for each of the
// person's own sessions that needs a decision, and a press that goes there. What
// a decision is and where it leads is house-decisions.test.ts's.

const PANE = { plugin: 'trail', component: 'Pane', requestId: 'house-next', props: { title: 'Trail', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} } } as const
const BAND = { plugin: 'trail', component: 'AbovePrompt', props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 4, bodyColumns: 100, scroll: { offset: 0, bodyRows: 4 }, view: {} } } as const
const plain = (k: unknown) => String(k).replace(/~\d+$/, '')
const LONG = 'I looked at the three places that can return a false 404 and all of them are reachable from the router. Which one should I fix first?'
const BILLING = { session: 'billing', kind: 'permission', message: 'Deploy the billing fix', title: 'Billing fix', chat: 'local_billing' }
const ROUTES = { session: 'routes', kind: 'question', message: LONG, title: 'False 404s', chat: 'local_routes' }
const DONE = { session: 'icons', kind: 'asked', message: 'Want me to do the same for the README screenshots?', title: 'Board icons', chat: 'local_icons', headline: 'Add icons to the README screenshots too?', options: ['Yes', 'No'] }
// Claude Code's own questions hold this chat still, so what this session shows of its own is what it ended on.
const HERE = { session: 's1', kind: 'asked', blocked: true, message: 'Which headline do we use?', title: 'Launch post', chat: 'local_here' }

const ROOM = { inRoom: true, name: 'Maya', connected: true, room: 'general', rooms: [{ name: 'general', joined: true, here: true }], elsewhere: [], members: [{ name: 'Maya', me: true, state: 'active' }, { name: 'Alex', state: 'active' }], people: [], needsYou: [], needsYouCount: 0, fresh: [], freshSeqs: [], freshCount: 0, moves: { yours: [], waiting: [], closed: [], github: 'on' } }
const VENUE = 'Which venue do we book?'
// A teammate waits on the person's answer.
const ASKED = { ...ROOM, waitingOnMe: [{ who: 'Alex', quote: VENUE, seq: 150 }], needsYou: [{ seq: 150, from: 'Alex', kind: 'ask', to: ['Maya'], body: VENUE, ago: '2h ago', mine: null, reactions: [] }], needsYouCount: 1, moves: { ...ROOM.moves, yours: [{ key: 'seq:150|Alex', seq: 150, who: 'Alex', from: 'Alex', kind: 'answer', line: VENUE, ago: '2h', body: VENUE }] } }
const OUTSIDE = { inRoom: false, dir: '/work', offer: null }
const NONE = 'You have no decisions pending.'
const LIST = { houseInboxAs: 'list' }
const lots = (n: number) => Array.from({ length: n }, (_, i) => ({ session: `s-${i}`, kind: 'permission', message: `Deploy part ${i + 1}`, title: `Part ${i + 1}`, chat: `local_${i}` }))

// The inbox has the newest first, so a millisecond between two of them would change
// which are drawn: it did on a slow computer.
test('sessions a test puts in the inbox together have one time, however long that takes', () => {
  const slow = [...lots(3), DONE].map(w => ({
    ...w,
    get session() {
      for (const from = Date.now(); Date.now() < from + 2; );
      return w.session
    },
  }))
  const files = [...trailInbox(() => undefined, slow).values()]
  expect(files.length).toBe(4)
  expect(new Set(files.map(f => (f.blocked ?? f.asked[0]).at)).size).toBe(1)
  expect(new Set(files.map(f => f.seenAt)).size).toBe(1)
})

type Node = { type: string; key?: unknown; props?: Record<string, unknown>; hover?: Record<string, unknown>; children?: unknown[] }
const kids = (n: Node): Node[] => (n.children ?? []).filter((c): c is Node => typeof c === 'object' && c !== null && 'type' in c)
const named = (n: Node) => plain(n.key ?? n.props?.key).split('-').at(-1)
const under = (n: Node): Node[] => [n, ...kids(n).flatMap(under)]
const said = (n: Node): string => (n.children ?? []).map(c => (typeof c === 'string' ? c : typeof c === 'object' && c !== null ? said(c as Node) : '')).join('')

type Opts = { waits?: any[]; view?: string; kept?: Record<string, unknown>; status?: object; messages?: object[] }
async function open($: any, on: any, { waits = [BILLING, ROUTES], view = 'minimal', kept = {}, status = ROOM, messages = [] }: Opts = {}) {
  const ran: string[][] = []
  const store = new Map<string, unknown>(Object.entries({ houseLayout: view, houseInboxAs: 'cards', ...kept }))
  const files = trailInbox(on, waits)
  on('process.run', (_: unknown, e: { argv: string[] }) => {
    ran.push([...e.argv])
    const own = trailOwn(e)
    if (own) return own
    const got = e.argv.includes('status') ? status : e.argv.includes('history') ? { messages } : { ok: true }
    return { value: { exitCode: 0, stdout: JSON.stringify(got), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('mcp.call', () => ({ value: { content: [], isError: true } }))
  on('tool.list', () => ({ value: [] }))
  on('tool.register', () => ({ value: { tool: 'mcp__trail__x' } }))
  on('session.info', () => ({ value: {} }))
  on('session.cwd', () => ({ value: '/work' }))
  on('session.root', () => ({ value: '/work' }))
  on('session.surfaces', () => ({ value: ['desktop'] }))
  on('command.register', (_: unknown, e: { name: string }) => ({ value: { command: e.name } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.panes', () => ({ value: [{ id: 'house-next', title: 'Trail', isShown: true, isFocused: false, isPlaced: true }] }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('store.get', (_: unknown, e: { key: string }) => ({ value: store.get(e.key) }))
  on('store.set', (_: unknown, e: { key: string; value: unknown }) => {
    if (store.has('full')) throw new Error('The disk is full')
    store.set(e.key, e.value)
    return { value: undefined }
  })
  on('store.delete', (_: unknown, e: { key: string }) => (store.delete(e.key), { value: undefined }))
  // Time passes when a test says so.
  const clock = mock.clock(on, { now: Date.now() })
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/work', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'inbox', args: '' })
  await clock.settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const buttons = async () => (await ui.findAll({ type: 'Button' })) as { key: unknown; props?: any }[]
  const keys = async () => (await buttons()).map(b => plain(b.key))
  const words = async () => ((await ui.findAll({ type: 'Text' })) as { text?: unknown }[]).map(t => String(t.text ?? '')).join(' ')
  const tree = async () => under((await ui.drawn()) as Node)
  const press = async (which: RegExp) => {
    const b = (await buttons()).find(x => which.test(plain(x.key)))
    if (!b) throw new Error(`no button like ${which} among ${(await keys()).join(', ')}`)
    await ui.press({ key: String(b.key) })
    await clock.settle()
  }
  // The titles of the cards, in the order drawn.
  const titles = async () => (await tree()).filter(n => named(n) === 'words' && /^dc-/.test(plain(n.key ?? n.props?.key))).map(said)
  const line = async (props = {}) => {
    const band = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, ...props } })
    const found = ((await band.findAll({ type: 'Text' })) as { text?: unknown }[]).map(t => String(t.text ?? '')).join(' ')
    await band.unmount()
    return found
  }
  // A press on the line above the message box.
  const pressLine = async (which: RegExp) => {
    const band = await $.ui.mount({ ...BAND, surface: 'desktop' })
    const b = ((await band.findAll({ type: 'Button' })) as { key: unknown }[]).find(x => which.test(plain(x.key)))
    if (!b) throw new Error(`no button like ${which} on the line`)
    await band.press({ key: String(b.key) })
    await clock.settle()
    await band.unmount()
  }
  return { ran, ui, buttons, keys, words, tree, press, pressLine, titles, line, files, store, clock }
}

test('Settings has two views: Standard, and Minimal, kept for next time and with the way back out of it', async ($: any, on: any) => {
  const { press, buttons, keys, words, store } = await open($, on, { view: 'standard' })
  expect(await words()).not.toContain('Decision Inbox')
  await press(/^settings$|^more-top$/)
  if (!(await words()).includes('View')) await press(/^settings$/)
  const views = async () => (await buttons()).map(b => String(b.props?.label)).filter(l => l.startsWith('View: ')).map(l => l.split('.')[0])
  expect(await views()).toEqual(['View: Standard, picked', 'View: Minimal'])
  await press(/^view-minimal$/)
  expect(store.get('houseLayout')).toBe('minimal')
  // What the switches are for isn't in this view.
  expect((await keys()).filter(k => /^tabs-/.test(k))).toEqual([])
  await press(/^back$/)
  expect(await words()).toContain('Decision Inbox')
  // From the inbox itself: the cog, and Standard as it was.
  await press(/^settings$/)
  expect(await views()).toEqual(['View: Standard', 'View: Minimal, picked'])
  await press(/^view-standard$/)
  await press(/^back$/)
  expect(await words()).not.toContain('Decision Inbox')
  expect(await keys()).toContain('tab-decisions')
})

const TITLES = ['Deploy the billing fix', 'Which one should I fix first?', VENUE, 'Add icons to the README screenshots too?']
// Either way the newest is first: theirs was asked two hours ago.
for (const [how, kept, kind] of [['cards', {}, 'card'], ['a list', LIST, 'row']] as const)
  test(`the inbox has what a teammate asks among the person’s own as ${how}, with no headings and nothing else of a team’s`, async ($: any, on: any) => {
    const { tree, words, keys, ran, press } = await open($, on, { status: ASKED, waits: [DONE, BILLING, ROUTES], kept })
    const drawn = (await tree()).filter(n => named(n) === kind)
    expect(drawn.map(n => TITLES.findIndex(t => said(n).includes(t)))).toEqual([0, 1, 3, 2])
    // Theirs has their face and not Claude's mark.
    const theirs = drawn.find(n => said(n).includes(VENUE))!
    expect(under(theirs).some(n => n.type === 'Svg' && n.props?.alt === 'Alex')).toBe(true)
    expect(await words()).not.toMatch(/Invite|Home|todo|Your sessions|From others/i)
    expect((await keys()).filter(k => /^(tab|td|todo|invite|to-people)-/.test(k))).toEqual([])
    // Taking it off sends nothing.
    expect((await keys()).filter(k => /-x$/.test(k)).length).toBe(4)
    const before = ran.length
    await press(/150.*-x$/)
    expect(await words()).toContain('Removed. Nothing is sent.')
    expect(ran.slice(before).filter(a => a.includes('send'))).toEqual([])
    await press(/-undo$/)
    expect(await words()).toContain(VENUE)
  })

// What a menu of the other views holds: none of it is in this one but Settings.
const MENU = ['more-top', 'tab-rooms', 'visit-top']
for (const [where, status] of [['in a room', ROOM], ['in a folder in no room', OUTSIDE]] as const)
  test(`${where} the inbox has a cog for Settings and no menu, and the cog goes back too`, async ($: any, on: any) => {
    const { words, keys, press, tree, buttons } = await open($, on, { status })
    const top = async () => (await tree()).filter(n => plain(n.key ?? n.props?.key) === 'cards-top').length
    expect(await words()).toContain('Decision Inbox')
    expect((await keys()).filter(k => MENU.includes(k))).toEqual([])
    expect((await buttons()).filter(b => plain(b.key) === 'settings').map(b => b.props?.label)).toEqual(['Settings'])
    await press(/^settings$/)
    // The same top row, so the cog stays under the pointer.
    expect(await top()).toBe(1)
    expect((await keys()).filter(k => [...MENU, 'invite-top', 'to-houses'].includes(k))).toEqual([])
    expect((await keys()).filter(k => /^view-/.test(k))).toEqual(['view-standard', 'view-minimal'])
    await press(/^settings$/)
    expect((await keys()).filter(k => /^view-/.test(k))).toEqual([])
    expect(await words()).toContain('Decision Inbox')
  })

test('in a folder in no room with nothing waiting it is still the inbox, so Settings and the other views are in reach', async ($: any, on: any) => {
  const { words, press, keys, store } = await open($, on, { waits: [], status: OUTSIDE })
  expect(await words()).toContain('Decision Inbox')
  expect(await words()).toContain(NONE)
  await press(/^settings$/)
  await press(/^view-standard$/)
  expect(store.get('houseLayout')).toBe('standard')
  expect((await keys()).length > 0).toBe(true)
})

test('a press on a card opens its page, which leads to its session', async ($: any, on: any) => {
  const { ran, press, keys } = await open($, on)
  await press(/billing.*-q$/)
  expect(ran.flat().some(a => a.startsWith('claude://'))).toBe(false)
  // The page has no list to draw one way or the other.
  expect((await keys()).filter(k => /^as-/.test(k))).toEqual([])
  await press(/^dec-chat$/)
  expect(ran.flat().some(a => a === 'claude://code/continue?session=local_billing')).toBe(true)
  await press(/^dec-back$/)
  expect((await keys()).filter(k => /^as-/.test(k))).toEqual(['as-cards', 'as-list'])
})

test('with nothing waiting it says so', async ($: any, on: any) => {
  const { line, words } = await open($, on, { waits: [] })
  expect(await words()).toContain(NONE)
  expect(await line()).toContain('No agents waiting on you')
})

test('a question at the end of finished work says when it was asked, and one that holds its session up how long it has waited', async ($: any, on: any) => {
  const { titles, tree } = await open($, on, { waits: [DONE, BILLING, ROUTES] })
  expect((await titles()).at(-1)).toBe(DONE.headline)
  const times = (await tree()).filter(n => named(n) === 'time').map(said)
  expect(times.at(-1)).toBe('Asked 5m ago')
  for (const t of times.slice(0, -1)) expect(t).toMatch(/^Waiting \d+m$/)
})

// The line above the message box is the same in each view: the sessions that are
// blocked or need approval. A question that can wait has a card alone.
const READY = { ...ROOM, reviews: [{ pr: '#226', state: 'drafted', tmux: 'b' }] }
for (const view of ['minimal', 'standard'])
  test(`in the ${view} view the line names the sessions that wait, and no teammate`, async ($: any, on: any) => {
    const { line } = await open($, on, { view, waits: [BILLING, ROUTES, DONE], status: { ...ASKED, reviews: READY.reviews } })
    const says = await line()
    expect(says).toContain('2 waiting on you: False 404s, Billing fix')
    expect(says).toContain('#226')
    expect(says).not.toMatch(/Alex|Board icons/)
    // A survey has the band to itself.
    expect(await line({ hasSurvey: true })).toBe('')
  })

for (const [where, status, rest] of [['in a room', ROOM, 'No agents waiting on you'], ['in no room', OUTSIDE, 'Your todos and decisions']] as const)
  test(`${where} a session whose card was taken off isn’t on the line either`, async ($: any, on: any) => {
    const { line, press } = await open($, on, { waits: [BILLING], status })
    expect(await line()).toContain('Billing fix needs approval')
    await press(/billing.*-x$/)
    expect(await line()).toContain(rest)
    expect(await line()).not.toMatch(/approval|billing/i)
  })

// Alex's words as the room's history has them.
const heardFrom = (seq: number, kind: string, body: string, more = {}) => ({ seq, from: 'Alex', kind, to: ['Maya'], body, ts: Date.now() - 60_000, at: new Date(Date.now() - 60_000).toISOString(), ago: '1m ago', ...more })

// The cards have nothing of a teammate's, and nor has the line.
const REPLY = 'We go with the second one.'
const ANSWERED = { ...ROOM, replies: [{ who: 'Alex', quote: REPLY, seq: 151 }] }
for (const [did, status] of [['asked', ASKED], ['answered', ANSWERED]] as const)
  for (const [when, waits] of [['with decisions waiting', [BILLING, ROUTES]], ['with none', []]] as const)
    test(`${when}, a press on the line opens the cards, also when a teammate ${did}`, async ($: any, on: any) => {
      const { pressLine, words } = await open($, on, { waits: [...waits], status, messages: [heardFrom(150, 'ask', VENUE), heardFrom(151, 'answer', REPLY)] })
      // /inbox opened it.
      expect(await words()).toContain('Decision Inbox')
      await pressLine(/^room-line$/)
      expect(await words()).toContain('Decision Inbox')
    })

test('where the repo offers a room, Join on the line opens on the way to join it', async ($: any, on: any) => {
  const { line, pressLine, press, words } = await open($, on, { waits: [], status: { ...OUTSIDE, offer: { kind: 'invite', name: 'acme' } } })
  expect(await words()).toContain('Decision Inbox')
  expect(await line()).toContain('Join')
  await pressLine(/^room-line$/)
  expect(await words()).toContain('Not in a room here')
  await press(/^back$/)
  expect(await words()).toContain('Decision Inbox')
})

test('in a folder whose repo offers no room, the line opens the cards', async ($: any, on: any) => {
  const { pressLine, words } = await open($, on, { waits: [], status: OUTSIDE })
  await pressLine(/^room-line$/)
  expect(await words()).toContain('Decision Inbox')
})

// ---- The same decisions as a list ----

const AS = ['as-cards', 'as-list']
for (const [where, status] of [['in a room', ROOM], ['in a folder in no room', OUTSIDE]] as const)
  test(`${where} a toggle beside the cog has the inbox as cards or as a list, kept for next time`, async ($: any, on: any) => {
    const { buttons, keys, press, tree, store, words } = await open($, on, { status })
    const picked = async () => (await buttons()).filter(b => AS.includes(plain(b.key))).map(b => b.props?.label)
    const top = under((await tree()).find(n => plain(n.key ?? n.props?.key) === 'cards-top')!)
    expect(top.filter(n => n.type === 'Button').map(n => plain(n.key ?? n.props?.key))).toEqual([...AS, 'settings'])
    expect(await picked()).toEqual(['Show as cards, picked', 'Show as a list'])
    expect((await tree()).filter(n => named(n) === 'card').length).toBe(2)
    await press(/^as-list$/)
    expect(await picked()).toEqual(['Show as cards', 'Show as a list, picked'])
    expect((await tree()).filter(n => named(n) === 'card').length).toBe(0)
    expect((await tree()).filter(n => named(n) === 'row').length).toBe(2)
    expect(store.get('houseInboxAs')).toBe('list')
    // On Settings' page there is no inbox to change.
    await press(/^settings$/)
    expect((await keys()).filter(k => AS.includes(k))).toEqual([])
    await press(/^settings$/)
    expect(await words()).toContain('Decision Inbox')
    await press(/^as-cards$/)
    expect(store.get('houseInboxAs')).toBe('cards')
    expect((await tree()).filter(n => named(n) === 'card').length).toBe(2)
  })

test('the symbol for cards is cards one above the other, as the inbox has them, and not a grid', async ($: any, on: any) => {
  const { tree } = await open($, on)
  const button = (await tree()).find(n => n.type === 'Button' && plain(n.key ?? n.props?.key) === 'as-cards')!
  const svg = JSON.stringify(under(button).find(n => n.type === 'Svg')!.props).replaceAll('\\"', '"')
  const cards = [...svg.matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/g)].map(m => m.slice(1).map(Number))
  expect(cards.length).toBe(2)
  const [[x, y, w, h], [x2, y2, w2]] = cards as [number[], number[]] as any
  expect([x2, w2]).toEqual([x, w])
  expect(y2).toBeGreaterThan(y + h)
  expect(w).toBeGreaterThan(h * 2)
})

test('the list is there again next time, and Standard has no such toggle', async ($: any, on: any) => {
  const { tree, press, keys } = await open($, on, { kept: LIST })
  expect((await tree()).filter(n => named(n) === 'row').length).toBe(2)
  await press(/^settings$/)
  await press(/^view-standard$/)
  await press(/^back$/)
  expect((await keys()).filter(k => AS.includes(k))).toEqual([])
})

test('Minimal is a list until cards are picked, as it was a list before it had them', async ($: any, on: any) => {
  const { tree, buttons } = await open($, on, { kept: { houseInboxAs: undefined } })
  expect((await tree()).filter(n => named(n) === 'row').length).toBe(2)
  expect((await buttons()).map(b => b.props?.label).filter(l => /^Show as/.test(String(l)))).toEqual(['Show as cards', 'Show as a list, picked'])
})

test('whoever had the view that was called Cards has Minimal, with cards', async ($: any, on: any) => {
  const { tree, press, buttons } = await open($, on, { view: 'cards', kept: { houseInboxAs: undefined } })
  expect((await tree()).filter(n => named(n) === 'card').length).toBe(2)
  await press(/^settings$/)
  expect((await buttons()).map(b => String(b.props?.label)).filter(l => /^View.*, picked/.test(l)).map(l => l.split('.')[0])).toEqual(['View: Minimal, picked'])
})

test('a line of the list is what is asked and how long it has waited, as Minimal always had it, and a press opens it', async ($: any, on: any) => {
  const { tree, press, keys } = await open($, on, { waits: [DONE, BILLING, ROUTES], kept: LIST })
  const rows = (await tree()).filter(n => named(n) === 'row')
  expect(rows.map(said).sort()).toEqual([expect.stringMatching(/^Add icons to the README screenshots too\?\d+m$/), expect.stringMatching(/^Allow this: Deploy the billing fix\?\d+m$/), expect.stringMatching(/^False 404s: Which one should I fix first\?\d+m$/)])
  for (const row of rows) {
    // Its mark and nothing else drawn: and no chevron. The cross waits for the pointer.
    const cross = under(row).filter(n => n.props?.display === 'none').flatMap(under)
    expect(under(row).filter(n => n.type === 'Svg' && !cross.includes(n)).length).toBe(1)
    const texts = under(row).filter(n => n.type === 'Text')
    expect(texts.some(n => n.props?.weight)).toBe(false)
    // One line, whatever it says: cut and never wrapped.
    expect(texts.find(n => n.props?.wrap)?.props?.wrap).toBe('truncate-end')
  }
  // The whole question is the card's, or its session's.
  expect((await keys()).filter(k => /-more$/.test(k))).toEqual([])
  await press(/billing.*-q$/)
  expect(await keys()).toContain('dec-back')
})

for (const [how, kept] of [['the cards', {}], ['the list', LIST]] as const)
  test(`nothing of ${how} is marked with a dot: a card’s words say whether its session waits`, async ($: any, on: any) => {
    const { tree, words } = await open($, on, { waits: [DONE, BILLING, ROUTES], kept })
    expect(await words()).not.toContain('●')
    const colours = (await tree()).filter(n => n.type === 'Text' && n.props?.color === 'claude').map(said)
    // The number at the top is all there is of that colour.
    expect(colours).toEqual(['3'])
    if (how === 'the cards') expect(await words()).toMatch(/Waiting \d+m.*Waiting \d+m.*Asked \d+m ago/)
  })

for (const [how, kept] of [['cards', {}], ['a list', LIST]] as const)
  test(`as ${how} the inbox says by its name how many wait, drawn or not`, async ($: any, on: any) => {
    const { tree, press } = await open($, on, { waits: lots(30), kept })
    const top = async () => said((await tree()).find(n => plain(n.key ?? n.props?.key) === 'cards-h')!)
    expect(await top()).toBe('Decision Inbox30')
    await press(/s-3.*-x$/)
    expect(await top()).toBe('Decision Inbox29')
    await press(/-undo$/)
    expect(await top()).toBe('Decision Inbox30')
  })

test('with nothing waiting there is no number', async ($: any, on: any) => {
  const { tree } = await open($, on, { waits: [] })
  expect(said((await tree()).find(n => plain(n.key ?? n.props?.key) === 'cards-h')!)).toBe('Decision Inbox')
})

test('the two are the same but for how they are drawn: what, in which order, how many and where a press goes', async ($: any, on: any) => {
  const { tree, words, press, buttons } = await open($, on, { status: ASKED, waits: [...lots(16), DONE, HERE], kept: LIST })
  const now = async () => ({
    rows: (await buttons()).filter(b => /-q$/.test(plain(b.key))).map(b => [plain(b.key), b.props?.label]),
    crosses: (await buttons()).filter(b => /-x$/.test(plain(b.key))).map(b => b.props?.label),
    top: said((await tree()).find(n => plain(n.key ?? n.props?.key) === 'cards-h')!),
    more: (await buttons()).filter(b => /^cards-(all|less)$/.test(plain(b.key))).map(b => b.props?.label),
  })
  const list = await now()
  expect(list.rows.length).toBe(12)
  await press(/^as-cards$/)
  expect(await now()).toEqual(list)
  await press(/^cards-all$/)
  const cards = await now()
  expect(cards.rows.length).toBe(19)
  await press(/^as-list$/)
  expect(await now()).toEqual(cards)
  expect(await words()).toContain('Show less')
})

test('the cross of a line takes the place of its time while the pointer is on that line, and only then', async ($: any, on: any) => {
  const { ui } = await open($, on, { waits: [ROUTES, BILLING], kept: LIST })
  const all = under((await ui.drawn()) as Node)
  const lit = (n: Node) => (n.hover as { scope?: string } | undefined)?.scope
  const scopes = [/routes/, /billing/].map(own => {
    const cross = all.filter(n => n.props?.display === 'none' && under(n).some(b => b.type === 'Button' && own.test(plain(b.key ?? b.props?.key)))).at(-1)!
    expect(cross.hover?.display).toBe('flex')
    // Placed by a Box of its own, as one placed and hidden is a pop-up to the app.
    expect(cross.props?.position).toBe(undefined)
    const place = all.find(n => n.props?.position === 'absolute' && under(n).includes(cross))!
    expect([place.props?.right, place.props?.left]).toEqual([0, undefined])
    // The whole line lights with it, and its time goes.
    const same = all.filter(n => lit(n) === lit(cross))
    expect(same.some(n => n.hover?.backgroundColor && under(n).includes(cross))).toBe(true)
    expect(same.some(n => n.type === 'Text' && /^\d+m$/.test(said(n)) && n.hover?.color === 'rgba(0,0,0,0)')).toBe(true)
    return lit(cross)
  })
  expect(new Set(scopes).size).toBe(2)
})

test('a line of the list goes with its cross as a card does, with Undo in its place', async ($: any, on: any) => {
  const { tree, press, words, line, clock } = await open($, on, { kept: LIST })
  const rows = async () => (await tree()).filter(n => named(n) === 'row').length
  await press(/billing.*-x$/)
  expect(await rows()).toBe(1)
  expect(await words()).toContain('Removed. Claude is still waiting.')
  expect(await line()).not.toContain('Billing fix')
  // No taller than a line, so that no other moves under the pointer.
  expect((await tree()).find(n => named(n) === 'gone')!.props?.minHeight as number).toBeLessThan(3)
  await press(/billing.*-undo$/)
  expect(await rows()).toBe(2)
  await press(/billing.*-x$/)
  await clock.advance(8_000)
  expect(await words()).not.toContain('Removed')
  expect(await rows()).toBe(1)
})

// ---- With nothing waiting ----

for (const [how, kept] of [['as cards', {}], ['as a list', LIST]] as const)
  test(`with nothing waiting, ${how}, there is a picture, that no decision is pending, and that one will show up here`, async ($: any, on: any) => {
    const { tree, words } = await open($, on, { waits: [], kept })
    const empty = (await tree()).find(n => named(n) === 'empty')!
    expect(under(empty).filter(n => n.type === 'Svg').length).toBe(1)
    expect(await words()).toContain(NONE)
    expect(await words()).toMatch(/When a session or a teammate needs a decision, it will show up here\./)
    // In the middle of the pane, which is only as tall as what it holds: so it says its height in rows.
    expect([empty.props?.alignItems, empty.props?.justifyContent]).toEqual(['center', 'center'])
    expect(empty.props?.minHeight as number).toBeGreaterThan(40)
    expect(empty.props?.minHeight as number).toBeLessThan(PANE.props.scroll.bodyRows)
  })

test('in a pane too short for the picture the words are there without it', async ($: any, on: any) => {
  const { ui } = await open($, on, { waits: [] })
  await ui.unmount()
  const short = await $.ui.mount({ ...PANE, surface: 'desktop', props: { ...PANE.props, scroll: { offset: 0, bodyRows: 10 } } })
  const empty = under((await short.drawn()) as Node).find(n => named(n) === 'empty')!
  expect(under(empty).filter(n => n.type === 'Svg').length).toBe(0)
  expect(under(empty).map(said).join(' ')).toContain(NONE)
  await short.unmount()
})

// ---- With a lot waiting ----

for (const [how, kept, kind] of [['cards', {}, 'card'], ['a list', LIST, 'row']] as const)
  test(`with a lot waiting the first twelve are drawn as ${how}, and Show more has the next`, async ($: any, on: any) => {
    const { tree, press, keys, buttons, line } = await open($, on, { waits: lots(30), kept })
    const drawn = async () => (await tree()).filter(n => named(n) === kind).length
    const more = async () => (await buttons()).filter(b => plain(b.key) === 'cards-all').map(b => b.props?.label)
    expect(await drawn()).toBe(12)
    expect(await more()).toEqual(['Show more: 18 more decisions wait'])
    // The line above the message box still counts them all.
    expect(await line()).toContain('30 waiting on you')
    await press(/^cards-all$/)
    expect(await drawn()).toBe(24)
    // Between the two there is the way on and the way back.
    expect((await keys()).filter(k => /^cards-(all|less)$/.test(k))).toEqual(['cards-all', 'cards-less'])
    await press(/^cards-all$/)
    expect(await drawn()).toBe(30)
    expect((await keys()).filter(k => /^cards-(all|less)$/.test(k))).toEqual(['cards-less'])
    await press(/^cards-less$/)
    expect(await drawn()).toBe(12)
    expect((await keys()).filter(k => /^cards-(all|less)$/.test(k))).toEqual(['cards-all'])
    await press(/^cards-all$/)
    // Opened again, it is the first twelve.
    await $.command.run({ command: 'inbox', args: '' })
    expect(await drawn()).toBe(12)
  })

test('a few past the first twelve are just drawn: no button for one or two', async ($: any, on: any) => {
  const { titles, keys } = await open($, on, { waits: lots(15) })
  expect((await titles()).length).toBe(15)
  expect((await keys()).filter(k => /^cards-(all|less)$/.test(k))).toEqual([])
})

test('sixteen is more than a few', async ($: any, on: any) => {
  const { titles, keys } = await open($, on, { waits: lots(16) })
  expect((await titles()).length).toBe(12)
  expect(await keys()).toContain('cards-all')
})

test('every title is the agent’s own words, cut to 70 characters, and what was cut is kept', () => {
  const long = 'the very long name of a thing '.repeat(6).trim()
  expect(cardHead({ kind: 'question', ask: LONG } as Item)).toEqual({ title: 'Which one should I fix first?', full: [LONG] })
  for (const kind of ['question', 'plan', 'permission', 'asked'] as const) {
    const head = cardHead({ kind, ask: `Should ${long} go?` } as Item)
    expect(head.title.length <= 70).toBe(true)
    expect(head.title.endsWith('…')).toBe(true)
    expect(head.full[0]).toContain(long)
  }
  // The headline its session wrote for it, as every other view has, and then what it said.
  expect(cardHead({ ...DONE, kind: 'asked', ask: DONE.message } as unknown as Item)).toEqual({ title: DONE.headline, full: [DONE.message, 'Choices: Yes, No'] })
  // What a permission is for, and the whole of a plan's first lines.
  expect(cardHead({ kind: 'permission', ask: 'Clean up old caches', detail: '$ rm -rf ~/.cache/trail ~/projects/old-site' } as Item)).toEqual({ title: 'Allow this: Clean up old caches?', full: ['$ rm -rf ~/.cache/trail ~/projects/old-site'] })
  // The meanings of its choices name them already.
  expect(cardHead({ kind: 'question', ask: 'Which?', options: ['A', 'B'], detail: 'A: first · B: second', more: 1 } as Item).full).toEqual(['A: first · B: second', '1 more question with it.'])
  expect(cardHead({ kind: 'question', ask: 'Which?' } as Item).full).toEqual([])
})

test('More opens the whole question in the card, and Less closes it', async ($: any, on: any) => {
  const { words, press, buttons, ran } = await open($, on)
  expect(await words()).not.toContain('reachable from the router')
  // One with nothing more to say has no More.
  expect((await buttons()).filter(b => /-more$/.test(plain(b.key))).map(b => b.props.label)).toEqual(['Show more of Which one should I fix first?'])
  await press(/routes.*-more$/)
  expect(await words()).toContain('reachable from the router')
  expect((await buttons()).find(b => /-more$/.test(plain(b.key)))?.props.label).toBe('Show less of Which one should I fix first?')
  expect(ran.flat().some(a => a.startsWith('claude://'))).toBe(false)
  await press(/routes.*-more$/)
  expect(await words()).not.toContain('reachable from the router')
})

test('the cross takes a card off the inbox alone, with Undo in its place for eight seconds', async ($: any, on: any) => {
  const { press, titles, words, line, files, buttons, clock, tree } = await open($, on, { waits: [BILLING, ROUTES, DONE] })
  const before = await titles()
  await press(/billing.*-x$/)
  expect(await titles()).toEqual(before.filter(t => !t.includes('billing')))
  expect(await words()).toContain('Removed. Claude is still waiting.')
  expect(await line()).not.toContain('Billing fix')
  // As tall as a card, so that no other card moves under the pointer.
  expect((await tree()).find(n => named(n) === 'gone')!.props?.minHeight).toBe(3.4)
  // Undo: back in its place.
  await press(/billing.*-undo$/)
  expect(await titles()).toEqual(before)
  expect(await words()).not.toContain('Removed')
  expect(await line()).toContain('Billing fix')
  // The seconds of the one undone don't end the next one's.
  await clock.advance(4_000)
  await press(/billing.*-x$/)
  await clock.advance(6_000)
  expect(await words()).toContain('Removed. Claude is still waiting.')
  await clock.advance(2_000)
  expect(await words()).not.toContain('Removed')
  expect(await titles()).toEqual(before.filter(t => !t.includes('billing')))
  expect((await buttons()).filter(b => /billing/.test(plain(b.key)))).toEqual([])
  // The agent isn't told: its session's file still says it waits.
  expect(files.get('billing.json').blocked.ask).toBe('Deploy the billing fix')
})

test('a finished session’s question, removed, says only that, and leaves its file once Undo is over', async ($: any, on: any) => {
  const { press, words, files, clock } = await open($, on, { waits: [DONE] })
  await press(/icons.*-x$/)
  expect(await words()).toContain('Removed.')
  expect(await words()).not.toContain('still waiting')
  expect(files.get('icons.json').asked.length).toBe(1)
  await clock.advance(8_000)
  expect(files.has('icons.json')).toBe(false)
  expect(await words()).toContain(NONE)
})

test('after a reload no removed card keeps its Undo, as nothing counts its seconds any more', async ($: any, on: any) => {
  // What the module before the reload left in the state.
  let key = ''
  on('state.get', async (_: unknown, e: { key?: string }, next: (e: unknown) => Promise<any>) => {
    const got = await next(e)
    return key && e.key === 'houseCardsRemoved' ? { ...got, value: Array.isArray(got.value) ? [key] : { ...got.value, value: [key] } } : got
  })
  const { ui, titles, words, files, store, clock } = await open($, on)
  key = `ag|billing-now|${files.get('billing.json').blocked.at}`
  store.set('houseDecHidden', [key])
  await clock.advance(9_000)
  await ui.update?.(PANE.props)
  expect(await words()).not.toContain('Removed')
  expect((await titles()).length).toBe(1)
})

test('an Undo that couldn’t be saved leaves the row to try again, and it still goes in its time', async ($: any, on: any) => {
  const { press, words, store, clock } = await open($, on)
  await press(/billing.*-x$/)
  store.set('full', true)
  await press(/billing.*-undo$/)
  expect(await words()).toContain('Removed. Claude is still waiting.')
  store.delete('full')
  await clock.advance(8_000)
  expect(await words()).not.toContain('Removed')
})

test('a card removed in one session is gone from the others’ inboxes, and back in them on Undo', async ($: any, on: any) => {
  const { titles, files, store, clock, line } = await open($, on)
  const key = `ag|billing-now|${files.get('billing.json').blocked.at}`
  store.set('houseDecHidden', [key])
  await clock.advance(9_000)
  expect((await titles()).length).toBe(1)
  expect(await line()).not.toContain('Billing fix')
  store.set('houseDecHidden', [])
  await clock.advance(9_000)
  expect((await titles()).length).toBe(2)
})

test('this session’s own card says so, and opens like any other', async ($: any, on: any) => {
  const { tree, buttons } = await open($, on, { waits: [HERE, BILLING] })
  const cards = (await tree()).filter(n => named(n) === 'card')
  const mine = cards.find(c => said(c).includes('Which headline do we use?'))!
  const other = cards.find(c => said(c).includes('billing'))!
  expect(said(under(mine).find(n => named(n) === 'from')!)).toBe('This session')
  expect(under(mine).some(n => named(n) === 'go')).toBe(true)
  expect(under(other).some(n => named(n) === 'go')).toBe(true)
  expect((await buttons()).filter(b => /s1.*-q$/.test(plain(b.key))).map(b => b.props?.label)).toEqual([expect.stringMatching(/^Open the decision: Which headline do we use\?/)])
  expect((await buttons()).filter(b => /s1.*-x$/.test(plain(b.key))).length).toBe(1)
})

for (const [how, kept] of [['cards', {}], ['a list', LIST]] as const)
  test(`as ${how} a teammate is their face, and what came by mail is its logo, not its sender's initials`, async ($: any, on: any) => {
    const mail = { key: 'mail:a', source: 'Mail digest', title: 'Pick a date', from: 'Sam Lee', where: 'Gmail', at: Date.now() - 3 * 3_600_000 }
    const status = { ...ASKED, feed: { sources: [{ name: 'Mail digest', decisions: 1, todos: 0 }], decisions: [mail], todos: [] } }
    const { tree } = await open($, on, { waits: [], status, kept })
    const rows = (await tree()).filter(n => n.type === 'Button' && /-q$/.test(plain(n.key ?? n.props?.key)))
    const picture = (t: string) => under(rows.find(n => said(n).includes(t))!).map(n => n.props?.source).find(x => typeof x === 'string')
    expect(picture('Pick a date')).toBe(fromSvg('mail'))
    expect(picture(VENUE)).toContain('AL')
  })

test('a card is its icon, its title and its chevron, all one press, with the cross and More laid over it', async ($: any, on: any) => {
  const { tree } = await open($, on)
  const all = await tree()
  const button = all.find(n => n.type === 'Button' && /routes.*-q$/.test(plain(n.key ?? n.props?.key)))!
  // Every card is the same: none is marked as the one to start with.
  const looks = all.filter(n => named(n) === 'card').map(n => JSON.stringify(n.props?.backgroundColor))
  expect(looks.length).toBe(2)
  expect(new Set(looks).size).toBe(1)
  // The card is what the press holds, so what lights under the pointer is the
  // whole card: a box around the press would pad it, and light only its middle.
  expect(kids(button).map(named)).toEqual(['card'])
  const row = kids(button)[0]!
  expect(row.props?.backgroundColor).toBeTruthy()
  for (const around of all.filter(n => n !== button && under(n).includes(button))) expect([around.props?.backgroundColor, around.props?.borderStyle]).toEqual([undefined, undefined])
  // As wide as the pane: a press shrinks to its words unless told.
  expect(row.props?.width).toBe('100%')
  expect(kids(row).map(named)).toEqual(['icon', 'middle'])
  const middle = kids(row)[1]!
  // Low: its three lines sit close, with little above and below them.
  expect(row.props?.paddingY).toBe('xs')
  expect(middle.props?.gap ?? 0).toBe(0)
  expect(middle.props?.flexGrow).toBe(1)
  // Which session, what it asks, and how long it has waited: a line each.
  expect(kids(middle).map(named)).toEqual(['from', 'title', 'time'])
  expect(said(kids(middle)[0]!)).toBe('False 404s')
  expect(said(kids(middle)[2]!)).toMatch(/^Waiting \d+m$/)
  const title = kids(middle)[1]!
  expect(kids(title).map(named)).toEqual(['words', 'go'])
  expect(kids(title)[0]!.props?.flexGrow).toBe(1)

  // A button can't hold another, so both lie over the card, beside its press.
  const holder = all.find(n => kids(n).includes(button))!
  const over = kids(holder).filter(n => n !== button)
  expect(over.map(n => n.props?.position)).toEqual(['absolute', 'absolute'])
  const holds = (n: Node, key: RegExp) => under(n).some(x => x.type === 'Button' && key.test(plain(x.key ?? x.props?.key)))
  const [more, cross] = [over.find(n => holds(n, /-more$/))!, over.find(n => holds(n, /-x$/))!]
  // The cross: on the top left corner, far from the chevron.
  expect((cross.props?.top as number) <= 0 && (cross.props?.left as number) <= 0 && cross.props?.right === undefined).toBe(true)
  // More: on the card's last line, whatever the lines above it take.
  expect(more.props?.bottom).toBeDefined()
  expect(more.props?.top).toBe(undefined)
  expect(more.props?.right).toBe(undefined)
})

// What the pointer has to be over for the app to apply this element's hover: the
// nearest Box with a key, itself included, or with a `scope` the elements that
// share it. The app leaves out of that group one whose hover changes nothing.
const litBy = (root: Node, n: Node): Node[] => {
  const scope = n.hover?.scope
  if (scope) return under(root).filter(x => x.hover?.scope === scope && Object.keys(x.hover!).length > 1)
  const over = under(root).filter(x => x.type === 'Box' && (x.key ?? x.props?.key) !== undefined && under(x).includes(n))
  return over.slice(-1)
}

test('the cross shows while the pointer is anywhere on its own card, and only then', async ($: any, on: any) => {
  const { ui } = await open($, on, { waits: [ROUTES, BILLING] })
  const root = (await ui.drawn()) as Node
  const button = (key: RegExp) => under(root).find(n => n.type === 'Button' && key.test(plain(n.key ?? n.props?.key)))!
  for (const [own, other] of [[/routes.*/, /billing.*/], [/billing.*/, /routes.*/]] as const) {
    const at = (which: RegExp, part: string) => button(new RegExp(`${which.source}-${part}$`))
    const cross = under(root).filter(n => n.props?.display === 'none' && under(n).includes(at(own, 'x'))).at(-1)!
    expect(cross.hover?.display).toBe('flex')
    // Placed by a Box of its own: one placed and hidden is a pop-up to the app,
    // with a white bubble over the card above.
    expect(cross.props?.position).toBe(undefined)
    const from = litBy(root, cross).flatMap(under)
    // The card, and what lies over it, so that it stays on the way to either.
    expect(from.includes(at(own, 'q'))).toBe(true)
    expect(from.includes(at(own, 'x'))).toBe(true)
    if (own.source.startsWith('routes')) expect(from.includes(at(own, 'more'))).toBe(true)
    expect(from.includes(at(other, 'q'))).toBe(false)
  }
})

// ---- how it sits in the app's pane, in its own sizes: a line is 20px and a
// column 8.39px.

test('the top row is as tall as the cog with its press, so its top isn’t cut off', async ($: any, on: any) => {
  const { tree } = await open($, on)
  const top = (await tree()).find(n => plain(n.key ?? n.props?.key) === 'cards-top')!
  expect(Number(top.props?.minHeight) * 20).toBeGreaterThanOrEqual(32)
})

test('the top row says Trail, and the inbox’s name is over the cards and not over Settings', async ($: any, on: any) => {
  const { tree, press } = await open($, on)
  const row = async (key: string) => (await tree()).filter(n => plain(n.key ?? n.props?.key) === key).map(said)
  // The word is a picture, in Trail’s own font.
  const trail = async () => (await tree()).filter(n => n.type === 'Svg' && n.props?.alt === 'Trail').length
  expect(await trail()).toBe(1)
  expect(await row('cards-h')).toEqual(['Decision Inbox2'])
  await press(/^settings$/)
  expect(await trail()).toBe(1)
  expect(await row('cards-h')).toEqual([])
})

test('More is right after the time, whatever the time says', async ($: any, on: any) => {
  const { tree } = await open($, on, { waits: [{ ...ROUTES, message: LONG }, { ...DONE, message: `${LONG} Or all of them?` }] })
  const left = async (session: string) => Number((await tree()).find(n => new RegExp(`${session}.*-moreat$`).test(plain(n.key ?? n.props?.key)))!.props?.left)
  // Where the words start, then "Waiting 5m" at 68.5px and "Asked 5m ago" at 87.
  expect(Math.abs((await left('routes')) - (6 + 68.5 / 8.39))).toBeLessThan(0.4)
  expect(Math.abs((await left('icons')) - (6 + 87 / 8.39))).toBeLessThan(0.4)
})

test('a removed card leaves a row as tall as a card, so the ones under it stay where they are', async ($: any, on: any) => {
  const { press, tree, clock } = await open($, on)
  await press(/billing.*-x$/)
  const gone = (await tree()).find(n => /billing.*-gone$/.test(plain(n.key ?? n.props?.key)))!
  expect(Number(gone.props?.minHeight) * 20).toBe(68)
  await clock.advance(8_000)
})
