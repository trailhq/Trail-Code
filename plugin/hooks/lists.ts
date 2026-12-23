// What the pane shows, apart from how it looks: Todos, the person's own list,
// and Decisions, everything that waits on them. Pure: pane.tsx reads the data
// and carries out the presses, and a renderer for each surface
// (pane-app.tsx, pane-terminal.tsx) draws the models made here. Whether an
// action exists is decided here, once, for every surface.
//
// Decisions is one list, from everywhere, the most pressing first:
//
//   Shared sessions  someone who asks to make changes in a session the person
//                    shared, or whose question got no answer there.
//   Your sessions    one of the person's own Claude Code sessions stopped at a
//                    permission, a question or a plan, or ended on a question.
//                    Each is answered in that session, which this opens.
//   Your feed        what the person's own tools say waits on them (a todo
//                    board, a digest of mail or chat; feed.ts), and their todos
//                    that wait on their review.
//
// Todos is the same feed's todos. A change made here shows at once and is
// saved to the list it came from.
//
// It is Coffeehouse's pane without its rooms: a teammate's question or review
// request, which come through a room, aren't here.

import type { Item } from './asks'
import { resumeCommand } from './asks'
import { boardKey } from './board'
import type { Feed, FeedDecision, FeedSource, FeedTodo } from './feed'

// ------------------------------------------------------------ data and actions

// A change the person made to their list here, until the feed shows it: a
// todo added, marked done, moved, or in review and moved on; a subtask added,
// ticked or unticked; a todo deleted. `title` is the todo's, `sub` the subtask's and `n` its
// place in the list, `text` what the agent that saves it is asked to do.
export type Change = { kind: 'add' | 'done' | 'moved' | 'status' | 'sub-add' | 'sub-done' | 'sub-undone' | 'delete'; title: string; text: string; key?: string; sub?: string; n?: number; to?: 'todo' | 'doing' | 'review' | 'waiting'; link?: string; chat?: string }
// `batch` is the one trip it goes to the list in, from `sentAt`; `num` the
// number a new todo got there.
// `by` is the session it was made in. `failed`: an add that isn't on the list,
// and why; it stays until it is tried again or taken off.
// `dropped`: a new todo deleted while it was on its way to its list; it is
// deleted there once it has arrived. `addedAt`: on a delete, when the new todo
// it is of was made, to find it where it has no number here.
export type Errand = Change & { by?: string; quiet?: true; held?: true; num?: string; at: number; batch?: string; sentAt?: number; agentId?: string; saved?: boolean; savedAt?: number; failed?: string; dropped?: true; addedAt?: number }
export type Sessions = Record<string, 'working' | 'needs' | 'finished' | 'stopped' | 'idle'>
// The sessions' names in the app, and the ones it no longer lists.
export type SessionInfo = { names: Record<string, string>; gone: string[] }
export type BoardReads = Record<string, { reading?: true; failed?: string }>
type TodoPart = 'move' | 'sub'
export type WorkStarted = { key: string; chat: string; at: number }

export type Data = {
  tab: 'todos' | 'decisions'
  /** Null until it is read. */
  feed: Feed | null
  /** What the person's sessions and shares wait on them for (asks.ts). */
  items: Item[]
  /** The decision that is open, and what was hidden here, by key. */
  decFocus: string | null
  decHidden: string[]
  /** What was just taken off Decisions, while it can be undone. */
  pending: { key: string; text: string } | null
  todoOpen: string | null
  todoParts: string[]
  newTodo: boolean
  errands: Errand[]
  /** Sessions started from Work on it, by the item's key, and why one wasn't. */
  workStarted: WorkStarted[]
  notStarted: Record<string, string>
  /** How the person's sessions are doing, by chat; null where the app can't say. */
  sessions: Sessions | null
  sessionInfo: SessionInfo
  /** What the person said of each board, and whether one can be reached from here. */
  boardsOk: Record<string, boolean>
  boardsHere: boolean
  boardReads: BoardReads
}
export type Actions = {
  tab: (to: 'todos' | 'decisions') => void
  /** Opens a decision by its key, or closes it (null); the keyboard goes to `first`. */
  decFocus: (key: string | null, first: string) => void
  /** Takes a decision off the list, with Undo for a few seconds. `last`: its todo's number, when nothing is left to decide on it. */
  decHide: (key: string, what: { text: string; item?: Item; last?: string }) => void
  decUndo: () => void
  todoHide: (key: string) => void
  toTodo: (key: string) => void
  openTodo: (key: string) => void
  toggleTodoPart: (part: TodoPart, key: string) => void
  toggleNewTodo: () => void
  saveTodo: (s: Change) => void
  keepTodo: (key: string) => void
  deleteAdded: (e: { at: number; title: string }) => void
  refreshTodos: () => void
  allowBoard: (board: string, yes: boolean) => void
  /** A session of its own starts on this at once where the app can start one, else a turn in this chat. A `review` never runs in this chat. */
  startWork: (w: { key: string; title: string; text: string; review?: true; again?: true; move?: Change }) => void
  openChat: (id: string) => void
  openLink: (url: string) => void
  copy: (text: string) => void
  fill: (text: string) => void
}
export type Ctx = { d: Data; me: string | null }
export const contextOf = (d: Data): Ctx => ({ d, me: d.feed?.sources.find(s => s.db)?.db?.me ?? null })

/** A press: its key, what it does in full, the word it shows. */
export type Action = { id: string; label: string; name: string; run: () => void }
export const action = (id: string, label: string, name: string, run: () => void): Action => ({ id, label, name, run })
// A name as a key: what a control's key may hold.
export const keyOf = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, '_')

export type Faceable = { name: string; initials: string }
function initialsOf(name: string): string {
  const words = name.split(/[\s.'’_-]+/).filter(Boolean)
  const two = words.length >= 2 ? `${words[0]![0]}${words[1]![0]}` : (words[0] ?? '').slice(0, 2)
  return two.toUpperCase().replace(/[^A-Z0-9]/g, '') || '?'
}
const faceOf = (name: string): Faceable => ({ name, initials: initialsOf(name) })

// ------------------------------------------------------------ decisions

// The most numbered answers a decision has, keys 1 to 4.
const MAX_OPTIONS = 4
type DecOption = { n: number; recommended: boolean; reason: string | null; act: Action }
// The one that is open has the same keys whichever it is (dec-o1 to dec-o4,
// dec-chat, dec-hide), so moving to the next leaves the terminal's ring where
// it was; its row in the list is keyed by the decision.
type Decision = {
  k: string
  /** What Undo, focus and hiding go by. */
  key: string
  from: From
  /** Whoever asked; null for your own Claude (✻). */
  face: Faceable | null
  wait: string
  hot: boolean
  minutes: number
  title: string
  context: string[]
  options: DecOption[]
  /** What can't be done from here, said plainly. */
  stub: string | null
  links: Action[]
  /** Open the chat it is asked in: only where links to it open. */
  chat: Action | null
  select: Action
  sub: string
  /** The control the terminal's ring goes to when it opens. */
  first: string
  rank: number
  lane: 'share' | 'agent' | 'feed' | 'review'
  todo: Tie | null
  todoLine: { act: Action | null; text: string; tail: string } | null
}
export type Shown = Omit<Decision, 'select'>
// Where a decision came from, which the app draws as its icon.
export type From = 'slack' | 'mail' | 'github' | 'todo' | 'share' | 'claude' | 'other'
// An item of the feed's, by where its source says it was asked, or else by
// its link; one that is on a todo or from the list of them is a todo's.
export function fromOf(f: FeedDecision, lists: ReadonlySet<string>): From {
  const where = (f.where ?? '').toLowerCase()
  if (/\bslack\b/.test(where)) return 'slack'
  if (/\b(e?mail|gmail|outlook)\b/.test(where)) return 'mail'
  if (/\bgithub\b/.test(where)) return 'github'
  if (f.todo) return 'todo'
  const link = f.link ?? ''
  if (/^https:\/\/([\w-]+\.)?slack\.com\//.test(link)) return 'slack'
  if (/^https:\/\/(mail\.google|outlook(\.[\w-]+)*)\.com\//.test(link)) return 'mail'
  if (/^https:\/\/github\.com\//.test(link)) return 'github'
  if (/\b(e?mail|gmail|outlook)\b/i.test(f.source)) return 'mail'
  return lists.has(f.source) ? 'todo' : 'other'
}
// A decision's todo: its number, and the todo itself where the feed lists it.
type Tie = { num: string; todo: FeedTodo | null }
// A row of the list: what, who from, how long, and the press that opens it
// in place, or closes it again. Only the open one has its answers.
export type DecRow = { k: string; from: From; face: Faceable | null; title: string; sub: string; wait: string; hot: boolean; open: boolean; select: Action }
export type DecisionsModel = {
  rows: DecRow[]
  /** The one that is open, drawn under its row. */
  focused: Shown | null
  count: number
  /** What j and k move through, and the control each puts the ring on. */
  order: string[]
  firsts: [string, string][]
  empty: { title: string; line: string } | null
  keys: string
}
// The key of the Box a decision's row is drawn in, to bring it into view.
export const decRowKey = (x: { k: string }) => `${x.k}-row`
// What was just taken off, with Undo: the pane's foot, on either tab.
export type Pending = { text: string; undo: Action }

// How long it has waited, said as the list says it.
const waited = (ago: string) => {
  const plain = ago.replace(/\s*ago$/, '').trim()
  return plain === 'just now' || plain === '0m' || !plain ? 'just now' : `waiting ${plain}`
}
const agoOf = (ms: number): string => {
  const m = Math.max(0, Math.floor(ms / 60_000))
  return m < 1 ? 'just now' : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.floor(m / 60)}h ago` : `${Math.floor(m / 1440)}d ago`
}

// What every decision starts without: `collect` puts it in line and says its todo.
const LOOSE = { rank: 0, todo: null, todoLine: null }

const pullOf = (url: string | undefined) => (url ? (/^https:\/\/[^/]+\/[^/]+\/[^/]+\/pull\/\d+/.exec(url)?.[0].toLowerCase() ?? null) : null)
// The todo an item of the feed names by its number: the one its own source
// lists, or else any source's.
function tieOf(c: Ctx, num: string | undefined, source: string): Tie | null {
  if (!num) return null
  const same = (c.d.feed?.todos ?? []).filter(x => x.num === num)
  return { num, todo: same.find(x => x.source === source) ?? same[0] ?? null }
}

export const itemKey = (i: Item) => `dc-ag-${keyOf(i.key).slice(0, 64)}`
// The same thing asked again is a new row.
export const hiddenItem = (i: Item) => `ag|${i.key}|${i.at}`

// One of the person's own sessions, or someone in a session they shared,
// waiting on them. It is answered in that session, and only there.
function itemDecision(act: Actions, i: Item, now: number): Decision {
  const k = itemKey(i)
  const key = hiddenItem(i)
  const s = i.share
  const who = s ? s.from : i.here ? 'This chat' : 'Your Claude'
  const resume = !i.open && !i.chat && i.folder ? resumeCommand(i.folder, i.session) : null
  const what = { permission: 'a permission', question: 'an answer', plan: 'your yes to this plan' }
  const asks = s || i.kind === undefined ? null : i.kind === 'asked' ? 'That session stopped on this question.' : `Claude Code asks for ${what[i.kind]} in that session, and only there.`
  return {
    k,
    key,
    from: s ? 'share' : 'claude',
    face: s ? faceOf(s.from) : null,
    wait: waited(agoOf(now - i.at)),
    hot: false,
    minutes: Math.floor((now - i.at) / 60_000),
    title: i.ask,
    context: [
      s ? s.says : null,
      i.detail ?? null,
      i.options?.length ? `Its choices: ${i.options.join(' · ')}` : null,
      i.more ? `${i.more} more ${i.more === 1 ? 'question' : 'questions'} with it.` : null,
      i.visitor ? `It is for ${i.visitor}, in a session you shared.` : null,
      i.you ? `You last wrote there: “${i.you}”` : null,
      asks,
    ].filter((x): x is string => Boolean(x)),
    // Ask a teammate goes here, and in todosModel's `acts`.
    options: [],
    stub: i.here ? 'Answer it in this chat, beside the pane.' : resume ? `That session is closed: ${i.folder}. The command takes you back to it.` : i.chat ? null : `Answer it in that session: ${i.folder ?? i.where}.`,
    links: [
      resume ? action('dec-copy', 'Copy the command that resumes that session', 'Copy the command', () => act.copy(resume)) : null,
      action('dec-hide', 'Hide this until that session asks again', 'Hide', () => act.decHide(key, { text: `Hid “${cutTo(i.ask, 60)}”`, item: i })),
    ].filter((a): a is Action => a !== null),
    chat: i.chat && !i.here ? action('dec-chat', 'Open the session that asks', 'Open the session', () => act.openChat(i.chat!)) : null,
    select: action(`${k}-q`, `${who}: ${i.ask}`, 'Open', () => act.decFocus(key, 'dec-hide')),
    sub: s ? `${s.from} · your shared session “${s.topic}”` : `${who} · ${i.where}`,
    first: 'dec-hide',
    lane: s ? 'share' : 'agent',
    ...LOOSE,
  }
}

const feedKey = (f: FeedDecision) => `dc-fd-${keyOf(f.key).slice(0, 64)}`
const hiddenFeed = (f: FeedDecision) => `fd|${f.key}`
// A list by its name and where it lives, for the person's Claude to find it
// from any folder. `or`: the item's own link, where the list has none.
function listOf(c: Ctx, source: string, or?: string): string {
  const link = c.d.feed?.sources.find(s => s.name === source)?.link ?? or
  return `${source}${link ? ` (${link})` : ''}`
}
// The list a new todo goes on: the first source with todos on it, or else an
// empty list. Null where the feed has none, such as a mail digest alone.
const boardOf = (c: Ctx): string | null => sourceOf(c.d.feed, {})?.name ?? null
// How a review started from here ends: in that session, for the person to read.
const REVIEW_ENDS = 'Then end your message on the review itself, for me to read there: the verdict first (approve, fix first or hold), then each finding in a sentence or two of plain words, then what you didn’t check. Then ask me whether to post it.'
// What starts in the person's prompt for an item from the feed: its title,
// where it came from and its link. Never the rest of its words, which may
// be someone else's.
function feedPrompt(f: { title: string; source: string; where?: string; link?: string; num?: string }, todo = false, review = false): string {
  const what = todo ? `my todo${f.num ? ` #${f.num}` : ''} “${f.title}”` : `“${f.title}”`
  return `Work on ${what}, from ${f.source}${f.where ? ` (${f.where})` : ''}${f.link ? `: ${f.link}` : ''}${review ? `. Post nothing before I say so. ${REVIEW_ENDS} Once it is posted, add the link under it` : ''}`
}
// Something the person's own tools say waits on them.
// `last`: the todo's number, when this is the last thing to decide on it.
function feedDecision(c: Ctx, act: Actions, f: FeedDecision, now: number, last?: string): Decision {
  const k = feedKey(f)
  const who = f.from ?? f.source
  const on = tieOf(c, f.todo, f.source)?.todo
  const choices: Choice[] = []
  choices.push({ label: workWords(c, hiddenFeed(f)), reason: null, run: () => act.startWork({ key: hiddenFeed(f), title: f.title, text: feedPrompt(f, false, isReviewOf(f.title, f.link)), ...(isReviewOf(f.title, f.link) ? { review: true as const } : {}), ...(on?.mine && on.status === 'todo' ? { move: moveOf(c, on, 'doing') } : {}) }) })
  // A thread or a mail is answered where it is. A pull request is for the
  // session to open, so it gets no button.
  if (f.link && !isGitHub(f.link)) choices.push({ label: openWords(f.link), reason: null, run: () => act.openLink(f.link!) })
  const board = f.todo ? null : boardOf(c)
  if (board && !onList(c, f.title)) choices.push({ label: 'Add to todos', reason: null, run: () => act.saveTodo({ kind: 'add', title: f.title, ...(f.link ? { link: f.link } : {}), text: `Add “${f.title}” to ${listOf(c, board)} as a todo, from ${f.where ?? f.source}${f.link ? `: ${f.link}` : ''}` }) })
  choices.push({ label: 'Done', reason: null, run: () => act.decHide(hiddenFeed(f), { text: `Done here: “${cutTo(f.title, 60)}”. Nothing was sent`, ...(last ? { last } : {}) }) })
  const due = dueOf(f.due, now)
  const wait = due?.text ?? (f.ago ? waited(f.ago) : '')
  return {
    k,
    key: hiddenFeed(f),
    from: fromOf(f, new Set((c.d.feed?.todos ?? []).map(t => t.source))),
    // Whoever asked, or else where it came from: never ✻, your own Claude.
    face: faceOf(who),
    wait,
    hot: due !== null && due.days <= 0,
    minutes: f.minutes ?? 0,
    title: f.title,
    context: [notStarted(c, hiddenFeed(f)), f.text].filter((x): x is string => Boolean(x)),
    options: optionsOf(choices),
    stub: null,
    links: [],
    chat: null,
    select: action(`${k}-q`, `${who}: ${f.title}`, 'Open', () => act.decFocus(hiddenFeed(f), 'dec-o1')),
    sub: [who, f.where ?? (f.from ? f.source : null)].filter(Boolean).join(' · '),
    first: 'dec-o1',
    lane: 'feed',
    ...LOOSE,
    todo: tieOf(c, f.todo, f.source),
  }
}

const isGitHub = (link: string) => /^https:\/\/github\.com\//.test(link)
// Work on it, until a session started from it here in the last day: then the
// same press opens that one, so a second is never started by mistake.
export const WORK_FOR_MS = 24 * 3600_000
export const workOf = (list: WorkStarted[] | undefined, key: string, now = Date.now()) => list?.find(w => w.key === key && now - w.at < WORK_FOR_MS)
const workWords = (c: Ctx, key: string) => (workOf(c.d.workStarted, key) ? 'Open the session' : 'Work on it')

// What the person changed here that the feed doesn't show yet, for a day once
// it is saved: by then its source has it. One not saved is kept until it is,
// or until the person is told it couldn't be (pane.tsx, sweepErrands).
const DAY_MS = 24 * 3600_000
export const freshErrands = (list: Errand[] | undefined, now = Date.now()) => (list ?? []).filter(e => now - e.at < DAY_MS || (!e.saved && !e.held))
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

// A todo's move to a group, and its name to whoever saves a change to it.
const nameOf = (t: FeedTodo) => `${t.mine ? 'my ' : 'the '}todo${t.num ? ` #${t.num}` : ''} “${t.title}”`
const moveOf = (c: Ctx, t: FeedTodo, to: TodoState): Change => ({ kind: 'status', title: t.title, key: t.key, to, text: `Move ${nameOf(t)} to “${GROUPS[to]}” (status ${to}) in ${listOf(c, t.source, t.link)}` })
// A save this long out is said to be.
const SLOW_MS = 15_000
const slow = (e: Errand, now: number) => !e.saved && now - e.at > SLOW_MS

// The source a change is for: its todo's own, or where a new one goes, the
// feed's first list.
export function sourceOf(feed: Feed | null, e: { key?: string }): FeedSource | undefined {
  const id = (e.key ?? '').replace(/^td:/, '')
  return feed?.sources.find(s => id.startsWith(`${s.id}:`)) ?? feed?.sources.find(s => s.todos > 0) ?? feed?.sources.find(s => s.list)
}

// Those still ahead of the feed: one saved before its source was last
// written is in what that source says now.
function liveErrands(c: Ctx, now = Date.now()): Errand[] {
  return freshErrands(c.d.errands, now).filter(e => {
    if (e.savedAt === undefined) return true
    if (e.failed) return true
    const from = sourceOf(c.d.feed, e)
    return !from || from.updatedAt <= e.savedAt
  })
}

const subsOf = (t: FeedTodo): NonNullable<FeedTodo['subtasks']> => t.subtasks ?? (t.left ?? []).map(title => ({ title, done: false }))

// A todo with one change of the person's made to it.
function changed(t: FeedTodo, e: Errand): FeedTodo {
  if (e.kind === 'status' && e.to) return { ...t, status: e.to }
  // Looked at and good: no longer waiting on them, wherever its list puts it.
  if (e.kind === 'moved') return t.status === 'review' ? { ...t, status: 'doing' } : t
  if (!e.sub) return t
  const sub = e.sub
  const subs = subsOf(t)
  const steps = t.steps ?? { done: subs.filter(s => s.done).length, total: subs.length }
  const made = (next: typeof subs, done: number, total: number): FeedTodo => ({
    ...t,
    subtasks: next,
    left: next.filter(s => !s.done).map(s => s.title),
    next: t.next && next.some(s => s.done && same(s.title, t.next!)) ? undefined : t.next,
    steps: { done: Math.max(0, done), total },
  })
  if (e.kind === 'sub-add') return subs.some(s => same(s.title, sub)) ? t : made([...subs, { title: sub, done: false }], steps.done, steps.total + 1)
  const want = e.kind === 'sub-done'
  const at = e.n && subs[e.n - 1] && same(subs[e.n - 1]!.title, sub) ? e.n - 1 : subs.findIndex(s => same(s.title, sub))
  if (at < 0 || subs[at]!.done === want) return t
  return made(subs.map((s, i) => (i === at ? { ...s, done: want } : s)), steps.done + (want ? 1 : -1), steps.total)
}

// The feed's todos as the person has them now: with what they changed here,
// and without what they marked done or deleted (`held`: one whose Undo is
// still there stays, in its place).
function todosOf(c: Ctx, now = Date.now(), held = false): FeedTodo[] {
  const live = liveErrands(c, now)
  return (c.d.feed?.todos ?? []).flatMap(t => {
    const on = live.filter(e => e.key === t.key || e.key === reviewId(t))
    return on.some(e => e.kind === 'done' || (e.kind === 'delete' && !(held && e.held))) ? [] : [on.reduce(changed, t)]
  })
}

const onList = (c: Ctx, title: string) => (c.d.feed?.todos ?? []).some(t => same(t.title, title)) || freshErrands(c.d.errands).some(e => e.kind === 'add' && same(e.title, title))

type Choice = { label: string; reason: string | null; run: () => void }
const optionsOf = (choices: Choice[]): DecOption[] => choices.slice(0, MAX_OPTIONS).map((ch, i) => ({ n: i + 1, recommended: i === 0, reason: i === 0 ? ch.reason : null, act: action(`dec-o${i + 1}`, `${i + 1}: ${ch.label}`, ch.label, ch.run) }))

// A todo of the person's that waits on their review, as a decision: what is
// next on it, or its title. Its answers are for the list it came from, so
// they start in the prompt, for the person's Claude to carry there.
const reviewId = (t: FeedTodo) => `td:${t.key}`
function reviewDecision(c: Ctx, act: Actions, t: FeedTodo, now: number): Decision {
  const k = `dc-td-${keyOf(t.key).slice(0, 64)}`
  const key = `fd|${reviewId(t)}`
  const name = `my todo${t.num ? ` #${t.num}` : ''} “${t.title}”`
  const at = t.link ? ` (${t.link})` : ''
  const title = nextOf(t) ?? t.title
  const due = dueOf(t.due, now)
  const choices: Choice[] = []
  if (t.link) choices.push({ label: openWords(t.link), reason: 'Opens it where it lives, to look before you say.', run: () => act.openLink(t.link!) })
  choices.push({ label: 'Looks good', reason: `Moves it on in ${t.source}.`, run: () => act.saveTodo({ kind: 'moved', title: t.title, key: reviewId(t), text: `I looked at ${name}${at} and it looks good. Move it on in ${listOf(c, t.source)}` }) })
  choices.push({ label: 'Needs changes', reason: null, run: () => act.fill(`I looked at ${name}${at} and it needs changes: `) })
  choices.push({ label: 'Hide', reason: null, run: () => act.decHide(key, { text: `Hid “${cutTo(title, 60)}”. It stays on ${t.source}` }) })
  const steps = t.steps ? `${t.steps.done} of ${t.steps.total} steps are done.` : null
  return {
    k,
    key,
    from: 'todo',
    face: faceOf(t.source),
    wait: due?.text ?? 'in review',
    hot: due !== null && due.days <= 0,
    minutes: 0,
    title,
    context: [title === t.title ? null : t.title, steps].filter((x): x is string => Boolean(x)),
    options: optionsOf(choices),
    stub: null,
    links: [],
    chat: null,
    select: action(`${k}-q`, `${t.source}: ${title}`, 'Open', () => act.decFocus(key, 'dec-o1')),
    sub: [t.source, t.num ? `#${t.num}` : null, title === t.title ? null : cutTo(t.title, 40)].filter(Boolean).join(' · '),
    first: 'dec-o1',
    lane: 'review',
    ...LOOSE,
    todo: { num: t.num ?? '', todo: t },
  }
}
// What comes next on a todo: what its source says, or its first step left.
const nextOf = (t: FeedTodo): string | null => t.next ?? t.left?.[0] ?? null
const cutTo = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1).replace(/\s\S*$/, '')}…`)

// Everything that waits on the person, in line: what is due by tomorrow or
// belongs to a todo that is due or late, the soonest first; then people in
// shared sessions, who are stopped until they hear, the longest waiting first;
// then the person's own sessions; then what is on their todos; then the rest.
const soon = (days: number | undefined) => days !== undefined && days <= 1
function collect(c: Ctx, act: Actions, now = Date.now()): Decision[] {
  const { d } = c
  const hidden = new Set(d.decHidden ?? [])
  const feed = (d.feed?.decisions ?? []).filter(f => !hidden.has(hiddenFeed(f)))
  // How many wait on each todo, to say how many are left.
  const count = new Map<string, number>()
  for (const num of feed.map(f => f.todo)) if (num) count.set(num, (count.get(num) ?? 0) + 1)
  // A todo to review is one more, unless what it waits on is already here.
  const reviews = todosOf(c, now).filter(t => t.mine && t.status === 'review' && !(t.num && count.has(t.num)) && !hidden.has(`fd|${reviewId(t)}`) && !hidden.has(hiddenTodo(t)))
  const items = d.items.map(i => itemDecision(act, i, now)).filter(x => !hidden.has(x.key))
  const all = [...items, ...feed.map(f => feedDecision(c, act, f, now, f.todo && count.get(f.todo) === 1 ? f.todo : undefined)), ...reviews.map(t => reviewDecision(c, act, t, now))]
  const due = new Map(feed.map(f => [hiddenFeed(f), dueOf(f.due, now)?.days]))
  const days = new Map<string, number>()
  for (const x of all) {
    const own = due.get(x.key)
    const todos = x.todo?.todo ? dueOf(x.todo.todo.due, now)?.days : undefined
    const at = Math.min(soon(own) ? own! : Infinity, todos !== undefined && todos <= 0 ? todos : Infinity)
    days.set(x.key, at)
    x.rank = at < Infinity ? 0 : x.lane === 'share' ? 1 : x.lane === 'agent' ? 2 : x.todo ? 3 : 4
    x.todoLine = todoLine(act, x, x.todo ? (count.get(x.todo.num) ?? 0) : 0, now, hidden)
  }
  return all.sort((a, b) => a.rank - b.rank || (a.rank === 0 ? days.get(a.key)! - days.get(b.key)! : 0) || b.minutes - a.minutes)
}

// "Todo #59 Handle access requests · 3d late, 2 waiting on you".
function todoLine(act: Actions, x: Decision, n: number, now: number, hidden: ReadonlySet<string>): Decision['todoLine'] {
  // A todo to review names itself at its head already.
  if (!x.todo || x.lane === 'review') return null
  const { num, todo } = x.todo
  const text = `Todo #${num}${todo ? ` ${cutTo(todo.title, 48)}` : ''}`
  const due = todo ? dueOf(todo.due, now) : null
  const tail = [due && due.days <= 1 ? due.text : null, n > 1 ? waiting(n) : null].filter(Boolean).join(', ')
  const open = todo && !hidden.has(hiddenTodo(todo)) ? action('dec-todo', `Open todo #${num}: ${todo.title}${tail ? `, ${tail}` : ''}`, text, () => act.toTodo(todo.key)) : null
  return { act: open, text, tail }
}

export function decisionsModel(c: Ctx, act: Actions, now = Date.now()): DecisionsModel {
  const { d } = c
  const all = collect(c, act, now)
  const open = all.find(x => x.key === d.decFocus) ?? null
  const { select: _row, ...shown } = open ?? ({} as Decision)
  return {
    rows: all.map(x => ({
      k: x.k,
      from: x.from,
      face: x.face,
      title: x.title,
      sub: x.sub,
      wait: x.wait,
      hot: x.hot,
      open: x === open,
      select: { ...x.select, label: [x.select.label, x.wait, x === open ? 'open' : null].filter(Boolean).join(', '), ...(x === open ? { name: 'Close', run: () => act.decFocus(null, x.select.id) } : {}) },
    })),
    focused: open && shown,
    count: all.length,
    order: all.map(x => x.key),
    firsts: all.map(x => [x.key, x.first]),
    empty: all.length ? null : { title: 'Nothing is waiting on you.', line: d.feed ? 'Your agents are all working, and nothing else waits on you.' : 'Your agents are all working.' },
    keys: `Keys: ${open?.options.length ? `1–${open.options.length} answer · ` : ''}j / k open the next or the one before · u undo`,
  }
}

export function pendingOf(c: Ctx, act: Actions): Pending | null {
  const p = c.d.pending
  return p ? { text: p.text, undo: action('dec-undo', `Undo: ${p.text}`, 'Undo', act.decUndo) } : null
}

// ------------------------------------------------------------ keys

// What a key does on Decisions, in a terminal: 1 to 4 answer the open one as
// its numbered buttons do, j and k open the next one or the one before, and u
// is Undo while an answer waits to go. Only while the ring is on one of
// Decisions' buttons or a tab: anywhere else the key goes on as typed. `order`: every decision's key,
// in line; `firsts`: the control the ring goes to when each opens; `rows`:
// the press each one's row is, so that with none open j opens the row the
// ring is on; `options`: how many answers the open one has.
export type DecKeys = { order: string[]; focused: string | null; firsts: ReadonlyMap<string, string>; rows?: ReadonlyMap<string, string>; options: number }
type KeyDoes = { pass: true } | { undo: true } | { focus: string; first: string } | { answer: number } | { nothing: true } | { keep: string }
export const DECISION_KEYS = ['1', '2', '3', '4', 'j', 'k', 'u'] as const
export function decisionKey(key: string, mods: { ctrl?: boolean; meta?: boolean }, ring: string | null, keys: DecKeys | null, waiting: boolean, held: string | null = null): KeyDoes {
  // Todos has one key: `u`, while a delete there can still be undone.
  if (key === 'u' && held && !mods.ctrl && !mods.meta && ring !== null && (ring === 'tab-todos' || (/^td-/.test(ring) && !ring.endsWith('-sub-title')))) return { keep: held }
  const onDecisions = ring !== null && (/^dec-/.test(ring) || /^dc-.+-q$/.test(ring) || /^tab-/.test(ring))
  if (!keys || !onDecisions || mods.ctrl || mods.meta) return { pass: true }
  if (key === 'u') return waiting ? { undo: true } : { pass: true }
  if (key === 'j' || key === 'k') {
    const at = keys.order.indexOf(keys.focused ?? '')
    const ringed = at < 0 ? keys.order.findIndex(x => keys.rows?.get(x) === ring) : -1
    const to = keys.order[key === 'j' ? (at < 0 ? Math.max(0, ringed) : at + 1) : (at < 0 ? ringed : at) - 1]
    return to ? { focus: to, first: keys.firsts.get(to) ?? 'dec-o1' } : { nothing: true }
  }
  const n = Number(key)
  return Number.isInteger(n) && n >= 1 && n <= keys.options ? { answer: n } : { pass: true }
}

// Where the ring goes once this one is off the list: the row after it, or
// else the one before, or else the tab.
export function ringAfter(keys: DecKeys | null, key: string): string[] {
  const at = keys?.order.indexOf(key) ?? -1
  const near = at < 0 ? [] : [keys!.order[at + 1], keys!.order[at - 1]]
  return [...near.flatMap(k => (k ? (keys!.rows?.get(k) ?? []) : [])), 'tab-decisions']
}

// ------------------------------------------------------------ todos

// The person's own list as their feed has it, grouped by where the work
// stands. One opens in place with its subtasks and what can be done from here:
// open it where it lives, work on it, move it, tick it off, delete or hide it.
export type TodoRow = {
  k: string
  key: string
  num: string | null
  title: string
  next: string | null
  sub: string
  // What `sub` says, apart, for the app's row to place each: where it
  // stands, its steps, its priority and who else is on it.
  state: TodoState
  steps: { done: number; total: number } | null
  priority: number | null
  others: Faceable[]
  note: string | null
  due: string | null
  hot: boolean
  open: boolean
  select: Action
  // A change to it is taking long to reach its list.
  saving: boolean
  // Just deleted: the press that keeps it. Null otherwise.
  undo: Action | null
  // Opened: its subtasks, done ones too, in the list's order, and the box for
  // a new one.
  subs: SubRow[]
  // The sessions on it: the most pressing one's words for its line (none
  // while all are idle), and opened, each that is on no subtask.
  agent: { state: Sessions[string]; words: string } | null
  agents: AgentOn[]
  // Opened, in review: what it waits on the person for, in its own words.
  asks: string | null
  addSub: Action | null
  subBox: { key: string; placeholder: string; submit: (title: string) => void } | null
  acts: Action[]
  // Where it can be moved, once Move to is pressed.
  moves: Action[]
  // The press that comes first, by its id.
  main: string
  // Opened: why the work on it hasn't started, or how a save went.
  said: string | null
}
export type SubRow = { k: string; title: string; done: boolean; toggle: Action; agent: AgentOn | null }
// A session of the person's on a todo or a subtask: how it is doing, and the
// press that opens it.
// `ask`: what it needs the person for, and `about`, where things stood when it
// asked; null while it works, and where it isn't known.
// `past`: it isn't on it now; `open` is null where the app no longer lists it.
export type AgentOn = { state: Sessions[string]; words: string; title: string; ask: string | null; about: string | null; past?: true; open: Action | null }
const DOING: Record<Sessions[string], string> = { needs: 'Claude needs you', stopped: 'Claude stopped', working: 'Claude working', finished: 'Claude finished', idle: 'Claude idle' }
// What calls for the person first, first.
const PRESSING = Object.keys(DOING)
export type TodoState = 'todo' | 'doing' | 'review' | 'waiting'
type TodoGroup = { k: string; title: string; state: TodoState; rows: TodoRow[] }
// `create`: a new todo, which starts in the prompt too. Null with no list to
// put it on.
// `box`: the box for a new todo is open, and what its Enter does.
export type TodosModel = { create: Action | null; box: { placeholder: string; submit: (title: string) => void } | null; groups: TodoGroup[]; empty: { title: string; line: string } | null; sources: string; refresh: { act: Action | null; reading: boolean; failed: string | null } | null; board: { ask: string; acts: Action[] } | null; boards: Action[] }

// Where a todo can stand, as its group's heading and Move to both say it.
export const GROUPS: Record<TodoState, string> = { todo: 'To do', doing: 'Working on', review: 'Needs your review', waiting: 'Waiting on others' }

export const todoKey = (t: { key: string }) => `td-${keyOf(t.key).slice(0, 64)}`
export const hiddenTodo = (t: FeedTodo) => `td|${t.key}`

const waiting = (n: number) => (n === 1 ? 'waiting on you' : `${n} waiting on you`)

// What opening a link does, by where it goes, so the button says it.
function openWords(link: string): string {
  let url: URL
  try {
    url = new URL(link)
  } catch {
    return 'Open link'
  }
  const host = url.hostname.replace(/^www\./, '')
  const on = /^\/[^/]+\/[^/]+\/(pull|issues)\/(\d+)/.exec(url.pathname)
  if (host === 'github.com') return on ? `Open ${on[1] === 'pull' ? 'PR' : 'issue'} #${on[2]}` : 'Open on GitHub'
  if (host.endsWith('.slack.com')) return 'Open in Slack'
  if (host === 'mail.google.com') return 'Open in Gmail'
  return `Open ${host}`
}

const DAY = 86_400_000
// "late", "today", "tomorrow" or the date, from a YYYY-MM-DD due date, by
// the person's own calendar day.
export function dueOf(due: string | undefined, now: number): { text: string; days: number } | null {
  const m = due ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(due) : null
  if (!m) return null
  const at = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime()
  const t = new Date(now)
  const today = new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime()
  const days = Math.round((at - today) / DAY)
  if (days < 0) return { text: days === -1 ? 'due yesterday' : `${-days} days late`, days }
  if (days === 0) return { text: 'due today', days }
  if (days === 1) return { text: 'due tomorrow', days }
  const d = new Date(at)
  return { text: `due ${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`, days }
}

// How a session of the person's stands, and what it needs them for: what it is
// stopped at, or the question it last ended on.
function sessionOn(c: Ctx, id: string): Pick<AgentOn, 'state' | 'words' | 'ask' | 'about'> | null {
  const said = c.d.sessions?.[id]
  if (!said) return null
  const its = c.d.items.filter(i => i.chat === id && !i.share)
  const held = said === 'working' ? undefined : its.find(i => i.blocked)
  const q = said === 'working' || said === 'stopped' ? undefined : its.findLast(i => !i.blocked)
  const on = held ?? q
  const state = on ? 'needs' : said
  return { state, words: DOING[state], ask: on?.ask ?? null, about: held ? null : (q?.detail ?? null) }
}

// A session that isn't on it now: done with it, or put aside. Said by its name
// in the app, and never as working or needing anyone, whatever it does since.
const nameIn = (c: Ctx, id: string, title: string) => c.d.sessionInfo?.names[id] ?? (title || 'a session')
function pastOn(c: Ctx, act: Actions, id: string, title: string, on: string, ak: string, did: 'done' | 'idle'): AgentOn {
  const name = nameIn(c, id, title)
  const gone = c.d.sessionInfo?.gone.includes(id) === true
  const words = `${did === 'idle' ? 'Paused in' : /^review\b/i.test(on) ? 'Reviewed in' : 'Worked on in'} ${name}`
  return { state: did === 'idle' ? 'idle' : 'finished', words: gone ? `${words}. It can’t be opened: the app doesn’t list it any more` : words, title: '', ask: null, about: null, past: true, open: gone ? null : action(ak, `${words}: open the session`, 'Open the session', () => act.openChat(id)) }
}

// A review by its title and link.
const isReviewOf = (title: string, link: string | undefined) => /^review\b/i.test(title.trim()) && pullOf(link) !== null
const notStarted = (c: Ctx, key: string) => (c.d.notStarted?.[key] ? `Couldn’t start a new session here, so the review waits: ${c.d.notStarted[key]}` : null)

// A list kept in a claude.ai artifact is read and saved to with the person's
// own account, so each is asked about once, by name, before anything is read.
// The feed file that names it may be any tool's. What they said stays at the
// foot, to change.
function boardsOf(c: Ctx, act: Actions): Pick<TodosModel, 'board' | 'boards'> {
  const { d } = c
  if (!d.boardsHere) return { board: null, boards: [] }
  const all = (d.feed?.sources ?? []).flatMap(s => (s.db ? [{ name: s.name, db: s.db, key: boardKey(s.db) }] : []))
  const said = d.boardsOk ?? {}
  const next = all.find(b => said[b.key] === undefined)
  return {
    board: next ? {
      ask: `Let Trail read and save “${next.name}” with your claude.ai account? It is the collection ${next.db.collection} in artifact ${next.db.artifact}, and nothing else there is touched. Without it, the list is as your feed left it, and an agent of yours saves your changes.`,
      acts: [action('board-yes', `Use your claude.ai account for ${next.name}`, 'Yes, use my account', () => act.allowBoard(next.key, true)), action('board-no', `Don't use your claude.ai account for ${next.name}`, 'No', () => act.allowBoard(next.key, false))],
    } : null,
    boards: all.flatMap((b, i) => (said[b.key] === undefined ? [] : [action(`board-set-${i + 1}`, `${said[b.key] ? 'Stop using' : 'Use'} your claude.ai account for ${b.name}`, `${said[b.key] ? 'Stop using' : 'Use'} my account for ${b.name}`, () => act.allowBoard(b.key, !said[b.key]))])),
  }
}

// A new todo, from Enter until its list has it: a row like any other, that
// opens and can be deleted, saved or not.
function addedRow(c: Ctx, act: Actions, e: Errand, now: number): TodoRow {
  const key = `added:${e.at}`
  const k = todoKey({ key })
  const open = c.d.todoOpen === key
  const acts = [
    e.failed ? action(`${k}-again`, `Try to save “${e.title}” again`, 'Try again', () => act.saveTodo({ kind: 'add', title: e.title, text: e.text, ...(e.link ? { link: e.link } : {}) })) : null,
    action(`${k}-delete`, `Delete “${e.title}”`, 'Delete', () => act.deleteAdded({ at: e.at, title: e.title })),
  ].filter((a): a is Action => a !== null)
  const to = sourceOf(c.d.feed, e)?.name ?? 'your list'
  return {
    k,
    key,
    num: e.num ?? null,
    title: e.title,
    next: null,
    sub: '',
    state: 'todo',
    steps: null,
    priority: null,
    others: [],
    note: null,
    due: e.failed ? 'not saved' : null,
    hot: Boolean(e.failed),
    open,
    select: action(`${k}-q`, `${e.title}${e.failed ? ', not saved' : ''}`, open ? 'Close' : 'Open', () => act.openTodo(key)),
    saving: !e.failed && slow(e, now),
    undo: null,
    subs: [],
    agent: null,
    agents: [],
    asks: null,
    addSub: null,
    subBox: null,
    main: acts[0]!.id,
    said: !open ? null : e.failed ? `Not saved: ${e.failed.replace(/\.$/, '')}.` : e.saved ? `Saved to ${to}. There is more to do with it here once ${to} has been read again.` : `On its way to ${to}.`,
    acts,
    moves: [],
  }
}

export function todosModel(c: Ctx, act: Actions, now = Date.now()): TodosModel {
  const { d } = c
  const feed = d.feed
  const hidden = new Set(d.decHidden ?? [])
  const errands = liveErrands(c, now)
  const list = todosOf(c, now, true).filter(t => !hidden.has(hiddenTodo(t)))
  const added = errands.filter(e => e.kind === 'add' && !e.dropped && !(feed?.todos ?? []).some(t => same(t.title, e.title) || (e.num !== undefined && t.num === e.num && sourceOf(feed ?? null, t) === sourceOf(feed ?? null, e)))).map(e => addedRow(c, act, e, now))
  // Whoever else is on it: never the person, however the list writes them.
  const othersOf = (t: FeedTodo) => (t.mine && (t.owners ?? []).length < 2 ? [] : (t.owners ?? []).filter(o => o && o.toLowerCase() !== c.me?.toLowerCase()))
  // What each waits on a decision about.
  const waits = collect(c, act, now)
  const tied = (t: FeedTodo) => waits.filter(({ todo }) => (todo?.todo ? todo.todo.key === t.key : Boolean(t.num) && todo?.num === t.num))
  // The person's own is where its list, or they, put it. Someone else's
  // waits on them, unless it waits on a decision of the person's.
  const groupOf = (t: FeedTodo): TodoState => (t.mine ? t.status : !tied(t).length ? 'waiting' : t.status === 'waiting' ? 'doing' : t.status)
  const row = (t: FeedTodo): TodoRow => {
    const k = todoKey(t)
    const due = dueOf(t.due, now)
    const open = d.todoOpen === t.key
    const acts: Action[] = []
    if (t.link && !isGitHub(t.link)) acts.push(action(`${k}-open`, `${openWords(t.link)}, for “${t.title}”`, openWords(t.link), () => act.openLink(t.link!)))
    acts.push(action(`${k}-done`, `Mark “${t.title}” done`, 'Mark done', () => act.saveTodo({ kind: 'done', title: t.title, key: t.key, text: `Mark my todo${t.num ? ` #${t.num}` : ''} “${t.title}” done in ${listOf(c, t.source, t.link)}` })))
    // The person's own can go for good; anyone's can be hidden here only.
    if (t.mine) acts.push(action(`${k}-delete`, `Delete “${t.title}”`, 'Delete', () => act.saveTodo({ kind: 'delete', title: t.title, key: t.key, text: `Delete ${nameOf(t)} from ${listOf(c, t.source, t.link)}, for good` })))
    acts.push(action(`${k}-hide`, `Hide “${t.title}” here`, 'Hide', () => act.todoHide(t.key)))
    // Its name to the agent that saves a change to it.
    const it = nameOf(t)
    const at = listOf(c, t.source, t.link)
    const stands = new Map((t.sessions ?? []).map(s => [s.id, s.status]))
    const on = (id: string, title: string, ak: string): AgentOn[] => {
      const past = stands.get(id)
      if (past === 'done' || past === 'idle') return [pastOn(c, act, id, title, t.title, ak, past)]
      const s = sessionOn(c, id)
      return s ? [{ ...s, title: same(title, t.title) ? '' : title, open: action(ak, `${s.words}${s.ask ? ` (${s.ask})` : ''}: open the session on “${title || t.title}”`, 'Open the session', () => act.openChat(id)) }] : []
    }
    const inSubs = new Set(subsOf(t).filter(s => !s.done).map(s => s.session))
    const started = workOf(d.workStarted, hiddenTodo(t), now)?.chat
    const ids = [...(t.sessions ?? []), ...(started && !t.sessions?.some(s => s.id === started) ? [{ id: started, title: t.title }] : [])]
    const byPress = (a: AgentOn, b: AgentOn) => Number(a.past ?? false) - Number(b.past ?? false) || PRESSING.indexOf(a.state) - PRESSING.indexOf(b.state)
    const agents = ids.filter(s => !inSubs.has(s.id)).flatMap((s, i) => on(s.id, s.title, `${k}-chat-${i + 1}`)).sort(byPress)
    const top = [...agents, ...subsOf(t).flatMap(s => (s.session && !s.done ? on(s.session, s.title, `${k}-s-top`) : []))].filter(a => !a.past).sort(byPress)[0]
    const has = (part: TodoPart) => open && (d.todoParts ?? []).includes(`${part}|${t.key}`)
    const review = isReviewOf(t.title, t.link)
    const move = t.mine && (t.status !== 'doing' || sourceOf(feed ?? null, t)?.db) ? { move: moveOf(c, t, 'doing') } : {}
    const key = hiddenTodo(t)
    const goTo = agents.find(a => a.open && (!a.past || a.state === 'idle'))
    if (goTo) acts.unshift(action(`${k}-work`, goTo.open!.label, 'Open the session', goTo.open!.run))
    else acts.unshift(action(`${k}-work`, `Work on “${t.title}” with your Claude`, review && !workOf(d.workStarted, key, now) ? 'Start the review' : workWords(c, key), () => act.startWork({ key, title: t.title, text: feedPrompt(t, true, review), ...(review ? { review: true as const } : {}), ...move })))
    // Ask a teammate goes here, and in itemDecision's `options`.
    const main = acts[0]!.id
    if (t.mine) acts.splice(1, 0, action(`${k}-move`, `Move “${t.title}”`, 'Move to', () => act.toggleTodoPart('move', t.key)))
    const moves = has('move') ? (Object.keys(GROUPS) as TodoState[]).filter(to => to !== t.status).map(to => action(`${k}-to-${to}`, `Move “${t.title}” to ${GROUPS[to]}`, GROUPS[to], () => act.saveTodo(moveOf(c, t, to)))) : []
    const subs: SubRow[] = open ? subsOf(t).map((s, i) => ({
      k: `${k}-s-${i + 1}`,
      title: s.title,
      done: s.done,
      agent: (s.session && !s.done ? on(s.session, s.title, `${k}-s-${i + 1}-chat`)[0] : null) ?? null,
      toggle: action(`${k}-s-${i + 1}`, `${s.done ? 'Untick' : 'Tick off'} “${s.title}”`, s.done ? 'Untick' : 'Tick off', () => act.saveTodo({ kind: s.done ? 'sub-undone' : 'sub-done', title: t.title, key: t.key, sub: s.title, ...(t.subtasks ? { n: i + 1 } : {}), text: `${s.done ? 'Untick' : 'Tick off'} the subtask${t.subtasks ? ` ${i + 1},` : ''} “${s.title}”${t.subtasks ? ',' : ''} of ${it} in ${at}` })),
    })) : []
    const others = othersOf(t)
    const xs = tied(t)
    const sub = [
      t.priority !== undefined && t.priority < 3 ? `P${t.priority}` : null,
      // Where it stands, unless its group or what it waits on says that already.
      t.status === groupOf(t) || (xs.length && t.status !== 'doing') ? null : t.status === 'doing' ? 'doing' : t.status === 'review' ? 'in review' : null,
      groupOf(t) === 'waiting' && !others.length ? 'nobody named' : null,
      t.steps ? `${t.steps.done} of ${t.steps.total} done` : null,
      others.length ? `${groupOf(t) === 'waiting' ? 'waiting on' : 'with'} ${others.slice(0, 3).join(', ')}${others.length > 3 ? ` +${others.length - 3}` : ''}` : null,
      open || nextOf(t) ? null : (t.note ?? null),
    ].filter((x): x is string => Boolean(x)).join(' · ')
    return {
      k,
      key: t.key,
      num: t.num ?? null,
      title: t.title,
      // Opened, its first step left says it under Steps left.
      next: open && t.left?.length && nextOf(t) === t.left[0] ? null : nextOf(t),
      sub,
      state: groupOf(t),
      steps: t.steps ?? null,
      priority: t.priority !== undefined && t.priority < 3 ? t.priority : null,
      others: others.map(faceOf),
      note: nextOf(t) ? null : (t.note ?? null),
      due: due?.text ?? null,
      hot: due !== null && due.days <= 0 && groupOf(t) !== 'waiting' && t.mine,
      open,
      select: action(`${k}-q`, `${t.title}${due ? `, ${due.text}` : ''}${xs.length ? `, ${waiting(xs.length)}` : ''}`, open ? 'Close' : 'Open', () => act.openTodo(t.key)),
      saving: errands.some(e => slow(e, now) && (e.key === t.key || e.key === reviewId(t))),
      undo: errands.some(e => e.kind === 'delete' && e.held && e.key === t.key) ? action(`${k}-undo`, `Undo: keep “${t.title}”`, 'Undo', () => act.keepTodo(t.key)) : null,
      subs,
      agent: top && top.state !== 'idle' ? { state: top.state, words: top.words } : null,
      main,
      said: open ? notStarted(c, key) : null,
      agents: open ? agents : [],
      asks: open && groupOf(t) === 'review' ? (xs.map(x => x.title).find(x => x !== t.title && !subs.some(s => s.title === x)) ?? t.note ?? null) : null,
      addSub: open ? action(`${k}-sub`, `Add a subtask to “${t.title}”`, 'Add subtask', () => act.toggleTodoPart('sub', t.key)) : null,
      subBox: has('sub') ? { key: `${k}-sub-title`, placeholder: 'What’s the subtask?', submit: title => (title.trim() ? act.saveTodo({ kind: 'sub-add', title: t.title, key: t.key, sub: title.trim(), text: `Add the subtask “${title.trim()}” to ${it} in ${at}, after its other subtasks` }) : act.toggleTodoPart('sub', t.key)) } : null,
      acts,
      moves,
    }
  }
  // Due first (late, today, soon), then by priority (0 first), then as the
  // feed listed them.
  const order = (a: FeedTodo, b: FeedTodo) => {
    const da = dueOf(a.due, now)?.days ?? Infinity
    const db = dueOf(b.due, now)?.days ?? Infinity
    if (da !== db) return da - db
    return (a.priority ?? 3) - (b.priority ?? 3)
  }
  const groups: TodoGroup[] = (['review', 'doing', 'todo', 'waiting'] as const)
    .map(g => ({ k: `td-g-${g}`, title: GROUPS[g], state: g, rows: [...(g === 'todo' ? added : []), ...list.filter(t => groupOf(t) === g).sort(order).map(row)] }))
    .filter(g => g.rows.length > 0)
  const names = (feed?.sources ?? []).map(s => `${s.name}, ${s.ago}${s.decisionsAgo ? ` (what it says waits on you, ${s.decisionsAgo})` : ''}`)
  // Read again with one press: only the todos kept on a board the person said
  // yes to. Nothing else in the feed is asked for again.
  const live = (feed?.sources ?? []).filter(s => s.db && d.boardsOk?.[boardKey(s.db)] === true)
  const reads = live.map(s => ({ s, r: d.boardReads?.[boardKey(s.db!)] }))
  const broken = reads.find(x => x.r?.failed)
  const board = boardOf(c)
  return {
    create: board ? action('todo-new', `New todo in ${board}`, 'New todo', act.toggleNewTodo) : null,
    box: board && d.newTodo ? { placeholder: (feed?.sources ?? []).filter(s => s.list || s.todos > 0).length > 1 ? `What needs doing? It goes on ${board}` : 'What needs doing?', submit: title => (title.trim() ? act.saveTodo({ kind: 'add', title: title.trim(), text: `Add “${title.trim()}” to ${listOf(c, board)} as a todo of mine` }) : act.toggleNewTodo()) } : null,
    groups,
    empty: groups.length ? null : feed?.sources.length ? { title: 'Nothing on your list.', line: 'Everything your feed lists is done or hidden here.' } : { title: 'No list here yet.', line: 'Todos come from your own tools: anything that writes a list into ~/.trail/feed.' },
    sources: names.length ? `From ${names.join(' · ')}` : '',
    refresh: live.length ? {
      act: action('todos-refresh', `Refresh: read your todos on ${live.map(s => s.name).join(' and ')} again`, 'Refresh', act.refreshTodos),
      reading: reads.some(x => x.r?.reading),
      failed: broken ? `Couldn’t read ${broken.s.name}: ${broken.r!.failed}. These are its todos as of ${broken.s.ago}.` : null,
    } : null,
    ...boardsOf(c, act),
  }
}
