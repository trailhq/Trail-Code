import { expect, test } from 'claude-code/testing'

import type { Item } from '../../hooks/asks'
import { hiddenItem, itemKey } from '../hooks/house-decisions'
import type { Actions, El, HouseData } from '../hooks/house-model'
import { contextOf } from '../hooks/house-model'
import { pageModel } from '../hooks/house-page'
import { peopleOf } from '../hooks/house-scene'
import type { InRoom } from '../hooks/house-scene'
import { roomView } from '../hooks/room-scene'
import type { Status } from '../hooks/room-scene'
import { abilitiesOf } from '../hooks/surface'

// The page of one decision (house-page.ts), apart from how it is drawn: what is
// on it for each kind, and which one comes after it. What a press comes to is
// house-decision-page.test.tsx's.

const EL = { Box: 'Box', Text: 'Text', Button: 'Button', Markdown: 'Markdown', Input: 'Input' } as unknown as El
const canOn = (surface: 'desktop' | 'vscode') => abilitiesOf({ surface, props: { bodyColumns: 100, scroll: { bodyRows: 40 } } }, EL)
const ROOM = { inRoom: true, name: 'Maya', connected: true, room: 'general', rooms: [{ name: 'general', joined: true, here: true }], elsewhere: [], members: [{ name: 'Maya', me: true, state: 'active' }, { name: 'Sam', state: 'active' }], people: [], needsYou: [], needsYouCount: 0, fresh: [], freshSeqs: [], moves: { yours: [], waiting: [], closed: [], github: 'on' }, agentsWaiting: [] }
const NOW = Date.UTC(2026, 11, 31, 12)
const ago = (minutes: number) => NOW - minutes * 60_000
// A question another session of the person's ended on, unless said otherwise.
const item = (over: Partial<Item> = {}): Item => ({ key: 's1-a', session: 's1', kind: 'asked', ask: 'Which copy goes first?', title: 'Site copy', where: 'Site copy · web', folder: '~/code/web', chat: 'local_1', at: ago(5), blocked: false, here: false, open: true, dismiss: { session: 's1', id: 'a' }, ...over })
const CARD = { kind: 'question' as const, blocked: true, dismiss: undefined, ask: 'And a finished task?', options: ['Archive it (Recommended)', 'Delete it'], does: ['It can still be found.', 'Its history is lost.'], best: 0 }

// The page that is open, the first of these unless `over` says which, and what its
// presses do: each runs, and says which decision comes next.
function see(items: Item[], over: Partial<HouseData> = {}, status: object = {}) {
  const did: unknown[][] = []
  const act = new Proxy({}, {
    get: (_, name) => (...args: unknown[]) => {
      if (name !== 'decPress') return void did.push([name, ...args])
      did.push(['next', args[1]])
      ;(args[0] as () => void)()
    },
  }) as Actions
  const view = roomView({ ...ROOM, ...status } as unknown as Status) as InRoom
  const d = { can: canOn('desktop'), nav: [{ kind: 'room' }], view, heard: [], people: peopleOf(view, []), me: 'Maya', shown: 20, items, decFocus: items[0] && hiddenItem(items[0]), ...over } as unknown as HouseData
  const m = pageModel(contextOf(d), act, NOW)
  return { m, page: m?.page as NonNullable<NonNullable<typeof m>['page']>, did }
}

test('a question says who asks, what to decide, what to know, and each answer in its own words with what it does', () => {
  const it = item({ headline: 'Put the short copy first?', brief: 'Both are written. I’d take the short one.', options: ['Short', 'Long'], does: ['Fits a phone.', 'Says it all.'], best: 0 })
  const { page, did } = see([it])
  expect([page.who, page.where, page.title, page.sum]).toEqual(['Site copy', 'web · waiting 5m', 'Put the short copy first?', 'Both are written. I’d take the short one.'])
  // The title is the session's shorter one, so the question it answers is there word for word.
  expect(page.asks).toBe('Which copy goes first?')
  expect(page.answers.map(a => [a.name, a.does, a.suggested])).toEqual([['Short', 'Fits a phone.', true], ['Long', 'Says it all.', false]])
  expect([page.stacked, page.own!.placeholder, page.go!.name, page.lead]).toEqual([true, 'Or type your own answer', 'Open session', null])
  page.answers[1]!.act.run()
  expect(did.at(-1)).toEqual(['answerAsk', it, 1, hiddenItem(it)])
  page.own!.send('the short one')
  expect(did.at(-1)).toEqual(['answerAsk', it, 'the short one', hiddenItem(it)])
})

test('a few short answers stand beside each other, and a question that is its own title isn’t said twice', () => {
  const { page } = see([item({ options: ['Yes', 'No'] })])
  expect([page.title, page.asks, page.stacked, page.answers.map(a => a.suggested)]).toEqual(['Which copy goes first?', null, false, [false, false]])
  // More of them, or one that takes more words, are one under the other.
  expect(see([item({ options: ['One', 'Two', 'Three', 'Four'] })]).page.stacked).toBe(true)
  expect(see([item({ options: ['Yes', 'No, and take the old copy off the site too'] })]).page.stacked).toBe(true)
  expect(see([item()]).page.own!.placeholder).toBe('Type your answer')
})

test('a question put at length has its last question as the title, and all of it in what there is to know', () => {
  const ask = 'I looked at the three places that can return a false 404 and all of them are reachable from the router, so each could be the cause. Which one should I fix first?'
  const { page } = see([item({ ask })])
  expect(page.title).toBe('Which one should I fix first?')
  expect(page.sum).toContain(ask)
})

test('a permission shows what it would run and a plan what is in it, and each is answered in its session', () => {
  const { page, did } = see([item({ kind: 'permission', blocked: true, dismiss: undefined, ask: 'Run the migration', detail: '$ npm run migrate -- --env staging' })])
  expect([page.title, page.command, page.sum, page.blocked]).toEqual(['Allow this: Run the migration?', 'npm run migrate -- --env staging', null, true])
  expect([page.answers, page.own, page.go, page.only, page.lead!.name]).toEqual([[], null, null, null, 'Open session to answer'])
  page.lead!.run()
  expect(did.at(-1)).toEqual(['openChat', 'local_1'])
  const plan = see([item({ kind: 'plan', blocked: true, dismiss: undefined, ask: 'Shorten checkout', detail: 'Two pages, not three.' })]).page
  expect([plan.command, plan.sum, plan.answers, plan.lead!.name]).toEqual([null, 'Two pages, not three.', [], 'Open session to answer'])
})

test('a question card of another session has its answers to read, each once with what it does, and the way there', () => {
  const { page } = see([item({ ...CARD, detail: 'Archive it: It can still be found. · Delete it: Its history is lost.', more: 1 })])
  expect(page.listed).toEqual([{ label: 'Archive it', does: 'It can still be found.', best: true }, { label: 'Delete it', does: 'Its history is lost.' }])
  expect([page.answers, page.own, page.sum, page.lead!.name]).toEqual([[], null, '1 more question with it.', 'Open session to answer'])
})

test('a question card of this chat is answered on its page, with a press or in words; several questions are answered on the card, and several picks in words alone', () => {
  const here = { ...CARD, here: true, card: 'u1' }
  const { page } = see([item(here)])
  expect(page.answers.map(a => [a.name, a.does, a.suggested])).toEqual([['Archive it', 'It can still be found.', true], ['Delete it', 'Its history is lost.', false]])
  expect([page.listed, page.own!.placeholder, page.go, page.lead, page.only]).toEqual([[], 'Or type your own answer', null, null, null])
  const two = see([item({ ...here, more: 1 })]).page
  expect([two.answers, two.own, two.listed.map(o => o.label), two.only]).toEqual([[], null, ['Archive it', 'Delete it'], 'Answer it in this chat, beside the pane.'])
  const picks = see([item({ ...here, multi: true })]).page
  expect([picks.answers, picks.own!.placeholder, picks.listed.map(o => o.label)]).toEqual([[], 'Type your answer', ['Archive it', 'Delete it']])
})

test('answers that only a file has are there to read and not to press', () => {
  const from = { options: ['Short', 'Long'], before: true }
  const there = see([item(from)]).page
  expect([there.answers, there.own, there.listed.map(o => o.label), there.lead!.name]).toEqual([[], null, ['Short', 'Long'], 'Open session to answer'])
  // In this chat the person's own words go straight into it.
  const here = see([item({ ...from, here: true })]).page
  expect([here.answers, here.listed.map(o => o.label), here.own!.placeholder]).toEqual([[], ['Short', 'Long'], 'Type your answer'])
})

test('where no link opens a session, the page has the command for it, or says where it is', () => {
  const code = { can: canOn('vscode') }
  const { page, did } = see([item({ open: false })], code)
  expect([page.go!.name, page.lead]).toEqual(['Copy command', null])
  page.go!.run()
  expect(did.at(-1)).toEqual(['copyCommand', 'cd ~/code/web && claude --resume s1'])
  const away = see([item({ ...CARD, chat: undefined })]).page
  expect([away.lead, away.only]).toEqual([null, 'Answer it in that session: “Site copy”, in ~/code/web.'])
})

test('a teammate’s question has the draft whole, the ways to answer, and what doesn’t answer it at the foot', () => {
  const ASKED = { key: 'seq:150|Sam', seq: 150, who: 'Sam', from: 'Sam', kind: 'answer', line: 'Which relay do we deploy first?', ago: '2h', body: 'Which relay do we deploy first?', draft: 'Staging first, then production.' }
  const { page } = see([], { decFocus: 'dc-seq_150_Sam#150' }, { moves: { yours: [ASKED], waiting: [], closed: [], github: 'on' } })
  expect([page.who, page.where, page.title, page.yours]).toEqual(['Sam', 'waiting 2h', 'Which relay do we deploy first?', { head: 'Your Claude’s draft', text: 'Staging first, then production.', take: [] }])
  expect([page.answers.map(a => a.name), page.own!.placeholder, page.go!.name, page.asides.map(a => a.name)]).toEqual([['Send draft', 'Edit draft'], 'Or write to Sam', 'Open the thread', ['Start session', 'On it', 'Done']])
})

for (const layout of ['standard', 'minimal'] as const) test(`it says which of how many it is, and each press what comes next: the one the arrow shows, and the first after the last (${layout})`, () => {
  const three = [1, 2, 3].map(n => item({ key: `s${n}-a`, session: `s${n}`, chat: `local_${n}`, at: ago(n), options: ['Yes', 'No'] }))
  const keys = three.map(hiddenItem)
  for (const [i, key] of keys.entries()) {
    const { m, page, did } = see(three, { layout, decFocus: key })
    const after = keys[(i + 1) % 3]
    expect(page.place).toBe(`${i + 1} of 3`)
    page.next!.run()
    page.prev!.run()
    expect(did).toEqual([['decFocus', after], ['decFocus', keys[(i + 2) % 3]]])
    for (const press of [page.answers[0]!.act.run, () => page.own!.send('yes'), page.go!.run]) {
      press()
      expect(did.at(-2)).toEqual(['next', after])
    }
    // Back is to its own row in the list.
    m!.back.run()
    expect(did.at(-1)).toEqual(['decFocus', null, `${itemKey(three[i]!)}-row`])
  }
  // Alone it has no arrows, and nothing comes after it.
  const { page, did } = see(three.slice(0, 1), { layout })
  expect([page.place, page.prev, page.next]).toEqual(['', null, null])
  page.answers[0]!.act.run()
  expect(did[0]).toEqual(['next', null])
})

test('one just taken off the inbox isn’t among them while its Undo is up', () => {
  const [one, two, three] = [1, 2, 3].map(n => item({ key: `s${n}-a`, session: `s${n}`, chat: `local_${n}`, at: ago(n) })) as [Item, Item, Item]
  const off = [hiddenItem(two)]
  const { page, did } = see([one, two, three], { layout: 'minimal', decHidden: off, cardsRemoved: off })
  page.next!.run()
  expect([page.place, did]).toEqual(['1 of 2', [['decFocus', hiddenItem(three)]]])
})

test('one that was settled while it was open says so, and nothing is said before the sessions have been read', () => {
  expect(see([item()], { decFocus: 'ag|gone|1', itemsRead: true }).m).toMatchObject({ back: { name: '‹ Decisions' }, page: null })
  expect(see([item()], { decFocus: 'ag|gone|1', itemsRead: false }).m).toBe(null)
  // With none open there is no page, and a Running row opens in its place.
  expect(see([item()], { decFocus: null }).m).toBe(null)
  expect(see([item()], { decFocus: 'run|local_1' }).m).toBe(null)
})
