import type { EngineInterface } from 'claude-code'

import type { Item } from './asks'
import { engine } from './engine'
import { showShareWaits } from './inbox'
import { shownWords, type Look } from './visitor'
import { openInBrowser } from '../rooms/hooks/room'

// What a share with permissions asks the person: a change someone there wants,
// whether people they let in can run things on this computer, and who asks to
// be let in. The first two are asked here one at a time, while the session is
// idle; all of it waits in the pane, under Decisions. A question put away
// stays there and isn't asked again in this session.
//
// The answers are the person's: from Claude Code's own question or a press in
// this session's pane. A change is named by the id of the very words they saw.

type Share = Look['shares'][number]
type Which = NonNullable<Item['share']>

// The questions this plugin has up now.
const asking = new Set<string>()
let waitsHere = false
let put = new Set<string>()
export const freshAsking = (): void => {
  asking.clear()
  waitsHere = false
  put = new Set()
}
/** Whether this is a question this plugin has up: Claude Code raises it as a tool call. */
export const isOurQuestion = (e: object): boolean => {
  const all = (e as { questions?: { question?: unknown }[] }).questions
  return Array.isArray(all) && all.length === 1 && asking.has(String(all[0]?.question))
}

const DO = 'Do it'
const DONT = "Don't"
const ALLOW = 'Allow'
const REFUSE = "Don't allow"
const FULL = 'People you let in from the web page can run things on this computer. Allow it?'

type Suggestion = NonNullable<Share['waits']>['suggestions'][number]
const who = (x: Suggestion) => (x.owner ? 'You asked, on the web page' : `${x.from} asks`)
const changeWords = (topic: string, x: Suggestion) =>
  `${who(x)}, in your shared session "${topic}":\n${shownWords(x.text)}\n\nClaude would do this, and nothing else:\n${shownWords(x.plan, Infinity)}\n\nDo it?`

const keyOf = (w: Which) => `${w.what} ${w.room} ${w.id}`

/** Everything that waits, as the pane shows it. */
function itemsOf(session: string, shares: Share[], now: number): Item[] {
  return shares.flatMap(s => {
    const { suggestions, asksFull, requests } = s.waits ?? { suggestions: [], asksFull: false, requests: [] }
    const item = (what: Which['what'], id: string, at: number, ask: string, detail: string, options: string[]): Item => ({ key: `share-${what}-${s.room}-${id}`, kind: 'asked', ask, detail, options, where: s.topic, at, blocked: true, here: true, open: true, session, share: { room: s.room, id, what } })
    return [
      ...(asksFull ? [item('full', 'full', now, FULL, `You gave someone full access to your shared session “${s.topic}”. Until you allow it, what they ask for waits for your yes, one change at a time. Your answer holds for this computer.`, [ALLOW, REFUSE])] : []),
      ...suggestions.map(x => item('change', x.id, x.at, `${who(x)}: ${shownWords(x.text, 300, '')}`, `Claude would do this, and nothing else: ${shownWords(x.plan, Infinity, '')}`, [DO, DONT])),
      ...requests.map(r => item('request', r.email, r.at, `${r.email} asks to be let in to your shared session “${s.topic}”`, 'You let people in on its page, and only there.', ['Open the page'])),
    ]
  })
}

let shares: Share[] = []
/** Takes what the shares ask now. */
export function shareWaits($: EngineInterface, session: string, now: Share[]): void {
  shares = now
  showShareWaits($, itemsOf(session, now, Date.now()))
}

/** Asks the person, whatever was read here before: the answer is theirs alone. Null when they put it away. */
export async function askPerson($: EngineInterface, question: string, options: string[], header: string): Promise<string | null> {
  asking.add(question)
  try {
    return await $.ui.ask(question, { options, header }).catch(() => null)
  } finally {
    asking.delete(question)
  }
}
/** Whether they said yes or no; null when they put it away or typed something else. */
async function ask($: EngineInterface, question: string, yes: string, no: string, header: string): Promise<boolean | null> {
  // The no stands first, where a stray Enter lands.
  const said = await askPerson($, question, [no, yes], header)
  return said === yes ? true : said === no ? false : null
}

async function answer($: EngineInterface, session: string, { room, id, what }: Which, yes: boolean): Promise<void> {
  if (what === 'full') await engine($, 'answerFullAccess', [{ room, yes }])
  else if (!(await engine<boolean>($, 'decide', [{ session, room, id, yes }])) && yes) $.ui.toast("That can't be done any more: whoever asked isn't let in now, or it was answered already.", { timeoutMs: 8_000 })
}

type Next = { w: Which; question: string; yes: string; no: string; header: string }
// The first is whether anything may run at all.
const nexts = (): Next[] =>
  shares
    .flatMap((s): Next[] => [
      ...(s.waits?.asksFull ? [{ w: { room: s.room, id: 'full', what: 'full' as const }, question: `You gave someone full access to your shared session "${s.topic}". ${FULL}`, yes: ALLOW, no: REFUSE, header: 'Access' }] : []),
      ...(s.waits?.suggestions ?? []).map(x => ({ w: { room: s.room, id: x.id, what: 'change' as const }, question: changeWords(s.topic, x), yes: DO, no: DONT, header: 'Change' })),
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
  put.add(keyOf(share))
  const yes = options?.[n] === DO || options?.[n] === ALLOW
  await answer($, i.session, share, yes)
  shares = shares.map(s => (s.room !== share.room || !s.waits ? s : { ...s, waits: { ...s.waits, ...(share.what === 'full' ? { asksFull: false } : { suggestions: s.waits.suggestions.filter(x => x.id !== share.id) }) } }))
  shareWaits($, i.session, shares)
}

/** Someone who said no to that and shares again is asked again. */
export async function askFullAgain($: EngineInterface, room: string): Promise<void> {
  const said = await ask($, FULL, ALLOW, REFUSE, 'Access')
  if (said !== null) await engine($, 'answerFullAccess', [{ room, yes: said }])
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
