import { expect, test } from 'claude-code/testing'
import { freshSeen, otherHouseToasts } from '../hooks/statusline'

// Your other coffeehouses on this computer (other repos, maybe other relays):
// nothing there wakes this session, so a toast
// says what is for you there.

const ME = { inRoom: true, name: 'Prathamesh', connected: true, others: ['Alex'], active: ['Alex'] }
const ASK = { from: 'Rushabh', room: 'main', quote: 'Is the export job done?' }

test('something new for you in another room is a toast once, never on the first poll', () => {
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

test('an older script without other rooms changes nothing', () => {
  const seen = freshSeen()
  seen.isFirstPoll = false
  expect(otherHouseToasts({ ...ME } as never, seen)).toEqual([])
})
