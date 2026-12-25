import type { EngineInterface } from 'claude-code'

import { engine, TRAIL_MS } from './engine'
import { nameOf } from './inbox'
import type { Audience, Choices, Person } from './people'
import { pickPeople } from './pick'
import type { Listed } from './visitor'
import { SHARE_TOOL } from './visitor'

// Sharing this session from the pane (../rooms/hooks/house-share.tsx): the same
// share as /trail:share-session makes, pressed instead of asked for. The press
// is the person's yes, so no turn runs for it and Claude writes nothing.

export type SharedNow = { room: string; topic: string; link: string; expiresAt: number; audience?: Audience }
export type Sharing = {
  shares: SharedNow[]
  /** Who can be asked to open one, once it is known. */
  choices: Choices | null
  /** What is being done now. */
  busy: 'share' | 'close' | null
  /** Why the last press came to nothing. */
  trouble: string | null
}

const fresh = (): Sharing => ({ shares: [], choices: null, busy: null, trouble: null })
let now: Sharing = fresh()
let session = ''
let drawn = ''

function draw($: EngineInterface): void {
  // Its minutes are drawn too.
  const next = JSON.stringify([now, now.shares.length ? Math.floor(Date.now() / 60_000) : 0])
  if (next === drawn) return
  drawn = next
  $.ui.invalidate('ui.render')
}
function set($: EngineInterface, change: Partial<Sharing>): void {
  now = { ...now, ...change }
  draw($)
}

/** This session's shares, as last looked at. */
export const sharing = (): Sharing => now

/** Told by register.ts, at each look. */
export function sharesAre($: EngineInterface, id: string, shares: readonly SharedNow[]): void {
  // Another session in the same window (/clear) starts with none of it.
  if (id !== session) {
    session = id
    now = fresh()
  }
  // One being made or closed is told of by what does it.
  if (now.busy) return
  set($, { shares: shares.map(({ room, topic, link, expiresAt, audience }) => ({ room, topic, link, expiresAt, ...(audience && { audience }) })) })
}

/** As the screen opens: who the person can be offered. */
export async function sharingOpened($: EngineInterface): Promise<void> {
  set($, { trouble: null })
  if (now.choices?.state === 'choose') return
  const cwd = await $.session.cwd()
  set($, { choices: await engine<Choices>($, 'shareChoices', [{ cwd }], TRAIL_MS).catch((): Choices => ({ state: 'link', why: 'trail-down' })) })
}

// The first sentences of what the share server said, without its closing words.
const why = (said: string) => said.replace(/\s*Nothing was shared\.?\s*$/, '').replace(/^Nothing was shared[:.]\s*/, '').replace(/\s+/g, ' ').trim().slice(0, 240)

/** What the person's session is called: what a visitor is told it is about. */
export async function topicHere($: EngineInterface): Promise<string> {
  const named = (await nameOf($, String(await $.session.id()))) || (await $.session.cwd()).split(/[\\/]/).filter(Boolean).at(-1) || ''
  return named.length < 3 ? 'this Claude Code session' : named
}

/** Shares this session with whoever was pressed. The link, or null when nothing was shared. */
export async function shareHere($: EngineInterface, audience: Audience): Promise<string | null> {
  if (now.busy) return null
  set($, { busy: 'share', trouble: null })
  try {
    const cwd = await $.session.cwd()
    let people: Person[] | undefined
    if (audience === 'private') {
      const got = await engine<{ people: Person[] } | { error: string }>($, 'members', [{ cwd }], TRAIL_MS)
      if ('error' in got || !got.people.length) throw new Error('error' in got ? "Trail couldn't say who is in your workspace." : 'Nobody else is in your Trail workspace yet.')
      const picked = await pickPeople($, got.people, [])
      if (!picked) return null
      people = picked
    }
    const { transcriptPath } = await $.session.info()
    const id = String(await $.session.id())
    if (typeof transcriptPath !== 'string') throw new Error("Claude Code doesn't keep this session, so it can't be shared.")
    const tool = (await $.tool.list()).map(t => t.name).find(n => SHARE_TOOL.test(n))
    if (!tool) throw new Error("Trail's sharing isn't running in this session. Type /reload-plugins, then try again.")
    const talk = { topic: await topicHere($), summary: 'Shared from the Trail pane.' }
    await engine($, 'noteShareCall', [{ ...talk, session: id, transcript: transcriptPath, cwd, pressed: true, audience, ...(people && { people }) }])
    const { content, isError } = await $.mcp.call(tool.slice('mcp__'.length, -'__share_session'.length), 'share_session', talk)
    if (isError) throw new Error(why(content.map(c => (c.type === 'text' ? c.text : '')).join(' ')))
    const made = (await engine<Listed[]>($, 'listShares', [])).filter(x => x.session === id).sort((a, b) => b.createdAt - a.createdAt)
    now = { ...now, shares: made.map(({ room, topic, link, expiresAt, audience: who }) => ({ room, topic, link, expiresAt, ...(who && { audience: who }) })) }
    return made[0]?.link ?? null
  } catch (err) {
    now = { ...now, trouble: (err instanceof Error ? err.message : String(err)).split('\n')[0]! }
    return null
  } finally {
    set($, { busy: null })
  }
}

/** Closes one: its page stops showing the session. Whether it is closed. */
export async function stopSharing($: EngineInterface, room: string): Promise<boolean> {
  if (now.busy) return false
  set($, { busy: 'close', trouble: null })
  try {
    const got = await engine<'closed' | 'gone' | 'unsupported'>($, 'closeShare', [room], TRAIL_MS)
    if (got === 'unsupported') throw new Error("The relay can't close a share. It closes by itself when its time is up.")
    now = { ...now, shares: now.shares.filter(x => x.room !== room) }
    return true
  } catch {
    now = { ...now, trouble: "Couldn't close it, so its page is still up. Try again." }
    return false
  } finally {
    set($, { busy: null })
  }
}
