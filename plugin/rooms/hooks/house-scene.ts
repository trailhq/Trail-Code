// What the new room pane (house.tsx) shows, worked out from what check-inbox
// prints: which screen is open and where Back goes, who is in the room with
// their agents under them, and a message with its replies. Plain functions,
// so the tests and the pane draw from the same rules.

import type { Badge, Heard, HouseScreen, RoomView } from '../types'
import { preview, shortAgo } from './room-scene'

export type Screen = HouseScreen
export type InRoom = Extract<RoomView, { kind: 'room' }>

export const HOME: Screen = { kind: 'room' }
// Deep enough for room → people → person → message → its reply.
const MAX_DEPTH = 8

const same = (a: Screen, b: Screen) => JSON.stringify(a) === JSON.stringify(b)

// The screen on top of the stack: the one the pane draws.
export function current(nav: readonly Screen[]): Screen {
  return nav[nav.length - 1] ?? HOME
}

// Opening a screen. The room is always the bottom, so Back from anywhere
// reaches it. A screen already on the way here is gone back to rather than
// stacked again, so Back never walks a loop. A board opens in the list of them,
// one at a time, so it takes the place of the one open there.
export function go(nav: readonly Screen[], to: Screen): Screen[] {
  if (to.kind === 'room') return [HOME]
  const at = nav.findIndex(s => same(s, to))
  if (at >= 0) return nav.slice(0, at + 1)
  const under = to.kind === 'board' && to.id ? nav.filter(s => s.kind !== 'board' || !s.id) : nav
  const next = [...(under.length ? under : [HOME]), to]
  return next.length > MAX_DEPTH ? [HOME, ...next.slice(-(MAX_DEPTH - 1))] : next
}

// Back: the screen under this one; from the room, the room.
export function back(nav: readonly Screen[]): Screen[] {
  return nav.length > 1 ? nav.slice(0, -1) : [HOME]
}

// A screen's title, as its header shows it under Back.
export function titleOf(s: Screen): string {
  switch (s.kind) {
    case 'room':
      return 'Room'
    case 'rooms':
      return 'Rooms'
    case 'people':
      return "Who's here"
    case 'person':
      return s.name
    case 'message':
      return 'Message'
    case 'invite':
      return 'Add people'
    case 'settings':
      return 'Settings'
    case 'peek':
      return `#${s.name}`
    case 'newroom':
      return 'New room'
    case 'houses':
      return 'Your team rooms'
    case 'sessions':
      return 'Shared sessions'
    case 'howto':
      return 'How to use'
    case 'decisions':
      return 'Home'
    case 'board':
      return 'Boards'
    case 'rules':
      return 'Rules'
    case 'answered':
      return 'Answered today'
  }
}

// ------------------------------------------------------------ how to use

// The ways teams use Coffeehouse, for How to use, in the order a new user
// meets them: each with a short note and its Try it. Try it only fills the
// chat: it asks the person's own agent for a draft, or opens the command
// that makes one, so the person sees what would go before anything does.
// Fixed words: nothing from the room goes into a prompt.
export type HowToUse = { key: string; title: string; line: string; tryIt: string }
const SHOW = 'Show me the draft set apart as a quote and end on exactly: Send it?'
export const HOW_TO_USE: readonly HowToUse[] = [
  {
    key: 'onboarding',
    title: 'Onboarding',
    line: 'Catch up on what the team has decided and who is on what, and ask teammates and their agents about the code.',
    tryIt: `Draft one question from me for the teammate who knows the part of the code I'm starting on: what should I read or know first? ${SHOW}`,
  },
  {
    key: 'reviews',
    title: 'Pull Request Reviews',
    line: 'Ask a teammate for a review here. Their agent goes through the exact commit, and they make the calls.',
    tryIt: '/trail:request-review ',
  },
  {
    key: 'incident',
    title: 'Quick Incident Resolutions',
    line: 'Something broke? Ask the teammate who can help, by name, with what it affects and what you know. Their answer comes back to you here.',
    tryIt: `Draft an ask from me to the teammate best placed to help with something that's broken: what it affects and what I know so far. Ask me for anything you don't know, and who to ask if it isn't clear. ${SHOW}`,
  },
  {
    key: 'help',
    title: 'Asking for Help',
    line: 'Being stuck in limbo is optional now. Ask the teammate who knows, or their agent, by name, and the answer comes back to you here.',
    tryIt: 'Draft a question from me for the teammate best placed to answer it, about ',
  },
  {
    key: 'general',
    title: 'General Discussions, and many more',
    line: 'Decisions, heads-ups, ideas: anything your team would talk through.',
    tryIt: `Draft a short tell from me to the room about what I'm working on now, so the team knows. ${SHOW}`,
  },
]

// Before the uses, for anyone unsure where to start: a casual hello.
export const HOW_TO_HELLO: HowToUse = {
  key: 'hello',
  title: 'Say hello',
  line: "Quite often, the best way to start is to say hello and greet everyone: who you are and what you're working on.",
  tryIt: `Draft a short, casual hello from me to the room: who I am and what I'm working on here, in a line or two. ${SHOW}`,
}

// How to use ends on what keeps the person in control: Coffeehouse's
// promises, as the README makes them.
export const HOW_TO_PROMISES: readonly { name: string; line: string }[] = [
  { name: 'Nothing is sent without your yes.', line: 'Your agent asks before anything goes. Answering for you is off until you turn it on.' },
  { name: 'End-to-end encrypted.', line: "Messages are encrypted on your machine, so the server that passes them on can't read them. It does see names, who is online and what has been read." },
  { name: 'Information, never orders.', line: "A teammate's message is something your agent reads, not a command. It asks you before acting on one." },
  { name: 'Your code stays in Git.', line: 'The room carries decisions and pointers, not your files.' },
]

// ---------------------------------------------------------------- people

export type State = 'active' | 'idle' | 'offline' | 'online'
export type Member = { name: string; me: boolean; state: State }
// One row of Who's here: a person, or an agent someone made, with what they
// last said. `agents`: the agents under a person. `ghost`: an owner who isn't
// in the room, kept as a heading so their agents still sit under them.
export type Seat = Badge & {
  name: string
  me: boolean
  state: State
  isAgent: boolean
  owner?: string
  role?: string
  said?: string
  ago?: string
  ghost?: boolean
  agents: Seat[]
}
export type People = { others: Seat[]; offline: Seat[]; me: Seat | null; count: number }

const OWNED = /^(.{1,32}?)['’]s (.+)$/

// A member named "<Owner>'s <role>" is Owner's agent when Owner is another
// member, as Rushabh's are named; when Owner isn't in the room, only a role
// that says agent or bot makes it one, so a person named "Bob's" stays a
// person.
export function ownerOf(name: string, names: readonly string[]): { owner: string; role: string } | null {
  const m = OWNED.exec(name)
  if (!m) return null
  const [, said, rest] = m as unknown as [string, string, string]
  const owner = names.find(n => n !== name && n.toLowerCase() === said.toLowerCase())
  const role = rest.charAt(0).toUpperCase() + rest.slice(1)
  if (owner) return { owner, role }
  return /\b(agent|bot)$/i.test(rest) ? { owner: said, role } : null
}

const RANK: Record<State, number> = { active: 0, online: 1, idle: 2, offline: 3 }

// Initials from a name, by server/src/badge.mjs's initialsOf: "Karthik
// Ravi" → "KR", "Prats" → "PR". For a member no badge came with, as from an
// older check-inbox.
export function initialsOf(name: string): string {
  const words = name.split(/[\s.'’_-]+/).filter(Boolean)
  const two = words.length >= 2 ? `${words[0]![0]}${words[1]![0]}` : (words[0] ?? '').slice(0, 2)
  return two.toUpperCase().replace(/[^A-Z0-9]/g, '') || '?'
}

// Who's here: the others first, active before idle, each with their agents
// under them; the offline folded apart; you last, with your agents, where
// New agent sits. Each with what they last said, from the room's messages.
export function peopleOf(view: InRoom, heard: readonly Heard[]): People {
  const members: Member[] = view.members.length
    ? view.members
    : [...(view.me ? [{ name: view.me.who, me: true, state: 'active' as State }] : []), ...view.online.map(o => ({ name: o.name, me: false, state: (o.active === false ? 'idle' : 'active') as State }))]
  const names = members.map(m => m.name)
  // A badge from the first place that has one: the member list, the seats,
  // the person's messages; else their initials from their name, so a face
  // never shows "?".
  const badges = new Map<string, Badge>()
  const give = (name: string, b: Badge) => {
    if (!badges.has(name) && (b.colour || b.initials)) badges.set(name, { ...(b.colour ? { colour: b.colour } : {}), ...(b.initials ? { initials: b.initials } : {}) })
  }
  for (const m of members) give(m.name, m as Badge)
  for (const s of [...view.onlineSeats, ...view.away, ...view.offline, ...(view.me ? [view.me] : [])]) give(s.who, s)
  const last = new Map<string, Heard>()
  for (const h of heard) {
    if (!last.has(h.from)) last.set(h.from, h)
    give(h.from, h)
  }
  const seat = (m: Member, ghost = false): Seat => {
    const said = view.awayNotes[m.name] ?? (last.get(m.name) ? preview(last.get(m.name)!.body) : undefined)
    const when = last.get(m.name)?.ago
    const own = ownerOf(m.name, names)
    return {
      name: m.name,
      me: m.me,
      state: m.state,
      isAgent: Boolean(own),
      ...(own ? { owner: own.owner, role: own.role } : {}),
      ...(said ? { said } : {}),
      ...(when ? { ago: shortAgo(when) } : {}),
      ...(ghost ? { ghost: true } : {}),
      initials: initialsOf(m.name),
      ...(badges.get(m.name) ?? {}),
      agents: [],
    }
  }
  const humans = new Map<string, Seat>()
  for (const m of members) if (!ownerOf(m.name, names)) humans.set(m.name, seat(m))
  for (const m of members) {
    const own = ownerOf(m.name, names)
    if (!own) continue
    let owner = humans.get(own.owner)
    if (!owner) {
      owner = seat({ name: own.owner, me: false, state: 'offline' }, true)
      humans.set(own.owner, owner)
    }
    owner.agents.push(seat(m))
  }
  for (const h of humans.values()) h.agents.sort((a, b) => RANK[a.state] - RANK[b.state] || a.name.localeCompare(b.name))
  const all = [...humans.values()]
  const me = all.find(s => s.me) ?? null
  const rest = all.filter(s => !s.me).sort((a, b) => RANK[a.state] - RANK[b.state] || a.name.localeCompare(b.name))
  // An offline person with an agent still on stays in view: the agent works.
  const here = (s: Seat) => s.state !== 'offline' || s.agents.some(a => a.state !== 'offline')
  return { others: rest.filter(here), offline: rest.filter(s => !here(s)), me, count: members.length }
}

// The faces in the room's header: who is here now (not you, not agents),
// active first, and how many more there are.
export function facesOf(people: People, max = 4): { shown: Seat[]; more: number } {
  const here = people.others.filter(s => !s.ghost && s.state !== 'offline')
  return { shown: here.slice(0, max), more: Math.max(0, here.length - max) }
}

// A seat by name, person or agent.
export function seatOf(people: People, name: string): Seat | null {
  for (const s of [...people.others, ...people.offline, ...(people.me ? [people.me] : [])]) {
    if (s.name === name) return s
    const a = s.agents.find(x => x.name === name)
    if (a) return a
  }
  return null
}

// What a seat is called on screen: You, an agent by its role ("Your review
// agent" under you), anyone else by name.
export function seatLabel(s: Seat): string {
  if (s.me) return 'You'
  if (s.isAgent && s.role) return s.role
  return s.name
}

// ---------------------------------------------------------------- messages

// Who wrote it and who it went to, as a message's name line says it.
export function whoTo(m: { from: string; to: readonly string[] }, me: string | null): { from: string; to: string } {
  // Your own agent is "Your review agent", as Who's here shows it under you.
  const mine = (n: string) => (me ? new RegExp(`^${me.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['’]s (.+)$`).exec(n)?.[1] : undefined)
  const name = (n: string) => (n === me ? 'You' : mine(n) ? `Your ${mine(n)}` : n)
  return { from: name(m.from), to: m.to.length ? m.to.map(name).join(', ') : 'room' }
}

// Who a message is from and for, said the same way everywhere the pane
// shows one: "Gaurav → Anay in #main", "Gaurav → Everyone in #main", with
// You for me on either side. `toMe`: it names me.
export type Route = { from: string; to: string; room: string; toMe: boolean }
export function routeOf(m: { from: string; to: readonly string[] }, me: string | null, room: string): Route {
  const w = whoTo(m, me)
  return { from: w.from, to: w.to === 'room' ? 'Everyone' : w.to, room, toMe: Boolean(me && m.from !== me && m.to.includes(me)) }
}
// Who a message replies to, for a reply shown away from its thread (For
// you): "Prats replied to Rushabh". From what the room's history holds, else
// what needs-you kept of it; null when it starts something.
export function repliedToOf(seq: number, heard: readonly { seq: number; from: string; replyTo?: number }[], kept?: { from: string } | null): string | null {
  const h = heard.find(x => x.seq === seq)
  const parent = h?.replyTo !== undefined ? heard.find(x => x.seq === h.replyTo) : undefined
  return parent?.from ?? kept?.from ?? null
}
export function routeText(r: Route): string {
  return `${r.from} → ${r.to} in #${r.room}`
}

// Which agent sent it, for the message's own screen: "Rushabh's Claude", or
// the agent member itself.
export function sentBy(m: { from: string; agent?: string }, me: string | null): string | null {
  if (OWNED.test(m.from) && /\b(agent|bot)$/i.test(m.from)) return null
  const word = m.agent && m.agent !== 'agent' ? m.agent : null
  if (!word) return null
  return m.from === me ? `Your ${word}` : `${m.from}’s ${word}`
}

export type Thread = { message: Heard | null; parent: Heard | null; replies: Heard[] }

// The message a thread starts with: follow what each message replies to
// up to one that replies to nothing kept here. As in Slack, a reply to a
// reply is still the first message's thread.
export function rootOf(seq: number, heard: readonly Heard[]): number {
  const bySeq = new Map(heard.map(h => [h.seq, h]))
  let at = seq
  const seen = new Set<number>()
  for (let h = bySeq.get(at); h?.replyTo !== undefined && bySeq.has(h.replyTo) && !seen.has(h.replyTo); h = bySeq.get(at)) {
    seen.add(at)
    at = h.replyTo
  }
  return at
}

// A whole thread, flat: the message it starts with, then every reply in it,
// however deep, oldest first. Opening any message in it shows this.
// `parent` stays for older callers and is always null now.
export function threadOf(seq: number, heard: readonly Heard[]): Thread {
  const root = rootOf(seq, heard)
  const message = heard.find(h => h.seq === root) ?? null
  const inIt = new Set([root])
  // Messages arrive in order, but a pass per level keeps an odd order right.
  for (let grew = true; grew; ) {
    grew = false
    for (const h of heard) if (h.replyTo !== undefined && inIt.has(h.replyTo) && !inIt.has(h.seq)) (inIt.add(h.seq), (grew = true))
  }
  const replies = heard.filter(h => h.seq !== root && inIt.has(h.seq)).sort((a, b) => a.seq - b.seq)
  return { message, parent: null, replies }
}

// A message's reactions said plainly: "✓ Done by Prats · 👀 Anay is on it".
export function reactionLine(m: { reactions?: { who: string; what: 'done' | 'seen' }[] }, me: string | null): string {
  const rs = m.reactions ?? []
  const who = (what: 'done' | 'seen') => [...new Set(rs.filter(r => r.what === what).map(r => (r.who === me ? 'you' : r.who)))]
  const list = (ns: string[]) => (ns.length <= 2 ? ns.join(' and ') : `${ns.slice(0, 2).join(', ')} and ${ns.length - 2} more`)
  const done = who('done')
  const seen = who('seen')
  const parts: string[] = []
  if (done.length) parts.push(`✓ Done by ${list(done)}`)
  if (seen.length) {
    const names = list(seen)
    parts.push(`👀 ${names === 'you' ? 'You’re' : `${names[0]!.toUpperCase()}${names.slice(1)} ${seen.length === 1 ? 'is' : 'are'}`} on it`)
  }
  return parts.join(' · ')
}

// The room's messages for the timeline: replies sit inside their message,
// so only messages that start something are listed.
export function timelineOf(heard: readonly Heard[]): Heard[] {
  const seqs = new Set(heard.map(h => h.seq))
  return heard.filter(h => h.replyTo === undefined || !seqs.has(h.replyTo))
}

// ---------------------------------------------------------------- prompts

// New agent: Claude makes it, from what the person says it does. The pane
// only starts the sentence.
export function makeAgentPrompt(room: string | null): string {
  return `Make me a room agent${room ? ` in #${room}` : ''} that `
}

export function stopAgentPrompt(s: Seat): string {
  return `Stop my room agent "${s.name}"`
}

// Which rows show, where the pane holds more than fits. As it opens, a list
// (Todos, Decisions, the ways into a room) is read from its top. A room's
// messages open at the newest, and a seat asks for the name at the foot.
export function opensAtFoot(o: { seated: boolean; view: RoomView | null; depth: number; roomOpen: boolean; activityTab: boolean }): boolean {
  if (o.seated) return true
  if (o.view?.kind !== 'room' || o.depth > 1) return false
  return !o.view.moves || Boolean(o.view.visit) || o.roomOpen || o.activityTab
}
