import type { EngineInterface, On, ToolCallInput, ToolCallResult, ToolCheckInput, ToolCheckResult, TurnCompleteInput } from 'claude-code'

import { addAsked, answering, answerTo, askedAtEnd, askedBefore, askedByCall, askedInBox, BEAT_MS, BOX_TOOL, cut, doingByCall, foundOf, inboxOf, KEPT_MS, mayAsk, OPEN_MS, readKept, runningOf, TYPED_MAX, type Ask, type Doing, type Item, type Kept, type Row, type Running } from './asks'
import { BRIEF_AFTER_MS, briefIn, briefPrompt, JOB_AFTER_MS, JOB_AGAIN_MS, JOB_RETRY_MS, jobPrompt, JUDGE_AFTER_MS, judgePrompt, waitsIn } from './brief'
import { callInput } from './visitor'
import { PLAN_TOOL, planAfter, type Step } from '../rooms/hooks/todo-steps'

// What waits on the person, from every Claude Code session of theirs on this
// computer. The pane (../rooms/hooks/house.tsx) shows it under Decisions. What
// a visitor writes to a session they share isn't here: it shows in that
// session's chat (register.ts `show`).
//
// Each session writes what it asks the person in a file of its own,
// ~/.trail/inbox/<session>.json, and takes it out once they have answered.
// While a turn runs it says there what it is on and what it has done, too.
// Any session reads them all. A question a turn ended on can be answered from
// another session's pane, by one of its own choices or in the person's words.
// That session writes the choice's number in this file, and the one that asked
// sends itself the words it knows by that number; or it writes the words typed,
// which are taken only as the answer to a question that session waits on, for a
// minute and once (asks.ts answerTo), and shown there as sent from the pane.
// Whatever runs as the person can write that file, so permissions, plans and
// Claude Code's own questions are answered in the session that asks: the last on
// their card, or in the pane beside it, which passes through no file. Nothing
// leaves the computer.

const TICK_MS = 3_000
// Permission checks that settle by themselves are over by then.
const SETTLE_MS = 1_000

export type Shell = {
  /** The visitor whose turn this is, or null in the person's own. */
  visitor: () => string | null
}

type State = {
  session: string
  /** Calls whose permission check came to an ask, by their id. The mode may still settle one by itself. */
  pending: Map<string, Ask>
  /** Which of those is up now, as this session's file was given it. */
  up?: Ask
  /** Claude Code's own questions whose card is up here, by their call, each with what answers it. */
  cards: Map<string, (words: string) => void>
  asked: Ask[]
  /** What the desktop app's box said in this turn: undefined when it wasn't filled. */
  box: ReturnType<typeof askedInBox> | undefined
  you: string
  title: string
  /** The app's id for this chat, as its file had it when this session began. */
  chat?: string
  /** What this session's file holds, as it was written. */
  wrote: string
  wroteAt: number
  written: Set<string>
  items: Item[]
  shares: Item[]
  drawn: string
  /** Its inbox runs: what it asks waits on the person. */
  on: boolean
  ticking: boolean
  /** A turn runs now. */
  running: boolean
  /** Since when, its own task list, and its last call in words. */
  since: number
  steps: Step[]
  call: string
  /** What the job is and where it stands, as the session wrote it; when that was last asked, and of which work. */
  job?: { headline: string; brief?: string }
  jobAt: number
  jobOn: string
  /** Whether the turn is a visitor's: nothing is written of it. */
  theirs: () => boolean
  /** The sessions that work now, as last read. */
  runs: Running[]
  /** The sessions that were open before Trail, as the pane's status last had them, and the ones that say themselves how they are. */
  open: unknown
  known: Set<string>
  /** Whether a turn has run here with Trail in it, and whether that is noted (`speaks`). */
  spoke: 'no' | 'yes' | 'said'
  /** What the last turn may have asked, until its session says whether it did. */
  maybe?: Ask
  /** The question a headline is being written for, or was last tried for. */
  briefed: string
}
const fresh = (): State => ({ session: '', pending: new Map(), cards: new Map(), asked: [], box: undefined, you: '', title: '', wrote: '', wroteAt: 0, written: new Set(), items: [], shares: [], drawn: '', on: false, ticking: false, running: false, since: 0, steps: [], call: '', jobAt: 0, jobOn: '', theirs: () => false, runs: [], briefed: '', open: undefined, known: new Set(), spoke: 'no' })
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
async function markOf($: EngineInterface, session: string): Promise<string> {
  return `${await folder($)}/.on/${session.replace(/[^\w-]/g, '_')}`
}
// What is kept of a session from before Trail while it is open, so its question
// outlives it. Not needed once it speaks for itself, or the person is done with it.
async function forgetBefore($: EngineInterface, session: string): Promise<void> {
  await $.fs.remove(`${await folder($)}/.before/${session.replace(/[^\w-]/g, '_')}`).catch(() => undefined)
}
const fileOf = (dir: string, session: string) => `${dir}/${session.replace(/[^\w-]/g, '_')}.json`

// The session's name, as Claude Code keeps it for `claude agents`. The inbox
// does without one where it can't be read.
export async function nameOf($: EngineInterface, session = s.session): Promise<string> {
  const pid = (await $.process.hookEnv().catch(() => null))?.CLAUDE_PID
  if (!pid) return ''
  const file = `${(await $.env.get('CLAUDE_CONFIG_DIR')) || `${await homeOf($)}/.claude`}/sessions/${pid}.json`
  try {
    const said = JSON.parse(await $.fs.read(file)) as { name?: unknown; sessionId?: unknown }
    return said.sessionId === session && typeof said.name === 'string' ? cut(said.name, 80) : ''
  } catch {
    return ''
  }
}

// What this session is on, while a turn runs.
function doingNow(): Doing | undefined {
  if (!s.running) return undefined
  const now = s.steps.find(x => x.status === 'in_progress')?.title || s.call
  return { ...(now && { now: cut(now, 160) }), did: s.steps.filter(x => x.status === 'completed').map(x => cut(x.title, 120)).slice(-12), of: s.steps.length, since: s.since, ...s.job }
}

// Named only once it is there: a session that keeps no conversation must not
// read as deleted.
async function transcriptHere($: EngineInterface): Promise<string | undefined> {
  const at = (await $.session.info().catch(() => null))?.transcriptPath
  return at && (await $.fs.exists(at).catch(() => false)) ? at : undefined
}

// Where a closed session's conversation was found, once it had moved.
const movedTo = new Map<string, string>()
// Whether the person deleted a closed session: its conversation was on disk
// and isn't any more. One that moved to another folder took its conversation
// along, under the same name in a folder beside the saved one. Where any of
// that can't be read, it counts as there.
async function deleted($: EngineInterface, k: Kept): Promise<boolean> {
  const at = k.transcript
  if (typeof at !== 'string') return false
  try {
    if (await $.fs.exists(movedTo.get(at) ?? at)) return false
    const [, projects, name] = /^(.+)[\\/][^\\/]+[\\/]([^\\/]+)$/.exec(at) ?? []
    const beside = projects ? await $.fs.list(projects) : []
    for (const d of beside) {
      const there = `${projects}/${d.name}/${name}`
      if (d.kind === 'file' || !(await $.fs.exists(there))) continue
      movedTo.set(at, there)
      return false
    }
    return beside.length > 0
  } catch {
    return false
  }
}

// From its first turn with Trail a session says itself what it asks, and nobody
// needs to read it from Claude Code's own files (../rooms/server/src/open-sessions.mjs).
// Not before: Trail can come into a session that was open, and stopped on a
// question it knows nothing of.
async function speaks($: EngineInterface): Promise<void> {
  if (s.spoke !== 'yes') return
  // Setup may still come, in a session that has had Trail for a while.
  if (!(await $.fs.exists(`${await trailHome($)}/first-look.json`))) return
  const { session } = s
  const wrote = await $.fs.write(await markOf($, session), '').then(() => true, () => false)
  if (!wrote) return
  await forgetBefore($, session)
  if (s.session === session) s.spoke = 'said'
}

async function keep($: EngineInterface, now: number): Promise<void> {
  const file = fileOf(await folder($), s.session)
  const there = s.wrote || s.asked.length ? ((await $.fs.exists(file)) ? readKept(await $.fs.read(file)) : null) : null
  // Put away from another session's pane: gone from the file, so gone here.
  if (s.wrote) s.asked = s.asked.filter(a => !s.written.has(a.id) || there?.asked.some(x => x.id === a.id))
  s.asked = s.asked.filter(a => now - a.at < KEPT_MS)
  // One from before this session was resumed is let go: the person is here now.
  const pressed = s.wrote && s.wrote !== RESUMED ? answerTo(s.asked, there?.answer, now) : null
  if (pressed)
    void answerHere($, pressed.ask.id, async () => {
      const sent = (await $.prompt.submit({ text: pressed.text, asUser: true }).catch(() => ({ drop: 'not sent' }))).drop === undefined
      if (sent && pressed.typed) $.ui.log('Typed in the Trail pane of another session of yours, as the answer to what this one asked.')
      return sent
    })
  const blocked = await waitsNow($, now)
  s.up = blocked
  const doing = doingNow()
  if (!blocked && !s.asked.length && !doing) {
    if (s.wrote) await $.fs.remove(file).catch(() => undefined)
    Object.assign(s, { wrote: '', written: new Set() })
    return
  }
  s.title = (await nameOf($)) || s.title
  // In the background that id is another chat's: the one Claude Code's
  // background service was started from.
  const bg = (await $.env.get('CLAUDE_CODE_SESSION_KIND')) === 'bg'
  const chat = bg ? s.chat : await $.env.get('CLAUDE_CODE_HOST_SESSION_ID')
  const transcript = await transcriptHere($)
  const kept: Omit<Kept, 'seenAt'> = { v: 1, session: s.session, ...(chat && /^local_[\w-]{1,64}$/.test(chat) && { chat }), ...(bg && { bg: true as const }), folder: await $.session.cwd(), ...(transcript && { transcript }), ...(s.title && { title: s.title }), ...(s.you && { you: s.you }), ...(blocked && { blocked }), ...(doing && { doing }), asked: s.asked }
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

/** Hands an answer to another session's question to that session: a choice by its number, or what the person typed. False where it is closed or asks it no more. */
export async function answerThere($: EngineInterface, { session, id }: { session: string; id: string }, answer: number | string): Promise<boolean> {
  const file = fileOf(await folder($), session)
  const kept = (await $.fs.exists(file)) ? readKept(await $.fs.read(file)) : null
  const now = Date.now()
  if (!kept || now - kept.seenAt >= OPEN_MS) return false
  const given = typeof answer === 'number' ? { id, n: answer } : { id, text: answer.trim(), at: now }
  // As that session will read it: refused here, the person is told.
  if (!answerTo(kept.asked, given, now)) return false
  await $.fs.write(file, JSON.stringify({ ...kept, answer: given }))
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
  const kept: Kept[] = []
  for (const f of (await $.fs.exists(dir)) ? await $.fs.list(dir) : []) {
    if (f.kind !== 'file' || !f.name.endsWith('.json')) continue
    const k = await $.fs.read(`${dir}/${f.name}`).then(readKept, () => null)
    if (!k) continue
    // Nobody is left to take out what a session that crashed was asking, nor
    // one the person deleted.
    if (now - k.seenAt >= OPEN_MS && (!k.asked.some(a => now - a.at < KEPT_MS) || (await deleted($, k)))) await $.fs.remove(`${dir}/${f.name}`).catch(() => undefined)
    // What is up in this chat is known here, so what is pressed on it is never the file's.
    else kept.push(k.session === s.session ? { ...k, blocked: s.up } : k)
  }
  s.items = inboxOf({ kept, session: s.session, home: await homeOf($), now })
  s.runs = runningOf({ kept, session: s.session, now })
  s.known = new Set(kept.filter(k => now - k.seenAt < OPEN_MS).map(k => k.session))
  // The minutes that pass are drawn too.
  const drawn = JSON.stringify([s.items, s.runs, Math.floor(now / 60_000)])
  if (drawn === s.drawn) return
  s.drawn = drawn
  $.ui.invalidate('ui.render')
}

// The session writes what the question it just ended on comes down to. Once for
// each, only while it still waits and nothing runs here. Where that comes to
// nothing the question shows in its own words.
async function headline($: EngineInterface, now: number): Promise<void> {
  const may = s.maybe
  if (may) {
    if (s.running || now - may.at < JUDGE_AFTER_MS || s.briefed === may.id) return
    const { session } = s
    s.briefed = may.id
    const said = await $.model.fork({ prompt: judgePrompt(may.ask) }).catch(() => null)
    // Another turn, or the person's answer, has come since.
    if (s.session !== session || s.maybe !== may) return
    s.maybe = undefined
    // Where it can't say, the question shows as it was put: one too many is
    // cleared with a press, and one left out is a session that stands still.
    if (said?.isAnswered && !waitsIn(said.text)) return
    s.asked = addAsked(s.asked, { ...may, ...(said?.isAnswered ? briefIn(said.text) : null) })
    return
  }
  const ask = s.asked.at(-1)
  if (!ask || ask.headline || ask.before || ask.buried || s.running || s.briefed === ask.id || now - ask.at < BRIEF_AFTER_MS) return
  const { session } = s
  s.briefed = ask.id
  const said = await $.model.fork({ prompt: briefPrompt(ask.ask, ask.options) })
  const wrote = said.isAnswered ? briefIn(said.text) : null
  if (!wrote || s.session !== session) return
  // The next look writes it to the file, where it still waits.
  s.asked = s.asked.map(a => (a.id === ask.id ? { ...a, ...wrote } : a))
}

// The session says what it is at work on, while a turn runs in it: once it has
// run a while, and again now and then as the work moves on. Where that comes to
// nothing Home has its name and its steps.
async function describe($: EngineInterface, now: number): Promise<void> {
  if (!s.running || s.theirs() || now - s.since < JOB_AFTER_MS || (s.jobAt && now - s.jobAt < JOB_AGAIN_MS)) return
  // A call that runs stands in `pending` too: only one stopped for their yes waits.
  if (await waitsNow($, now)) return
  const at = doingNow()
  const on = JSON.stringify([at?.now, at?.did])
  if (s.jobAt && on === s.jobOn) return
  const { session, since } = s
  Object.assign(s, { jobAt: now, jobOn: on })
  const was = s.job?.headline
  const said = await $.model.fork({ prompt: jobPrompt(at?.now, was) }).catch(() => null)
  const wrote = said?.isAnswered ? briefIn(said.text) : null
  // Another job, or none, by now.
  if (s.session !== session || !s.running || s.since !== since) return
  if (!wrote) return void Object.assign(s, { jobAt: now - JOB_AGAIN_MS + JOB_RETRY_MS, jobOn: '' })
  s.job = { headline: wrote.headline, ...(wrote.brief && { brief: wrote.brief }) }
}

async function tick($: EngineInterface): Promise<void> {
  if (s.ticking) return
  s.ticking = true
  try {
    const id = String(await $.session.id())
    if (id !== s.session) await begin($, id)
    const now = Date.now()
    await speaks($)
    await keep($, now)
    await look($, now)
    void headline($, now).catch(() => undefined)
    void describe($, now).catch(() => undefined)
  } finally {
    s.ticking = false
  }
}

/** Goes on with a closed session, with the person's answer: off the list at once, and back on it if `go` couldn't. */
export async function answerClosed($: EngineInterface, { session, id }: { session: string; id: string }, answer: number | string, go: (to: { session: string; folder: string; words: string }) => Promise<boolean>): Promise<boolean> {
  const file = fileOf(await folder($), session)
  const kept = (await $.fs.exists(file)) ? readKept(await $.fs.read(file)) : null
  const ask = kept?.asked.find(a => a.id === id)
  const said = typeof answer === 'number' ? ask?.options?.[answer] : answer.trim()
  if (!kept || !ask || !said || said.length > TYPED_MAX) return false
  const { answer: _, ...rest } = kept
  // The words go with the start alone, not in the file.
  await $.fs.write(file, JSON.stringify({ ...rest, answer: { id, text: '', at: Date.now() } }))
  offList($, { session, id })
  if (await go({ session, folder: kept.folder, words: answering(ask, said) }).catch(() => false)) return true
  await $.fs.write(file, JSON.stringify(rest))
  await lookAgain($)
  return false
}

// How far back in its conversation a session looks for the questions it ended
// on: they are at its end, or just before what has gone on by itself since.
const ROWS_BACK = 60
async function rowsHere($: EngineInterface): Promise<readonly Row[]> {
  try {
    const rows = await $.session.messages({ last: ROWS_BACK })
    return Array.isArray(rows) ? (rows as Row[]) : []
  } catch {
    return []
  }
}

// A session resumed goes on with the questions it closed on, and one that loads
// this plugin again (an update, /reload-plugins) with those it has.
const RESUMED = 'before'
async function begin($: EngineInterface, id: string): Promise<void> {
  // What was noted before this first look is this session's own, asked before anyone was shown it.
  const first = s.session === ''
  Object.assign(s, { session: id, title: '', chat: undefined, wrote: '', written: new Set() })
  if (!first) Object.assign(s, { spoke: 'no', pending: new Map(), asked: [], you: '', running: false, steps: [], call: '', job: undefined, jobAt: 0, jobOn: '', briefed: '', maybe: undefined })
  const file = fileOf(await folder($), id)
  const had = (await $.fs.exists(file)) ? readKept(await $.fs.read(file)) : null
  if (!had) return
  // Spoken to since, it has its answer to what it closed on.
  const asked = had.asked.length && !s.you ? askedBefore(had.asked, await rowsHere($)) : []
  Object.assign(s, { asked: [...asked, ...s.asked], you: s.you || (had.you ?? ''), title: had.title ?? '', chat: had.chat, wrote: RESUMED, written: new Set(had.asked.map(a => a.id)) })
}

const found = () => foundOf(s.open, s.known, s.session)
/** What waits on the person now, as last read. */
export const waiting = (): Item[] => {
  const { items, runs } = found()
  // One that is open is said as open, whatever it left behind as closed: going
  // on with it from here would run it twice.
  const live = new Set([...items, ...runs].map(i => i.session))
  return [...s.shares, ...s.items.filter(i => !live.has(i.session)), ...items]
}
/** Whether that was read at all yet: a session just started, or reloaded, hasn't. */
export const waitingRead = (): boolean => s.drawn !== ''
/** The person's sessions that work now, as last read. */
export const runningNow = (): Running[] => [...s.runs, ...found().runs]
/** Whether they were set up for this list alone: Home is theirs with nothing on it too. */
export const listOnly = (): boolean => Array.isArray(s.open)
/** The sessions that were open before Trail was set up, from the pane's status. */
export function showFound($: EngineInterface, open: unknown): void {
  if (JSON.stringify(open) === JSON.stringify(s.open)) return
  s.open = open
  $.ui.invalidate('ui.render')
}
/** What this session's shares ask of the person (asking.ts), which is in no file. */
export function showShareWaits($: EngineInterface, items: Item[]): void {
  const same = JSON.stringify(items.map(i => ({ ...i, at: 0 }))) === JSON.stringify(s.shares.map(i => ({ ...i, at: 0 })))
  if (same) return
  s.shares = items
  $.ui.invalidate('ui.render')
}
/** Reads everything again now, the shares too. */
export async function lookAgain($: EngineInterface): Promise<void> {
  await tick($).catch(() => undefined)
}

// ---- What this session asks ----

// register.ts calls these from its own hooks: Claude Code takes one of each
// event from a plugin.

function pend(shell: Shell, id: string, tool: string, input: Record<string, unknown>): void {
  const visitor = shell.visitor()
  const what = askedByCall(tool, input)
  s.pending.set(id, { id, at: Date.now(), ...what, ...(visitor && { visitor }) })
}

/**
 * Whether the desktop app runs this session itself, which it can do for long
 * before a window shows it. A session that a command or an agent of the app's
 * starts has the app's marks too, and Claude Code's own beside them.
 */
export async function runByApp($: EngineInterface): Promise<boolean> {
  if ((await $.env.get('CLAUDE_CODE_ENTRYPOINT')) !== 'claude-desktop' || !(await $.env.get('CLAUDE_CODE_HOST_SESSION_ID'))) return false
  return !(await $.env.get('CLAUDECODE')) && !(await $.env.get('CLAUDE_CODE_CHILD_SESSION')) && (await $.env.get('CLAUDE_CODE_SESSION_KIND')) !== 'bg'
}

/** Once a session, however often it is told that someone is there. */
export async function startInbox($: EngineInterface): Promise<void> {
  const first = !s.on
  s.on = true
  await tick($).catch(() => undefined)
  if (first) $.clock.every(TICK_MS, () => tick($).catch(() => undefined))
}

/** The person came back to this session: what it asked is theirs to have answered. */
export function personTyped(text: string): void {
  s.asked = []
  s.maybe = undefined
  s.you = cut(text.replace(/\s+/g, ' ').trim(), 200)
  // Another job: its list is another too. Typed in the middle of one, it goes on.
  if (!s.running) Object.assign(s, { steps: [], call: '' })
}

export function callBegan(shell: Shell, e: ToolCallInput): void {
  if (e.agentId === undefined && BOX_TOOL.test(e.tool) && !shell.visitor()) s.box = askedInBox(callInput(e))
  if (e.agentId === undefined) {
    if (PLAN_TOOL.test(e.tool)) s.steps = planAfter(s.steps, callInput(e)) ?? s.steps
    else s.call = doingByCall(e.tool, callInput(e)) ?? s.call
  }
  // These always ask, whatever the permission mode.
  if (e.tool === 'AskUserQuestion' || e.tool === 'ExitPlanMode') pend(shell, e.tool_use_id, e.tool, callInput(e))
}
export const callEnded = (e: ToolCallInput): void => void s.pending.delete(e.tool_use_id)

/**
 * Claude Code's own question, asked on its card (`card`) and in this chat's pane:
 * whichever is answered first counts. Answered in the pane, the card closes, and
 * the words are read as those typed on it would be.
 */
export async function orInPane(e: ToolCallInput, card: Promise<ToolCallResult>): Promise<ToolCallResult> {
  const questions = e.tool === 'AskUserQuestion' ? (callInput(e).questions as { question: string }[] | undefined) : undefined
  if (!Array.isArray(questions) || questions.length !== 1) return card
  const pane = new Promise<ToolCallResult>(ok => s.cards.set(e.tool_use_id, words => ok({ result: { questions, answers: { [questions[0]!.question]: words } } })))
  try {
    return await Promise.race([card, pane])
  } finally {
    s.cards.delete(e.tool_use_id)
  }
}
/** Answers the card that is up here with the person's words: off the list at once. False where it isn't up any more. */
export function answerCard($: EngineInterface, call: string, words: string): boolean {
  const answer = s.cards.get(call)
  if (!answer || !words.trim()) return false
  s.pending.delete(call)
  s.items = s.items.filter(i => i.card !== call)
  $.ui.invalidate('ui.render')
  answer(words.trim())
  return true
}

export function turnBegan(theirs: () => boolean = () => false): void {
  s.box = undefined
  s.maybe = undefined
  if (!s.running) Object.assign(s, { since: Date.now(), job: undefined, jobAt: 0, jobOn: '' })
  s.theirs = theirs
  s.running = true
  if (s.spoke === 'no') s.spoke = 'yes'
}
export function turnOver(shell: Shell, e: TurnCompleteInput): void {
  s.pending.clear()
  s.running = false
  if (s.spoke === 'no') s.spoke = 'yes'
  // What a visitor's turn asks, it asks the visitor.
  const theirs = shell.visitor() !== null || e.isAborted || e.reason !== 'answer'
  const what = theirs ? null : s.box !== undefined ? s.box : askedAtEnd(e.answer)
  if (what) s.asked = addAsked(s.asked, { id: `a${Date.now()}`, kind: 'asked', at: Date.now(), ...what })
  else s.asked = s.asked.map(a => ({ ...a, buried: true }))
  // The app's box, where it was filled, has said there is nothing.
  const may = what || theirs || s.box !== undefined ? null : mayAsk(e.answer)
  s.maybe = may ? { id: `a${Date.now()}`, kind: 'asked', at: Date.now(), ask: may } : undefined
}

/** A permission check's verdict, only heard. */
export function checked(shell: Shell, e: ToolCheckInput, verdict: ToolCheckResult): void {
  if (verdict.decision === 'ask' && e.tool_use_id && s.on) pend(shell, e.tool_use_id, e.tool, (e.input ?? {}) as Record<string, unknown>)
}

export function inbox(on: On): void {
  Object.assign(s, fresh())

  on('session.end', async ($, e, next) => {
    // Closed by the person, or cleared: they are done with what it asked. Any
    // other end (the app putting an idle session away) leaves its questions.
    await $.fs.remove(await markOf($, e.sessionId)).catch(() => undefined)
    if (e.reason === 'clear' || e.reason === 'prompt_input_exit') await forgetBefore($, e.sessionId)
    const file = fileOf(await folder($), e.sessionId)
    const kept = s.wrote && (await $.fs.exists(file)) ? readKept(await $.fs.read(file)) : null
    if (kept) {
      const asked = e.reason === 'clear' || e.reason === 'prompt_input_exit' ? [] : kept.asked
      const { blocked: _, doing: _doing, answer: _pressed, ...rest } = kept
      await (asked.length ? $.fs.write(file, JSON.stringify({ ...rest, asked, seenAt: 0 })) : $.fs.remove(file)).catch(() => undefined)
    }
    return next(e)
  })
}
