import type { EngineInterface, On, ToolCallInput, ToolCheckInput, ToolCheckResult, TurnCompleteInput } from 'claude-code'

import { addAsked, answering, answerTo, askedAtEnd, askedByCall, askedInBox, BEAT_MS, BOX_TOOL, cut, inboxOf, KEPT_MS, OPEN_MS, readKept, type Ask, type Item, type Kept, type Shared } from './asks'
import { engine, links } from './engine'
import { askWords, callInput } from './visitor'

// What waits on the person, from every Claude Code session of theirs on this
// computer and every session they share. The pane (../rooms/hooks/house.tsx) shows it under
// Decisions.
//
// Each session writes what it asks the person in a file of its own,
// ~/.trail/inbox/<session>.json, and takes it out once they have answered.
// Any session reads them all. A question a turn ended on can be answered from
// another session's pane by one of its own choices: that session writes the
// choice's number in this file, and the one that asked sends itself the words
// it knows by that number. No words are taken from the file, so whatever else
// can write there has no say in a session. Anything else is answered in the
// session that asks. Nothing leaves the computer.

const TICK_MS = 3_000
// The share engine starts Node, so it is asked less often, and only when something is shared.
const SHARES_MS = 10_000
// Permission checks that settle by themselves are over by then.
const SETTLE_MS = 1_000

export type Shell = {
  /** The visitor whose turn this is, or null in the person's own. */
  visitor: () => string | null
  attended: () => boolean
}

type State = {
  session: string
  /** Calls whose permission check came to an ask, by their id. The mode may still settle one by itself. */
  pending: Map<string, Ask>
  asked: Ask[]
  /** What the desktop app's box said in this turn: undefined when it wasn't filled. */
  box: ReturnType<typeof askedInBox> | undefined
  you: string
  title: string
  /** What this session's file holds, as it was written. */
  wrote: string
  wroteAt: number
  written: Set<string>
  shares: Shared[]
  sharesAt: number
  items: Item[]
  drawn: string
  ticking: boolean
}
const fresh = (): State => ({ session: '', pending: new Map(), asked: [], box: undefined, you: '', title: '', wrote: '', wroteAt: 0, written: new Set(), shares: [], sharesAt: 0, items: [], drawn: '', ticking: false })
const s: State = fresh()

// ---- The files ----

export async function homeOf($: EngineInterface): Promise<string> {
  return (await $.env.get('HOME')) || (await $.env.get('USERPROFILE')) || ''
}
export async function trailHome($: EngineInterface): Promise<string> {
  return (await $.env.get('TRAIL_HOME')) || `${await homeOf($)}/.trail`
}
async function folder($: EngineInterface): Promise<string> {
  return `${await trailHome($)}/inbox`
}
const fileOf = (dir: string, session: string) => `${dir}/${session.replace(/[^\w-]/g, '_')}.json`

// The session's name, as Claude Code keeps it for `claude agents`. The inbox
// does without one where it can't be read.
async function nameOf($: EngineInterface): Promise<string> {
  const pid = (await $.process.hookEnv().catch(() => null))?.CLAUDE_PID
  if (!pid) return ''
  const file = `${(await $.env.get('CLAUDE_CONFIG_DIR')) || `${await homeOf($)}/.claude`}/sessions/${pid}.json`
  try {
    const said = JSON.parse(await $.fs.read(file)) as { name?: unknown; sessionId?: unknown }
    return said.sessionId === s.session && typeof said.name === 'string' ? cut(said.name, 80) : ''
  } catch {
    return ''
  }
}

async function isShared($: EngineInterface, session: string): Promise<boolean> {
  return Boolean((await links($).catch(() => null))?.links?.some(l => l.session === session))
}

async function keep($: EngineInterface, now: number): Promise<void> {
  const file = fileOf(await folder($), s.session)
  const there = s.wrote || s.asked.length ? ((await $.fs.exists(file)) ? readKept(await $.fs.read(file)) : null) : null
  // Put away from another session's pane: gone from the file, so gone here.
  if (s.wrote) s.asked = s.asked.filter(a => !s.written.has(a.id) || there?.asked.some(x => x.id === a.id))
  s.asked = s.asked.filter(a => now - a.at < KEPT_MS)
  // One from before this session was resumed is let go: the person is here now.
  const pressed = s.wrote && s.wrote !== RESUMED ? answerTo(s.asked, there?.answer) : null
  if (pressed) void answerHere($, pressed.ask.id, async () => (await $.prompt.submit({ text: pressed.text, asUser: true }).catch(() => ({ drop: 'not sent' }))).drop === undefined)
  const blocked = await waitsNow($, now)
  // One that is shared says where it is: what waits on the person there may be a visitor's.
  if (!blocked && !s.asked.length && !(await isShared($, s.session))) {
    if (s.wrote) await $.fs.remove(file).catch(() => undefined)
    Object.assign(s, { wrote: '', written: new Set() })
    return
  }
  s.title = (await nameOf($)) || s.title
  const chat = await $.env.get('CLAUDE_CODE_HOST_SESSION_ID')
  const kept: Omit<Kept, 'seenAt'> = { v: 1, session: s.session, ...(chat && /^local_[\w-]{1,64}$/.test(chat) && { chat }), folder: await $.session.cwd(), ...(s.title && { title: s.title }), ...(s.you && { you: s.you }), ...(blocked && { blocked }), asked: s.asked }
  const text = JSON.stringify(kept)
  if (text === s.wrote && now - s.wroteAt < BEAT_MS && !there?.answer) return
  await $.fs.write(file, JSON.stringify({ ...kept, seenAt: now }))
  Object.assign(s, { wrote: text, wroteAt: now, written: new Set(s.asked.map(a => a.id)) })
}

// The question that is up in this session now. A check that came to an ask may
// be settled without the person (auto mode does), so what Claude Code says the
// session is doing decides, where it says so.
async function waitsNow($: EngineInterface, now: number): Promise<Ask | undefined> {
  const first = [...s.pending.values()].find(a => now - a.at >= SETTLE_MS)
  if (!first) return undefined
  const state = (await $.session.info().catch(() => null))?.state
  return !state || state.status === 'waiting' ? first : undefined
}

// Off this session's list at once; the files say the same from the next look.
function offList($: EngineInterface, { session, id }: { session: string; id: string }): void {
  s.items = s.items.filter(i => i.dismiss?.session !== session || i.dismiss.id !== id)
  $.ui.invalidate('ui.render')
}

/** Hands choice `n` of another session's question to that session. False where it is closed or asks it no more. */
export async function answerThere($: EngineInterface, { session, id }: { session: string; id: string }, n: number): Promise<boolean> {
  const file = fileOf(await folder($), session)
  const kept = (await $.fs.exists(file)) ? readKept(await $.fs.read(file)) : null
  if (!kept || Date.now() - kept.seenAt >= OPEN_MS || !kept.asked.some(a => a.id === id)) return false
  await $.fs.write(file, JSON.stringify({ ...kept, answer: { id, n } }))
  offList($, { session, id })
  return true
}

/** Answers a question of this session's own by what `send` puts in its chat: off the list at once, and back on it if that didn't go. */
export async function answerHere($: EngineInterface, id: string, send: () => Promise<boolean>): Promise<void> {
  const session = s.session
  const ask = s.asked.find(a => a.id === id)
  s.asked = s.asked.filter(a => a.id !== id)
  offList($, { session, id })
  if (!(await send()) && ask && s.session === session) s.asked = [...s.asked, ask].sort((a, b) => a.at - b.at)
}

/** The words that answer this session's own question: a choice by its number, as this session knows it, or what the person typed. */
export function saysHere(id: string, answer: number | string): string | null {
  if (typeof answer === 'number') return answerTo(s.asked, { id, n: answer })?.text ?? null
  const ask = s.asked.find(a => a.id === id)
  return ask && answer.trim() ? answering(ask, answer.trim()) : null
}

// Any session's pane may put a question away; the session that asked reads it.
export async function dismiss($: EngineInterface, { session, id }: { session: string; id: string }): Promise<void> {
  const file = fileOf(await folder($), session)
  const kept = (await $.fs.exists(file)) ? readKept(await $.fs.read(file)) : null
  if (kept) {
    const asked = kept.asked.filter(a => a.id !== id)
    if (asked.length || kept.blocked) await $.fs.write(file, JSON.stringify({ ...kept, asked }))
    else await $.fs.remove(file)
  }
  if (session === s.session) s.asked = s.asked.filter(a => a.id !== id)
  offList($, { session, id })
}

async function look($: EngineInterface, now: number): Promise<void> {
  const dir = await folder($)
  const shared = new Set((await links($).catch(() => null))?.links?.map(l => l.session))
  const kept: Kept[] = []
  for (const f of (await $.fs.exists(dir)) ? await $.fs.list(dir) : []) {
    if (f.kind !== 'file' || !f.name.endsWith('.json')) continue
    const k = await $.fs.read(`${dir}/${f.name}`).then(readKept, () => null)
    if (!k) continue
    // Nobody is left to take out what a session that crashed was asking.
    if (now - k.seenAt >= OPEN_MS && !k.asked.some(a => now - a.at < KEPT_MS) && !shared.has(k.session)) await $.fs.remove(`${dir}/${f.name}`).catch(() => undefined)
    else kept.push(k)
  }
  if (now - s.sharesAt >= SHARES_MS) {
    s.sharesAt = now
    s.shares = shared.size ? await engine<Shared[]>($, 'listShares', []).catch(() => s.shares) : []
  }
  s.items = inboxOf({ kept, shares: s.shares, session: s.session, home: await homeOf($), now })
  // The minutes that pass are drawn too.
  const drawn = JSON.stringify([s.items, Math.floor(now / 60_000)])
  if (drawn === s.drawn) return
  s.drawn = drawn
  $.ui.invalidate('ui.render')
}

async function tick($: EngineInterface): Promise<void> {
  if (s.ticking) return
  s.ticking = true
  try {
    const id = String(await $.session.id())
    if (id !== s.session) await begin($, id)
    const now = Date.now()
    await keep($, now)
    await look($, now)
  } finally {
    s.ticking = false
  }
}

// A session resumed goes on with the questions it closed on.
const RESUMED = 'before'
async function begin($: EngineInterface, id: string): Promise<void> {
  Object.assign(s, { session: id, pending: new Map(), asked: [], you: '', title: '', wrote: '', written: new Set() })
  const file = fileOf(await folder($), id)
  const had = (await $.fs.exists(file)) ? readKept(await $.fs.read(file)) : null
  if (!had) return
  Object.assign(s, { asked: had.asked.map(a => ({ ...a, before: true })), you: had.you ?? '', title: had.title ?? '', wrote: RESUMED, written: new Set(had.asked.map(a => a.id)) })
}

/** What waits on the person now, as last read. */
export const waiting = (): Item[] => s.items
/** This session's own question, when it went on without the person and the question scrolled away. */
export const buriedHere = (): Ask | undefined => s.asked.findLast(a => a.buried)
export async function dismissHere($: EngineInterface, id: string): Promise<void> {
  await dismiss($, { session: s.session, id })
}
/** Reads everything again now, the shares too. */
export async function lookAgain($: EngineInterface): Promise<void> {
  s.sharesAt = 0
  await tick($).catch(() => undefined)
}

// ---- What this session asks ----

// register.ts calls these from its own hooks: Claude Code takes one of each
// event from a plugin.

function pend(shell: Shell, id: string, tool: string, input: Record<string, unknown>): void {
  const visitor = shell.visitor()
  const what = askedByCall(tool, input)
  // Whether a visitor may make changes: the share says so itself, with their words.
  if (visitor && what.ask === askWords(visitor).question) return
  s.pending.set(id, { id, at: Date.now(), ...what, ...(visitor && { visitor }) })
}

/** A question the plugin puts to the person from its timer, not in a call: Claude Code doesn't tell the plugin of its own. */
export async function whileAsked<T>(question: string, options: string[], ask: () => Promise<T>): Promise<T> {
  s.pending.set(question, { id: 'own', at: Date.now(), ...askedByCall('AskUserQuestion', { questions: [{ question, options: options.map(label => ({ label })) }] }) })
  try {
    return await ask()
  } finally {
    s.pending.delete(question)
  }
}

export async function startInbox($: EngineInterface): Promise<void> {
  await tick($).catch(() => undefined)
  $.clock.every(TICK_MS, () => tick($).catch(() => undefined))
}

/** The person came back to this session: what it asked is theirs to have answered. */
export function personTyped(text: string): void {
  s.asked = []
  s.you = cut(text.replace(/\s+/g, ' ').trim(), 200)
}

export function callBegan(shell: Shell, e: ToolCallInput): void {
  if (e.agentId === undefined && BOX_TOOL.test(e.tool) && !shell.visitor()) s.box = askedInBox(callInput(e))
  // These always ask, whatever the permission mode.
  if (e.tool === 'AskUserQuestion' || e.tool === 'ExitPlanMode') pend(shell, e.tool_use_id, e.tool, callInput(e))
}
export const callEnded = (e: ToolCallInput): void => void s.pending.delete(e.tool_use_id)

export function turnBegan(): void {
  s.box = undefined
}
export function turnOver(shell: Shell, e: TurnCompleteInput): void {
  s.pending.clear()
  // What a visitor's turn asks, it asks the visitor.
  const theirs = shell.visitor() !== null || e.isAborted || e.reason !== 'answer'
  const what = theirs ? null : s.box !== undefined ? s.box : askedAtEnd(e.answer)
  if (what) s.asked = addAsked(s.asked, { id: `a${Date.now()}`, kind: 'asked', at: Date.now(), ...what })
  else s.asked = s.asked.map(a => ({ ...a, buried: true }))
}

/** A permission check's verdict, only heard. */
export function checked(shell: Shell, e: ToolCheckInput, verdict: ToolCheckResult): void {
  if (verdict.decision === 'ask' && e.tool_use_id && shell.attended()) pend(shell, e.tool_use_id, e.tool, (e.input ?? {}) as Record<string, unknown>)
}

export function inbox(on: On): void {
  Object.assign(s, fresh())

  on('session.end', async ($, e, next) => {
    // Closed by the person, or cleared: they are done with what it asked. Any
    // other end (the app putting an idle session away) leaves its questions.
    const file = fileOf(await folder($), e.sessionId)
    const kept = s.wrote && (await $.fs.exists(file)) ? readKept(await $.fs.read(file)) : null
    if (kept) {
      const asked = e.reason === 'clear' || e.reason === 'prompt_input_exit' ? [] : kept.asked
      const { blocked: _, answer: _pressed, ...rest } = kept
      const stays = asked.length > 0 || (await isShared($, e.sessionId))
      await (stays ? $.fs.write(file, JSON.stringify({ ...rest, asked, seenAt: 0 })) : $.fs.remove(file)).catch(() => undefined)
    }
    return next(e)
  })
}
