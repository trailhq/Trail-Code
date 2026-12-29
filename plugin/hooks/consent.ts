import type { EngineInterface } from 'claude-code'

import { engine } from './engine'

// Whether the person said people they let in may run things on this computer.
// The yes has an id, kept in two places: the share engine's file
// (src/share/access.ts) and Claude Code's own store for this plugin. It counts
// only while both say the same one. That makes a change by something else much
// less likely to count; it is no proof that the person said it.
//
// While something runs for a visitor, what stood before it is held in memory
// and counts instead. Anything that gives more since then, and wasn't answered
// here, is put back.

const KEY = 'full-access'
type Kept = { yes: string | null; refused: string[] }
let held: { kept: Kept; yes: string | null } | null = null
let answering = 0
export const freshConsent = (): void => {
  held = null
  answering = 0
}

async function stored($: EngineInterface): Promise<string | null> {
  const id = await $.store.get(KEY)
  return typeof id === 'string' && id !== '' ? id : null
}
async function store($: EngineInterface, id: string | null): Promise<void> {
  if (id === null) await $.store.delete(KEY)
  else await $.store.set(KEY, id)
}

/** The id to give the engine with each call that may let something run. */
export async function given($: EngineInterface): Promise<string | null> {
  return held ? held.yes : stored($).catch(() => null)
}

/** Before the first tool that runs for a visitor. It throws when what stands can't be read. */
export async function hold($: EngineInterface): Promise<void> {
  if (held) return
  const now = { kept: await engine<Kept>($, 'fullAccessNow', []), yes: await stored($) }
  held ??= now
}

/** Puts back what changed toward more, and tells the person. `over`: nothing runs for a visitor any more. */
export async function look($: EngineInterface, over: boolean): Promise<void> {
  if (!held || answering) return
  const was = held
  const now = await stored($)
  const moved = now !== null && now !== was.yes
  if (moved) await store($, was.yes)
  const back = await engine<boolean>($, 'keepFullAccess', [was.kept])
  if (over && held === was && !answering) held = null
  if (moved || back) $.ui.log("Full access was changed on this computer while Claude worked for a visitor, and not by your answer here, so Trail put it back. If that was you, in another session, say it there again.")
}

// What stands after an answer given here is what is held from then on.
async function heldAgain($: EngineInterface): Promise<void> {
  if (held) held = { kept: await engine<Kept>($, 'fullAccessNow', []).catch((): Kept => ({ yes: null, refused: [] })), yes: await stored($).catch(() => null) }
}
/** The person's own answer, from Claude Code's question or a press in this session's pane. */
export async function answerFull($: EngineInterface, room: string, yes: boolean): Promise<void> {
  answering++
  try {
    const id = await engine<string | null>($, 'answerFullAccess', [{ room, yes }])
    if (id) await store($, id)
    await heldAgain($)
  } finally {
    answering--
  }
}
/** They took it back, in the pane or in words they typed: what runs with it stops. */
export async function takeBack($: EngineInterface): Promise<void> {
  answering++
  try {
    if (held) held.yes = null
    // Either alone ends it, so one that fails doesn't keep the other from it.
    const done = await Promise.allSettled([store($, null), engine($, 'takeBackFullAccess', [])])
    await heldAgain($)
    if (done.every(x => x.status === 'rejected')) throw new Error("full access couldn't be taken back")
  } finally {
    answering--
  }
}
/** What they may type after /share-session for that. */
export const TAKE_BACK = /^\s*(?:please\s+)?(?:(?:stop|turn off|take back|remove|revoke|end)(?:\s+(?:allowing|the|my))?\s+full access|full access off)(?:\s+(?:here|on this computer))?[.!]?\s*$/i
