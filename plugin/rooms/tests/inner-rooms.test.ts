import { expect, test } from 'claude-code/testing'
import { innerRooms, roomView } from '../hooks/room-scene'
import { elsewhereToasts, freshSeen, toastFor, wakeFor } from '../hooks/statusline'

// Rooms inside a coffeehouse: what the toasts and the room
// pane say of the room this folder is in and of the others it follows.

const ME = { inRoom: true, name: 'Prathamesh', connected: true, others: ['Alex'], active: ['Alex'] }

test('something new for you in another room is a toast once, never on the first poll', () => {
  const seen = freshSeen()
  const there = (forMe: number, ask = false) => ({ ...ME, elsewhere: [{ name: 'pricing', unread: forMe, forMe, ask: ask ? { from: 'Alex', quote: 'Is 20% right?' } : null }] })
  expect(elsewhereToasts(there(1) as never, seen, 'site')).toEqual([])
  seen.isFirstPoll = false
  expect(elsewhereToasts(there(1) as never, seen, 'site')).toEqual([])
  expect(elsewhereToasts(there(2) as never, seen, 'site')).toEqual(['2 new for you in pricing · site'])
  expect(elsewhereToasts(there(2) as never, seen, 'site')).toEqual([])
  expect(elsewhereToasts(there(3, true) as never, seen)).toEqual(['Alex asked you in pricing: "Is 20% right?"'])
})

test('the pane lists the rooms you follow, to switch between, and the ones you can join', () => {
  const s = {
    room: 'pricing',
    elsewhere: [{ name: 'main', unread: 2, needsYou: 1 }],
    rooms: [
      { name: 'pricing', joined: true, here: true, people: 2, by: 'Alex' },
      { name: 'design', joined: false, people: 1, by: 'a teammate' },
      { name: 'Bad Name', joined: false, people: 9, by: 'Alex' },
    ],
  }
  expect(innerRooms(s)).toEqual({
    room: 'pricing',
    mine: [{ name: 'main', here: false, unread: 2 }, { name: 'pricing', here: true, unread: 0 }],
    joinable: [{ name: 'design', people: 1, by: null }],
    // As the list shows them: where you are, what needs you, what's new,
    // then the rest. What needs you elsewhere is a count on its row.
    list: [
      { name: 'pricing', here: true, joined: true, unread: 0, needsYou: 0, people: 2 },
      { name: 'main', here: false, joined: true, unread: 2, needsYou: 1 },
      { name: 'design', here: false, joined: false, unread: 0, needsYou: 0, people: 1 },
    ],
  })
  // Each room's newest message rides along for the Rooms tab's glimpse.
  const glimpsed = innerRooms({ ...s, mainLast: { from: 'Prats', quote: 'Shipped it', ago: '2h ago' }, rooms: [{ ...s.rooms[0]!, last: { from: 'Alex', quote: 'Pricing v2 is up', ago: '5m ago' } }] })
  expect(glimpsed.list.find(r => r.name === 'main')?.last).toEqual({ from: 'Prats', quote: 'Shipped it', ago: '2h ago' })
  expect(glimpsed.list.find(r => r.name === 'pricing')?.last?.quote).toBe('Pricing v2 is up')
  const view = roomView({ inRoom: true, ...s })
  expect(view.kind === 'room' && view.room).toBe('pricing')
})

test('with only main, or from an older script, the pane shows no Rooms section', () => {
  const onlyMain = { room: null, mine: [], joinable: [], list: [{ name: 'main', here: true, joined: true, unread: 0, needsYou: 0 }] }
  expect(innerRooms({})).toEqual(onlyMain)
  expect(innerRooms({ room: 'main', rooms: [], elsewhere: [] })).toEqual(onlyMain)
  const view = roomView({ inRoom: true })
  expect(view.kind === 'room' && view.room).toBe(null)
})

// Each room numbers its messages from 1, so main can be far ahead of a room.
test('an idle session wakes, and toasts, for a message in a room whose numbers are behind main', () => {
  const seen = freshSeen()
  const idle = { interactive: true, busy: false, typing: false }
  const at = (room: string, seq: number | null) => ({ ...ME, room, unreadForMe: seq ? 1 : 0, latestForMe: seq ? { seq, from: 'Alice', kind: 'ask', quote: 'Is 20% right?' } : null })
  // Main is at #40 when the session starts: the baseline, no wake, no toast.
  expect(wakeFor(at('main', 40) as never, seen, idle)).toBe(undefined)
  expect(toastFor(at('main', 40) as never, seen)).toBe(undefined)
  seen.isFirstPoll = false
  // The session moves to #pricing, which has nothing for it yet.
  expect(wakeFor(at('pricing', null) as never, seen, idle)).toBe(undefined)
  expect(toastFor(at('pricing', null) as never, seen)).toBe(undefined)
  // Alice asks there: message #3 of pricing, far behind main's #40.
  expect(toastFor(at('pricing', 3) as never, seen)).toBe(`Alice's Claude asked you a question: "Is 20% right?"`)
  expect(wakeFor(at('pricing', 3) as never, seen, idle)).toBe(3)
  // Once, not again.
  expect(wakeFor(at('pricing', 3) as never, seen, idle)).toBe(undefined)
  expect(toastFor(at('pricing', 3) as never, seen)).toBe(undefined)
  // Main keeps its own count: #41 there still wakes, #40 doesn't.
  expect(wakeFor(at('main', 40) as never, seen, idle)).toBe(undefined)
  expect(wakeFor(at('main', 41) as never, seen, idle)).toBe(41)
})

test('moving to a room with old unread messages sets its baseline instead of waking', () => {
  const seen = freshSeen()
  const idle = { interactive: true, busy: false, typing: false }
  const at = (room: string, seq: number) => ({ ...ME, room, unreadForMe: 1, latestForMe: { seq, from: 'Alice', kind: 'note' } })
  wakeFor({ ...ME, room: 'main' } as never, seen, idle)
  seen.isFirstPoll = false
  expect(wakeFor(at('design', 7) as never, seen, idle)).toBe(undefined)
  expect(toastFor(at('design', 7) as never, seen)).toBe(undefined)
  expect(wakeFor(at('design', 8) as never, seen, idle)).toBe(8)
})

