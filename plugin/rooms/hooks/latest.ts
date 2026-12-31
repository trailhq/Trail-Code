import type { EngineInterface } from 'claude-code'

// The timers' reads of the room. Every open session asks every few seconds
// where things stand, and each answer costs a Node process, so a computer with
// twenty sessions open spent whole cores on hearing that nothing had happened.
// Here the question is first put to the files the last answer was read from
// (check-inbox/read-from.mjs): their names, sizes and times, read without
// starting anything. While those stand the answer does too, and when they
// change, one session reads the room and the others in the same folder take
// its answer. A press and a session's start always read it themselves.

export type ReadFrom = { at: string[]; links: string; own?: string; shared: string }
type Read = { readFrom?: ReadFrom }

// An answer also says how long ago things were and what is due by the clock,
// so it is read again after this long though nothing changed: sooner where the
// pane is on screen, which shows more of that than the line does.
export const PANE_MS = 30_000
export const LINE_MS = 60_000

// How long a read may take. It is a second's work, but on a computer busy with
// builds or tests it can wait several for its turn.
export const READ_MS = 15_000

// A read that ran out of time says nothing about the room, so the last answer
// stays on screen for this many in a row before the person is told.
export const SLOW_READS = 4
export const tooSlow = (why: unknown): boolean => /aborted: still running after \d+ms/.test(why instanceof Error ? why.message : String(why))

// A timer's reads one at a time: while one is out the next ticks pass, up to
// this many, so a slow computer isn't given more to do and one that never
// comes back doesn't stop the rest.
const PASSES = 5
export function oneAtATime(): (read: () => Promise<void>) => Promise<void> {
  let out: object | null = null
  let passed = 0
  return async read => {
    if (out && passed++ < PASSES) return
    const mine = (out = {})
    passed = 0
    try {
      await read()
    } finally {
      if (out === mine) out = null
    }
  }
}

// How long to wait for the session that is reading the room now: past this it
// closed, or its read is a slow one, and this session reads the room itself.
const CLAIM_MS = 6_000
const STEP_MS = 250

// `stamp`: what the files looked like just before the answer was read; null
// where that isn't known, so nothing can say it still stands. `own`: the same
// of this session's own file, which says what folder it is in.
type Kept = { answer: Read; stamp: string | null; own: string; at: number }
const kept = new Map<string, Kept>()
export const forgetLatest = (): void => kept.clear()

// Written every few seconds by each open session, and never read for an
// answer; or half of a write.
const NOISE = /^(listener\.json|activity\.json|session-links\.json|latest)$|\.(lock|tmp)$/

async function file($: EngineInterface, path: string): Promise<string> {
  const now = await $.fs.stat(path).catch(() => null)
  return now ? `${now.size} ${now.mtimeMs}` : 'none'
}

async function folder($: EngineInterface, dir: string): Promise<string> {
  const names = (await $.fs.list(dir)).filter(e => !NOISE.test(e.name))
  const each = names.map(async e => `${e.name} ${e.isLink ? await file($, `${dir}${e.name}`) : `${e.size} ${e.mtimeMs}`}`)
  return (await Promise.all(each)).sort().join('|')
}

// Which sessions are linked to a shared one, or null when there is no saying.
// Without when each was last seen, which every one of them writes as it goes.
export type LinksFile = { links?: { sid?: string; pid?: number | null }[]; waiting?: { pid?: number | null; at?: number }[]; ended?: { sid?: string; told?: boolean }[] }
async function linksIn($: EngineInterface, from: ReadFrom): Promise<LinksFile | null> {
  try {
    return JSON.parse(await $.fs.read(from.links), (k, v) => (k === 'seenAt' ? undefined : v)) as LinksFile
  } catch {
    return null
  }
}

// What the files an answer was read from look like now, or null when that
// can't be told: one of the folders went, say.
async function look($: EngineInterface, from: ReadFrom): Promise<string | null> {
  try {
    const [links, ...rest] = await Promise.all([linksIn($, from), ...from.at.map(p => (p.endsWith('/') ? folder($, p) : file($, p)))])
    return [JSON.stringify(links), ...rest].join('\n')
  } catch {
    return null
  }
}

// `key`: what is asked, the folder included. `within`: how old an answer may be
// where nothing changed; 0 reads the room now, whatever is kept.
export async function latest<T>($: EngineInterface, key: string, within: number, ask: () => Promise<T & Read>): Promise<T & Read> {
  const was = kept.get(key)
  const from = was?.answer.readFrom
  if (!was || !from) {
    const answer = await ask()
    return keep(key, answer, null, answer.readFrom?.own ? await file($, answer.readFrom.own) : '', 0)
  }
  let [at, stamp, own] = await Promise.all([$.clock.now(), look($, from), from.own ? file($, from.own) : ''])
  if (within && stamp !== null && stamp === was.stamp && own === was.own && at - was.at < within) return was.answer as T & Read
  // Only one session reads for all that share its answer; the others wait for
  // it. One that went to another folder or room shares another by now.
  const lock = within && stamp !== null && own === was.own ? `${from.shared}.lock` : null
  for (let waited = 0; lock && stamp !== null; waited += STEP_MS) {
    const mine = (await $.fs.write(lock, '', { ifVersion: 0 }).catch(() => null))?.isSet !== false
    const theirs = await shared($, from)
    if (theirs?.stamp === stamp && at - theirs.at < within) {
      if (mine) await $.fs.remove(lock).catch(() => undefined)
      return keep(key, theirs.answer as T & Read, stamp, own, theirs.at)
    }
    if (mine || waited >= CLAIM_MS) break
    await $.clock.sleep(STEP_MS)
    ;[at, stamp] = await Promise.all([$.clock.now(), look($, from)])
  }
  try {
    const answer = await ask()
    // Read from other files than the ones looked at: no telling yet.
    const stands = JSON.stringify(answer.readFrom?.at) === JSON.stringify(from.at) ? stamp : null
    if (stands && answer.readFrom) await $.fs.write(answer.readFrom.shared, JSON.stringify({ stamp: stands, at, answer })).catch(() => undefined)
    return keep(key, answer, stands, own, at)
  } finally {
    if (lock) await $.fs.remove(lock).catch(() => undefined)
  }
}

// The answer the last session to read these files left for the others, as this
// session's own. Null when there is none, or only half of one yet.
async function shared($: EngineInterface, from: ReadFrom): Promise<{ stamp: string; at: number; answer: Read } | null> {
  try {
    const got = JSON.parse(await $.fs.read(from.shared)) as { stamp: string; at: number; answer: Read }
    return { ...got, answer: { ...got.answer, readFrom: { ...from, ...got.answer.readFrom, own: from.own } } }
  } catch {
    return null
  }
}

function keep<T>(key: string, answer: T & Read, stamp: string | null, own: string, at: number): T & Read {
  // The pane can look at many rooms in turn; only the last few are asked for.
  kept.delete(key)
  kept.set(key, { answer, stamp, own, at })
  for (const old of [...kept.keys()].slice(0, -4)) kept.delete(old)
  return answer
}

// What the last answer for `key` says of the shared sessions here: the file
// that says which session each belongs to, and what its answer stood on, for
// whoever asks more of them. Null before there is one.
export async function linksNow($: EngineInterface, key: string): Promise<{ file: LinksFile | null; stamp: string | null; at: number } | null> {
  const was = kept.get(key)
  return was?.answer.readFrom ? { file: await linksIn($, was.answer.readFrom), stamp: was.stamp, at: await $.clock.now() } : null
}
