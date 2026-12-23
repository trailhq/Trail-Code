import { expect, test } from 'claude-code/testing'
import { innerRooms, roomView } from '../hooks/room-scene'
import { elsewhereToasts, freshSeen, headline, layout, lineText, toastFor, wakeFor } from '../hooks/statusline'

// Rooms inside a coffeehouse: what the line above the prompt and the room
// pane say of the room this folder is in and of the others it follows.

const ME = { inRoom: true, name: 'Prathamesh', connected: true, others: ['Alex'], active: ['Alex'] }
const line = (s: object) => lineText(layout(headline(s as never)!))

test('in a coffeehouse with only main, the line says nothing of rooms', () => {
  expect(line({ ...ME, room: 'main', elsewhere: [] })).toBe('☕️ ● Active: Alex · all caught up')
  expect(line(ME)).toBe('☕️ ● Active: Alex · all caught up')
})

test('the line names the room this folder is in and counts what is new in the others', () => {
  expect(line({ ...ME, room: 'main', elsewhere: [{ name: 'pricing', unread: 3, forMe: 0 }] })).toBe('☕️ ● #main · Active: Alex · all caught up · 3 new in pricing')
  expect(line({ ...ME, room: 'pricing', freshCount: 2, elsewhere: [{ name: 'main', unread: 0, forMe: 0 }] })).toBe('☕️ ✉ #pricing · 2 new · Active: Alex')
  expect(
    line({ ...ME, room: 'pricing', elsewhere: [{ name: 'main', unread: 1, forMe: 0 }, { name: 'design', unread: 4, forMe: 0 }, { name: 'ops', unread: 2, forMe: 0 }] }),
  ).toBe('☕️ ● #pricing · Active: Alex · all caught up · 1 new in main · 4 new in design · +1 rooms')
})

// With Needs you the line counts nothing new: another room shows only what
// needs the person there, and a room with only news shows nothing.
test('with Needs you, the line counts what needs you in the other rooms, not what is new there', () => {
  const s = { ...ME, room: 'main', needsYouCount: 0, freshCount: 4, elsewhere: [{ name: 'pricing', unread: 3, forMe: 1, needsYou: 2 }, { name: 'design', unread: 5, forMe: 0, needsYou: 0 }] }
  const text = line(s)
  expect(text).toContain('2 for you in pricing')
  expect(text).not.toContain('new')
  expect(text).not.toContain('design')
})

test('a room whose question leads the line is not counted again after it', () => {
  const s = { ...ME, room: 'main', needsYouCount: 0, elsewhere: [{ name: 'pricing', unread: 1, forMe: 1, needsYou: 1, ask: { from: 'Priya', quote: 'Annual plan?' } }, { name: 'ops', unread: 2, forMe: 1, needsYou: 1 }] }
  const text = line(s)
  expect(text).toContain('Priya asked you in pricing')
  expect(text).not.toContain('for you in pricing')
  expect(text).toContain('1 for you in ops')
})

test('a question put to you in another room leads the line, and says how to get there', () => {
  const s = { ...ME, room: 'main', elsewhere: [{ name: 'pricing', unread: 2, forMe: 1, ask: { from: 'Alex', quote: 'Is 20% right?' } }] }
  expect(line(s)).toBe('☕️ ↩ #main · Alex asked you in pricing: "Is 20% right?" · /room pricing · 2 new in pricing · Active: Alex')
  // A question in the room you are in still comes first.
  expect(line({ ...s, waitingOnMe: [{ who: 'Shrish', quote: 'Which branch?' }] })).toMatch(/^☕️ ↩ #main · Shrish asked you: "Which branch\?"/)
})

test('the count for the other rooms stays when the line is cut to fit', () => {
  const s = { ...ME, room: 'pricing', elsewhere: [{ name: 'main', unread: 3, forMe: 0 }], waitingOn: [{ who: ['Alex'], quote: 'long question that takes room', seen: false }] }
  expect(lineText(layout(headline(s as never)!, 44))).toContain('3 new in main')
})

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

test('alone in a new room, the line says to tell main about it, not to invite someone', () => {
  const alone = { inRoom: true, name: 'Me', connected: true, others: [], active: [], memberCount: 1 }
  const h = headline({ ...alone, room: 'pricing', elsewhere: [{ name: 'main', unread: 0, forMe: 0 }] } as never)!
  expect(lineText(layout(h))).toBe('☕️ ○ #pricing · Just you in this room so far · tell main about #pricing')
  expect(h.action).toBe(undefined)
  // In main, a coffeehouse of one still leads with the invite.
  expect(headline({ ...alone, room: 'main' } as never)!.action).toBe('Invite a teammate')
  // Once the note has gone to main, the line stops asking for it.
  const told = headline({ ...alone, room: 'pricing', apart: 2, toldMain: true } as never)!
  expect(lineText(layout(told))).toBe('☕️ ○ #pricing · Just you in this room so far')
  // In a coffeehouse of one, main is empty too: the next step is an invite.
  expect(headline({ ...alone, room: 'pricing', apart: 0 } as never)!.action).toBe('Invite a teammate')
})

// Someone who joined and hasn't said anything is arriving: the line says
// where they are and who's around, and its button drafts their hello.
test('a newcomer who has said nothing is greeted, with who is around and Say hi', () => {
  const joiner = { inRoom: true, name: 'Vidushi', connected: true, roomName: 'assign', creator: false, saidSomething: false, memberCount: 1 }
  const at = (s: object) => headline({ ...joiner, ...s } as never)!
  expect(lineText(layout(at({ others: ['JP', 'Shivansh', 'Mushir', 'Nupur', 'Suraj'], active: ['JP', 'Shivansh', 'Mushir', 'Nupur', 'Suraj'] })))).toBe('☕️ You joined assign on Coffeehouse · JP, Shivansh and 3 more are active')
  expect(lineText(layout(at({ others: ['Maya'], active: ['Maya'] })))).toBe('☕️ You joined assign on Coffeehouse · Maya is active')
  expect(lineText(layout(at({ others: [], active: [], members: [{ name: 'Vidushi', me: true }, { name: 'Maya', state: 'offline' }] })))).toBe("☕️ You joined assign on Coffeehouse · Maya is offline, they'll see your hello later")
  const many = [{ name: 'Vidushi', me: true }, ...Array.from({ length: 12 }, (_, i) => ({ name: `P${i}`, state: 'offline' }))]
  expect(lineText(layout(at({ others: [], active: [], members: many })))).toBe('☕️ You joined assign on Coffeehouse · 12 people, nobody online right now')
  expect(lineText(layout(at({ others: [], active: [], roomName: null })))).toBe('☕️ You joined Coffeehouse · nobody online right now')
  const h = at({ others: [], active: [] })
  expect(h.action).toBe('Say hi')
  expect(h.hello).toBe(true)
  // The name is drawn bold, so it reads as a name.
  expect(h.strong).toBe('assign')
  expect(at({ others: [], active: [], roomName: null }).strong).toBe(undefined)
  // Once they've said something, the greeting is gone.
  expect(lineText(layout(at({ others: ['Maya'], active: ['Maya'], saidSomething: true })))).toBe('☕️ ● Active: Maya · all caught up')
})

test('"Just you so far, invite a teammate" is only for whoever started the coffeehouse', () => {
  const alone = { inRoom: true, name: 'Me', connected: true, others: [], active: [], memberCount: 1, saidSomething: true }
  expect(headline({ ...alone, creator: true } as never)!.action).toBe('Invite a teammate')
  expect(headline({ ...alone, creator: false } as never)!.action).toBe(undefined)
  // An older script, which doesn't say who started it, keeps the invite.
  expect(headline(alone as never)!.action).toBe('Invite a teammate')
})

test('a question to the whole room shows on the line, not "all caught up"', () => {
  const s = { ...ME, roomAsks: [{ who: 'Akanksha', quote: 'could you verify the December data' }] }
  expect(line(s)).toBe('☕️ ↩ Akanksha asked the room: "could you verify the December data" · Active: Alex')
  expect(line({ ...ME, roomAsks: [{ who: 'Akanksha', quote: 'a' }, { who: 'Rushil', quote: 'b' }] })).toBe('☕️ ↩ Akanksha, Rushil asked the room · Active: Alex')
  // A question to me by name still comes first.
  expect(line({ ...s, waitingOnMe: [{ who: 'Shrish', quote: 'Which branch?' }] })).toMatch(/^☕️ ↩ Shrish asked you/)
})
