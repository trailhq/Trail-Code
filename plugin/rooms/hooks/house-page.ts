// One decision on a page of its own, which a press on its row opens in the
// Standard view and in Minimal: who asks, what to decide, one summary of what
// there is to know, the answers, and last what else can be done with it.
//
// The question and its answers are in the words of whoever asks, all of them:
// what is pressed here goes back as the person's own answer, so it is never
// said another way. What was said before it is a summary, and whatever goes out
// in the person's name (a drafted reply, a review) is there whole.
//
// house-decision-page.tsx draws it. What a decision is, and where each press
// leads, is house-decisions.ts's, the same for every view.

import type { Action, Actions, Ctx, Faceable } from './house-model'
import { action } from './house-model'
import type { Own } from './house-origin'
import type { Decision, From, TakeLine, TodoLine } from './house-decisions'
import { decRowKey, inView } from './house-decisions'
import { shortAsk } from './house-heads'

// `suggested`: whoever asks says it is the one they would pick.
export type PageAnswer = { act: Action; name: string; does: string; suggested: boolean }
export type Page = {
  k: string
  // Its place in the list, and the ones beside it. Nothing, where it is the only one.
  place: string
  prev: Action | null
  next: Action | null
  from: From
  face: Faceable | null
  who: string
  where: string
  // The way to where it was asked, at the top. Null where `lead` is that way.
  go: Action | null
  blocked: boolean
  title: string
  sum: string | null
  // What a permission would run, in place of a summary.
  command: string | null
  // What goes out in the person's name, whole: a reply's words, or a review.
  yours: { head: string; text: string | null; take: TakeLine[] } | null
  asks: string | null
  answers: PageAnswer[]
  // One under the other, each as wide as the page; else side by side.
  stacked: boolean
  // Its answers, to read, where they can't be pressed here.
  listed: { label: string; does: string; best?: true }[]
  // Nothing here answers it: the way to where it can be, and why, where that doesn't say so.
  lead: Action | null
  only: string | null
  own: Own | null
  // At the foot: what doesn't answer it, its todo, and the links out of here.
  asides: Action[]
  todo: TodoLine | null
  links: Action[]
}
// `page` is null for one that was settled while it was open.
export type PageModel = { back: Action; page: Page | null }

// A title longer than this is a question put at length: its last question is
// the title, and the whole of it leads the summary.
const TITLE_MOST = 120
// Side by side while each says it in a few words, and there are few.
const SHORT_NAME = 24
const FEW = 3
const ended = (text: string) => (/[.?!:…]["”’)]*$/.test(text) ? text : `${text}.`)

export function pageModel(c: Ctx, act: Actions, now = Date.now()): PageModel | null {
  const key = c.d.decFocus
  // A Running row opens in its place.
  if (!key || key.startsWith('run|')) return null
  const all = inView(c, act, now)
  const at = all.findIndex(x => x.key === key)
  const x = all[at]
  const back = action('dec-back', 'Back to your decisions', '‹ Decisions', undefined, () => act.decFocus(null, x && decRowKey(x)))
  // Not there until your sessions have been read, which isn't the same as settled.
  if (!x) return c.d.itemsRead === false ? null : { back, page: null }
  const step = (by: 1 | -1): Action | null => {
    const to = all[(at + by + all.length) % all.length]!
    return all.length > 1 ? action(by > 0 ? 'dec-next' : 'dec-prev', `${by > 0 ? 'Next' : 'Previous'} decision: ${to.title}`, by > 0 ? '›' : '‹', undefined, () => act.decFocus(to.key)) : null
  }
  const next = all.length > 1 ? all[(at + 1) % all.length]!.key : null
  return { back, page: { ...goesOn(pageOf(x), act, next), place: all.length > 1 ? `${at + 1} of ${all.length}` : '', prev: step(-1), next: step(1) } }
}

// Each press on the page says which decision comes after this one, the one its
// arrow shows: that opens once this is answered.
function goesOn<P extends Omit<Page, 'place' | 'prev' | 'next'>>(p: P, act: Actions, next: string | null): P {
  const on = <A extends Action | null>(a: A): A => a && { ...a, run: () => act.decPress(a.run, next) }
  const own = p.own
  return {
    ...p,
    go: on(p.go),
    lead: on(p.lead),
    answers: p.answers.map(a => ({ ...a, act: on(a.act) })),
    own: own && { ...own, edit: on(own.edit), send: typed => act.decPress(() => own.send(typed), next) },
    asides: p.asides.map(on),
    todo: p.todo && { ...p.todo, act: on(p.todo.act) },
    links: p.links.map(on),
  }
}

function pageOf(x: Decision): Omit<Page, 'place' | 'prev' | 'next'> {
  const own = x.page ?? {}
  const way = x.options.find(o => o.at === 'go')?.act ?? own.way ?? null
  const link = x.origin.open
  const go = own.shut ? null : (way ?? link)
  const answers = x.options.filter(o => !o.at).map((o): PageAnswer => ({ act: o.act, name: o.act.name, does: o.does ?? '', suggested: o.best === true }))
  if (x.own?.edit) answers.push({ act: x.own.edit, name: x.own.edit.name, does: '', suggested: false })
  const title = shortAsk(x.title, TITLE_MOST)
  const known = own.sum === undefined ? x.brief : own.sum
  const sum = [title === x.title ? null : x.title, known, ...x.context].filter((s): s is string => Boolean(s)).map(ended).join(' ')
  // Who asks first, then where from and how long it has waited.
  const said = x.origin.words.split(' · ').filter(Boolean)
  const meta = x.origin.meta
  return {
    k: x.k,
    from: x.from,
    face: x.face,
    who: meta?.session ?? said[0] ?? x.who,
    where: [...(meta ? [meta.folder, ...said] : said.slice(1)), x.origin.wait].filter(Boolean).join(' · '),
    go,
    blocked: x.blocked === true,
    title,
    sum: sum || null,
    command: own.command ?? null,
    yours: x.draft ? { head: 'Your Claude’s draft', text: x.draft, take: [] } : x.take.length ? { head: 'Your Claude’s review', text: null, take: x.take } : null,
    asks: own.asks ?? null,
    answers,
    stacked: answers.length > FEW || answers.some(a => a.does || a.name.length > SHORT_NAME),
    listed: own.listed ?? [],
    lead: own.shut ? way : null,
    only: own.only ?? null,
    own: x.own && { ...x.own, placeholder: placeholderOf(x, answers.length > 0) },
    asides: x.options.filter(o => o.at === 'aside').map(o => o.act),
    todo: x.todoLine,
    links: [own.pull, go === link ? null : link].filter((a): a is Action => Boolean(a)),
  }
}

function placeholderOf(x: Decision, beside: boolean): string {
  if (x.mine) return beside ? 'Or type your own answer' : 'Type your answer'
  return `${beside ? 'Or write' : 'Write'} to ${x.who}`
}
