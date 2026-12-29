// Decisions, the room pane's one list, apart from how it looks: everything
// that waits on the person or is theirs to do, each thing in it once.
//
//   Needs your answer   what is stopped until the person answers
//                       (house-decisions.ts's collect), the most pressing
//                       first. The first one's answers show without opening it.
//   PR reviews, Bugs and features, Other
//                       the rest, a card each, from the person's lists and
//                       their teammates' asks (todosModel).
//   Waiting on others, Later, Done
//                       nothing for the person to do now: folded, at the foot.
//
// A thing both of those models have is put in one place here: a question is
// in Needs your answer and has no row, and a review has a row and is not in
// Needs your answer. What a press does is theirs; nothing here decides it.

import { action, keyOf, type Action, type Actions, type Ctx, type Later } from './house-model'
import { isStart, askTodoKey, askedAll, collect, decisionsModel, hiddenAsked, isReviewAsk, reviewId, todosModel, type Card, type Decision, type DecisionsModel, type TodoRow, type TodosModel } from './house-decisions'
import type { DoneModel } from './house-done'

// How a closed row ends: the one short thing worth knowing about it.
export type Detail = { text: string; tone: 'quiet' | 'hot' | 'needs' | 'working' }
export type ItemRow = TodoRow & {
  detail: Detail | null
  // Its action, on the row itself: always there on a pull request's, and on
  // any other the app shows it under the pointer. The same press is in the
  // opened row, which is a terminal's way to the others.
  quick: Action | null
}
export type CardModel = { k: string; title: string; rows: ItemRow[]; all: Action | null }
// Something folded at the foot: its count, and its rows once it is open.
export type Fold<R> = { count: number | string; open: boolean; toggle: Action; rows: R[] }
export type LaterRow = { k: string; num: string | null; title: string; when: string; back: Action }
export type ItemsModel = Pick<DecisionsModel, 'rows' | 'focused' | 'order' | 'firsts' | 'rules' | 'answered' | 'keys'> &
  Pick<TodosModel, 'create' | 'box' | 'sources' | 'refresh'> & {
    // The answers of the first in line, while none is open.
    lead: Action[]
    // What those answers act on, shown over them: what came with the question,
    // and your Claude's draft, whole.
    leadSaid: string[]
    leadDraft: string | null
    cards: CardModel[]
    waiting: Fold<ItemRow> | null
    later: Fold<LaterRow> | null
    done: DoneModel | null
    // What the tab counts: all that is not folded away.
    count: number
    empty: { title: string; line: string } | null
  }

const CARDS: Record<Card, string> = { pr: 'PR reviews', work: 'Bugs and features', other: 'Other' }
// What stays as it is while another row is opened.
export const FOLDS = ['waiting|', 'later|', 'done|']

// The most the first in line says without being opened.
const LEAD_MAX = 240

const HOUR_MS = 3_600_000
// Nine in the morning, that many days on.
const morning = (now: number, days: number) => {
  const t = new Date(now)
  return new Date(t.getFullYear(), t.getMonth(), t.getDate() + days, 9).getTime()
}
export const laterChoices = (now: number): { id: string; name: string; until: number }[] => [
  { id: 'hours', name: 'In 3 hours', until: now + 3 * HOUR_MS },
  { id: 'tomorrow', name: 'Tomorrow', until: morning(now, 1) },
  { id: 'week', name: 'Next week', until: morning(now, 7) },
]
// When one put off comes back, by the person's own calendar day.
export function backWhen(until: number, now: number): string {
  const day = (t: number) => new Date(t).setHours(0, 0, 0, 0)
  const days = Math.round((day(until) - day(now)) / (24 * HOUR_MS))
  if (days <= 0) return `in ${Math.max(1, Math.round((until - now) / HOUR_MS))}h`
  return days === 1 ? 'tomorrow' : new Date(until).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}
export const stillLater = (list: Later[] | undefined, now: number): Later[] => (list ?? []).filter(x => x.until > now)

// It never shrinks, so that the title gives way to it: a session's whole name
// would leave the title no room. The opened row says it in full.
const DETAIL_MAX = 28
export function shortDetail(text: string): string {
  if (text.length <= DETAIL_MAX) return text
  return `${text.slice(0, DETAIL_MAX).replace(/\s\S*$/, '').replace(/[\s·,:–-]+$/, '')}…`
}

function detailOf(r: TodoRow): Detail | null {
  const d = wholeDetail(r)
  return d && { ...d, text: shortDetail(d.text) }
}

function wholeDetail(r: TodoRow): Detail | null {
  if (r.saving) return { text: 'Still saving…', tone: 'quiet' }
  // Stopped until the person answers it, or asked by this very chat: that
  // says more than how late it is.
  if (r.asking) return { text: r.asking.from, tone: 'quiet' }
  if (r.agent && (r.agent.state === 'needs' || r.agent.state === 'stopped')) return { text: r.agent.words, tone: 'needs' }
  if (r.due && r.hot) return { text: r.due, tone: 'hot' }
  // Someone else can read it: said whatever else there is to say.
  if (r.live) return { text: 'session shared', tone: 'quiet' }
  if (r.agent) return { text: r.agent.words, tone: r.agent.state === 'working' ? 'working' : 'quiet' }
  const who = r.others[0] && `${r.others[0].name}${r.others.length > 1 ? ` +${r.others.length - 1}` : ''}`
  const text = r.news ?? r.due ?? (r.steps ? `${r.steps.done} of ${r.steps.total}` : null) ?? who ?? r.from ?? (r.state === 'waiting' ? 'nobody named' : null)
  return text ? { text, tone: 'quiet' } : null
}

// What is rarely pressed: behind More.
const RARE = /-(share|link|unshare|give|move|delete|thread|hide)$/

function rowOf(c: Ctx, act: Actions, r: TodoRow, review: Decision | undefined, now: number): ItemRow {
  const { k, key } = r
  const main = r.acts.find(a => a.id === r.main && /-(work|again|post)$/.test(a.id))
  // A review is read before it is posted: its press opens it.
  const quick = r.open || r.undo || !main || main.off ? null : main.id === `${k}-post` ? { ...r.select, id: `${k}-quick`, name: 'Read review' } : { ...main, id: `${k}-quick`, name: r.review && isStart(main.name) ? 'Review' : main.name }
  const closed = { ...r, detail: detailOf(r), quick }
  // One still on its way to its list can only be deleted.
  if (!r.open || r.undo || key.startsWith('added:')) return closed
  const has = (part: string) => (c.d.todoParts ?? []).includes(`${part}|${key}`)
  // The person's word on one in review, which is a decision's to take there.
  const said = (review?.options ?? []).flatMap(o => (o.act.name === 'Looks good' ? [{ ...o.act, id: `${k}-good`, label: `Looks good: “${r.title}”` }] : o.act.name === 'Needs changes' ? [{ ...o.act, id: `${k}-changes`, label: `Needs changes: “${r.title}”` }] : []))
  const rare = r.acts.filter(a => RARE.test(a.id))
  const done = r.acts.filter(a => a.id === `${k}-done`).map(a => ({ ...a, name: 'Done' }))
  // One that looks answered already has Done first.
  const first = r.main === `${k}-done`
  const acts = [
    ...(first ? done : []),
    ...r.acts.filter(a => !rare.includes(a) && a.id !== `${k}-done`),
    ...(r.pull && !r.acts.some(a => /-(github|open)$/.test(a.id)) ? [{ ...r.pull, id: `${k}-github`, name: 'Open in GitHub' }] : []),
    ...said,
    ...(first ? [] : done),
    action(`${k}-later`, `Remind me later of “${r.title}”`, 'Later', 'later', () => act.toggleTodoPart('later', key)),
    ...(rare.length ? [action(`${k}-menu`, `More for “${r.title}”`, 'More', 'more', () => act.toggleTodoPart('menu', key))] : []),
  ]
  // Where to move it, or who it is for, is asked over what led there.
  if (r.moves.length) return { ...closed, acts }
  if (has('later')) return { ...closed, acts, moveTo: 'Remind me', moves: laterChoices(now).map(x => action(`${k}-later-${x.id}`, `Remind me of “${r.title}” ${x.name.toLowerCase()}`, x.name, undefined, () => act.putOff(key, x.until, x.name))) }
  if (has('menu')) return { ...closed, acts, moveTo: 'More', moves: rare }
  return { ...closed, acts }
}

// Closed whatever the person last left it, while another is held open.
const shutFold = <F extends { open: boolean; rows: unknown[] }>(f: F | null): F | null => (f ? { ...f, open: false, rows: [] } : null)

export function itemsModel(c: Ctx, act: Actions, now = Date.now()): ItemsModel {
  const list = todosModel(c, act, now)
  const all = collect(c, act, now)
  const rows = list.groups.flatMap(g => g.rows)
  const keys = new Set(rows.map(r => r.key))
  const cardOf = new Map(rows.map(r => [r.key, r.card]))
  // Which decisions are a row's: a review asked of the person, a todo of
  // theirs in review, and what their Claude dealt with.
  const asks = new Map(askedAll(c).map(x => [hiddenAsked(x), x]))
  const onRow = (x: Decision): boolean => {
    if (x.lane === 'review' || x.lane === 'handled') return x.lane === 'review' ? Boolean(x.todo?.todo && keys.has(x.todo.todo.key)) : keys.has(x.key)
    const ask = x.lane === 'team' ? asks.get(x.key) : undefined
    if (!ask || ask.kind !== 'review') return false
    if (keys.has(askTodoKey(ask))) return true
    return isReviewAsk(ask) && Boolean(x.todo?.todo && cardOf.get(x.todo.todo.key) === 'pr')
  }
  const needs = all.filter(x => !onRow(x))
  const reviews = new Map(all.filter(x => x.lane === 'review').map(x => [x.key, x]))
  // And which rows are a decision's.
  const above = new Set(needs.flatMap(x => (asks.has(x.key) ? [askTodoKey(asks.get(x.key)!)] : [])))
  const off = new Map(stillLater(c.d.later, now).map(x => [x.key, x.until]))
  const left = rows.filter(r => !above.has(r.key))
  const made = left.filter(r => !off.has(r.key)).map(r => rowOf(c, act, r, reviews.get(`fd|${reviewId({ key: r.key })}`), now))
  const here = made.filter(r => r.state !== 'waiting')
  // A closed row offers its line and its quick action, and no more.
  const shut = (r: ItemRow): ItemRow => (r.open ? r : { ...r, acts: [], moves: [], addSub: null })
  const cards = (['pr', 'work', 'other'] as const).flatMap((id): CardModel[] => {
    const its = here.filter(r => r.card === id)
    if (!its.length) return []
    const start = id === 'pr' ? its.flatMap(r => r.acts.filter(a => r.review && a.id === r.main && isStart(a.name))) : []
    return [{ k: `card-${id}`, title: CARDS[id], rows: its.map(shut), all: start.length > 1 ? action('review-all', `Review all: ${c.d.can.linksOpen ? 'a new session' : 'your Claude, in the background,'} for each of ${start.length} pull requests. Nothing is posted without you`, 'Review all', undefined, () => start.forEach(a => a.run())) : null }]
  })
  const waits = made.filter(r => r.state === 'waiting')
  // One fold is open at a time. A row open in Waiting on others holds that one
  // open, so it is closed with it.
  const inside = waits.find(r => r.open)
  const flip = (part: 'waiting' | 'later' | 'done') => {
    inside?.select.run()
    if (!(part === 'waiting' && inside && !folded('waiting|'))) act.toggleTodoPart(part, '')
  }
  const folded = (part: string) => (c.d.todoParts ?? []).includes(part)
  const fold = <R,>(part: 'waiting' | 'later', name: string, its: R[], opened: boolean): Fold<R> | null => {
    if (!its.length) return null
    const open = opened || folded(`${part}|`)
    return { count: its.length, open, toggle: action(`items-${part}`, `${open ? 'Close' : 'Show'} ${name}, ${its.length}`, name, undefined, () => flip(part)), rows: open ? its : [] }
  }
  const put = left.filter(r => off.has(r.key)).sort((a, b) => off.get(a.key)! - off.get(b.key)!).map((r): LaterRow => {
    const k = `tl-${keyOf(r.key).slice(0, 64)}`
    return { k, num: r.num, title: r.title, when: backWhen(off.get(r.key)!, now), back: action(`${k}-back`, `Bring “${r.title}” back now`, 'Bring back', undefined, () => act.putOff(r.key, null)) }
  })
  const dec = decisionsModel(c, act, now, needs)
  const count = needs.length + here.length
  // Not while the answer before it can still be undone: the next one's answers
  // would come up under a second press meant for the last. Each has its own id
  // for the same reason.
  const next = dec.focused || c.d.decPending ? undefined : needs[0]
  const leadId = (i: number) => `lead-${keyOf(next!.key).slice(0, 64)}-${i + 1}`
  // Nothing is answered unread: with more to it than fits here, the one press
  // opens it.
  const fits = Boolean(next) && !next!.take.length && [...next!.context, next!.draft ?? ''].join('').length <= LEAD_MAX
  const lead = !next ? [] : fits ? next.options.map((o, i) => ({ ...o.act, id: leadId(i) })) : [{ ...next.select, id: leadId(0), name: next.draft ? 'Read draft' : 'Read it' }]
  return {
    rows: dec.rows,
    focused: dec.focused,
    lead,
    leadSaid: fits ? next!.context : [],
    leadDraft: fits ? next!.draft : null,
    order: dec.order,
    firsts: dec.firsts,
    rules: dec.rules,
    answered: dec.answered,
    keys: dec.keys,
    create: list.create,
    box: list.box,
    sources: list.sources,
    refresh: list.refresh,
    cards,
    // One opened from a decision about it is shown, wherever it is.
    waiting: fold('waiting', 'Waiting on others', waits.map(shut), Boolean(inside)),
    later: inside ? shutFold(fold('later', 'Later', put, false)) : fold('later', 'Later', put, false),
    done: list.done && { ...(inside ? shutFold(list.done)! : list.done), toggle: { ...list.done.toggle, run: () => flip('done') } },
    count,
    empty: count ? null : list.empty && (list.empty.first || !dec.empty) ? { title: list.empty.first === 'looking' ? list.empty.title : (dec.empty ?? list.empty).title, line: list.empty.line } : dec.empty,
  }
}

