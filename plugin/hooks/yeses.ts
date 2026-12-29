import type { EngineInterface } from 'claude-code'

import { engine } from './engine'
import type { Change, Grant, Look, Turn } from './visitor'

// The person's yeses to one change each. What the share engine keeps of them in
// its files (src/share/changes.ts) counts only with what is remembered here: the
// change, in the very words they saw. A yes is used up as a turn takes it, and
// comes back only when that turn couldn't start. Loaded again, this module
// remembers none, and the person is asked again.

/** As in src/share/changes.ts, by this module's own clock. */
const YES_MS = 10 * 60_000
type Yes = { room: string; change: Change; at: number; /** The engine has it written down. */ settled: boolean }
let yeses: Yes[] = []
// The turn about to start for one, by its exact prompt.
let claim: { room: string; seq: number; prompt: string; rules: string } | null = null
// The messages whose turns were started for a yes, and whether that turn still
// runs. What it left running is held to them, also after a reload.
type Taken = { room: string; seq: number; running: boolean }
let taken: Taken[] = []
const TAKEN_MAX = 50

export const freshYeses = (): void => {
  yeses = []
  claim = null
  taken = []
}

const isSame = (a: Change, b: Change): boolean => a.id === b.id && a.seq === b.seq && a.from === b.from && a.text === b.text && a.plan === b.plan && (a.owner === true) === (b.owner === true)
const holds = (y: Yes): boolean => yeses.includes(y) && Date.now() - y.at < YES_MS
const drop = (gone: (y: Yes) => boolean): void => void (yeses = yeses.filter(y => !gone(y)))

/** The person's answer to a change they were shown. False when it can't be given any more. */
export async function answerChange($: EngineInterface, session: string, room: string, change: Change, yes: boolean): Promise<boolean> {
  const said: Yes = { room, change, at: Date.now(), settled: false }
  if (yes) yeses.push(said)
  let done = false
  try {
    done = await engine<boolean>($, 'decide', [{ session, room, id: change.id, yes }])
  } finally {
    if (done) said.settled = true
    else drop(y => y === said)
  }
  return done
}

/** Those no turn took up yet, for the engine. */
export const yesesNow = (): (Change & { room: string })[] => yeses.filter(holds).map(({ room, change }) => ({ ...change, room }))
/** Those the engine had written down, to compare with what it says next. */
export const settledYeses = (): Yes[] => yeses.filter(y => y.settled)

/** Compares what is written down with what was said here. One nobody said yes to here goes back to waiting; its room and id come back, to be asked. */
export async function compareYeses($: EngineInterface, session: string, shares: Look['shares'], settled: Yes[]): Promise<Which[]> {
  const written = shares.flatMap(({ room, waits }) => (waits?.approved ?? []).map(change => ({ room, change })))
  drop(y => settled.includes(y) && !written.some(w => w.room === y.room && w.change.id === y.change.id))
  const again: Which[] = []
  for (const { room, change } of written) {
    if (yeses.some(y => holds(y) && y.room === room && isSame(y.change, change))) continue
    drop(y => y.room === room && y.change.id === change.id)
    await engine($, 'askAgain', [{ session, room, id: change.id }])
    again.push({ room, id: change.id })
  }
  return again
}
type Which = { room: string; id: string }

// ---- The turn one starts ----

type Claimed = { seq: number; prompt: string; mode?: Turn['mode']; rules?: string }
/** Takes the next message for a turn. `back`: that turn couldn't start; `refused`: Claude Code wouldn't, and the person is asked again. */
export async function claimTurn($: EngineInterface, session: string, room: string, given: string | null): Promise<{ seq: number; prompt: string; back: (refused?: boolean) => Promise<void> } | null> {
  const offered = yeses.filter(y => holds(y) && y.room === room)
  // Used up first: when no answer comes, a turn may have taken one.
  drop(y => offered.includes(y))
  const got = await engine<Claimed | null>($, 'claimNext', [{ session, room, given, yeses: offered.map(y => y.change) }])
  const used = got?.mode === 'approved' ? offered.find(y => y.change.seq === got.seq) : undefined
  yeses.push(...offered.filter(y => y !== used))
  claim = used && got ? { room, seq: got.seq, prompt: got.prompt, rules: got.rules ?? '' } : null
  if (!got) return null
  const back = async (refused = false): Promise<void> => {
    claim = null
    await engine($, 'giveBack', [{ session, room, seq: got.seq, refused }]).catch(() => undefined)
    if (used && !refused) yeses.push(used)
  }
  return { seq: got.seq, prompt: got.prompt, back }
}

const keyOf = (session: string) => `approved:${session}`
const find = ({ room, seq }: Grant) => taken.find(t => t.room === room && t.seq === seq)
async function keep($: EngineInterface, session: string): Promise<void> {
  taken = taken.slice(-TAKEN_MAX)
  await $.store.set(keyOf(session), taken).catch(() => undefined)
}
/** What the turn that starts with this prompt is told, when it was taken up here for a yes. */
export async function startsForYes($: EngineInterface, session: string, prompt: string, { room, seq }: Pick<Turn, 'room' | 'seq'>): Promise<string | null> {
  const is = claim
  if (!is || is.prompt !== prompt) return null
  claim = null
  if (is.room !== room || is.seq !== seq || !is.rules) return null
  taken.push({ room: is.room, seq: is.seq, running: true })
  await keep($, session)
  return is.rules
}
/** Whether a message's turn was started for a yes given here. */
export const isForYes = (grant: Grant): boolean => find(grant) !== undefined
/** Whether that turn is over: only what it left may go on. */
export const isOver = (grant: Grant): boolean => find(grant)?.running === false
export async function yesTurn($: EngineInterface, session: string, grant: Grant, running: boolean): Promise<void> {
  const is = find(grant)
  if (!is || is.running === running) return
  is.running = running
  await keep($, session)
}
/** It was stopped: nothing more of it runs. */
export async function yesStopped($: EngineInterface, session: string, grant: Grant): Promise<void> {
  if (!find(grant)) return
  taken = taken.filter(t => t !== find(grant))
  await keep($, session)
}
export async function loadTaken($: EngineInterface, session: string): Promise<void> {
  const was = await $.store.get(keyOf(session)).catch(() => undefined)
  if (Array.isArray(was)) taken.push(...(was as Taken[]).filter(t => typeof t?.room === 'string' && typeof t.seq === 'number' && !find(t)))
}
