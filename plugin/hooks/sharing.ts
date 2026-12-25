import type { EngineInterface } from 'claude-code'

import { engine, links, TRAIL_MS } from './engine'
import { nameOf } from './inbox'
import type { Audience, Choices, Person } from './people'
import { pickPeople } from './pick'
import { SHARE_TOOL } from './visitor'

// Sharing a session from the pane (../rooms/hooks/house-share.tsx): the same
// share as /trail:share-session makes, pressed instead of asked for. The press
// is the person's yes, so no turn runs for it and Claude writes nothing. Which
// session it is comes from what was pressed: this one, or one of the Claude
// app's that is on a todo, found among those open here by the engine.

export type SharedNow = { room: string; topic: string; link: string; expiresAt: number; audience?: Audience }
/** One of the Claude app's sessions that is open on this computer. */
export type OpenHere = { app: string; name: string }
/** This session, or another by its id in the Claude app. */
export type Which = 'here' | string
export type Sharing = {
  /** This session's. */
  shares: SharedNow[]
  /** The app's sessions', this one's too, by their ids there. */
  chats: Record<string, SharedNow>
  /** Which one is being shared or closed now. */
  busy: Which | null
  /** Who can be asked to open this one, once Change who is pressed. */
  choices: Choices | null
  /** The app's sessions open now, once a todo asked which. */
  open: OpenHere[] | null
}
type OpenSession = { app: string | null; session: string; pid: number; cwd: string; name: string; transcript: string }

const fresh = (): Sharing => ({ shares: [], chats: {}, busy: null, choices: null, open: null })
let now: Sharing = fresh()
let session = ''
let drawn = ''

function draw($: EngineInterface): void {
  // Its minutes are drawn too.
  const any = now.shares.length || Object.keys(now.chats).length
  const next = JSON.stringify([now, any ? Math.floor(Date.now() / 60_000) : 0])
  if (next === drawn) return
  drawn = next
  $.ui.invalidate('ui.render')
}
function set($: EngineInterface, change: Partial<Sharing>): void {
  now = { ...now, ...change }
  draw($)
}

export const sharing = (): Sharing => now
const only = ({ room, topic, link, expiresAt, audience }: SharedNow): SharedNow => ({ room, topic, link, expiresAt, ...(audience && { audience }) })

/** This session's shares, told by register.ts at each look. */
export function sharesAre($: EngineInterface, id: string, shares: readonly SharedNow[]): void {
  // Another session in the same window (/clear) starts with none of it.
  if (id !== session) {
    session = id
    now = { ...fresh(), chats: now.chats }
  }
  // One being made or closed is told of by what does it.
  if (now.busy) return
  set($, { shares: shares.map(only), ...(shares.length ? {} : { choices: null }) })
}

// What the app's sessions share, read again only when a share was made or
// closed: the engine's own file says so without starting anything.
let rooms = ''
export async function chatsShared($: EngineInterface, again = false): Promise<void> {
  const is = ((await links($))?.links ?? []).map(l => (l as { room?: string }).room).sort().join(' ')
  if (!again && is === rooms) return
  const list = is ? await engine<(SharedNow & { app: string })[]>($, 'appShares', []) : []
  rooms = is
  set($, { chats: Object.fromEntries(list.map(x => [x.app, only(x)])) })
}

async function openNow($: EngineInterface): Promise<OpenSession[]> {
  return engine<OpenSession[]>($, 'openSessions', [])
}

/** The app's sessions open now, for a todo to be put on one. */
export async function sessionsToPick($: EngineInterface): Promise<void> {
  const list = await openNow($).catch(() => [])
  set($, { open: list.flatMap(x => (x.app ? [{ app: x.app, name: x.name }] : [])) })
}

export async function whoCanOpen($: EngineInterface): Promise<Choices> {
  return engine<Choices>($, 'shareChoices', [{ cwd: await $.session.cwd() }], TRAIL_MS).catch((): Choices => ({ state: 'link', why: 'trail-down' }))
}
/** Change who, pressed: the choices, or put away again. */
export async function changeWho($: EngineInterface): Promise<Choices | null> {
  set($, { choices: now.choices ? null : await whoCanOpen($) })
  return now.choices
}

// The first sentences of what the share server said, without its closing words.
const why = (said: string) => said.replace(/\s*Nothing was shared\.?\s*$/, '').replace(/^Nothing was shared[:.]\s*/, '').replace(/\s+/g, ' ').trim().slice(0, 240)
const folder = (cwd: string) => cwd.split(/[\\/]/).filter(Boolean).at(-1) ?? ''

async function thisOne($: EngineInterface): Promise<Omit<OpenSession, 'app' | 'pid'>> {
  const { transcriptPath } = await $.session.info()
  if (typeof transcriptPath !== 'string') throw new Error('Claude Code doesn’t keep this session, so it can’t be shared.')
  const [id, cwd] = [String(await $.session.id()), await $.session.cwd()]
  return { session: id, cwd, transcript: transcriptPath, name: (await nameOf($, id)) || folder(cwd) }
}

export type Shared = { link: string; audience: Audience } | { gone: true } | { why: string } | null

/**
 * Shares a session, with `audience` or whoever comes first for this person:
 * their team where they have one, else whoever has the link. Its link; `gone`
 * for one of the app's that isn't open; null when nothing was shared because
 * the person said so.
 */
export async function shareSession($: EngineInterface, which: Which, audience?: Audience): Promise<Shared> {
  if (now.busy) return null
  set($, { busy: which })
  try {
    const found = which === 'here' ? await thisOne($) : (await openNow($)).find(x => x.app === which)
    if (!found) return { gone: true }
    const { cwd } = found
    let who = audience
    if (!who) {
      const can = which === 'here' ? await whoCanOpen($) : await engine<Choices>($, 'shareChoices', [{ cwd }], TRAIL_MS).catch(() => null)
      who = can?.state === 'choose' ? can.first : 'link'
    }
    let people: Person[] | undefined
    if (who === 'private') {
      const got = await engine<{ people: Person[] } | { error: string }>($, 'members', [{ cwd }], TRAIL_MS)
      if ('error' in got || !got.people.length) throw new Error('error' in got ? 'Trail couldn’t say who is in your workspace.' : 'Nobody else is in your Trail workspace yet.')
      const picked = await pickPeople($, got.people, [])
      if (!picked) return null
      people = picked
    }
    const tool = (await $.tool.list()).map(t => t.name).find(n => SHARE_TOOL.test(n))
    if (!tool) throw new Error('Trail’s sharing isn’t running in this session. Type /reload-plugins, then try again.')
    const talk = { topic: found.name.length < 3 ? 'this Claude Code session' : found.name.slice(0, 80), summary: 'Shared from the Trail pane.' }
    await engine($, 'noteShareCall', [{ ...talk, session: found.session, transcript: found.transcript, cwd, pressed: true, audience: who, ...('pid' in found && { pid: found.pid }), ...(people && { people }) }])
    const { content, isError } = await $.mcp.call(tool.slice('mcp__'.length, -'__share_session'.length), 'share_session', talk)
    if (isError) throw new Error(why(content.map(c => (c.type === 'text' ? c.text : '')).join(' ')))
    const made = (await engine<(SharedNow & { session: string; createdAt: number })[]>($, 'listShares', [])).filter(x => x.session === found.session).sort((a, b) => b.createdAt - a.createdAt)
    if (!made[0]) throw new Error('It was shared, but its link can’t be read. Type /trail:shares to see it.')
    if (found.session === session || which === 'here') now = { ...now, shares: made.map(only) }
    await chatsShared($, true).catch(() => undefined)
    return { link: made[0].link, audience: who }
  } catch (err) {
    return { why: (err instanceof Error ? err.message : String(err)).split('\n')[0]! }
  } finally {
    set($, { busy: null })
  }
}

/** Closes one: its page stops showing the session. Why it couldn't, or null. */
export async function closeShared($: EngineInterface, room: string, which: Which): Promise<string | null> {
  if (now.busy) return 'Still busy with another one.'
  set($, { busy: which })
  try {
    const got = await engine<'closed' | 'gone' | 'unsupported'>($, 'closeShare', [room], TRAIL_MS)
    if (got === 'unsupported') return 'The relay can’t close a share. It closes by itself when its time is up.'
    now = { ...now, choices: null, shares: now.shares.filter(x => x.room !== room), chats: Object.fromEntries(Object.entries(now.chats).filter(([, x]) => x.room !== room)) }
    return null
  } catch {
    return 'Couldn’t close it, so its page is still up. Try again.'
  } finally {
    set($, { busy: null })
  }
}

/** Shares this session with others than now: a new link, and the old one closes once there is one. */
export async function shareAgain($: EngineInterface, audience: Audience): Promise<Shared> {
  const old = now.shares.map(x => x.room)
  const got = await shareSession($, 'here', audience)
  if (got && 'link' in got) for (const room of old) await closeShared($, room, 'here')
  set($, { choices: null })
  return got
}
