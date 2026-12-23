import { expect, test } from 'claude-code/testing'
import { freshSeen, headline, layout, lineText, otherHouseToasts } from '../hooks/statusline'

// Your other coffeehouses on this computer (other repos, maybe other relays):
// nothing there wakes this session, so the line above the prompt and a toast
// say what is for you there.

const ME = { inRoom: true, name: 'Prathamesh', connected: true, others: ['Alex'], active: ['Alex'] }
const line = (s: object) => lineText(layout(headline(s as never)!))
const ASK = { from: 'Rushabh', room: 'main', quote: 'Is the export job done?' }

test('what is for you in another coffeehouse is counted on the line', () => {
  expect(line({ ...ME, room: 'main', elsewhere: [], otherHouses: [{ house: 'assign', forMe: 2, ask: null }] })).toBe('☕️ ● Active: Alex · all caught up · 2 for you in assign')
  // After this coffeehouse's own rooms.
  expect(line({ ...ME, room: 'main', elsewhere: [{ name: 'pricing', unread: 3, forMe: 0 }], otherHouses: [{ house: 'assign', forMe: 1, ask: null }] })).toBe(
    '☕️ ● #main · Active: Alex · all caught up · 3 new in pricing · 1 for you in assign',
  )
})

test('a question in another coffeehouse leads, without a /room tail', () => {
  const said = line({ ...ME, room: 'main', elsewhere: [], otherHouses: [{ house: 'assign', forMe: 1, ask: ASK }] })
  expect(said.startsWith('☕️ ↩ Rushabh asked you in assign: "Is the export job done?"')).toBe(true)
  expect(said.includes('/room')).toBe(false)
  // Named with its room when it isn't main.
  expect(line({ ...ME, room: 'main', elsewhere: [], otherHouses: [{ house: 'assign', forMe: 1, ask: { ...ASK, room: 'pricing' } }] }).startsWith('☕️ ↩ Rushabh asked you in assign #pricing')).toBe(true)
})

test('a question in this coffeehouse comes before one in another', () => {
  const s = { ...ME, room: 'main', elsewhere: [{ name: 'pricing', unread: 1, forMe: 1, ask: { from: 'Alex', quote: 'Is 20% right?' } }], otherHouses: [{ house: 'assign', forMe: 1, ask: ASK }] }
  expect(line(s).startsWith('☕️ ↩ #main · Alex asked you in pricing')).toBe(true)
})

test('a folder in no coffeehouse still shows what is for you in yours', () => {
  expect(line({ inRoom: false, dir: '/work/site', offer: null, otherHouses: [{ house: 'assign', forMe: 2, ask: null }] }).includes('2 for you in assign')).toBe(true)
  expect(line({ inRoom: false, dir: '/work/site', offer: null }).includes('for you')).toBe(false)
})

test('something new for you in another coffeehouse is a toast once, never on the first poll', () => {
  const seen = freshSeen()
  const there = (forMe: number, ask: typeof ASK | null = null) => ({ ...ME, otherHouses: [{ house: 'assign', forMe, ask }] })
  expect(otherHouseToasts(there(1) as never, seen)).toEqual([])
  seen.isFirstPoll = false
  expect(otherHouseToasts(there(1) as never, seen)).toEqual([])
  expect(otherHouseToasts(there(2) as never, seen)).toEqual(['2 new for you in assign'])
  expect(otherHouseToasts(there(2) as never, seen)).toEqual([])
  expect(otherHouseToasts(there(3, { ...ASK, room: 'pricing' }) as never, seen)).toEqual(['Rushabh asked you in assign #pricing: "Is the export job done?"'])
  // Read there (the count fell), then something new again.
  expect(otherHouseToasts(there(0) as never, seen)).toEqual([])
  expect(otherHouseToasts(there(1) as never, seen)).toEqual(['1 new for you in assign'])
})

test('an older script without other coffeehouses changes nothing', () => {
  const seen = freshSeen()
  seen.isFirstPoll = false
  expect(otherHouseToasts({ ...ME } as never, seen)).toEqual([])
  expect(line({ ...ME, room: 'main', elsewhere: [] })).toBe('☕️ ● Active: Alex · all caught up')
})
