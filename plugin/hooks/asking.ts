import type { EngineInterface } from 'claude-code'

import type { Item } from './asks'
import { engine } from './engine'
import { showShareWaits } from './inbox'
import { isWhole, shownWords, type Change, type Look } from './visitor'
import { answerChange } from './yeses'
import { openInBrowser } from '../rooms/hooks/room'

// What a share with permissions asks the person: a change someone there wants,
// and who asks to be let in. The first is asked here one at a time, while the
// session is idle; both wait in the pane, under Decisions. A question put away
// stays there and isn't asked again in this session. Full access asks nothing:
// saving it on the page was the yes. The pane shows it is on, to turn it off.
//
// The answers are the person's: from Claude Code's own question or a press in
// this session's pane. A yes to a change is for the very words they saw (yeses.ts).

type Share = Look['shares'][number]
type Which = NonNullable<Item['share']>

// The questions this plugin has up now, and whether Claude Code raised each.
const asking = new Map<string, { raised: boolean }>()
let waitsHere = false
let put = new Set<string>()
export const freshAsking = (): void => {
  asking.clear()
  waitsHere = false
  put = new Set()
}
/**
 * Whether this is a question this plugin has up: Claude Code raises it as a
 * tool call, and says whose it is (`by`). Where it doesn't say, only the first
 * with those words is, and none in a visitor's turn.
 */
export const isOurQuestion = (e: { tool: string; agentId?: string }, by: string | undefined, visitors: boolean): boolean => {
  const all = (e as { questions?: { question?: unknown }[] }).questions
  const up = e.tool === 'AskUserQuestion' && e.agentId === undefined && Array.isArray(all) && all.length === 1 ? asking.get(String(all[0]?.question)) : undefined
  if (!up || (by === undefined ? visitors || up.raised : by !== 'trail')) return false
  up.raised = true
  return true
}

const DO = 'Do it'
const DONT = "Don't"
const OFF = 'Turn it off'
const ON = 'Turn it on again'

const named = (names: string[]) => `${names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)} have` : `${names[0]} has`}`
const who = (x: Change) => (x.owner ? 'You asked, on the web page' : `${x.from} asks`)
const changeWords = (topic: string, x: Change) =>
  `${who(x)}, in your shared session "${topic}":\n${shownWords(x.text, Infinity)}\n\nClaude would do this, and nothing else:\n${shownWords(x.plan, Infinity)}\n\nDo it?`

// A yes is for what the person read, so there is none to what they can't read whole.
const canShow = (x: Change) => isWhole(x.text) && isWhole(x.plan)
const NOT_WHOLE = "What was asked, or what Claude would do, can't be shown whole here, so there is no yes to it. Ask for it again in fewer words."

const keyOf = (w: Which) => `${w.what} ${w.room} ${w.id}`

/** Everything that waits, as the pane shows it. */
function itemsOf(session: string, shares: Share[], now: number): Item[] {
  return shares.flatMap(s => {
    const { suggestions, full, has, requests } = s.waits ?? { suggestions: [], full: 'refused', has: { full: [], less: [] }, requests: [] }
    const item = (what: Which['what'], id: string, at: number, ask: string, detail: string, options: string[], change?: Change): Item => ({ key: `share-${what}-${s.room}-${id}`, kind: 'asked', ask, detail, options, where: s.topic, at, blocked: what !== 'full', here: true, open: true, session, share: { room: s.room, id, what, ...(change && { change }) } })
    return [
      ...suggestions.map(x => item('change', x.id, x.at, `${who(x)}: ${shownWords(x.text, canShow(x) ? Infinity : 300, '')}`, canShow(x) ? `Claude would do this, and nothing else: ${shownWords(x.plan, Infinity, '')}` : NOT_WHOLE, canShow(x) ? [DO, DONT] : [DONT], x)),
      ...requests.map(r => item('request', r.email, r.at, `${r.email} asks to be let in to your shared session “${s.topic}”`, 'You let people in on its page, and only there.', ['Open the page'])),
      // Nothing waits for it, so it stands with what to come back to.
      ...(!has.full.length
        ? []
        : full === 'allowed'
          ? [item('full', 'off', now, `${named(has.full)} full access to your shared session “${s.topic}”`, 'What they ask for is done with this session’s tools. Turn it off, and what runs for them now stops too. After that, what they ask for waits for your yes, one change at a time.', [OFF])]
          : [item('full', 'on', now, `Full access is off for your shared session “${s.topic}”`, `You turned it off here. ${named(has.full)} it on the share’s page, and what they ask for waits for your yes, one change at a time.`, [ON])]),
    ]
  })
}

let shares: Share[] = []
/** Takes what the shares ask now. */
export function shareWaits($: EngineInterface, session: string, now: Share[]): void {
  shares = now
  showShareWaits($, itemsOf(session, now, Date.now()))
  for (const s of now) for (const x of s.waits?.suggestions ?? []) {
    const key = keyOf({ room: s.room, id: x.id, what: 'change' })
    if (canShow(x) || put.has(key)) continue
    put.add(key)
    $.ui.log(`${x.owner ? 'You asked' : `${x.from} asked`} for a change in your shared session "${s.topic}" that can't be shown whole here. It waits in the pane, under Decisions, where you can say no.`)
  }
}

/** The person is to be asked about one again: no yes to it is remembered here. */
export const askAnew = ({ room, id }: { room: string; id: string }): void => void put.delete(keyOf({ room, id, what: 'change' }))

/** Asks the person, whatever was read here before: the answer is theirs alone. It throws as `$.ui.ask` does. Every question of this plugin's goes through here, or its own hooks refuse it. */
export async function raiseQuestion($: EngineInterface, question: string, options: string[], header: string): Promise<string> {
  asking.set(question, { raised: false })
  try {
    return await $.ui.ask(question, { options, header })
  } finally {
    asking.delete(question)
  }
}
/** The same, null when they put it away. */
export async function askPerson($: EngineInterface, question: string, options: string[], header: string): Promise<string | null> {
  return raiseQuestion($, question, options, header).catch(() => null)
}
/** Whether they said yes or no; null when they put it away or typed something else. */
async function ask($: EngineInterface, question: string, yes: string, no: string, header: string): Promise<boolean | null> {
  // The no stands first, where a stray Enter lands.
  const said = await askPerson($, question, [no, yes], header)
  return said === yes ? true : said === no ? false : null
}

async function answer($: EngineInterface, session: string, { room, change }: Which, yes: boolean): Promise<void> {
  if (change && !(await answerChange($, session, room, change, yes)) && yes) $.ui.toast("That can't be done any more: whoever asked isn't let in now, or it was answered already.", { timeoutMs: 8_000 })
}

type Next = { w: Which; question: string; yes: string; no: string; header: string }
const nexts = (): Next[] =>
  shares
    .flatMap((s): Next[] => (s.waits?.suggestions ?? []).map(x => ({ w: { room: s.room, id: x.id, what: 'change' as const, change: x }, question: changeWords(s.topic, x), yes: DO, no: DONT, header: 'Change' })))
    .filter(x => !put.has(keyOf(x.w)))
export const hasNext = (): boolean => !waitsHere && nexts().length > 0

/** Asks the next thing. Called only while the session is idle. */
export async function askNext($: EngineInterface, session: string): Promise<void> {
  const next = hasNext() ? nexts()[0]! : null
  if (!next) return
  put.add(keyOf(next.w))
  waitsHere = true
  const said = await ask($, next.question, next.yes, next.no, next.header).finally(() => (waitsHere = false))
  if (said === null) return void $.ui.log('Left for later: it waits in the pane, under Decisions.')
  await answer($, session, next.w, said)
}

/** A press in the pane: choice `n` of one of these. */
export async function answerShare($: EngineInterface, i: Item, n: number): Promise<void> {
  const { share, options } = i
  if (!share) return
  if (share.what === 'request') {
    const link = shares.find(s => s.room === share.room)?.link
    if (link) await openShare($, link)
    return
  }
  if (share.what === 'full') {
    const on = share.id === 'on'
    await setFull($, i.session, on, share.room)
    shares = shares.map(s => (s.room === share.room && s.waits ? { ...s, waits: { ...s.waits, full: on ? 'allowed' : 'refused' } } : s))
    return shareWaits($, i.session, shares)
  }
  const picked = options?.[n]
  if (picked === undefined) return
  put.add(keyOf(share))
  await answer($, i.session, share, picked === DO)
  shares = shares.map(s => (s.room !== share.room || !s.waits ? s : { ...s, waits: { ...s.waits, suggestions: s.waits.suggestions.filter(x => x.id !== share.id) } }))
  shareWaits($, i.session, shares)
}

const LATER = 'Leave it as it is'
/**
 * A press on one of these in the pane's Minimal view, which has no answers of its
 * own: the person is asked here, in this chat, in the words a yes is for. Who
 * asks to be let in is let in on the share's page alone, so that one opens it.
 */
export async function askShare($: EngineInterface, i: Item): Promise<void> {
  const { share, options = [] } = i
  if (!share) return
  if (share.what === 'request') return answerShare($, i, 0)
  const change = share.change && canShow(share.change) ? share.change : null
  const question = change ? changeWords(i.where, change) : `${i.ask}\n\n${i.detail ?? ''}`
  // It is up already.
  if (asking.has(question)) return
  // What changes nothing stands first, where a stray Enter lands.
  const said = await askPerson($, question, change ? [DONT, DO] : [LATER, ...options], 'Shared')
  const n = said === null ? -1 : options.indexOf(said)
  if (n >= 0) await answerShare($, i, n)
}

// ---- Full access ----

/** Turns it off for this session's shares, or on again, or only for the one said. How many there are. It throws when that couldn't be written down. */
export function setFull($: EngineInterface, session: string, on: boolean, room?: string): Promise<number> {
  return engine<number>($, 'setFullAccess', [{ session, on, ...(room !== undefined && { room }) }])
}
const END = '(?:\\s+(?:here|again))?[.!]?\\s*$'
/** What the person may type after /share-session for that. */
export const TURNS_OFF = new RegExp(`^\\s*(?:please\\s+)?(?:(?:stop|turn off|take back|remove|revoke|end)(?:\\s+(?:allowing|the|my))?\\s+full access|full access off)${END}`, 'i')
export const TURNS_ON = new RegExp(`^\\s*(?:please\\s+)?(?:(?:allow|turn on|resume|give back)(?:\\s+the)?\\s+full access|full access on)${END}`, 'i')

/** One line in the chat when someone has full access that they didn't have before. Who was told of is kept, so a reload says nothing twice. */
export async function saysFull($: EngineInterface, now: Share[]): Promise<void> {
  for (const { room, topic, waits } of now) {
    if (!waits || waits.full !== 'allowed') continue
    const key = `full:${room}`
    const was = await $.store.get(key)
    const told = Array.isArray(was) ? was.filter((x): x is string => typeof x === 'string') : []
    // Out for a moment, as everyone is after a save, isn't less.
    const stay = told.filter(name => !waits.has.less.includes(name))
    const fresh = waits.has.full.filter(name => !stay.includes(name))
    if (!fresh.length && stay.length === told.length) continue
    await $.store.set(key, [...stay, ...fresh])
    if (fresh.length) $.ui.log(`${named(fresh)} full access to your shared session "${topic}": Claude does what they ask here, and changes files in this repo without asking you. /share-session stop full access turns it off.`)
  }
}

// A browser opened by a session that runs elsewhere would open there.
async function browserHere($: EngineInterface): Promise<boolean> {
  const info = await $.session.info().catch(() => null)
  return !info?.isHosted && !info?.isWorkspaceRemote && !(await $.env.get('SSH_CONNECTION')) && !(await $.env.get('SSH_TTY'))
}
/** Opens a page of Trail's in the person's browser; where there is none here, says to open it. */
export async function openShare($: EngineInterface, link: string): Promise<boolean> {
  if ((await browserHere($)) && (await openInBrowser($, link))) return true
  $.ui.toast(`Open this in your browser: ${link}`, { timeoutMs: 20_000 })
  return false
}
