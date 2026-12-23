import { expect, test } from 'claude-code/testing'
import { elsewhereToasts, freshSeen, otherHouseToasts } from '../hooks/statusline'

// A toast is for a message that just came, never for a count that went up:
// a count also rises when a teammate goes offline (a pair's messages are all
// for me), when a coffeehouse's name changes, and when the session moves to
// another room.

const polled = () => ({ ...freshSeen(), isFirstPoll: false })

test('an old message that becomes mine when others go offline is no toast; a new one is', () => {
  const seen = freshSeen()
  const at = (forMe: number, newestForMe: number, newest: number) => ({ inRoom: true, room: 'main', elsewhere: [{ name: 'pricing', unread: 6, forMe, newestForMe, newest, ask: null }] }) as never
  expect(elsewhereToasts(at(0, 0, 6), seen)).toEqual([])
  seen.isFirstPoll = false
  expect(elsewhereToasts(at(6, 6, 6), seen)).toEqual([])
  expect(elsewhereToasts(at(7, 7, 7), seen)).toEqual(['7 new for you in pricing'])
  expect(elsewhereToasts(at(0, 0, 7), seen)).toEqual([])
  expect(elsewhereToasts(at(7, 7, 7), seen)).toEqual([])
})

test('the room this session just left is not news', () => {
  const seen = polled()
  const main = { name: 'main', unread: 2, forMe: 2, newestForMe: 9, newest: 9, ask: null }
  expect(elsewhereToasts({ inRoom: true, room: 'main', elsewhere: [] } as never, seen)).toEqual([])
  expect(elsewhereToasts({ inRoom: true, room: 'pricing', elsewhere: [main] } as never, seen)).toEqual([])
  expect(elsewhereToasts({ inRoom: true, room: 'pricing', elsewhere: [{ ...main, forMe: 3, newestForMe: 10, newest: 10 }] } as never, seen)).toEqual(['3 new for you in main'])
})

test('another coffeehouse is a toast once a message, whatever it is called, and counts only the unread', () => {
  const seen = polled()
  const there = (house: string, forMe: number, fresh: number, newestAt: number) => ({ inRoom: true, otherHouses: [{ key: 'r#a', house, forMe, fresh, newestAt, ask: null }] }) as never
  const none = { inRoom: true } as never
  expect(otherHouseToasts(there('assign', 3, 1, 100), seen)).toEqual(['1 new for you in assign'])
  expect(otherHouseToasts(there('Developer/assign', 3, 1, 100), seen)).toEqual([])
  expect(otherHouseToasts(none, seen)).toEqual([])
  expect(otherHouseToasts(there('assign', 3, 1, 100), seen)).toEqual([])
  // Read, but still on For you's list: nothing new.
  expect(otherHouseToasts(there('assign', 4, 0, 0), seen)).toEqual([])
  expect(otherHouseToasts(there('assign', 5, 1, 200), seen)).toEqual(['1 new for you in assign'])
})
