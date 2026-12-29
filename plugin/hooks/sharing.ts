import type { EngineInterface } from 'claude-code'

import { engine, links, shareAtOnce, TRAIL_MS } from './engine'
import { askPerson, openShare } from './asking'
import { nameOf } from './inbox'
import type { Audience } from './people'
import type { Listed } from './visitor'

// Sharing a session at once: this one, from /share-session (register.ts), or
// the one a todo is on, from the todo (../rooms/hooks/house.tsx). There is no
// turn: what the person typed or pressed is their yes, and which session it is
// comes from that, never from Claude. It is private until they say on its page
// who else can open it, so that page opens in their browser.

export type SharedNow = { room: string; topic: string; link: string; expiresAt: number; audience?: Audience; access?: true; account?: string; refused?: true }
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
  set($, { chats: Object.fromEntries(list.map(({ app, room, topic, link, expiresAt, audience, access, account }) => [app, { room, topic, link, expiresAt, ...(audience && { audience }), ...(access && { access }), ...(account && { account }) }])) })
}

async function thisOne($: EngineInterface): Promise<AppSession & { app?: string }> {
  const { transcriptPath } = await $.session.info()
  if (typeof transcriptPath !== 'string') throw new Error('Claude Code doesn’t keep this session, so it can’t be shared.')
  const [id, cwd, app] = [String(await $.session.id()), await $.session.cwd(), await $.env.get('CLAUDE_CODE_HOST_SESSION_ID')]
  return { session: id, cwd, transcript: transcriptPath, name: (await nameOf($, id)) || (cwd.split(/[\\/]/).filter(Boolean).at(-1) ?? ''), open: true, ...(app && { app }) }
}

// What the share engine said went wrong, without its closing words.
const why = (said: string) => said.replace(/\s*Nothing was shared\.?\s*$/, '').replace(/^Nothing was shared[:.]\s*/, '').replace(/\s+/g, ' ').trim().slice(0, 240)

/** What closing one came to (src/share/plugin.ts, closeShare). `left`: what is still to do. `why`: nothing changed. */
type Closing = 'closed' | 'gone' | 'unsupported' | { left: string } | { why: string }

const KEEP = 'Keep it as it is'
const CLOSE = 'Close it and share privately'
/** One an earlier Trail made is open to whom it was made for, and stays so: the person keeps it, or closes it for a private one. */
export async function olderShare($: EngineInterface, share: Pick<Listed, 'room' | 'topic' | 'audience'>): Promise<'kept' | 'closed' | 'put' | 'stuck'> {
  const question = `This session is shared already, as "${share.topic}". ${whoReads(share)} Keep that share, or close it and make a private one?`
  const said = await askPerson($, question, [KEEP, CLOSE], 'Shared')
  if (said !== CLOSE) return said === KEEP ? 'kept' : 'put'
  const got = await engine<Closing>($, 'closeShare', [share.room], TRAIL_MS).catch(() => null)
  return got === 'closed' || got === 'gone' || (got && typeof got === 'object' && 'left' in got) ? 'closed' : 'stuck'
}

/** `opened`: its page is up in the browser. `made`: just now. `open`: its session runs. */
export type Shared = SharedNow & { open: boolean; opened: boolean; copied: boolean; made: boolean } | { why: string }
export async function shareSession($: EngineInterface, which: Which, copy: (link: string) => Promise<boolean>): Promise<Shared> {
  if (now.busy) return { why: 'another one is being shared right now.' }
  set($, { busy: which })
  try {
    const found = which === 'here' ? await thisOne($) : await engine<AppSession | null>($, 'appSession', [which]).then(x => x && { ...x, app: which })
    if (!found) return { why: 'that session isn’t on this computer any more.' }
    const { name, open, ...its } = found
    const shared = async () => (await engine<Listed[]>($, 'listShares', [])).filter(x => x.session === its.session && x.expiresAt > Date.now()).sort((a, b) => b.createdAt - a.createdAt)
    const list = await shared()
    let is = list.find(x => x.access)
    const old = is ? undefined : list[0]
    const made = !is
    if (!is) {
      const can = await engine<{ state: 'ready' } | { state: 'out' } | { state: 'no'; why: string }>($, 'shareReady', [{ cwd: its.cwd }], TRAIL_MS)
      if (can.state === 'no' && !old) return { why: can.why }
      if (can.state === 'out' && !old) {
        const { url } = await engine<{ url: string }>($, 'signIn', [{ cwd: its.cwd }], TRAIL_MS)
        const opened = await openShare($, url)
        return { why: `sign in to Trail first, ${opened ? 'on the page that just opened' : `at ${url}`}. Then share it again.` }
      }
      const said = old && (can.state === 'ready' ? await olderShare($, old) : 'kept')
      if (said === 'put') return { why: 'nothing changed: the share that is open stays as it is.' }
      if (said === 'stuck') return { why: 'the share that is open couldn’t be closed first. Try again.' }
      if (old && said === 'kept') {
        const copied = await copy(old.link)
        if (copied) linkCopied($, which)
        return { ...old, open, copied, opened: false, made: false }
      }
      const got = await shareAtOnce($, { ...its, topic: name.length < 3 ? 'this Claude Code session' : name.slice(0, 80), private: true })
      if (got.isError) throw new Error(why(got.text))
      is = (await shared()).find(x => x.access)
      if (!is) throw new Error('it was shared, but its link can’t be read. /trail:close-share closes it.')
    }
    const opened = await openShare($, is.link)
    await chatsShared($, true).catch(() => undefined)
    return { ...is, open, opened, copied: false, made }
  } catch (err) {
    return { why: (err instanceof Error ? err.message : String(err)).split('\n')[0]! }
  } finally {
    set($, { busy: null })
  }
}

/** Closes it: its page stops showing the session. Null once that is done everywhere, else what isn't, for the person. */
export async function closeShared($: EngineInterface, room: string, which: Which): Promise<string | null> {
  if (now.busy) return 'Another one is being shared right now. Try again.'
  set($, { busy: which })
  try {
    const got = await engine<Closing>($, 'closeShare', [room], TRAIL_MS)
    if (got === 'unsupported') return 'The relay can’t close a share. It closes by itself when its time is up.'
    if (typeof got === 'object' && 'why' in got) return `Couldn’t close it, so its page is still up. ${got.why}`
    set($, { chats: Object.fromEntries(Object.entries(now.chats).filter(([, x]) => x.room !== room)) })
    return typeof got === 'object' ? got.left : null
  } catch {
    return 'Trail didn’t hear in time whether it closed. If its page is still up in a few minutes, close it again.'
  } finally {
    set($, { busy: null })
  }
}

const WHO: Record<Audience, string> = { link: 'Anyone with the link can', team: 'Your team can', private: 'The people you picked can' }
export const whoReads = (share: { audience?: Audience; access?: true }) => `${share.access ? 'Only the people you let in on its page can' : WHO[share.audience ?? 'link']} read this chat and what comes next.`

/** /share-session, typed with nothing after it: what it answers. */
export async function shareTyped($: EngineInterface): Promise<{ text: string }> {
  const got = await shareSession($, 'here', link => $.ui.copy({ text: link }).then(x => x.isCopied, () => false))
  if ('why' in got) return { text: `Couldn’t share it: ${got.why}` }
  if (!got.access) return { text: `This chat is still shared as it was${got.copied ? ', and the link is copied' : ''}: ${got.link}\n${whoReads(got)} /trail:close-share stops it.` }
  const page = `${got.opened ? 'Its page is open in your browser' : 'Open its page in your browser'}: ${got.link}\nSign in there${got.account ? ` as ${got.account}` : ' with the Trail account this computer uses'}.`
  const text = got.made
    ? `This chat is shared, and private: only you can open it until you say on its page who else can, and save. ${page} /trail:close-share stops it.`
    : `This chat is shared already. Who can open it, and what they may do, is set on its page. ${page} /trail:close-share stops it.`
  return { text: got.refused ? `${text} Full access is off for it: /share-session allow full access turns it on again.` : text }
}
