import type { EngineInterface } from 'claude-code'

import { engine, links, shareAtOnce, TRAIL_MS } from './engine'
import { nameOf } from './inbox'
import type { Audience, Choices } from './people'

// Sharing a session at once: this one, from /share-session (register.ts), or
// the one a todo is on, from the todo (../rooms/hooks/house.tsx). There is no
// turn: what the person typed or pressed is their yes, and which session it is
// comes from that, never from Claude. Their team can open it where Trail knows
// of one, else whoever has the link.

export type SharedNow = { room: string; topic: string; link: string; expiresAt: number; audience?: Audience }
/** This session, or one of the Claude app's by its id there. */
export type Which = 'here' | string
export type Sharing = {
  /** The app's sessions that are shared, by their ids. */
  chats: Record<string, SharedNow>
  /** The one being shared or closed now. */
  busy: Which | null
  /** The one whose link was copied a moment ago. */
  copied: Which | null
}
type AppSession = { session: string; cwd: string; name: string; transcript: string; open: boolean }

let now: Sharing = { chats: {}, busy: null, copied: null }
let rooms = ''
export const sharing = (): Sharing => now
function set($: EngineInterface, change: Partial<Sharing>): void {
  const was = JSON.stringify(now)
  now = { ...now, ...change }
  if (JSON.stringify(now) !== was) $.ui.invalidate('ui.render')
}

// Its button says so for a few seconds.
const COPIED_MS = 4000
let copies = 0
export function linkCopied($: EngineInterface, which: Which): void {
  const mine = ++copies
  set($, { copied: which })
  void $.clock.sleep(COPIED_MS).catch(() => undefined).then(() => (mine === copies ? set($, { copied: null }) : undefined))
}

// Read again only when a share was made or closed: the engine's own file says
// so without starting anything. One being made shows once its link is copied.
export async function chatsShared($: EngineInterface, again = false): Promise<void> {
  if (now.busy && !again) return
  const is = ((await links($))?.links ?? []).map(l => (l as { room?: string }).room).sort().join(' ')
  if (!again && is === rooms) return
  const list = is ? await engine<(SharedNow & { app: string })[]>($, 'appShares', []) : []
  rooms = is
  set($, { chats: Object.fromEntries(list.map(({ app, room, topic, link, expiresAt, audience }) => [app, { room, topic, link, expiresAt, ...(audience && { audience }) }])) })
}

async function thisOne($: EngineInterface): Promise<AppSession & { app?: string }> {
  const { transcriptPath } = await $.session.info()
  if (typeof transcriptPath !== 'string') throw new Error('Claude Code doesn’t keep this session, so it can’t be shared.')
  const [id, cwd, app] = [String(await $.session.id()), await $.session.cwd(), await $.env.get('CLAUDE_CODE_HOST_SESSION_ID')]
  return { session: id, cwd, transcript: transcriptPath, name: (await nameOf($, id)) || (cwd.split(/[\\/]/).filter(Boolean).at(-1) ?? ''), open: true, ...(app && { app }) }
}

// What the share engine said went wrong, without its closing words.
const why = (said: string) => said.replace(/\s*Nothing was shared\.?\s*$/, '').replace(/^Nothing was shared[:.]\s*/, '').replace(/\s+/g, ' ').trim().slice(0, 240)

/** Its link, the one it has already where it is shared, put where `copy` does. `open`: it runs now. */
export type Shared = { link: string; audience: Audience; open: boolean; copied: boolean } | { why: string }
export async function shareSession($: EngineInterface, which: Which, copy: (link: string) => Promise<boolean>): Promise<Shared> {
  if (now.busy) return { why: 'another one is being shared right now.' }
  set($, { busy: which })
  try {
    const found = which === 'here' ? await thisOne($) : await engine<AppSession | null>($, 'appSession', [which]).then(x => x && { ...x, app: which })
    if (!found) return { why: 'that session isn’t on this computer any more.' }
    const { name, open, ...its } = found
    const shared = async () => (await engine<(SharedNow & { session: string; createdAt: number })[]>($, 'listShares', [])).filter(x => x.session === its.session).sort((a, b) => b.createdAt - a.createdAt)[0]
    let is = await shared()
    if (!is) {
      const can = await engine<Choices>($, 'shareChoices', [{ cwd: its.cwd }], TRAIL_MS).catch(() => null)
      const first = can?.state === 'choose' ? can.first : 'link'
      // People are picked by name in words, so nobody is guessed at here.
      const said = await shareAtOnce($, { ...its, topic: name.length < 3 ? 'this Claude Code session' : name.slice(0, 80), audience: first === 'private' ? 'link' : first })
      if (said.isError) throw new Error(why(said.text))
      is = await shared()
      if (!is) throw new Error('it was shared, but its link can’t be read. /trail:close-share closes it.')
    }
    const copied = await copy(is.link)
    if (copied) linkCopied($, which)
    await chatsShared($, true).catch(() => undefined)
    return { open, copied, link: is.link, audience: is.audience ?? 'link' }
  } catch (err) {
    return { why: (err instanceof Error ? err.message : String(err)).split('\n')[0]! }
  } finally {
    set($, { busy: null })
  }
}

/** Closes it: its page stops showing the session. Why it couldn't, or null. */
export async function closeShared($: EngineInterface, room: string, which: Which): Promise<string | null> {
  if (now.busy) return 'Another one is being shared right now. Try again.'
  set($, { busy: which })
  try {
    const got = await engine<'closed' | 'gone' | 'unsupported'>($, 'closeShare', [room], TRAIL_MS)
    if (got === 'unsupported') return 'The relay can’t close a share. It closes by itself when its time is up.'
    set($, { chats: Object.fromEntries(Object.entries(now.chats).filter(([, x]) => x.room !== room)) })
    return null
  } catch {
    return 'Couldn’t close it, so its page is still up. Try again.'
  } finally {
    set($, { busy: null })
  }
}

const WHO: Record<Audience, string> = { link: 'Anyone with the link can', team: 'Your team can', private: 'The people you picked can' }
export const whoReads = (a: Audience = 'link') => `${WHO[a]} read this chat and what comes next.`

/** /share-session, typed with nothing after it: what it answers. */
export async function shareTyped($: EngineInterface): Promise<string> {
  const got = await shareSession($, 'here', link => $.ui.copy({ text: link }).then(x => x.isCopied, () => false))
  if ('why' in got) return `Couldn’t share it: ${got.why}`
  return `This chat is shared${got.copied ? ', and the link is copied' : ''}: ${got.link}\n${whoReads(got.audience)} /trail:close-share stops it.`
}
