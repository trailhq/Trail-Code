import { expect, test } from 'claude-code/testing'
import { itemsFrom } from './waits'

import type { Actions, HouseData } from '../hooks/house-model'
import { contextOf } from '../hooks/house-model'
import { backWhen, itemsModel, laterChoices, stillLater, type ItemsModel } from '../hooks/house-items'
import { peopleOf } from '../hooks/house-scene'
import type { InRoom, Screen } from '../hooks/house-scene'
import { roomView } from '../hooks/room-scene'
import type { Status } from '../hooks/room-scene'
import { abilitiesOf } from '../hooks/surface'
import type { El } from '../hooks/house-model'

// Decisions as one list (house-items.ts): each thing in one place, whichever
// of the two models under it has it.

const NOW = new Date(2026, 11, 28, 15, 0).getTime()
const pr = (n: number, repo = 'app') => ({ url: `https://github.com/acme/${repo}/pull/${n}`, number: n, repo, title: `Change ${n}`, state: 'open' })
const review = (n: number, more: object = {}) => ({ key: `github.com/acme/app#${n}|Ravi`, seq: 100 + n, who: 'Ravi', from: 'Ravi', kind: 'review', line: `Review PR ${n} · Change ${n}`, ago: '12m', askedAt: 2000 + n, ask: true, room: 'general', pr: pr(n), body: 'Please look.', ...more })
const QUESTION = { key: 'seq:150|Maya', seq: 150, who: 'Maya', from: 'Maya', kind: 'answer', line: 'Which relay first?', title: 'Which relay first?', ago: '2h', askedAt: 1000, ask: true, room: 'general', body: 'Which relay first?', draft: 'Staging.' }
const todo = (n: number, title: string, more: object = {}) => ({ key: `board:${n}`, source: 'Team board', num: String(n), title, status: 'todo', mine: true, ...more })
const feed = (todos: object[], more: object = {}) => ({ sources: [{ id: 'board', name: 'Team board', updatedAt: 1, ago: '5m ago', minutes: 5, todos: todos.length, decisions: 0 }], todos, decisions: [], ...more })
const status = (yours: object[], todos: object[] = [], more: object = {}) =>
  ({ inRoom: true, name: 'Shrish', connected: true, room: 'general', rooms: [{ name: 'general', joined: true, here: true }], elsewhere: [], members: [{ name: 'Shrish', me: true, state: 'active' }, { name: 'Ravi', state: 'idle' }, { name: 'Maya', state: 'active' }], people: [], needsYou: [], needsYouCount: 0, fresh: [], freshSeqs: [], moves: { yours, waiting: [], closed: [], github: 'on' }, mode: 'manual', autoAnswer: false, agentsWaiting: [], feed: feed(todos), ...more }) as unknown as Status

const EL = { Box: 'Box', Text: 'Text', Button: 'Button', Markdown: 'Markdown', Input: 'Input' } as unknown as El
function data(s: Status, over: Partial<HouseData> = {}): HouseData {
  const view = roomView(s) as InRoom
  return { can: abilitiesOf({ surface: 'terminal', props: { bodyColumns: 100, scroll: { bodyRows: 40 } } }, EL), nav: [{ kind: 'room' }] as Screen[], view, heard: [], people: peopleOf(view, []), me: 'Shrish', faces: 'initials', look: null, items: itemsFrom(view.agentsWaiting), ...over } as unknown as HouseData
}
function recorder() {
  const did: unknown[][] = []
  const act = new Proxy({}, { get: (_, name) => (...args: unknown[]) => void did.push([name, ...args]) }) as Actions
  return { did, act }
}
const see = (s: Status, over: Partial<HouseData> = {}, act = recorder().act) => itemsModel(contextOf(data(s, over)), act, NOW)
const cards = (m: ItemsModel) => m.cards.map(c => [c.title, c.rows.map(r => r.title)])
const row = (m: ItemsModel, key: string) => [...m.cards.flatMap(c => c.rows), ...(m.waiting?.rows ?? [])].find(r => r.key === key)!
const names = (xs: { name: string }[]) => xs.map(x => x.name)

test('each thing is in one place: a question above, a review in its card, and the count says how many there are', () => {
  const m = see(status([QUESTION, review(37)], [todo(1, 'Buy milk')]))
  expect(m.rows.map(r => r.title)).toEqual(['Which relay first?'])
  expect(cards(m)).toEqual([['PR reviews', ['Review PR 37 · Change 37']], ['Other', ['Buy milk']]])
  expect(m.count).toBe(3)
  const all = [...m.rows, ...m.cards.flatMap(c => c.rows)].map(r => r.title)
  expect(new Set(all).size).toBe(all.length)
})

test('a todo of yours in review is a row alone, and the row has your word on it', () => {
  const { did, act } = recorder()
  const s = status([], [todo(5, 'Ship the pane', { status: 'review', link: 'https://example.com/5' })])
  expect([see(s).rows.length, cards(see(s))]).toEqual([0, [['Other', ['Ship the pane']]]])
  const r = row(see(s, { todoOpen: 'board:5' }, act), 'board:5')
  expect(names(r.acts)).toEqual(['Work on it', 'Open example.com', 'Looks good', 'Needs changes', 'Done', 'Later', 'More'])
  r.acts.find(a => a.name === 'Looks good')!.run()
  expect(did.at(-1)).toMatchObject(['saveTodo', { kind: 'moved', key: 'td:board:5' }])
})

test('a review of a pull request that is a todo of yours is that todo’s row, in PR reviews', () => {
  const m = see(status([review(9)], [todo(9, 'README', { link: pr(9).url })]))
  expect([m.rows.length, cards(m)]).toEqual([0, [['PR reviews', ['README']]]])
})

test('a review nothing has a row for stays above, so none is lost', () => {
  const m = see(status([review(37, { ask: undefined })]))
  expect([m.rows.map(r => r.title), m.cards]).toEqual([['Review PR 37 · Change 37'], []])
})

test('Bugs and features is what came from the team’s tools or has a session on it; the rest is Other', () => {
  const m = see(status([], [
    todo(1, 'Fix the link', { link: 'https://github.com/acme/app/issues/4' }),
    todo(2, 'Add search', { brought: true, from: 'Slack' }),
    todo(3, 'Tidy the parser', { sessions: [{ id: 'local_a', title: 'Parser' }] }),
    todo(4, 'Call the bank', { brought: true, from: 'email' }),
  ]))
  expect(cards(m)).toEqual([['Bugs and features', ['Fix the link', 'Add search', 'Tidy the parser']], ['Other', ['Call the bank']]])
})

test('Review all starts each review that isn’t started, and is there only for two or more', () => {
  const { did, act } = recorder()
  const m = see(status([review(1), review(2), review(3, { acted: [{ kind: 'started', by: 'You', what: 'review', ago: '1m', chat: 'local_c' }] })]), { sessions: { local_c: 'working' } }, act)
  const card = m.cards[0]!
  expect([card.rows.length, card.all?.label]).toEqual([3, 'Review all: your Claude, in the background, for each of 2 pull requests. Nothing is posted without you'])
  card.all!.run()
  expect(did.map(d => [d[0], (d[1] as { title: string; review?: true }).title, (d[1] as { review?: true }).review])).toEqual([['startWork', 'Review app PR 1', true], ['startWork', 'Review app PR 2', true]])
  expect(see(status([review(1)])).cards[0]!.all).toBe(null)
})

test('a review in the background says so, starts once, and can be done again when it failed', () => {
  const [ask] = status([review(1)]).moves!.yours
  const on = (more: object) => {
    const { act } = recorder()
    const key = `mv||${ask!.room ?? ''}|${ask!.key}`
    return see(status([review(1)]), { workStarted: [{ key, chat: '', agent: 'r1', at: Date.now(), ...more }] }, act)
  }
  const shown = (m: ReturnType<typeof see>) => [...m.cards.flatMap(g => g.rows.map(r => r.detail?.text)), ...m.rows.map(r => r.title)]
  expect([shown(on({})), on({}).cards[0]!.rows[0]!.quick]).toEqual([['Claude reviewing'], null])
  expect(on({ ended: 'failed' }).cards[0]!.rows[0]!.quick!.name).toBe('Work on it again')
  expect(on({ ended: 'completed' }).cards[0]!.rows[0]!.detail!.text).toBe('Review in your chat')
})

test('a merge someone asked for is with the pull requests, and Review all leaves it alone', () => {
  const m = see(status([review(1), review(2, { merge: true })]))
  expect([m.cards[0]!.title, m.cards[0]!.rows.length, m.cards[0]!.all]).toEqual(['PR reviews', 2, null])
  expect(m.cards[0]!.rows.map(r => r.quick?.name).sort()).toEqual(['Review', 'Work on it'])
})

test('a closed row has one short detail and its action; opened, the action is among the rest', () => {
  const s = status([], [todo(1, 'Fix the link', { due: '2026-12-20', brought: true, from: 'Slack' }), todo(2, 'Add search', { steps: { done: 1, total: 2 }, brought: true, from: 'Slack' })])
  const m = see(s)
  expect(m.cards[0]!.rows.map(r => r.detail)).toEqual([{ text: '8 days late', tone: 'hot' }, { text: '1 of 2', tone: 'quiet' }])
  expect(row(m, 'board:1').quick!.name).toBe('Work on it')
  const open = row(see(s, { todoOpen: 'board:1' }), 'board:1')
  expect([open.quick, names(open.acts)[0]]).toEqual([null, 'Work on it'])
})

test('More holds what is rarely pressed, and Later asks when', () => {
  const { did, act } = recorder()
  const s = status([], [todo(1, 'Fix the link')])
  const at = (parts: string[]) => row(see(s, { todoOpen: 'board:1', todoParts: parts }, act), 'board:1')
  expect([names(at([]).acts), at([]).moves]).toEqual([['Work on it', 'Done', 'Later', 'More'], []])
  expect([at(['menu|board:1']).moveTo, names(at(['menu|board:1']).moves)]).toEqual(['More', ['Move to', 'Delete']])
  // Where to move it takes the place of what led there.
  expect(names(at(['move|board:1']).moves)).toEqual(['Working on', 'Needs your review', 'Waiting on others'])
  const when = at(['later|board:1'])
  expect([when.moveTo, names(when.moves)]).toEqual(['Remind me', ['In 3 hours', 'Tomorrow', 'Next week']])
  when.moves[1]!.run()
  expect(did.at(-1)).toEqual(['putOff', 'board:1', new Date(2026, 11, 29, 9).getTime(), 'Tomorrow'])
})

test('one put off is folded under Later until then, isn’t counted, and comes back by itself or on a press', () => {
  const { did, act } = recorder()
  const s = status([], [todo(1, 'Fix the link'), todo(2, 'Add search')])
  const later = [{ key: 'board:1', until: NOW + 3 * 3_600_000 }]
  const m = see(s, { later }, act)
  expect([cards(m), m.count, m.later?.count, m.later?.open, m.later?.rows]).toEqual([[['Other', ['Add search']]], 1, 1, false, []])
  const open = see(s, { later, todoParts: ['later|'] }, act).later!
  expect(open.rows.map(r => [r.title, r.when, r.back.name])).toEqual([['Fix the link', 'in 3h', 'Bring back']])
  open.rows[0]!.back.run()
  expect(did.at(-1)).toEqual(['putOff', 'board:1', null])
  expect(see(s, { later: [{ key: 'board:1', until: NOW - 1 }] }).later).toBe(null)
  expect([backWhen(NOW + 18 * 3_600_000, NOW), backWhen(NOW + 7 * 86_400_000, NOW)]).toEqual(['tomorrow', 'Jan 4'])
  expect(laterChoices(NOW).map(x => x.until > NOW)).toEqual([true, true, true])
  expect(stillLater(undefined, NOW)).toEqual([])
})

test('what waits on others is folded and not counted, and one opened from elsewhere shows', () => {
  const s = status([], [todo(1, 'Header cleanup', { status: 'waiting', owners: ['Shrish', 'Ravi'] }), todo(2, 'Add search')])
  const m = see(s)
  expect([m.count, m.waiting?.count, m.waiting?.rows]).toEqual([1, 1, []])
  expect(see(s, { todoParts: ['waiting|'] }).waiting!.rows.map(r => [r.title, r.detail?.text])).toEqual([['Header cleanup', 'Ravi']])
  expect(see(s, { todoOpen: 'board:1' }).waiting!.open).toBe(true)
})

test('the first in line has its answers without opening it, until one is opened', () => {
  const s = status([QUESTION])
  // With the words Send draft sends right there.
  expect([names(see(s).lead)[0], see(s).leadDraft]).toEqual(['Send draft', 'Staging.'])
  expect(see(s, { decFocus: 'dc-seq_150_Maya-general#150' }).lead).toEqual([])
})

test('nothing is answered unread: a draft too long to show is opened, not sent', () => {
  const { act, did } = recorder()
  const m = see(status([{ ...QUESTION, draft: 'Staging. '.repeat(40) }]), {}, act)
  expect([names(m.lead), m.leadDraft]).toEqual([['Read draft'], null])
  m.lead[0]!.run()
  expect(did.map(d => d[0])).toEqual(['decFocus'])
})

test('the next one’s answers wait while the last answer can still be undone', () => {
  const two = status([QUESTION, { ...QUESTION, key: 'seq:151|Ravi', seq: 151, who: 'Ravi', from: 'Ravi', line: 'Ship today?', title: 'Ship today?', body: 'Ship today?' }])
  const ids = (m: ItemsModel) => m.lead.map(a => a.id)
  expect(ids(see(two))[0]).toMatch(/^lead-dc-seq_15\d_.*-1$/)
  expect(ids(see(two, { decPending: { text: 'Sending to Maya' } as unknown as HouseData['decPending'] }))).toEqual([])
})

test('a session that ended on a question is in Other, never above', () => {
  const asked = { key: 'sess-7-a1', session: 'sess-7', kind: 'asked' as const, ask: 'Should I post the note?', where: 'web', at: NOW - 60_000, blocked: false, here: false, open: true, options: ['Post it', 'Not now'], dismiss: { session: 'sess-7', id: 'a1' } }
  const m = see(status([]), { items: [asked] })
  expect([m.rows.length, cards(m), m.empty]).toEqual([0, [['Other', ['Should I post the note?']]], null])
})

test('with nothing at all it says so, and how to add one', () => {
  const m = see(status([], [], { feed: { sources: [{ id: '@todos', name: 'Your todos', own: true, list: true, updatedAt: 1, ago: 'just now', minutes: 0, todos: 0, decisions: 0 }], todos: [], decisions: [] } }))
  expect([m.count, m.empty?.title, m.create?.name]).toEqual([0, 'Nothing is waiting on you.', 'New item'])
  expect(m.empty?.line).toContain('Press New item')
})

test('a pull request asked about opens on GitHub by its number, and from the opened row', () => {
  const { act, did } = recorder()
  const s = status([review(12)])
  const [closed] = see(s, {}, act).cards[0]!.rows
  expect(closed!.pull!.name).toBe('PR 12')
  expect(closed!.title).toContain('PR 12')
  closed!.pull!.run()
  const [open] = see(s, { todoOpen: closed!.key }, act).cards[0]!.rows
  open!.acts.find(a => a.name === 'Open in GitHub')!.run()
  expect(did).toEqual([['openLink', pr(12).url], ['openLink', pr(12).url]])
})

test('starting on an item says Start session where the app starts one, and Work on it elsewhere', () => {
  const s = status([], [todo(1, 'Header cleanup')])
  const can = abilitiesOf({ surface: 'desktop', props: { bodyColumns: 48, scroll: { bodyRows: 60 } } } as any, EL)
  expect([see(s, { can }).cards[0]!.rows[0]!.quick!.name, see(s).cards[0]!.rows[0]!.quick!.name]).toEqual(['Start session', 'Work on it'])
})
