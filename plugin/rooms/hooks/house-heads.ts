// What a row of Home says: a headline that is the decision itself, and a line
// or two under it on where things stand, so the person can answer without
// opening the session or the message.
//
// A session of the person's own writes both for what it ends its turn on
// (../../hooks/brief.ts). Until it has, and for anything else, they are made
// here from what Trail knows: the question, the pull request, who waits, and
// the review if one is written. Nothing here asks a model.

import type { Item } from '../../hooks/asks'
import type { Move, ReviewTake } from '../types'
import { onGitHub } from './house-github'
import { pullName } from './github-asks'
import { plainTitle } from './house-origin'
import { preview } from './room-scene'

// `sum`: the brief for the decision's own page, where that shows what a review
// found in full under it.
export type Head = { title: string; brief: string | null; sum?: string }

export const namesOf = (names: string[]): string => {
  const all = [...new Set(names)]
  return all.length < 2 ? (all[0] ?? '') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)}`
}

const cut = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1).replace(/\s\S*$/, '')}…`)
const ended = (text: string) => (/[.?!:…]["”’)]*$/.test(text) ? text : `${text}.`)
const BRIEF_MAX = 240

// What one of the person's own sessions asks.
export function sessionHead(i: Item): Head {
  // An older session says only that it needs a permission.
  if (i.kind === 'permission') return { title: /\bpermission\b/i.test(i.ask) ? i.ask : `Allow this: ${i.ask.replace(/[.:]$/, '')}?`, brief: i.detail ?? null }
  if (i.kind === 'plan') return { title: `Go ahead with this plan: ${i.ask.replace(/[.:]$/, '')}?`, brief: i.detail ?? null }
  if (i.headline) return { title: i.headline, brief: i.brief ?? null }
  return { title: i.ask, brief: i.detail && i.detail !== i.ask ? cut(i.detail, BRIEF_MAX) : null }
}

// A question put at length, as a title: the last thing it asks, which is what
// there is to answer, cut at a word where that is long too.
export const TITLE_MAX = 70
export function shortAsk(ask: string, max = TITLE_MAX): string {
  if (ask.length <= max) return ask
  const asks = ask.match(/[^.!?]+(?:[.!](?=\S)[^.!?]+)*[.!?]+/g)?.map(s => s.trim()).filter(s => s.endsWith('?')) ?? []
  return cut(asks.at(-1) ?? ask, max)
}

// The same for the Minimal view: the title every other view has, never longer than a
// title is, and in `full` what More shows: all it said where the title isn't that,
// what it is about, and the choices where nothing there names them already.
export function cardHead(i: Item): { title: string; full: string[] } {
  const whole = sessionHead(i).title
  const title = shortAsk(whole)
  const names = i.options?.length && !i.options.every(o => i.detail?.includes(`${o}: `)) ? `Choices: ${i.options.join(', ')}` : null
  const full = [title === whole && (!i.headline || i.headline === i.ask) ? null : i.ask, i.detail !== i.ask ? i.detail : null, names, i.more ? `${i.more} more ${i.more === 1 ? 'question' : 'questions'} with it.` : null]
  return { title, full: full.filter((x): x is string => Boolean(x)) }
}

// "[Do not merge] Add a Board" as its marks and its name.
const MARKS = /^(?:\s*\[([^\]]{1,40})\]\s*)+/
function namedPull(title: string): { name: string; mark: string | null } {
  const mark = MARKS.exec(title)
  const name = plainTitle(title.replace(MARKS, ''))
  return { name, mark: mark ? [...mark[0].matchAll(/\[([^\]]+)\]/g)].map(m => m[1]!.trim()).join(', ') : null }
}

// What is left of a message after the sentence its title was made from. Null
// where the title may be from any other place in it.
function rest(body: string | undefined, title: string): string | null {
  if (!body) return null
  const all = preview(body).replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim()
  if (all.length <= title.length + 12) return null
  const bare = title.replace(/[.?!…]+$/, '')
  const after = all.toLowerCase().startsWith(bare.toLowerCase()) ? all.slice(bare.length).replace(/^[\s.?!…:,-]+/, '') : all
  return after ? cut(after, BRIEF_MAX) : null
}

type Known = {
  // What it is called with nothing more known.
  title: string
  // Everyone who waits on it, in words.
  all: string
  // `asks`: what its session needs the person for, where that is known.
  review: { step: string; line: string; take: ReviewTake | null; asks?: Head | null } | null
}
// Whether these words name the pull request already.
export const namesPull = (words: string, n: number) => new RegExp(`(?:\\bPR|\\bpull request|#)\\s*#?${n}\\b`, 'i').test(words)
const POINTS_SAID = 2
// What a teammate, or GitHub, asks of the person.
export function askedHead(x: Move, { title, all, review }: Known): Head {
  const wait = `${all} ${/ and /.test(all) ? 'are' : 'is'} waiting`
  if (x.kind === 'answer') return { title, brief: rest(x.body, title) }
  const its = onGitHub(x) ? x.title : x.pr?.title
  if (x.kind !== 'review' || !x.pr) return { title, brief: rest(x.body, title) }
  const pr = onGitHub(x) ? pullName(x) : `PR ${x.pr.number}`
  const { name, mark } = its ? namedPull(its) : { name: '', mark: null }
  const about = [name ? ended(name) : null, mark ? `Marked “${mark}”.` : null]
  const say = (head: string, ...lines: (string | null | undefined | false)[]): Head => ({ title: head, brief: lines.filter(Boolean).join(' ') || null })
  if (x.merge) return say(`Merge ${pr}${name ? `: ${name}` : ''}?`, `Your review is done, and ${wait} for the merge.`, mark && `Marked “${mark}”.`)
  if (review?.step === 'ready') {
    const { verdict, points } = review.take ?? {}
    const n = (points?.length ?? 0) + (review.take?.more ?? 0)
    // What it found is what there is to decide, so that is the row.
    if (n) return { ...say(`Review ${n} ${n === 1 ? 'point' : 'points'} on ${pr}${name ? `: ${name}` : ''}`, `Your Claude${verdict ? ` says “${verdict.replace(/\.$/, '')}”` : ' found'}:`, ...points!.slice(0, POINTS_SAID).map(p => ended(cut(p.text, 110))), 'Post the review, or change it first?', mark && `Marked “${mark}”.`), sum: [`${wait}.`, mark && `Marked “${mark}”.`].filter(Boolean).join(' ') }
    return say(`Post your${verdict ? ` “${verdict.replace(/\.$/, '')}”` : ''} review of ${pr}?`, ...about, `${wait}.`)
  }
  if (review?.step === 'again') return say(`Review ${pr} again?`, ...about, review.line)
  // Its session's own question, and which pull request where that doesn't say.
  if (review?.asks) return say(review.asks.title, !namesPull(`${review.asks.title} ${review.asks.brief ?? ''}`, x.pr.number) && `${pr}${name ? `: ${ended(name)}` : '.'}`, review.asks.brief)
  if (review?.step === 'needs') return say(`Finish your review of ${pr}${name ? `: ${name}` : ''}`, review.line, mark && `Marked “${mark}”.`)
  const pushed = x.pushed === undefined ? null : x.pushed > 0 ? `${x.pushed} new ${x.pushed === 1 ? 'commit' : 'commits'} since your review.` : 'Pushed again since your review.'
  return say(`Review ${pr}${name ? `: ${name}` : ''}`, `${wait}, and no review is started.`, pushed, mark && `Marked “${mark}”.`)
}
