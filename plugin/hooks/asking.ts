import type { EngineInterface } from 'claude-code'

import type { Item } from './asks'
import { answerFull, takeBack } from './consent'
import { showShareWaits } from './inbox'
import { isWhole, shownWords, type Change, type Look } from './visitor'
import { answerChange } from './yeses'
import { openInBrowser } from '../rooms/hooks/room'

// What a share with permissions asks the person: a change someone there wants,
// whether people they let in can run things on this computer, and who asks to
// be let in. The first two are asked here one at a time, while the session is
// idle; all of it waits in the pane, under Decisions. A question put away
// stays there and isn't asked again in this session.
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
const ALLOW = 'Allow'
const REFUSE = "Don't allow"
const STOP = 'Stop allowing it'
const FULL = 'People you let in from the web page can run things on this computer. Allow it?'

type Suggestion = NonNullable<Share['waits']>['suggestions'][number]
const who = (x: Suggestion) => (x.owner ? 'You asked, on the web page' : `${x.from} asks`)
const changeWords = (topic: string, x: Suggestion) =>
  `${who(x)}, in your shared session "${topic}":\n${shownWords(x.text, Infinity)}\n\nClaude would do this, and nothing else:\n${shownWords(x.plan, Infinity)}\n\nDo it?`

// A yes is for what the person read, so there is none to what they can't read whole.
const canShow = (x: Suggestion) => isWhole(x.text) && isWhole(x.plan)
const NOT_WHOLE = "What was asked, or what Claude would do, can't be shown whole here, so there is no yes to it. Ask for it again in fewer words."

const keyOf = (w: Which) => `${w.what} ${w.room} ${w.id}`

/** Everything that waits, as the pane shows it. */
function itemsOf(session: string, shares: Share[], now: number): Item[] {
  return shares.flatMap(s => {
    const { suggestions, asksFull, full, requests } = s.waits ?? { suggestions: [], asksFull: false, full: 'waiting', requests: [] }
    const item = (what: Which['what'], id: string, at: number, ask: string, detail: string, options: string[], change?: Change): Item => ({ key: `share-${what}-${s.room}-${id}`, kind: 'asked', ask, detail, options, where: s.topic, at, blocked: what !== 'allowed', here: true, open: true, session, share: { room: s.room, id, what, ...(change && { change }) } })
    return [
      ...(asksFull ? [item('full', 'full', now, FULL, `You gave someone full access to your shared session “${s.topic}”. Until you allow it, what they ask for waits for your yes, one change at a time. Your answer holds for this computer.`, [ALLOW, REFUSE])] : []),
      ...suggestions.map(x => item('change', x.id, x.at, `${who(x)}: ${shownWords(x.text, canShow(x) ? Infinity : 300, '')}`, canShow(x) ? `Claude would do this, and nothing else: ${shownWords(x.plan, Infinity, '')}` : NOT_WHOLE, canShow(x) ? [DO, DONT] : [DONT], x)),
      ...requests.map(r => item('request', r.email, r.at, `${r.email} asks to be let in to your shared session “${s.topic}”`, 'You let people in on its page, and only there.', ['Open the page'])),
      // Nothing waits for it, so it stands with what to come back to.
      ...(full === 'allowed' ? [item('allowed', 'full', now, 'People you gave full access can run things on this computer', 'You allowed that here, for every session you share. Stop it, and what runs for them now stops too. After that, what they ask for waits for your yes, one change at a time.', [STOP])] : []),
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

async function answer($: EngineInterface, session: string, { room, what, change }: Which, yes: boolean): Promise<void> {
  if (what === 'full') await answerFull($, room, yes)
  else if (change && !(await answerChange($, session, room, change, yes)) && yes) $.ui.toast("That can't be done any more: whoever asked isn't let in now, or it was answered already.", { timeoutMs: 8_000 })
}

type Next = { w: Which; question: string; yes: string; no: string; header: string }
// The first is whether anything may run at all.
const nexts = (): Next[] =>
  shares
    .flatMap((s): Next[] => [
      ...(s.waits?.asksFull ? [{ w: { room: s.room, id: 'full', what: 'full' as const }, question: `You gave someone full access to your shared session "${s.topic}". ${FULL}`, yes: ALLOW, no: REFUSE, header: 'Access' }] : []),
      ...(s.waits?.suggestions ?? []).map(x => ({ w: { room: s.room, id: x.id, what: 'change' as const, change: x }, question: changeWords(s.topic, x), yes: DO, no: DONT, header: 'Change' })),
    ])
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
  if (share.what === 'allowed') {
    await takeBack($)
    shares = shares.map(s => (s.waits ? { ...s, waits: { ...s.waits, full: 'refused' } } : s))
    return shareWaits($, i.session, shares)
  }
  const picked = options?.[n]
  if (picked === undefined) return
  put.add(keyOf(share))
  await answer($, i.session, share, picked === DO || picked === ALLOW)
  shares = shares.map(s => (s.room !== share.room || !s.waits ? s : { ...s, waits: { ...s.waits, ...(share.what === 'full' ? { asksFull: false } : { suggestions: s.waits.suggestions.filter(x => x.id !== share.id) }) } }))
  shareWaits($, i.session, shares)
}

/** Someone who said no to that and shares again is asked again. */
export async function askFullAgain($: EngineInterface, room: string): Promise<void> {
  const said = await ask($, FULL, ALLOW, REFUSE, 'Access')
  if (said !== null) await answerFull($, room, said)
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
