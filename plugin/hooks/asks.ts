// What a session is asking the person, in its own words, and how the inbox
// orders it. Pure: nothing here touches Claude Code.

export type Kind = 'permission' | 'question' | 'plan' | 'asked'
export type Ask = {
  id: string
  kind: Kind
  /** The question itself, never whatever the session said last. */
  ask: string
  /** What it is about: the command, the plan, what was said just before. */
  detail?: string
  options?: string[]
  /** Questions asked together with this one. */
  more?: number
  /** The visitor whose turn needs it. */
  visitor?: string
  at: number
  /** The session went on since, without the person: the question isn't at its end any more. */
  buried?: boolean
  /** Asked before its session was closed and resumed, so all that is known of it came from its file. */
  before?: boolean
  /** The session said it can't go on until the person answers. Only the desktop app's box says so. */
  blocked?: boolean
}

// One session's file in ~/.trail/inbox/.
export type Kept = {
  v: 1
  session: string
  /** The desktop app's id for its chat, which a link opens. */
  chat?: string
  folder: string
  title?: string
  /** What the person last typed there. */
  you?: string
  /** Written again while the session runs: one that stops saying so is closed. */
  seenAt: number
  /** It stopped in the middle of its work for this. */
  blocked?: Ask
  /** Its turn ended on these. */
  asked: Ask[]
  /** The choice the person pressed in another session's pane: which question of `asked`, and which of its options. */
  answer?: { id: string; n: number }
}

export type Need = { kind: 'changes' | 'stuck'; seq: number; from: string; text: string; at: number; owner?: true }
export type Shared = {
  room: string
  session: string
  topic: string
  link: string
  expiresAt: number
  sessionOpen: boolean
  writers: string[]
  needs: Need[]
}

export type Item = {
  key: string
  /** What the session wants; absent for someone in a shared session. */
  kind?: Kind
  /** The visitor whose turn needs it. */
  visitor?: string
  /** Someone in a session the person shared: who, its topic, and what they are waiting for. */
  share?: { from: string; topic: string; says: string }
  ask: string
  detail?: string
  options?: string[]
  more?: number
  you?: string
  /** The session's name. */
  title?: string
  where: string
  at: number
  blocked: boolean
  here: boolean
  /** Whether its session runs now. */
  open: boolean
  session: string
  chat?: string
  folder?: string
  /** Set for a question the person may put away: the session isn't held up by it. */
  dismiss?: { session: string; id: string }
  before?: boolean
}

/**
 * Whether anything stands still until the person answers. A turn that ended on
 * a question is over: it is theirs to come back to, not something they hold up,
 * unless its session said it is stopped until they answer.
 */
export const holdsUp = (i: Pick<Item, 'kind'> & Partial<Pick<Item, 'blocked'>>): boolean => i.kind !== 'asked' || i.blocked === true

/**
 * The choices a press in the pane can answer with. Only a question a turn ended
 * on has them, and only while its session runs, to be told. Claude Code's own
 * questions, a permission and a plan are answered in their session alone.
 */
export const choicesOf = (i: Pick<Item, 'kind' | 'open' | 'before' | 'options'>): string[] => (i.kind === 'asked' && i.open && !i.before ? (i.options ?? []) : [])

/** An answer to a question the session went past says what it answers. */
export const answering = (ask: Ask, said: string): string => (ask.buried ? `About “${ask.ask}”: ${said}` : said)
/**
 * What the person answers a question of this session's with, from the number
 * of the choice they pressed. `asked` is the session's own memory: from the file
 * only the two numbers are taken, so no words in it can get into the session. A
 * question known from the file alone (`before`) takes none.
 */
export function answerTo(asked: Ask[], answer: unknown): { ask: Ask; text: string } | null {
  const { id, n } = (answer ?? {}) as { id?: unknown; n?: unknown }
  const ask = asked.find((a) => a.id === id)
  const said = ask && typeof n === 'number' && Number.isInteger(n) ? choicesOf({ ...ask, open: true })[n] : undefined
  return ask && said ? { ask, text: answering(ask, said) } : null
}

/** A running session writes its file this often; past OPEN_MS it is closed. */
export const BEAT_MS = 30_000
export const OPEN_MS = 90_000
/** A question nobody came back to in this long is let go. */
export const KEPT_MS = 3 * 24 * 60 * 60_000
const MAX_ASKED = 5

export const cut = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text)
const str = (x: unknown): string => (typeof x === 'string' ? x.trim() : '')
const plain = (text: string): string => text.replace(/\*\*|__|`/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/^#+\s*/gm, '')
const line = (text: string): string => plain(text).replace(/\s+/g, ' ').trim()

// ---- What is asked ----

const LIST = /^\s*(?:[-*•]|\d+[.)])\s/
/**
 * The question a turn ended on, or null. Only its last words count: a question
 * further up was the agent's own, or has been answered since. A list of choices
 * under the question belongs to it.
 */
export function askedAtEnd(answer: string): { ask: string; detail?: string; options?: string[] } | null {
  const parts = answer.replace(/^```[\s\S]*?^```/gm, '').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)
  let last = parts.pop()
  let options: string[] | undefined
  if (last && last.split('\n').every((l) => LIST.test(l)) && parts.length) {
    options = last.split('\n').map((l) => cut(line(l.replace(LIST, '')), 200))
    last = parts.pop()
  }
  if (!last) return null
  const said = line(last)
  const sentences = said.match(/.+?(?:[.!?]+(?=["')\]]*(?:\s|$))["')\]]*|$)/g)?.map((x) => x.trim()).filter(Boolean) ?? []
  const at = sentences.findLastIndex((x) => /\?["')\]]*$/.test(x))
  // A sentence or so may follow ("I'd go with the first."); more than that and it was only passed on the way.
  if (at < 0 || sentences.slice(at + 1).join(' ').length > 160) return null
  const ask = sentences[at]!
  if (/^(?:is there )?anything else\b/i.test(ask)) return null
  const before = [sentences.slice(0, at).join(' ') || (parts.length ? line(parts.at(-1)!) : ''), sentences.slice(at + 1).join(' ')].filter(Boolean).join(' … ')
  return { ask: cut(ask, 300), ...(before && { detail: cut(before, 400) }), ...(options && { options: options.slice(0, 6) }) }
}

/** The desktop app's next-step box, which says what a turn leaves to the person better than its text does. */
export const BOX_TOOL = /(?:^|__)wrap_up$/
export function askedInBox(input: Record<string, unknown>): { ask: string; detail?: string; options?: string[]; blocked?: true } | null {
  const ask = line(str(input.ask))
  if (!ask) return null
  const options = (Array.isArray(input.actions) ? input.actions : []).map((a) => cut(str((a as { label?: unknown } | null)?.label), 80)).filter(Boolean)
  const detail = line(str(input.recap))
  return { ask: cut(ask, 300), ...(detail && { detail: cut(detail, 400) }), ...(options.length && { options }), ...(input.blocked === true && { blocked: true }) }
}

/** What a call that waits for the person asks of them. */
export function askedByCall(tool: string, input: Record<string, unknown>): Pick<Ask, 'kind' | 'ask' | 'detail' | 'options' | 'more'> {
  if (tool === 'AskUserQuestion') {
    const all = (Array.isArray(input.questions) ? input.questions : []) as { question?: unknown; options?: { label?: unknown }[] }[]
    const options = (Array.isArray(all[0]?.options) ? all[0].options : []).map((o) => cut(str(o?.label), 80)).filter(Boolean)
    // Whole: what it asks may come last, after all it has to say first.
    return { kind: 'question', ask: cut(line(str(all[0]?.question)) || 'It has a question for you', 1_000), ...(options.length && { options }), ...(all.length > 1 && { more: all.length - 1 }) }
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

export function inboxOf({ kept, shares, session, home, now }: { kept: Kept[]; shares: Shared[]; session: string; home: string; now: number }): Item[] {
  const by = new Map(kept.map((k) => [k.session, k]))
  const items: Item[] = []
  for (const k of kept) {
    const open = now - k.seenAt < OPEN_MS
    const common = { ...(k.title && { title: k.title }), where: k.title ? `${k.title} · ${base(k.folder)}` : base(k.folder), here: k.session === session, open, session: k.session, chat: k.chat, folder: short(k.folder, home), you: k.you }
    const of = (a: Ask) => ({ ...common, key: `${k.session}-${a.id}`, kind: a.kind, ...(a.visitor && { visitor: a.visitor }), ask: a.ask, detail: a.detail, options: a.options, more: a.more, at: a.at })
    // A prompt that was up is gone with its session.
    if (k.blocked && open) items.push({ ...of(k.blocked), blocked: true })
    // One answered from a pane is on its way there.
    for (const a of k.asked) if (now - a.at < KEPT_MS && !(open && k.answer?.id === a.id)) items.push({ ...of(a), blocked: a.blocked === true, ...(a.before && { before: true }), dismiss: { session: k.session, id: a.id } })
  }
  for (const s of shares) {
    const k = by.get(s.session)
    for (const n of s.needs) {
      items.push({
        key: `${s.room}-${n.kind}-${n.seq}`,
        ask: cut(line(n.text), 300),
        share: {
          from: n.owner ? 'You' : n.from,
          topic: s.topic,
          says: n.kind === 'changes' ? `${n.from} wants to make changes. Say in that session whether they may.` : n.owner ? 'You wrote this on the web page and Claude couldn’t answer it. Ask it in that session.' : `${n.from} asked this and Claude couldn’t answer it. Ask it there yourself, or answer in your own words.`,
        },
        where: `Shared session “${s.topic}”`, at: n.at, blocked: n.kind === 'changes', here: s.session === session, open: s.sessionOpen, session: s.session, chat: k?.chat, folder: k && short(k.folder, home),
      })
    }
  }
  return items
}

/** What takes the person back to a session that is closed. */
export const resumeCommand = (folder: string, session: string): string => `cd ${/^[\w./~-]+$/.test(folder) ? folder : `'${folder.replace(/'/g, `'\\''`)}'`} && claude --resume ${session}`
