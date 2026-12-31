// What a session is asking the person, in its own words, and how the inbox
// orders it. Pure: nothing here touches Claude Code.

import type { OpenSession } from '../rooms/server/src/open-sessions.mjs'
import type { Change } from './visitor'

import { askedAtEnd } from '../rooms/server/src/asked-at-end.mjs'
export { askedAtEnd }

export type Kind = 'permission' | 'question' | 'plan' | 'asked'
export type Ask = {
  id: string
  kind: Kind
  /** The question itself, never whatever the session said last. */
  ask: string
  /** What it is about: the command, the plan, what was said just before. */
  detail?: string
  options?: string[]
  /** What each of `options` comes to if it is picked, in the same order, as the session said it; '' where it didn't. */
  does?: string[]
  /** Which of `options` the session would pick, by its place. */
  best?: number
  /** What to decide, and where things stand, as the session wrote them for the inbox (brief.ts). */
  headline?: string
  brief?: string
  /** Questions asked together with this one. */
  more?: number
  /** It takes several of its answers at once. */
  multi?: true
  /** The visitor whose turn needs it. */
  visitor?: string
  at: number
  /** The session went on since, without the person: the question isn't at its end any more. */
  buried?: boolean
  /** Asked before its session was closed and resumed, or loaded this plugin again, and not in its conversation: all that is known of it came from its file. */
  before?: boolean
  /** The session said it can't go on until the person answers. The desktop app's box says so, or the session does with its headline (brief.ts). */
  blocked?: boolean
  /** The session has settled on its next step and waits for a yes alone, as it said with its headline. */
  go?: boolean
}

// One session's file in ~/.trail/inbox/.
export type Kept = {
  v: 1
  session: string
  /** The desktop app's id for its chat, which a link opens. */
  chat?: string
  /** It runs in the background, with no window of its own. */
  bg?: true
  folder: string
  title?: string
  /** What the person last typed there. */
  you?: string
  /** Its conversation on disk, once it is there. Deleting the session takes that away; closing or archiving it doesn't. */
  transcript?: string
  /** Written again while the session runs: one that stops saying so is closed. */
  seenAt: number
  /** It stopped in the middle of its work for this. */
  blocked?: Ask
  /** Its turn ended on these. */
  asked: Ask[]
  /** What it is on, while a turn runs in it. */
  doing?: Doing
  /** What the person answered in another session's pane: which question of `asked`, and which of its options, or the words they typed and when. */
  answer?: { id: string; n: number } | { id: string; text: string; at: number }
}

/** What a session does now and the steps it has done, of how many, from its own task list; without one, its last call in words. */
export type Doing = { now?: string; did: string[]; of: number; since: number; /** The job and where it stands, as the session wrote them for Home (brief.ts). */ headline?: string; brief?: string }

/** One of the person's sessions with a turn running, as its file says. */
export type Running = Doing & { session: string; chat?: string; title?: string; you?: string; folder: string; here: boolean; bg?: true }

export type Item = {
  key: string
  /** What the session wants. */
  kind: Kind
  /** The visitor whose turn needs it. */
  visitor?: string
  ask: string
  detail?: string
  options?: string[]
  does?: string[]
  best?: number
  headline?: string
  brief?: string
  more?: number
  multi?: true
  /** Claude Code's own question, while its card is up: the call that asks it, which an answer in that chat's pane goes to (inbox.ts answerCard). */
  card?: string
  you?: string
  /** The session's name. */
  title?: string
  where: string
  at: number
  blocked: boolean
  go?: true
  here: boolean
  /** Whether its session runs now. */
  open: boolean
  /** It runs with no window, and `claude attach` opens it. */
  bg?: true
  session: string
  chat?: string
  folder?: string
  /** Set for a question the person may put away: the session isn't held up by it. */
  dismiss?: { session: string; id: string }
  before?: boolean
  /** Asked by a share of this session's (asking.ts), and answered there: `id` is the change's own, or whose request it is. */
  share?: { room: string; id: string; what: 'change' | 'full' | 'request'; /** The very words this shows. */ change?: Change }
}

/**
 * Whether anything stands still until the person answers. A turn that ended on
 * a question is over: it is theirs to come back to, not something they hold up,
 * unless its session said it is stopped until they answer.
 */
export const holdsUp = (i: Pick<Item, 'kind'> & Partial<Pick<Item, 'blocked'>>): boolean => i.kind !== 'asked' || i.blocked === true

/**
 * Whether the pane of the chat that asks can answer Claude Code's own question
 * there, beside its card. What goes is words, never a press on one of the
 * card's own choices, so what the pane offers needn't be on the card. One that
 * asks several things at once is answered on its card.
 */
const byWords = (i: Partial<Pick<Item, 'kind' | 'here' | 'card' | 'more'>>): boolean => i.kind === 'question' && i.here === true && i.card !== undefined && !i.more

/**
 * The choices a press in the pane can answer with, in the words that go. A
 * question a turn ended on has them: its session is told where it runs, and goes
 * on with the answer where it is closed. So has Claude Code's own question in
 * the chat that asks it. In any other session's pane that one, and a permission
 * and a plan everywhere, are answered in their session alone.
 */
export const choicesOf = (i: Pick<Item, 'kind' | 'open' | 'before' | 'options'> & Partial<Pick<Item, 'here' | 'card' | 'more' | 'multi'>>): string[] =>
  byWords(i) && !i.multi ? (i.options ?? []).map((o) => o.replace(PICKED, '')) : i.kind === 'asked' && !(i.open && i.before) ? (i.options ?? []) : []

/** Whether the person can type an answer to it in the pane: the questions a press can answer, choices or none, and any this chat ended on, as their words go straight into it. */
export const takesWords = (i: Pick<Item, 'kind' | 'open' | 'before' | 'share'> & Partial<Pick<Item, 'here' | 'card' | 'more'>>): boolean => byWords(i) || (i.kind === 'asked' && (i.here === true || !(i.open && i.before)) && !i.share)

/** Words typed in another session's pane count for this long, and up to this many characters. */
export const TYPED_MS = 60_000
export const TYPED_MAX = 4_000

/** An answer to a question the session went past says what it answers. */
export const answering = (ask: Ask, said: string): string => (ask.buried ? `About “${ask.ask}”: ${said}` : said)
/**
 * What the person answers a question of this session's with: the choice they
 * pressed, by its number, or the words they typed. `asked` is the session's own
 * memory, so a choice's words are never the file's. Typed ones have to be: they
 * count only as the answer to a question this session waits on, just written,
 * and once, as the question is gone with its answer. A question known from the
 * file alone (`before`) takes neither.
 */
export function answerTo(asked: Ask[], answer: unknown, now = Date.now()): { ask: Ask; text: string; typed?: true } | null {
  const { id, n, text, at } = (answer ?? {}) as { id?: unknown; n?: unknown; text?: unknown; at?: unknown }
  const ask = asked.find((a) => a.id === id)
  if (ask && typeof text === 'string') {
    const said = text.trim()
    const fresh = typeof at === 'number' && now - at >= -5_000 && now - at < TYPED_MS
    return said && said.length <= TYPED_MAX && fresh && takesWords({ ...ask, open: true }) ? { ask, text: answering(ask, said), typed: true } : null
  }
  const said = ask && typeof n === 'number' && Number.isInteger(n) ? choicesOf({ ...ask, open: true })[n] : undefined
  return ask && said ? { ask, text: answering(ask, said) } : null
}

/** A running session writes its file this often; past OPEN_MS it is closed. */
export const BEAT_MS = 30_000
export const OPEN_MS = 90_000
/** A question nobody came back to in this long is let go. */
export const KEPT_MS = 3 * 24 * 60 * 60_000
/** One a closed session ended on shows this long, unless it is stopped for the answer or waits for a yes alone: most were settled elsewhere by then. */
export const CLOSED_KEPT_MS = 2 * 24 * 60 * 60_000
const MAX_ASKED = 5

export const cut = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text)
const str = (x: unknown): string => (typeof x === 'string' ? x.trim() : '')
const plain = (text: string): string => text.replace(/\*\*|__|`/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/^#+\s*/gm, '')
const line = (text: string): string => plain(text).replace(/\s+/g, ' ').trim()

// ---- What is asked ----

const LIST = /^\s*(?:[-*•]|\d+[.)])\s/
const WANTS = /\b(?:let me know|tell me|send me|share (?:the|your)|give me|please (?:confirm|provide|share|pick|choose|paste)|i(?:'|’)?ll need|i need (?:you|the|your)|waiting (?:for|on) you)\b/i
/**
 * What a turn may have asked further up than its last words, as when it opens
 * with a question and goes on to say what would help. The words alone can't
 * tell that from a question of its own that it answered, so its session is
 * asked (brief.ts judgePrompt) before this counts.
 */
export function mayAsk(answer: string): string | null {
  const text = answer.replace(/```[\s\S]*?(?:```|$)/g, '').replace(/https?:\/\/\S+/g, '')
  const said = text.split('\n').filter((l) => !/^\s*>/.test(l)).flatMap((l) => line(l.replace(LIST, '')).match(/.+?(?:[.!?]+(?=["')\]]*(?:\s|$))["')\]]*|$)/g) ?? []).map((x) => x.trim()).filter(Boolean)
  const found = said.find((x) => /\?["')\]]*$/.test(x) && !/\banything else\b/i.test(x)) ?? said.find((x) => WANTS.test(x))
  return found ? cut(found, 300) : null
}

/** Its answers, with what each does and the one it would pick, where it says. */
function answersOf(all: { label: string; does: string }[], best: number): Pick<Ask, 'options' | 'does' | 'best'> {
  const said = all.filter((a) => a.label)
  // One answer alone is no pick.
  const pick = said.length > 1 && best >= 0 ? said.indexOf(all[best]!) : -1
  return { ...(said.length && { options: said.map((a) => a.label) }), ...(said.some((a) => a.does) && { does: said.map((a) => a.does) }), ...(pick >= 0 && { best: pick }) }
}
const DOES_MAX = 160

/** The desktop app's next-step box, which says what a turn leaves to the person better than its text does. */
export const BOX_TOOL = /(?:^|__)wrap_up$/
export function askedInBox(input: Record<string, unknown>): ({ ask: string; detail?: string; blocked?: true } & Pick<Ask, 'options' | 'does' | 'best'>) | null {
  const ask = line(str(input.ask))
  if (!ask) return null
  const actions = (Array.isArray(input.actions) ? input.actions : []) as ({ label?: unknown; line?: unknown } | null)[]
  // The box has the one it would pick first. A press of the app's own, such as Commit, has no name here.
  const answers = answersOf(actions.map((a) => ({ label: cut(str(a?.label), 80), does: cut(line(str(a?.line)), DOES_MAX) })), 0)
  const detail = line(str(input.recap))
  return { ask: cut(ask, 300), ...(detail && { detail: cut(detail, 400) }), ...answers, ...(input.blocked === true && { blocked: true }) }
}

/** One message of a session's conversation, as Claude Code gives it. */
export type Row = { role: string; text: string; toolUses: readonly { tool: string; input: Record<string, unknown> }[] }
/**
 * The questions in a session's file, once it was loaded again or resumed, in
 * the words its own conversation has for them, read there as they were when
 * each was asked. That file alone isn't enough to press an answer by, as
 * whatever runs as the person can write it: one the conversation doesn't have
 * is marked `before`.
 */
export function askedBefore(asked: Ask[], rows: readonly Row[]): Ask[] {
  const own = rows.filter((r) => r.role === 'assistant')
  const boxes = own.flatMap((r) => r.toolUses.filter((t) => BOX_TOOL.test(t.tool)).map((t) => askedInBox(t.input)))
  const texts = own.flatMap((r) => [mayAsk(r.text), askedAtEnd(r.text)].map((x) => (typeof x === 'string' ? { ask: x } : x)))
  return asked.map((a) => {
    const same = (x: { ask: string } | null) => x?.ask === a.ask
    const said = boxes.findLast(same) ?? texts.findLast(same)
    if (!said) return { ...a, before: true }
    const { before: _before, detail: _detail, options: _options, does: _does, best: _best, ...rest } = a
    return { ...rest, ...said }
  })
}

/** How Claude Code's own question marks the answer it would pick, at the end of its name. */
export const PICKED = /\s*\(recommended\)\s*$/i

/** What a call that waits for the person asks of them. */
export function askedByCall(tool: string, input: Record<string, unknown>): Pick<Ask, 'kind' | 'ask' | 'detail' | 'options' | 'does' | 'best' | 'more' | 'multi'> {
  if (tool === 'AskUserQuestion') {
    const all = (Array.isArray(input.questions) ? input.questions : []) as { question?: unknown; multiSelect?: unknown; options?: { label?: unknown; description?: unknown }[] }[]
    const listed = Array.isArray(all[0]?.options) ? all[0].options : []
    const answers = answersOf(listed.map((o) => ({ label: cut(str(o?.label), 80), does: cut(line(str(o?.description)), DOES_MAX) })), listed.findIndex((o) => PICKED.test(str(o?.label))))
    // Its choices aren't pressed from the inbox, so what each means is read there.
    const means = listed.filter((o) => str(o?.label) && str(o?.description)).map((o) => `${line(str(o.label))}: ${line(str(o.description))}`).join(' · ')
    // Whole: what it asks may come last, after all it has to say first.
    return { kind: 'question', ask: cut(line(str(all[0]?.question)) || 'It has a question for you', 1_000), ...(means && { detail: cut(means, 400) }), ...answers, ...(all.length > 1 && { more: all.length - 1 }), ...(all[0]?.multiSelect === true && { multi: true as const }) }
  }
  if (tool === 'ExitPlanMode') {
    const [title = '', ...rest] = str(input.plan).split('\n').filter((l) => l.trim())
    const detail = line(rest.slice(0, 6).join(' '))
    return { kind: 'plan', ask: cut(line(title) || 'Its plan is ready to read', 200), ...(detail && { detail: cut(detail, 400) }) }
  }
  const command = str(input.command)
  const file = str(input.file_path) || str(input.notebook_path)
  const said = line(str(input.description))
  if (command) return { kind: 'permission', ask: said || 'Run a command', detail: `$ ${cut(command, 400)}` }
  if (file) return { kind: 'permission', ask: `${tool} ${file.split(/[\\/]/).at(-1)}`, detail: file }
  const [, server, name] = /^mcp__(.+?)__(.+)$/.exec(tool) ?? []
  const what = str(input.url) || str(input.query) || said
  return { kind: 'permission', ask: server ? `Use ${name!.replace(/[_-]+/g, ' ')} (${server.replace(/^plugin_/, '').replace(/_/g, ' ')})` : `Use ${tool}`, ...(what && { detail: cut(what, 400) }) }
}

// ---- What a session keeps ----

/** The turn ended on a question: kept with the ones before it that the person hasn't come back to. */
export function addAsked(asked: Ask[], one: Ask): Ask[] {
  return [...asked.filter((a) => a.ask !== one.ask).map((a) => ({ ...a, buried: true })), one].slice(-MAX_ASKED)
}

export function readKept(text: string): Kept | null {
  try {
    const k = JSON.parse(text) as Kept
    return k?.v === 1 && typeof k.session === 'string' && typeof k.folder === 'string' && typeof k.seenAt === 'number' && Array.isArray(k.asked) ? k : null
  } catch {
    return null
  }
}

// ---- What the inbox shows ----

const short = (folder: string, home: string): string => (home && (folder === home || folder.startsWith(`${home}/`)) ? `~${folder.slice(home.length)}` : folder)
const base = (folder: string): string => folder.split(/[\\/]/).filter(Boolean).at(-1) ?? folder

/** What each answer to Claude Code's own question means, from the one line a session on an older Trail says them all in: "Name: what it means · Name: what it means". */
function meansOf(a: Ask): Pick<Ask, 'does'> {
  if (a.does || a.kind !== 'question') return a.does ? { does: a.does } : {}
  const said = (a.detail ?? '').split(' · ')
  const does = (a.options ?? []).map((o) => said.find((x) => x.startsWith(`${o}: `))?.slice(o.length + 2) ?? '')
  return does.some(Boolean) ? { does } : {}
}

export function inboxOf({ kept, session, home, now }: { kept: Kept[]; session: string; home: string; now: number }): Item[] {
  const items: Item[] = []
  for (const k of kept) {
    const open = now - k.seenAt < OPEN_MS
    const common = { ...(k.title && { title: k.title }), where: k.title ? `${k.title} · ${base(k.folder)}` : base(k.folder), here: k.session === session, open, session: k.session, chat: k.chat, ...(k.bg && open && { bg: true as const }), folder: short(k.folder, home), you: k.you }
    const of = (a: Ask) => ({ ...common, key: `${k.session}-${a.id}`, kind: a.kind, ...(a.visitor && { visitor: a.visitor }), ask: a.ask, detail: a.detail, options: a.options, ...meansOf(a), ...(a.best !== undefined && { best: a.best }), ...(a.headline && { headline: a.headline }), ...(a.brief && { brief: a.brief }), more: a.more, ...(a.multi && { multi: true as const }), at: a.at })
    // A prompt that was up is gone with its session.
    if (k.blocked && open) items.push({ ...of(k.blocked), blocked: true, ...(k.blocked.kind === 'question' && { card: k.blocked.id }) })
    // One answered from a pane is on its way there. Where that comes to
    // nothing, a closed session's shows again.
    const sent = k.answer && (open || ('at' in k.answer && now - k.answer.at < TYPED_MS)) ? k.answer.id : null
    const kept = (a: Ask) => now - a.at < (open || a.blocked === true || a.go === true ? KEPT_MS : CLOSED_KEPT_MS)
    for (const a of k.asked) if (kept(a) && a.id !== sent) items.push({ ...of(a), blocked: a.blocked === true, ...(a.go === true && !a.blocked && { go: true as const }), ...(a.before && { before: true }), dismiss: { session: k.session, id: a.id } })
  }
  return items
}

/** The sessions that work now. One stopped for the person's yes waits on them instead. */
export function runningOf({ kept, session, now }: { kept: Kept[]; session: string; now: number }): Running[] {
  return kept.flatMap((k) => {
    const d = k.doing
    if (!d || !Array.isArray(d.did) || typeof d.since !== 'number' || now - k.seenAt >= OPEN_MS || k.blocked) return []
    return [{ ...(str(d.headline) && { headline: cut(line(d.headline!), 90) }), ...(str(d.brief) && { brief: cut(line(d.brief!), 320) }), ...(str(d.now) && { now: cut(line(d.now!), 160) }), did: d.did.map((x) => cut(line(str(x)), 120)).filter(Boolean), of: Number(d.of) || 0, since: d.since, session: k.session, ...(k.chat && { chat: k.chat }), ...(k.title && { title: k.title }), ...(k.you && { you: k.you }), folder: base(k.folder), here: k.session === session, ...(k.bg && { bg: true as const }) }]
  }).sort((a, b) => b.since - a.since)
}

const STATES = new Set(['running', 'asked', 'waiting', 'stopped'])
const isOpen = (x: unknown): x is OpenSession => {
  const o = x as Partial<OpenSession> | null
  return typeof o === 'object' && o !== null && /^[\w-]{1,128}$/.test(str(o.session)) && typeof o.folder === 'string' && typeof o.at === 'number' && STATES.has(str(o.state))
}
/**
 * The sessions that were open before Trail was set up, as Claude Code's own
 * files tell them (../rooms/server/src/open-sessions.mjs). They have no plugin
 * to take an answer from the pane, and going on with one here would run it
 * twice, so each is `open` and `before`: it has no choices, takes no words, and
 * opens its own window. `known`: the sessions that speak for themselves.
 */
export function foundOf(open: unknown, known: ReadonlySet<string>, session: string): { items: Item[]; runs: Running[] } {
  const items: Item[] = []
  const runs: Running[] = []
  for (const o of (Array.isArray(open) ? open : []).filter(isOpen)) {
    if (o.session === session || known.has(o.session)) continue
    const title = str(o.title)
    const both = { session: o.session, ...(o.chat && { chat: o.chat }), ...(title && { title }), folder: o.folder }
    if (o.state === 'running') {
      runs.push({ ...both, did: [], of: 0, since: o.at, here: false })
      continue
    }
    const ask = o.ask ? cut(line(o.ask), 300) : o.state === 'waiting' ? 'Waiting for you in its window' : 'Stopped part way'
    items.push({ ...both, key: `${o.session}-found`, kind: 'asked', ask, ...(o.detail && { detail: cut(line(o.detail), 400) }), ...(Array.isArray(o.options) && { options: o.options.map(str).filter(Boolean) }), where: title ? `${title} · ${base(o.folder)}` : base(o.folder), at: o.at, blocked: o.state === 'waiting', here: false, open: true, before: true })
  }
  return { items, runs }
}

/** A call in words, for what a session with no task list is on. Never a command or a search itself, which may hold a secret. */
export function doingByCall(tool: string, input: Record<string, unknown>): string | null {
  const said = cut(line(str(input.description)), 160)
  if (said) return said
  const file = (str(input.file_path) || str(input.notebook_path)).split(/[\\/]/).at(-1)
  if (file) return `${tool === 'Read' ? 'Reading' : 'Editing'} ${file}`
  if (tool === 'Grep' || tool === 'Glob') return 'Searching the code'
  if (tool === 'WebSearch' || tool === 'WebFetch') return 'Looking on the web'
  return null
}

/** What opens a session that runs in the background. */
export const attachCommand = (session: string): string => `claude attach ${session.slice(0, 8)}`
/** What takes the person back to a session that is closed. */
export const resumeCommand = (folder: string, session: string): string => {
  // The shell reads ~ only outside quotes.
  const [home, rest] = folder.startsWith('~/') ? ['~/', folder.slice(2)] : ['', folder]
  return `cd ${home}${/^[\w./~-]*$/.test(rest) ? rest : `'${rest.replace(/'/g, `'\\''`)}'`} && claude --resume ${session}`
}
