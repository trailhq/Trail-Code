import type { EngineInterface } from 'claude-code'

import { engine, links, TRAIL_MS } from './engine'
import { nameOf } from './inbox'
import type { Audience, Choices } from './people'
import { SHARE_TOOL } from './visitor'

// Sharing a session at once: this one, from /share-session (register.ts), or
// the one a todo is on, from the todo (../rooms/hooks/house.tsx). It is the
// share Claude makes when asked to, with no turn: what the person typed or
// pressed is their yes, and which session it is comes from that, never from
// Claude. Their team can open it where Trail knows of one, else whoever has
// the link.

export type SharedNow = { room: string; topic: string; link: string; expiresAt: number; audience?: Audience }
/** This session, or one of the Claude app's by its id there. */
export type Which = 'here' | string
export type Sharing = {
  /** The app's sessions that are shared, by their ids. */
  chats: Record<string, SharedNow>
  /** The one being shared or closed now. */
  busy: Which | null
  /** The app's sessions open on this computer, once a todo asked which. */
  open: { app: string; name: string }[]
}
type OpenSession = { app: string | null; session: string; pid: number; cwd: string; name: string; transcript: string }

let now: Sharing = { chats: {}, busy: null, open: [] }
let rooms = ''
export const sharing = (): Sharing => now
function set($: EngineInterface, change: Partial<Sharing>): void {
  const was = JSON.stringify(now)
  now = { ...now, ...change }
  if (JSON.stringify(now) !== was) $.ui.invalidate('ui.render')
}

// Read again only when a share was made or closed: the engine's own file says
// so without starting anything.
export async function chatsShared($: EngineInterface, again = false): Promise<void> {
  const is = ((await links($))?.links ?? []).map(l => (l as { room?: string }).room).sort().join(' ')
  if (!again && is === rooms) return
  const list = is ? await engine<(SharedNow & { app: string })[]>($, 'appShares', []) : []
  rooms = is
  set($, { chats: Object.fromEntries(list.map(({ app, room, topic, link, expiresAt, audience }) => [app, { room, topic, link, expiresAt, ...(audience && { audience }) }])) })
}

async function openNow($: EngineInterface): Promise<OpenSession[]> {
  return engine<OpenSession[]>($, 'openSessions', [])
}
export async function sessionsToPick($: EngineInterface): Promise<void> {
  const list = await openNow($).catch(() => [])
  set($, { open: list.flatMap(x => (x.app ? [{ app: x.app, name: x.name }] : [])) })
}

async function thisOne($: EngineInterface): Promise<Omit<OpenSession, 'app' | 'pid'>> {
  const { transcriptPath } = await $.session.info()
  if (typeof transcriptPath !== 'string') throw new Error('Claude Code doesn’t keep this session, so it can’t be shared.')
  const [id, cwd] = [String(await $.session.id()), await $.session.cwd()]
  return { session: id, cwd, transcript: transcriptPath, name: (await nameOf($, id)) || (cwd.split(/[\\/]/).filter(Boolean).at(-1) ?? '') }
}

// What the share server said went wrong, without its closing words.
const why = (said: string) => said.replace(/\s*Nothing was shared\.?\s*$/, '').replace(/^Nothing was shared[:.]\s*/, '').replace(/\s+/g, ' ').trim().slice(0, 240)

// The call being made here. register.ts lets it by: it holds back Claude's
// own, which has to come from a turn the person typed.
let calling: { topic: string; summary: string } | null = null
export const isOwnCall = (e: { tool: string }): boolean => {
  const { topic, summary } = e as { topic?: unknown; summary?: unknown }
  return calling !== null && SHARE_TOOL.test(e.tool) && topic === calling.topic && summary === calling.summary
}

/** Its link, the one it has already where it is shared; `gone` for one that isn't open here. */
export type Shared = { name: string; link: string; audience: Audience } | { gone: true } | { why: string }
export async function shareSession($: EngineInterface, which: Which): Promise<Shared> {
  if (now.busy) return { why: 'another one is being shared right now.' }
  set($, { busy: which })
  try {
    const found = which === 'here' ? await thisOne($) : (await openNow($)).find(x => x.app === which)
    if (!found) return { gone: true }
    const { session, cwd, name } = found
    const its = async () => (await engine<(SharedNow & { session: string; createdAt: number })[]>($, 'listShares', [])).filter(x => x.session === session).sort((a, b) => b.createdAt - a.createdAt)[0]
    let is = await its()
    if (!is) {
      const can = await engine<Choices>($, 'shareChoices', [{ cwd }], TRAIL_MS).catch(() => null)
      const first = can?.state === 'choose' ? can.first : 'link'
      const tool = (await $.tool.list()).map(t => t.name).find(n => SHARE_TOOL.test(n))
      if (!tool) throw new Error('Trail’s sharing isn’t running in this session yet. Type /reload-plugins, then try again.')
      const talk = { topic: name.length < 3 ? 'this Claude Code session' : name.slice(0, 80), summary: 'Shared from Trail.' }
      // People are picked by name in words, so nobody is guessed at here.
      await engine($, 'noteShareCall', [{ ...talk, session, transcript: found.transcript, cwd, pressed: true, audience: first === 'private' ? 'link' : first, ...('pid' in found && { pid: found.pid }) }])
      calling = talk
      const { content, isError } = await $.mcp.call(tool.slice('mcp__'.length, -'__share_session'.length), 'share_session', talk)
      if (isError) throw new Error(why(content.map(c => (c.type === 'text' ? c.text : '')).join(' ')))
      is = await its()
      if (!is) throw new Error('it was shared, but its link can’t be read. /trail:close-share closes it.')
    }
    await chatsShared($, true).catch(() => undefined)
    return { name, link: is.link, audience: is.audience ?? 'link' }
  } catch (err) {
    return { why: (err instanceof Error ? err.message : String(err)).split('\n')[0]! }
  } finally {
    calling = null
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

const WHO: Record<Audience, string> = { link: 'Anyone who has it can', team: 'Your team can', private: 'The people you picked can' }
export const whoReads = (a: Audience) => `${WHO[a]} read this chat and what comes next.`

/** /share-session, typed with nothing after it: what it answers. */
export async function shareTyped($: EngineInterface): Promise<string> {
  const got = await shareSession($, 'here')
  if ('gone' in got) return 'Couldn’t share it: this session isn’t open.'
  if ('why' in got) return `Couldn’t share it: ${got.why}`
  const copied = await $.ui.copy({ text: got.link }).then(x => x.isCopied, () => false)
  return `This chat is shared${copied ? ', and the link is copied' : ''}: ${got.link}\n${whoReads(got.audience)} /trail:close-share stops it.`
}
