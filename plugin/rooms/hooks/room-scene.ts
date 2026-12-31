import type { AgentWaiting, Ask, Board, Feed, FeedDecision, FeedDone, FeedSource, FeedTodo, Fresh, Heard, Moves, NeedsYou, OtherHouse, PersonWork, RoomView, Rules, Seat, SentForYou, SessionQuestion, SharedHere, SharedSessions, Trace, VisitHere } from '../types'

import { reviewsAskedOf } from './github-asks'
import { testVersionOf } from './test-bar'
import type { ReadFrom } from './latest'

// The room pane's view of the room, apart from the engine so it can be tested
// alone: who is here, what was said and what needs you. Each person is drawn
// as their badge, initials on their own colour (no agent's mascot: the room
// is for every agent). Teammates' words are their own, shown to the person
// and never put in a prompt.

// The room as check-inbox.mjs's `status` prints it; only what the pane reads.
// `agent`: the agent their latest message came from, one of agentName's few
// words; `colour` and `initials`: their badge.
export type Person = {
  name: string
  online: boolean
  active?: boolean
  said: string
  ago: string
  minutes?: number
  me?: boolean
  more?: number
  moreOffline?: number
  agent?: string
  colour?: string
  initials?: string
}
export type Status = {
  inRoom: boolean
  // The last messages, as `history` prints them, and the files it was all read
  // from (latest.ts). Absent from older scripts.
  heard?: Heard[]
  readFrom?: ReadFrom
  name?: string
  // The room's own name, and this session's folder's (absent from older
  // scripts): the pane's header shows the first it has.
  roomName?: string | null
  // The rooms inside the coffeehouse (absent from older scripts): the one
  // this folder is in, what is new in the others it follows, and all of them.
  room?: string
  elsewhere?: { name: string; unread: number; forMe?: number; needsYou?: number }[]
  // private: only its members see it; keyless: this device has no key for it yet.
  rooms?: { name: string; joined: boolean; here?: boolean; people?: number; by?: string; at?: number; private?: boolean; keyless?: boolean; last?: LastSaid }[]
  // main's newest message, for the pane's glimpse of it.
  mainLast?: LastSaid
  // The room this folder was in when someone archived it (it is in main
  // now), until the pane has said so. Absent from an older script.
  archivedFrom?: string | null
  // Everyone in the room this session is in, me first, and how many members
  // of the coffeehouse aren't in it.
  members?: { name: string; me?: boolean; state?: string; colour?: string; initials?: string }[]
  apart?: number
  folder?: string | null
  connected?: boolean
  others?: string[]
  // Who of `others` had a turn in the last ten minutes; null or absent when
  // the relay doesn't tell active from idle.
  active?: string[] | null
  people?: Person[]
  // Questions waiting on me: the ones that need me, and the ones I set aside.
  questions?: Ask[]
  later?: Ask[]
  needsYou?: NeedsYou[]
  moves?: Moves
  // What went out today without a question first, newest first (auto).
  // Absent from an older script.
  sentForYou?: SentForYou[]
  sentForYouCount?: number
  work?: Record<string, PersonWork>
  needsYouCount?: number
  // What came in since I last pressed Mark all read.
  fresh?: Fresh[]
  freshCount?: number
  freshUpTo?: number | null
  // Every new message's number (absent from older versions of the script).
  freshSeqs?: number[]
  // The answers to me the line above the prompt still says came; the notes
  // to me that are none have no number (absent from older scripts).
  replies?: { seq?: number }[]
  notesForMe?: { seq?: number }[]
  // Each away teammate's note, by name.
  awayNotes?: Record<string, string>
  // Who spoke this week and is offline now, with their last words (absent
  // from older scripts).
  offline?: { name: string; said: string; ago: string; minutes?: number; agent?: string; colour?: string; initials?: string }[]
  // How many people the room has, online or not (absent from older scripts).
  memberCount?: number
  // How many questions are waiting on me in all, set aside ones included;
  // `questions` and `later` hold the first few.
  toAnswer?: number
  // How many need me, set-aside ones left out (absent from older scripts).
  needCount?: number
  // Public or private, as the relay says (absent from older scripts: public).
  visibility?: 'public' | 'private'
  // Who came into the coffeehouse for the first time a little while ago.
  joined?: { name: string; at: number }[]
  // Whose invite I joined with, when the invite said.
  invitedBy?: string
  // My questions nobody has answered yet, and who each is addressed to.
  waitingOn?: { who: string[] }[]
  // How many messages new to me each teammate sent.
  unreadFrom?: Record<string, number>
  // A hand-over of the coffeehouse (absent from older scripts): an offer to
  // me, my own offer waiting on someone, and the last one made, until this
  // folder's pane has said it.
  handOverToYou?: { from?: unknown; at?: unknown } | null
  handOverPending?: { to?: unknown; at?: unknown } | null
  handedOver?: { from?: unknown; to?: unknown; at?: unknown } | null
  // The person's other coffeehouses, quiet ones too (absent from older
  // scripts, and when there is none).
  // `home`: this folder's own, listed while the pane shows another.
  // `here`: a repo in the folder this session works in.
  houses?: { house?: unknown; forMe?: unknown; ask?: { from?: unknown; room?: unknown; quote?: unknown } | null; home?: unknown; kind?: unknown; here?: unknown }[]
  // The coffeehouse shown, when the pane asked for another one.
  lookingAt?: unknown
  // The test version of Trail this is (test-bar.tsx). Absent in a release.
  test?: unknown
  // That coffeehouse is one made for a session the person shared.
  shared?: unknown
  // How the person's messages go out, and whether questions are answered
  // here without them.
  mode?: unknown
  autoAnswer?: unknown
  // The person's own sessions that wait on them, and what answers for them
  // here (absent from older scripts).
  agentsWaiting?: unknown
  sessionQuestions?: unknown
  // Which session of theirs sent each of their messages in this room.
  traces?: unknown
  // Reviews asked of the person on GitHub (github-asks.ts).
  reviewsAsked?: unknown
  rules?: unknown
  // The person's own list and what waits on them elsewhere, from their
  // feed folder (server/src/feed.mjs); absent from older scripts.
  feed?: unknown
  // The house's boards (server/src/board.mjs); absent from older scripts.
  board?: unknown
  // That session, or the one of someone else's that coffeehouse is; and every
  // session shared or visited.
  share?: unknown
  visit?: unknown
  sessions?: { shared?: unknown; visiting?: unknown }
  // The switcher moved this session here: the folder's own coffeehouse.
  ownHouse?: unknown
  moved?: unknown
}

// A name the pane may show from a hand-over: plain only, as check-inbox and
// the relay client already keep them.
const HAND_NAME = /^[A-Za-z0-9 .'_-]{1,32}$/
const handName = (v: unknown): v is string => typeof v === 'string' && HAND_NAME.test(v)
const handAt = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

// The last hand-over of the coffeehouse in a status, its names plain, or null.
export function handedOverIn(s: { handedOver?: { from?: unknown; to?: unknown; at?: unknown } | null }): { from: string; to: string; at: number } | null {
  const h = s.handedOver
  return h && handName(h.from) && handName(h.to) && handAt(h.at) ? { from: h.from, to: h.to, at: h.at } : null
}

// How many waiting questions get a card of their own; the rest are counted.
export const MAX_ASKS = 2

// "39m ago" → "39m", "just now" → "now".
export function shortAgo(ago: string): string {
  return ago === 'just now' ? 'now' : ago.replace(/ ago$/, '')
}

// `active`: who had a turn in the last ten minutes, or null where the relay
// doesn't tell active from idle.
type Marks = { fresh: Set<string>; waited: Set<string>; active: Set<string> | null }

function seat(p: Person, marks: Marks, who = p.name): Seat {
  return {
    who,
    name: p.name,
    ...(p.agent ? { agent: p.agent } : {}),
    ...(p.colour ? { colour: p.colour } : {}),
    ...(p.initials ? { initials: p.initials } : {}),
    said: p.said,
    ago: shortAgo(p.ago),
    away: !p.online,
    steam: p.online && p.minutes !== undefined && p.minutes < 60,
    fresh: marks.fresh.has(p.name),
    waited: marks.waited.has(p.name),
    // Online and had a turn lately (true), online but idle (false), or not
    // known: offline, or a relay that doesn't say.
    active: p.online && marks.active ? marks.active.has(p.name) : null,
  }
}

// A few names, then how many more: "karan, vinay, Anirudh +2".
export function someNames(names: string[], max = 3): string {
  return names.length <= max ? names.join(', ') : `${names.slice(0, max).join(', ')} +${names.length - max}`
}

// How many rows a message may take in the pane before it is clipped, with a
// press to read the rest.
export const CLIP_ROWS = 5

// How many rows a message takes at `width` columns: each of its lines, wrapped,
// so one long paragraph counts as the rows it fills, not as one line.
export function rowsOf(body: string, width: number): number {
  const w = Math.max(1, width)
  return body.split('\n').reduce((rows, line) => rows + Math.max(1, Math.ceil([...line].length / w)), 0)
}

// A message cut to fit `rows` rows at `width` columns: whole lines while they
// fit, the next one cut at a word and ended with "…", and a code fence left
// open at the cut closed, so the rest doesn't draw as code. `hidden`: how many
// rows were left out.
export function clip(body: string, width: number, rows: number): { text: string; hidden: number } {
  const total = rowsOf(body, width)
  if (total <= rows) return { text: body, hidden: 0 }
  const w = Math.max(1, width)
  const out: string[] = []
  let used = 0
  for (const line of body.split('\n')) {
    const need = rowsOf(line, w)
    if (used + need <= rows) {
      out.push(line)
      used += need
      continue
    }
    const left = rows - used
    if (left > 0) {
      const room = [...line].slice(0, left * w - 1).join('')
      const space = room.lastIndexOf(' ')
      out.push(`${(space > room.length / 2 ? room.slice(0, space) : room).replace(/[\s.,;:!?-]+$/, '')}…`)
    } else if (out.length) {
      out[out.length - 1] = `${out[out.length - 1]}…`
    }
    break
  }
  if (out.filter(l => l.trimStart().startsWith('```')).length % 2) out.push('```')
  return { text: out.join('\n'), hidden: total - rows }
}

// Who said what to whom, as a sentence's parts: "You" for me as the sender
// and "you" among those it went to; `forMe`, it was addressed to me.
export function heardHow(
  from: string,
  kind: string,
  to: string[],
  me: string | undefined,
): { who: string; verb: string; to: string; mine: boolean; forMe: boolean } {
  const mine = me !== undefined && from === me
  const verb = kind === 'ask' ? 'asked' : kind === 'answer' ? 'answered' : 'told'
  const names = to.map(n => (n === me ? 'you' : n))
  return { who: mine ? 'You' : from, verb, to: names.length ? names.join(', ') : 'the room', mine, forMe: !mine && me !== undefined && to.includes(me) }
}

// Who sits where: questions that need you first, as cards, then the ones you
// set aside, then what is new since you looked; then each online
// teammate in the order the store gives (latest first), less those already
// shown asking; then who is online but quiet this week, and who is away, each
// folded into a line; you last.
// A name the header can show: trimmed, and null when there's none.
function named(text: unknown): string | null {
  return typeof text === 'string' && text.trim() !== '' ? text.trim() : null
}

// The rooms inside the coffeehouse, for the pane: the one this folder is in
// (null while the coffeehouse has only main), the ones it follows, to switch
// between, each with what is new there, and the ones it could join.
const ROOM_NAME = /^[a-z0-9][a-z0-9-]{0,31}$/
// needsYou: what needs the person in that room (Needs you there), shown as a
// count on its row; the room's own items show only once it's the one you're in.
// A room's newest message as the rooms list glimpses it.
export type LastSaid = { from: string; quote: string; ago: string }
export type RoomRow = { name: string; here: boolean; joined: boolean; unread: number; needsYou: number; people?: number; last?: LastSaid }
export type InnerRooms = { room: string | null; mine: { name: string; here: boolean; unread: number }[]; joinable: { name: string; people: number; by: string | null }[]; list: RoomRow[] }

// The rooms in the order the list shows them: the one you're in, then the
// ones where something needs you, then the ones with something new, then the
// others you're in, then the rest; in each group the most recently active
// first, main ahead of a tie.
export function orderRooms<T extends { name: string; here: boolean; joined: boolean; unread: number; needsYou?: number; at?: number }>(rooms: T[]): T[] {
  const rank = (r: T) => (r.here ? 0 : (r.needsYou ?? 0) > 0 ? 1 : r.unread > 0 ? 2 : r.joined ? 3 : 4)
  return [...rooms].sort((a, b) => rank(a) - rank(b) || (b.at ?? 0) - (a.at ?? 0) || Number(b.name === 'main') - Number(a.name === 'main') || a.name.localeCompare(b.name))
}
export function innerRooms(s: Pick<Status, 'room' | 'elsewhere' | 'rooms' | 'mainLast'>): InnerRooms {
  const rooms = (s.rooms ?? []).filter(r => ROOM_NAME.test(r.name) && r.name !== 'main')
  const glimpse = (v: unknown): { last?: LastSaid } => {
    const l = v as Partial<LastSaid> | undefined
    return l && typeof l.from === 'string' && typeof l.quote === 'string' && typeof l.ago === 'string' ? { last: { from: l.from.slice(0, 60), quote: l.quote.slice(0, 200), ago: l.ago.slice(0, 20) } } : {}
  }
  if (!rooms.length) return { room: null, mine: [], joinable: [], list: [{ name: 'main', here: true, joined: true, unread: 0, needsYou: 0, ...glimpse(s.mainLast) }] }
  const room = typeof s.room === 'string' && (s.room === 'main' || ROOM_NAME.test(s.room)) ? s.room : 'main'
  const news = new Map((s.elsewhere ?? []).map(e => [e.name, e.unread]))
  const needs = new Map((s.elsewhere ?? []).map(e => [e.name, e.needsYou ?? 0]))
  return {
    room,
    mine: [{ name: 'main', here: room === 'main', unread: news.get('main') ?? 0 }, ...rooms.filter(r => r.joined).map(r => ({ name: r.name, here: r.name === room, unread: news.get(r.name) ?? 0 }))],
    joinable: rooms.filter(r => !r.joined).map(r => ({ name: r.name, people: r.people ?? 0, by: r.by && r.by !== 'a teammate' ? r.by : null })),
    list: orderRooms([
      { name: 'main', here: room === 'main', joined: true, unread: news.get('main') ?? 0, needsYou: needs.get('main') ?? 0, at: 0, ...glimpse(s.mainLast) },
      ...rooms.map(r => ({ name: r.name, here: r.name === room, joined: Boolean(r.joined), unread: r.joined ? (news.get(r.name) ?? 0) : 0, needsYou: r.joined ? (needs.get(r.name) ?? 0) : 0, at: r.at ?? 0, people: r.people ?? 0, ...glimpse(r.last) })),
    ]).map(r => ({ name: r.name, here: r.here, joined: r.joined, unread: r.unread, needsYou: r.needsYou, ...('people' in r ? { people: r.people } : {}), ...(r.last ? { last: r.last } : {}) })),
  }
}

// The other coffeehouses as the pane may show them: plain names and counts
// only, as check-inbox already keeps them. None from an older script.
export function otherHouses(s: Pick<Status, 'houses'>): OtherHouse[] {
  const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)
  return (Array.isArray(s.houses) ? s.houses : []).flatMap(h => {
    const name = text(h?.house, 60)
    // A session the person shared is listed apart (sharedSessions).
    if (!name || h.kind) return []
    const forMe = typeof h.forMe === 'number' && Number.isFinite(h.forMe) && h.forMe > 0 ? Math.floor(h.forMe) : 0
    const from = text(h.ask?.from, 40)
    return [{ name, forMe, ask: from ? { from, room: text(h.ask?.room, 40) ?? 'main', quote: text(h.ask?.quote, 200) ?? '' } : null, ...(h.home === true ? { home: true } : {}), ...(h.here === true ? { here: true } : {}) }]
  })
}

// The person's own sessions that wait on them, as the pane may show them:
// plain words, cut short, and nothing it can't use. None from an older script.
const PLAIN_ID = /^[A-Za-z0-9_-]{1,128}$/
export function agentsWaitingOf(s: Pick<Status, 'agentsWaiting'>): AgentWaiting[] {
  const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.replace(/\s+/g, ' ').trim().slice(0, max) : null)
  const list: unknown[] = Array.isArray(s.agentsWaiting) ? s.agentsWaiting : []
  return list.flatMap(raw => {
    const w = (raw ?? {}) as Record<string, unknown>
    const session = typeof w.session === 'string' && PLAIN_ID.test(w.session) ? w.session : null
    const kind = w.kind === 'permission' || w.kind === 'question' ? w.kind : null
    const message = text(w.message, 160)
    if (!session || !kind || !message || typeof w.at !== 'number' || !Number.isFinite(w.at)) return []
    const folder = text(w.folder, 60)
    const where = text(w.path, 160)
    const chat = typeof w.chat === 'string' && /^local_[A-Za-z0-9-]{1,64}$/.test(w.chat) ? w.chat : null
    const minutes = typeof w.minutes === 'number' && Number.isFinite(w.minutes) && w.minutes > 0 ? Math.floor(w.minutes) : 0
    return [{ session, kind, message, ...(folder ? { folder } : {}), ...(where ? { path: where } : {}), ...(chat ? { chat } : {}), at: w.at, ago: text(w.ago, 20) ?? '', minutes }]
  })
}

// What the person's sessions last asked them, held to the same.
export function sessionQuestionsOf(s: Pick<Status, 'sessionQuestions'>): SessionQuestion[] {
  const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.replace(/\s+/g, ' ').trim().slice(0, max) : null)
  return (Array.isArray(s.sessionQuestions) ? (s.sessionQuestions as unknown[]) : []).flatMap(raw => {
    const q = (raw ?? {}) as Record<string, unknown>
    if (typeof q.chat !== 'string' || !CHAT_ID.test(q.chat) || typeof q.at !== 'number' || !Number.isFinite(q.at)) return []
    const ask = text(q.ask, 200)
    const about = text(q.about, 400)
    return [{ chat: q.chat, ...(ask ? { ask } : {}), ...(ask && about ? { about } : {}), ...(ask && q.blocked === true ? { blocked: true } : {}), ...(q.woken === true ? { woken: true } : {}), at: q.at, ago: text(q.ago, 20) ?? '' }]
  })
}

// Which session sent each message, held to the same. A folder goes in a command
// the person pastes, so one with a line break in it is no folder.
export function tracesOf(s: Pick<Status, 'traces'>): Trace[] {
  return (Array.isArray(s.traces) ? (s.traces as unknown[]) : []).flatMap(raw => {
    const t = (raw ?? {}) as Record<string, unknown>
    if (typeof t.seq !== 'number' || !Number.isInteger(t.seq) || typeof t.session !== 'string' || !/^[A-Za-z0-9-]{1,64}$/.test(t.session)) return []
    if (typeof t.folder !== 'string' || !t.folder || t.folder.length > 1000 || /[\u0000-\u001f\u007f]/.test(t.folder)) return []
    return [{ seq: t.seq, session: t.session, folder: t.folder, ...(typeof t.chat === 'string' && CHAT_ID.test(t.chat) ? { chat: t.chat } : {}) }]
  })
}

// The feed as the pane may show it: plain words cut short, https links only,
// and nothing it can't use. check-inbox read it so already; this holds the
// pane to it whatever printed the status. Null without one.
const FEED_KEY = /^[^\u0000-\u001f\u007f]{1,300}$/
const CHAT_ID = /^local_[A-Za-z0-9-]{1,64}$/
function sharedWithOf(v: unknown): FeedSource['shared'] | null {
  const x = (v ?? {}) as Record<string, unknown>
  const name = (n: unknown): n is string => typeof n === 'string' && /^[A-Za-z0-9 .'_-]{1,32}$/.test(n)
  if ((x.side !== 'host' && x.side !== 'visit') || typeof x.room !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(x.room) || !name(x.me)) return null
  return { side: x.side, room: x.room, me: x.me, topic: String(x.topic ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 80), people: (Array.isArray(x.people) ? x.people : []).filter(name).slice(0, 50) }
}
export function feedOf(s: Pick<Status, 'feed'>): Feed | null {
  const f = s.feed as { sources?: unknown; todos?: unknown; decisions?: unknown; done?: unknown } | undefined
  if (!f || typeof f !== 'object') return null
  const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : null)
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null)
  const https = (v: unknown) => (typeof v === 'string' && /^https:\/\/[^\s@]+$/.test(v) && v.length <= 2000 ? v : null)
  const list = (v: unknown, max: number): Record<string, unknown>[] => (Array.isArray(v) ? v.slice(0, max).map(x => (x && typeof x === 'object' ? (x as Record<string, unknown>) : {})) : [])
  // Eight from the feed folder, the person's own list, and those they share.
  const sources: FeedSource[] = list(f.sources, 20).flatMap(x => {
    const id = text(x.id, 80)
    const name = text(x.name, 60)
    const updatedAt = num(x.updatedAt)
    if (!id || !name || updatedAt === null) return []
    const link = https(x.link)
    const file = text(x.file, 1000)
    const at = x.db as { artifact?: unknown; collection?: unknown; me?: unknown } | undefined
    const me = text(at?.me, 40)
    const db = me && typeof at?.artifact === 'string' && /^[A-Za-z0-9-]{16,64}$/.test(at.artifact) && typeof at.collection === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(at.collection) ? { artifact: at.artifact, collection: at.collection, me } : null
    return [{ id, name, ...(db ? { db } : {}), ...(link ? { link } : {}), ...(file ? { file } : {}), ...(x.list === true ? { list: true as const } : {}), ...(x.own === true ? { own: true as const, ...(typeof x.looking === 'string' ? { looking: text(x.looking, 100) ?? '' } : {}) } : {}), ...(sharedWithOf(x.shared) ? { shared: sharedWithOf(x.shared)! } : {}), ...(text(x.problem, 1200) ? { problem: text(x.problem, 1200)! } : {}), updatedAt, ago: text(x.ago, 20) ?? '', ...(text(x.decisionsAgo, 20) ? { decisionsAgo: text(x.decisionsAgo, 20)! } : {}), minutes: Math.floor(num(x.minutes) ?? 0), todos: Math.floor(num(x.todos) ?? 0), decisions: Math.floor(num(x.decisions) ?? 0) }]
  })
  const dayOf = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null)
  // Claude brought it to Trail's own list, and from where.
  const broughtOf = (x: Record<string, unknown>) => (x.brought === true ? { brought: true as const, ...(text(x.from, 30) ? { from: text(x.from, 30)! } : {}) } : {})
  const todos: FeedTodo[] = list(f.todos, 400).flatMap(x => {
    const key = typeof x.key === 'string' && FEED_KEY.test(x.key) ? x.key : null
    const title = text(x.title, 200)
    const source = text(x.source, 60)
    if (!key || !title || !source) return []
    const status = x.status === 'doing' || x.status === 'review' || x.status === 'waiting' ? x.status : 'todo'
    const num_ = text(x.num, 20)
    const note = text(x.note, 200)
    const due = dayOf(x.due)
    const priority = typeof x.priority === 'number' && [0, 1, 2, 3].includes(x.priority) ? x.priority : null
    const link = https(x.link)
    const owners = Array.isArray(x.owners) ? x.owners.slice(0, 8).map(o => text(o, 60)).filter((o): o is string => Boolean(o)) : []
    const st = x.steps as { done?: unknown; total?: unknown } | undefined
    const steps = st && num(st.done) !== null && num(st.total) ? { done: Math.floor(st.done as number), total: Math.floor(st.total as number) } : null
    const next = text(x.next, 200)
    const left = Array.isArray(x.left) ? x.left.slice(0, 20).map(o => text(o, 200)).filter((o): o is string => Boolean(o)) : []
    const subtasks = list(x.subtasks, 60).flatMap(s => {
      const name = text(s.title, 200)
      return name ? [{ title: name, done: s.done === true, ...(https(s.link) ? { link: https(s.link)! } : {}), ...(typeof s.session === 'string' && CHAT_ID.test(s.session) ? { session: s.session } : {}) }] : []
    })
    const sessions = list(x.sessions, 8).flatMap(s => (typeof s.id === 'string' && CHAT_ID.test(s.id) ? [{ id: s.id, title: text(s.title, 120) ?? '', ...(s.status === 'running' || s.status === 'needs you' || s.status === 'idle' || s.status === 'done' ? { status: s.status as 'running' | 'needs you' | 'idle' | 'done' } : {}) }] : []))
    return [{ key, source, title, status, mine: x.mine !== false, ...(next ? { next } : {}), ...(left.length ? { left } : {}), ...(subtasks.length ? { subtasks } : {}), ...(sessions.length ? { sessions } : {}), ...(num_ ? { num: num_ } : {}), ...(note ? { note } : {}), ...(due ? { due } : {}), ...(priority !== null ? { priority } : {}), ...(link ? { link } : {}), ...(owners.length ? { owners } : {}), ...(steps ? { steps } : {}), ...broughtOf(x), ...(text(x.by, 40) ? { by: text(x.by, 40)!, mayEdit: x.mayEdit === true } : {}) }]
  })
  const decisions: FeedDecision[] = list(f.decisions, 100).flatMap(x => {
    const key = typeof x.key === 'string' && FEED_KEY.test(x.key) ? x.key : null
    const title = text(x.title, 200)
    const source = text(x.source, 60)
    if (!key || !title || !source) return []
    const said = text(x.text, 400)
    const from = text(x.from, 60)
    const where = text(x.where, 80)
    const link = https(x.link)
    const at = num(x.at)
    const ago = text(x.ago, 20)
    const minutes = num(x.minutes)
    const todo = text(x.todo, 20)
    const due = dayOf(x.due)
    return [{ key, source, title, ...(todo ? { todo } : {}), ...(due ? { due } : {}), ...(said ? { text: said } : {}), ...(from ? { from } : {}), ...(where ? { where } : {}), ...(link ? { link } : {}), ...(at !== null ? { at } : {}), ...(ago ? { ago } : {}), ...(minutes !== null ? { minutes: Math.floor(minutes) } : {}) }]
  })
  const done: FeedDone[] = list(f.done, 21).flatMap(x => {
    const key = typeof x.key === 'string' && FEED_KEY.test(x.key) ? x.key : null
    const title = text(x.title, 200)
    const source = text(x.source, 60)
    if (!key || !title || !source) return []
    const n = text(x.num, 20)
    const link = https(x.link)
    const at = num(x.at)
    return [{ key, source, title, ...(n ? { num: n } : {}), ...(link ? { link } : {}), ...(dayOf(x.due) ? { due: dayOf(x.due)! } : {}), ...(at !== null ? { at } : {}), ...broughtOf(x) }]
  })
  return { sources, todos, decisions, ...(done.length ? { done } : {}) }
}

// What answers for the person here, as the pane may show it. Null from an
// older script.
export function rulesOf(s: Pick<Status, 'rules'>): Rules | null {
  const r = s.rules as { people?: unknown; nameable?: unknown; published?: unknown } | undefined
  if (!r || typeof r !== 'object') return null
  const plain = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9 .'’_-]{1,60}$/.test(v)
  const people = (Array.isArray(r.people) ? r.people : []).flatMap(raw => {
    const p = (raw ?? {}) as { name?: unknown; login?: unknown; acts?: unknown }
    if (!plain(p.name)) return []
    const login = typeof p.login === 'string' && /^[A-Za-z0-9-]{1,39}$/.test(p.login) ? p.login : null
    return [{ name: p.name, ...(login ? { login } : {}), ...(p.acts === true ? { acts: true } : {}) }]
  })
  return { people, nameable: (Array.isArray(r.nameable) ? r.nameable : []).filter(plain), published: r.published === true }
}

// "Closes in 23h": whole hours, then days past two, so it changes seldom.
export function closesIn(expiresAt: unknown, now = Date.now()): string | null {
  if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt)) return null
  const minutes = Math.max(0, Math.floor((expiresAt - now) / 60_000))
  const hours = Math.floor(minutes / 60)
  return `Closes in ${hours >= 48 ? `${Math.floor(hours / 24)}d` : hours ? `${hours}h` : minutes ? `${minutes}m` : 'under a minute'}`
}

// The sessions shared and visited, as the pane may show them: plain, short
// text, whatever the script or whoever shared one wrote. Null when none.
const words = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')
type Raw = { house?: unknown; host?: unknown; topic?: unknown; expiresAt?: unknown; open?: unknown; link?: unknown; hostOpen?: unknown; asking?: unknown } | null | undefined
// Visitors who wrote and wait on the person's choice: their names as the room
// has them, which they chose, so plain and short, at most ten.
const PLAIN_NAME = /^[\p{L}\p{N}][\p{L}\p{N} ._'-]{0,39}$/u
function askingOf(v: unknown): { name: string; canDrive: boolean }[] {
  if (!Array.isArray(v)) return []
  return v.flatMap(a => {
    const name = typeof a?.name === 'string' ? a.name.trim() : ''
    return PLAIN_NAME.test(name) ? [{ name, canDrive: a.canDrive === true }] : []
  }).slice(0, 10)
}
function sharedOf(x: unknown): SharedHere[] {
  const r = x as Raw
  const house = words(r?.house, 60)
  if (!r || !house) return []
  return [{ house, topic: words(r.topic, 80) || house, left: closesIn(r.expiresAt), open: typeof r.open === 'number' && r.open > 0 ? Math.floor(r.open) : 0, link: typeof r.link === 'string' && r.link ? r.link : null, asking: askingOf(r.asking) }]
}
function visitOf(x: unknown): VisitHere[] {
  const r = x as Raw
  const house = words(r?.house, 60)
  const host = words(r?.host, 40)
  if (!r || !house || !host) return []
  return [{ house, host, topic: words(r.topic, 80) || house, left: closesIn(r.expiresAt), hostOpen: r.hostOpen === true, link: typeof r.link === 'string' && /^https?:\/\/\S+$/.test(r.link) ? r.link : null }]
}
export function sharedSessions(s: Pick<Status, 'sessions'>): SharedSessions | null {
  const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
  const shared = list(s.sessions?.shared).flatMap(sharedOf)
  const visiting = list(s.sessions?.visiting).flatMap(visitOf)
  return shared.length || visiting.length ? { shared, visiting } : null
}

// The person's lists and what their sessions wait on them for: theirs in any folder.
function waitsOf(s: Status) {
  const feed = feedOf(s)
  return {
    ...(Array.isArray(s.agentsWaiting) ? { agentsWaiting: agentsWaitingOf(s) } : {}),
    ...(Array.isArray(s.sessionQuestions) ? { sessionQuestions: sessionQuestionsOf(s) } : {}),
    ...(Array.isArray(s.reviewsAsked) ? { reviewsAsked: reviewsAskedOf(s) } : {}),
    ...(feed ? { feed } : {}),
  }
}

// The boards as the pane may show them, held to the same as the feed is.
export function boardOf(s: Pick<Status, 'board'>): Board | null {
  const b = s.board as { me?: unknown; people?: unknown; tasks?: unknown; boards?: unknown } | undefined
  if (!b || typeof b !== 'object' || typeof b.me !== 'string') return null
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max) : '')
  // A description, with its lines, as long as the server lets it be (NOTE_MAX).
  const lines = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ').trim().slice(0, max) : '')
  const n = (v: unknown) => (Number.isInteger(v) && (v as number) >= 0 ? (v as number) : 0)
  const id = (v: unknown) => (typeof v === 'string' && /^[\w-]{1,40}$/.test(v) ? v : '')
  const boards = (Array.isArray(b.boards) ? b.boards : []).flatMap((x: Record<string, unknown>): Board['boards'] => {
    const [at, name] = [id(x?.id), text(x?.name, 40)]
    const ended = x?.ended as { done?: unknown; closed?: unknown } | undefined
    return at && name ? [{ id: at, name, by: text(x.by, 32), mayEdit: x.mayEdit === true, ended: { done: n(ended?.done), closed: n(ended?.closed) } }] : []
  })
  if (!boards.length) return null
  const tasks = (Array.isArray(b.tasks) ? b.tasks : []).flatMap((x: Record<string, unknown>): Board['tasks'] => {
    const title = text(x?.title, 200)
    const state = (['open', 'assigned', 'done', 'closed'] as const).find(k => k === x?.state)
    if (!title || !state || !n(x.num) || !id(x.id)) return []
    const [note, why] = [lines(x.note, 1500), text(x.why, 120)]
    const link = typeof x.link === 'string' && /^https:\/\/[^\s@]+$/.test(x.link) ? x.link : ''
    const board = boards.find(k => k.id === x.board) ?? boards[0]!
    return [{ board: board.id, num: n(x.num), id: id(x.id), title, state, who: text(x.who, 32), by: text(x.by, 32), mayEdit: x.mayEdit === true, ...(note ? { note } : {}), ...(link ? { link } : {}), ...(why ? { why } : {}) }]
  })
  return { me: b.me, people: (Array.isArray(b.people) ? b.people : []).map(p => text(p, 32)).filter(Boolean), boards, tasks }
}

export function roomView(s: Status): RoomView {
  const sessions = sharedSessions(s)
  const test = testVersionOf(s.test)
  if (!s.inRoom) {
    const houses = otherHouses(s)
    return { kind: 'outside', ...(test ? { test } : {}), ...(houses.length ? { houses } : {}), ...(sessions ? { sessions } : {}), ...waitsOf(s) }
  }
  const [share] = sharedOf(s.share)
  const [visit] = visitOf(s.visit)
  const people = s.people ?? []
  const asks = s.questions ?? []
  const asking = new Set(asks.map(a => a.from))
  const others = people.filter(p => !p.me)
  const heard = new Set(others.map(p => p.name))
  const me = people.find(p => p.me)
  const marks: Marks = {
    fresh: new Set(Object.entries(s.unreadFrom ?? {}).filter(([, n]) => n > 0).map(([name]) => name)),
    waited: new Set((s.waitingOn ?? []).flatMap(w => w.who)),
    active: Array.isArray(s.active) ? new Set(s.active) : null,
  }
  const seated = others.filter(p => !asking.has(p.name))
  const board = boardOf(s)
  return {
    kind: 'room',
    ...(test ? { test } : {}),
    title: named(s.roomName) ?? named(s.folder),
    ...innerRooms(s),
    ...(s.houses?.length ? { houses: otherHouses(s) } : {}),
    ...(typeof s.lookingAt === 'string' && s.lookingAt.trim() ? { lookingAt: s.lookingAt.trim().slice(0, 60) } : {}),
    ...(s.shared === true ? { shared: true } : {}),
    ...(sessions ? { sessions } : {}),
    ...(share ? { share } : {}),
    ...(visit ? { visit } : {}),
    ...(typeof s.ownHouse === 'string' && s.ownHouse.trim() ? { ownHouse: s.ownHouse.trim().slice(0, 60) } : {}),
    ...(s.moved === true ? { moved: true } : {}),
    members: (s.members ?? [])
      .filter(m => typeof m?.name === 'string')
      .map(m => ({
        name: m.name,
        me: m.me === true,
        state: (['active', 'idle', 'offline', 'online'] as const).find(k => k === m.state) ?? 'online',
        ...(typeof m.colour === 'string' ? { colour: m.colour } : {}),
        ...(typeof m.initials === 'string' ? { initials: m.initials } : {}),
      })),
    apart: typeof s.apart === 'number' && s.apart > 0 ? s.apart : 0,
    connected: s.connected === true,
    here: (s.others ?? []).length,
    active: Array.isArray(s.active) ? s.active.length : null,
    asks,
    later: s.later ?? [],
    // An older script sends no needCount: count what it carries, which is
    // short when more than a few questions are set aside.
    waiting: Math.max(s.needCount ?? (s.toAnswer ?? 0) - (s.later ?? []).length, asks.length),
    fresh: s.fresh ?? [],
    freshCount: s.freshCount ?? (s.fresh ?? []).length,
    freshUpTo: s.freshUpTo ?? ((s.fresh ?? []).length ? Math.max(...(s.fresh ?? []).map(m => m.seq)) : null),
    freshSeqs: s.freshSeqs ?? (s.fresh ?? []).map(m => m.seq),
    answers: [...(s.replies ?? []), ...(s.notesForMe ?? [])].map(a => a?.seq).filter((n): n is number => typeof n === 'number'),
    // From a script before Needs you, its questions stand in.
    needsYou: s.needsYou ?? asks.map(a => ({ ...a, kind: 'ask', to: s.name ? [s.name] : [], ago: a.ago ?? '', mine: null, reactions: [] })),
    // What teammates are good for and doing, by name. Empty from an older
    // script.
    work: s.work && typeof s.work === 'object' ? s.work : {},
    ...(Array.isArray(s.joined) && s.joined.length ? { arrived: [...new Set(s.joined.map(j => j?.name).filter((n): n is string => typeof n === 'string' && n !== ''))] } : {}),
    ...(Array.isArray(s.joined) && s.joined.some(j => Number.isFinite(j?.at)) ? { arrivedAt: Math.min(...s.joined.map(j => j?.at).filter((n): n is number => Number.isFinite(n))), arrivedLast: Math.max(...s.joined.map(j => j?.at).filter((n): n is number => Number.isFinite(n))) } : {}),
    ...(typeof s.invitedBy === 'string' && s.invitedBy.trim() ? { invitedBy: s.invitedBy.trim().slice(0, 40) } : {}),
    moves: s.moves && Array.isArray(s.moves.yours) ? { yours: s.moves.yours, ...(Array.isArray(s.moves.handled) ? { handled: s.moves.handled } : {}), ...(Array.isArray(s.moves.elsewhere) ? { elsewhere: s.moves.elsewhere } : {}), waiting: s.moves.waiting ?? [], closed: s.moves.closed ?? [], github: s.moves.github === 'on' ? 'on' : 'off' } : null,
    sentForYou: (Array.isArray(s.sentForYou) ? s.sentForYou : []).filter(m => typeof m?.seq === 'number' && typeof m.body === 'string').map(m => ({ seq: m.seq, to: (m.to ?? []).map(String), body: m.body, ago: String(m.ago ?? '') })),
    // An older script sends no count: what it lists.
    sentForYouCount: Math.max(s.sentForYouCount ?? 0, Array.isArray(s.sentForYou) ? s.sentForYou.length : 0),
    needsYouCount: s.needsYouCount ?? s.needsYou?.length ?? Math.max(s.needCount ?? (s.toAnswer ?? 0) - (s.later ?? []).length, asks.length),
    seats: seated.filter(p => p.online).map(p => seat(p, marks)),
    // Every online teammate's seat, those asking me included, for People.
    onlineSeats: others.filter(p => p.online).map(p => seat(p, marks)),
    away: seated.filter(p => !p.online).map(p => seat(p, marks)),
    quiet: (s.others ?? []).filter(n => !heard.has(n) && !asking.has(n)),
    more: others.at(-1)?.more ?? 0,
    moreOffline: others.at(-1)?.moreOffline ?? null,
    // You're in a session now, so active.
    // Before you've said anything this week you aren't among `people`: you
    // are still you, online in this session.
    me: me
      ? { ...seat(me, marks, s.name ?? me.name), active: me.online ? true : null }
      : s.name
        ? { ...seat({ name: 'You', online: true, said: '', ago: '', minutes: 0 } as Person, marks, s.name), active: true }
        : null,
    // People, as a plain list: everyone online, active first, then idle, each
    // by name; then who is offline. An older script names only the offline
    // people it listed, and counts the rest.
    online: (s.others ?? [])
      .map(name => ({ name, active: Array.isArray(s.active) ? s.active.includes(name) : null }))
      .sort((a, b) => Number(b.active === true) - Number(a.active === true) || a.name.localeCompare(b.name)),
    offline: s.offline
      ? s.offline.map(p => seat({ name: p.name, online: false, said: p.said, ago: p.ago, minutes: p.minutes, agent: p.agent, colour: p.colour, initials: p.initials }, marks))
      : others.filter(p => !p.online).map(p => seat(p, marks)),
    offlineMore: s.offline ? 0 : (others.at(-1)?.moreOffline ?? 0),
    memberCount: typeof s.memberCount === 'number' ? s.memberCount : null,
    visibility: s.visibility === 'private' ? ('private' as const) : ('public' as const),
    awayNotes: Object.fromEntries(Object.entries(s.awayNotes ?? {}).filter(([, note]) => typeof note === 'string' && note.trim() !== '')),
    handOverToYou: s.handOverToYou && handName(s.handOverToYou.from) && handAt(s.handOverToYou.at) ? { from: s.handOverToYou.from, at: s.handOverToYou.at } : null,
    handOverPending: s.handOverPending && handName(s.handOverPending.to) && handAt(s.handOverPending.at) ? { to: s.handOverPending.to, at: s.handOverPending.at } : null,
    handedOver: handedOverIn(s),
    ...(s.mode === 'auto' || s.mode === 'manual' || s.mode === null ? { mode: s.mode } : {}),
    ...(typeof s.autoAnswer === 'boolean' ? { autoAnswer: s.autoAnswer } : {}),
    ...waitsOf(s),
    ...(Array.isArray(s.traces) ? { traces: tracesOf(s) } : {}),
    ...(board ? { board } : {}),
    ...(s.rules ? { rules: rulesOf(s) } : {}),
  }
}

// A person's badge is worked out by check-inbox (server/src/badge.mjs), so
// every row of one person is one colour; the pane only draws it. Initials
// are drawn white, and each palette colour is dark enough to carry them.
export const ON_BADGE = '#FFFFFF'
// Before check-inbox says (an older store, a row with no sender), a neutral grey.
export const NO_BADGE = '#5A6B7D'

// The agent beside a name, as check-inbox gives it (one of agentName's
// words, such as "Grok Build"); "agent", for an agent the room doesn't
// know, shows nothing.
export function agentWord(agent: string | undefined): string | null {
  return agent && /^[A-Za-z]{1,12}(?: [A-Za-z]{1,12})?$/.test(agent) && agent !== 'agent' ? agent : null
}

// A badge colour to draw: a hex colour from check-inbox, else the neutral grey.
export function badgeColour(colour: string | undefined): string {
  return colour && /^#[0-9A-Fa-f]{6}$/.test(colour) ? colour : NO_BADGE
}

// Two letters to draw, from what check-inbox gave.
export function letters(initials: string | undefined): string {
  return (initials ?? '').replace(/[^A-Z0-9?]/g, '').slice(0, 2) || '?'
}

// A person's badge, as the room pane draws it, a little bigger than a line
// of text.
export const BADGE_SIZE = 20

// A clipped message's words as plain text, since the surface cuts them where
// its rows end and the markdown left open there would show its marks: no
// fences, emphasis, code ticks, heading or quote marks, and a link as its text.
export function preview(body: string): string {
  const text = body
    .split('\n')
    .filter(line => !/^\s*```/.test(line))
    .map(line => line.replace(/^\s{0,3}(#{1,6}\s+|>\s?)/, ''))
    .join('\n')
  // Only marks that come in pairs: a lone `**` or `__` is part of the words
  // ("2**10", "my__mod.py"), and what is inside a code span stays as written.
  return text
    .split(/(`[^`\n]+`)/)
    .map((part, i) =>
      i % 2
        ? part.slice(1, -1)
        : part
            // A link as its text; a URL may hold one level of brackets.
            .replace(/\[([^\]\n]+)\]\((?:[^()\s]|\([^()\s]*\))+\)/g, '$1')
            .replace(/\*\*(?=\S)([^\n]*?\S)\*\*/g, '$1')
            .replace(/(^|[^\w])__(?=\S)([^\n]*?\S)__(?!\w)/g, '$1$2'),
    )
    .join('')
}

// How every text /house prints for a phone starts, so the computer, which
// shares the transcript, can tell those rows apart and not draw them.
export const CARD = '**Trail**'

// The surfaces that draw the pane, where the room's text would only repeat
// it. Any other, the phone's `mobile` and a client this code doesn't know,
// keeps the text: better shown twice than not at all.
const DRAWS_PANE = new Set(['terminal', 'desktop', 'vscode'])

// Whether a command's output row on `surface` is /house's text for the phone,
// to be drawn as nothing there. The row's text comes with the plugin's name in
// front ("coffeehouse: ☕ …"), or bare.
export function hidesRoomText(surface: string, command: string, text: string, plugin: string): boolean {
  const bare = text.startsWith(`${plugin}: `) ? text.slice(plugin.length + 2) : text
  return DRAWS_PANE.has(surface) && /(^|:)house$/.test(command) && bare.startsWith(CARD)
}

// The room as markdown, for /house typed on a phone over Remote Control, where
// no pane is drawn. It says what the pane says, top to bottom: who is active
// and idle, the questions waiting on you (each whole, as the inbox shows it,
// with a reply Claude drafted), the newest of what came in since you looked,
// then People: you, everyone online with what they last said (or their away
// note), and who is offline. Names are bold and what each said is quoted, as
// markdown, the way the pane draws messages. Each item is its own paragraph:
// markdown joins lines a single break separates. Shown to the person only:
// the words are teammates' own, so the command keeps them out of the model's
// requests.
export function roomText(view: RoomView): string {
  if (view.kind === 'outside') return `${CARD} · this folder isn't in a room. /trail:join joins one.`
  if (view.kind === 'error') return `${CARD} · can't read the room: ${view.why}`
  const status = !view.connected
    ? 'reconnecting…'
    : view.active === null
      ? `${view.here} here`
      : `${view.active} active · ${view.here - view.active} idle`
  const blocks = [`${CARD} · ${status}`]
  const me = view.me?.who
  const GLYPH = { done: '✓', seen: '👀' } as const
  const reacted = (rs: { who: string; what: 'done' | 'seen' }[] | undefined) => (rs?.length ? [rs.map(r => `${GLYPH[r.what]} ${r.who === me ? 'You' : r.who}`).join(' · ')] : [])
  const towards = (to: string[]) => (to.length ? to.map(n => (n === me ? 'you' : n)).join(', ') : 'the room')
  // What needs the person first, each whole enough to act on, as the pane
  // lists it; then what else is new in the room.
  blocks.push(view.needsYou.length ? `**Needs you (${view.needsYouCount})**` : '**Needs you** · nothing')
  for (const n of view.needsYou.slice(0, MAX_ASKS)) {
    const marks = [`→ ${towards(n.to)}`, ...(n.ago ? [shortAgo(n.ago)] : []), `#${n.seq}`, ...(n.mine === 'seen' ? ["you're on it"] : [])]
    blocks.push(`**${n.from}** ${marks.join(' · ')}`, quote(clip(n.body, TEXT_WIDTH, CLIP_ROWS).text))
    if (n.draft) blocks.push('_Claude drafted a reply:_', quote(n.draft))
    blocks.push(...reacted(n.reactions.filter(r => r.who !== me)))
  }
  if (view.needsYouCount > MAX_ASKS) blocks.push(`_+${view.needsYouCount - Math.min(view.needsYou.length, MAX_ASKS)} more need you: open /house on your computer_`)
  const needed = new Set(view.needsYou.map(n => n.seq))
  const fresh = view.fresh.filter(m => !needed.has(m.seq)).slice(0, FRESH_TEXT_MAX)
  if (fresh.length) {
    blocks.push('**Room**')
    for (const m of fresh) {
      const cut = clip(m.body, TEXT_WIDTH, CLIP_ROWS)
      blocks.push(`**${m.from === me ? 'You' : m.from}** → ${towards(m.to)} · ${shortAgo(m.ago)} · #${m.seq}`, quote(cut.text))
    }
  }
  const state = (active: boolean | null) => (active === true ? 'active' : active === false ? 'idle' : null)
  const person = (s: Seat, name = s.name) => {
    const note = view.awayNotes[s.who]
    // The agent as a word, as the pane shows it ("Prats · Codex").
    const marks = [agentWord(s.agent), state(s.active), s.ago, ...(s.waited ? ["_you're waiting on them_"] : [])].filter(Boolean)
    return [`**${name}** · ${marks.join(' · ')}`, ...(note ? [`_Away: ${note}_`] : s.said ? [quote(clip(s.said, TEXT_WIDTH, 2).text)] : [])]
  }
  // As the pane lists People: you, then everyone online, active first, each
  // with their last words this week (or just their name if they said
  // nothing), then how many are offline and who.
  blocks.push('**People**')
  if (view.me) blocks.push(...person(view.me, 'You'))
  const seatBy = new Map(view.onlineSeats.map(seat => [seat.name, seat]))
  // A busy room lists the first few online, active first, and names the
  // rest, so /house on a phone stays a screen or two.
  for (const p of view.online.slice(0, PEOPLE_TEXT_MAX)) {
    const seat = seatBy.get(p.name)
    blocks.push(...(seat ? person(seat) : [`**${p.name}**${state(p.active) ? ` · ${state(p.active)}` : ''}`]))
  }
  const more = view.online.slice(PEOPLE_TEXT_MAX).map(p => p.name)
  if (more.length) blocks.push(`Also online (${more.length}) · ${someNames(more)}`)
  const offline = view.offline.map(s => s.name)
  const offlineCount = offline.length + view.offlineMore
  if (offlineCount) blocks.push(offline.length ? `Offline (${offlineCount}) · ${someNames(offline)}` : `Offline (${offlineCount})`)
  if (!view.me && !view.online.length && !offlineCount) blocks.push('Nobody else here yet.')
  blocks.push(view.needsYou.length ? '_Reply: /trail:messages · Everyone: /house history_' : '_Everyone: /house history_')
  return blocks.join('\n\n')
}

// How many online teammates /house lists as text, each with their last words.
export const PEOPLE_TEXT_MAX = 8

// How many of the newest messages /house shows as text under what's new.
const FRESH_TEXT_MAX = 5

// How many messages /house history lists as text, and how each is clipped: a
// phone shows them one after another, so fewer than the pane, each short.
export const HISTORY_TEXT_MAX = 15
const TEXT_WIDTH = 60

// The room's History as markdown, newest first, for /house history typed over
// Remote Control: who said what to whom, how long ago, and the message quoted
// and cut to a few rows, with what is left out counted.
export function historyText(messages: Heard[], me: string | undefined): string {
  if (!messages.length) return `${CARD} History · nothing said yet.`
  const shown = messages.slice(0, HISTORY_TEXT_MAX)
  const blocks = [`${CARD} History · newest first${messages.length > shown.length ? ` · ${shown.length} of ${messages.length}` : ''}`]
  for (const m of shown) {
    const how = heardHow(m.from, m.kind, m.to, me)
    const answered = m.kind === 'ask' && m.answered ? ' ✓' : ''
    const cut = clip(m.body, TEXT_WIDTH, CLIP_ROWS)
    blocks.push(`**${how.who}** ${how.verb} ${how.to}${answered} · ${shortAgo(m.ago)} · #${m.seq}`, quote(cut.text))
    if (cut.hidden) blocks.push(`_${cut.hidden} more line${cut.hidden === 1 ? '' : 's'}: ask Claude for #${m.seq} whole_`)
  }
  return blocks.join('\n\n')
}

// A message as a markdown quote, every line of it, blank ones included, so
// its own paragraphs stay inside the quote.
function quote(text: string): string {
  return text.split('\n').map(l => (l.trim() ? `> ${l}` : '>')).join('\n')
}
