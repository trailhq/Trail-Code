// Reviews asked of the person on GitHub, or theirs again since its author
// pushed, with no message about them in any room (server/src/github-asks.mjs):
// as the status gives them, for the pane's lists (house-github.ts) and, where
// they were asked, the line above the prompt.

import type { Move } from '../types'

// Every other ask is some message's, by its number. This is no message's.
export const NO_MESSAGE = Number.MAX_SAFE_INTEGER

// Held to plain words and plain links, whatever printed the status: a title
// and a name are others' words, to be read.
const KEY = /^gh\|[a-z0-9_./-]{1,300}#\d{1,10}@\d{1,16}$/
const PULL = /^https:\/\/[A-Za-z0-9.-]+\/[A-Za-z0-9_.-]+\/([A-Za-z0-9_.-]+)\/pull\/(\d{1,10})$/
const count = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0
export function reviewsAskedOf(s: { reviewsAsked?: unknown }): Move[] {
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '')
  return (Array.isArray(s.reviewsAsked) ? (s.reviewsAsked as unknown[]) : []).flatMap(raw => {
    const x = (raw ?? {}) as Record<string, unknown>
    const url = text((x.pr as { url?: unknown } | undefined)?.url, 400)
    const [, repo, number] = PULL.exec(url) ?? []
    const who = text(x.who, 60)
    const title = text(x.title, 200)
    if (typeof x.key !== 'string' || !KEY.test(x.key) || !repo || !who || !title || typeof x.askedAt !== 'number') return []
    return [{ key: x.key, seq: NO_MESSAGE, askedOn: 'github', kind: 'review', ask: true, who, from: who, title, line: title, ago: text(x.ago, 20), askedAt: x.askedAt, pr: { url, repo, number: Number(number), state: 'open' }, ...(count(x.pushed) ? { pushed: x.pushed } : {}), ...(count(x.reviewed) ? { reviewed: x.reviewed } : {}), ...(x.fresh === true ? { fresh: true } : {}), ...(x.onTodo === true ? { onTodo: true } : {}) }]
  })
}

export const pullName = (x: Move) => `${x.pr!.repo} PR ${x.pr!.number}`

// The new ones, for the line above the prompt. The ones that were there when
// this computer first looked are only listed, and one a todo is about is no
// news.
type Asked = { reviewsAsked?: unknown }
const newOf = (s: Asked) => reviewsAskedOf(s).filter(x => x.fresh && !x.onTodo)
export const newAsks = (s: Asked) => newOf(s).map(x => ({ who: x.who, quote: `Review ${pullName(x)} · ${x.title}` }))

// Without those the person's Claude was started on since, as the pane keeps
// them (house.tsx's workStarted): the line has nothing more to ask.
export const notStartedOf = (s: Asked, work: unknown) => reviewsAskedOf(s).filter(x => !(Array.isArray(work) && work.some((w: { key?: unknown } | null) => typeof w?.key === 'string' && w.key.endsWith(x.key))))

// A toast for each asked while this session is open; several at once are one.
// `seen` keeps the ones already said, and its first read only sets them.
export function reviewToasts(s: Asked, seen: { reviews?: Set<string> }): string[] {
  const now = newOf(s)
  const news = seen.reviews ? now.filter(x => !seen.reviews!.has(x.key)) : []
  seen.reviews = new Set([...(seen.reviews ?? []), ...now.map(x => x.key)])
  const [one, ...more] = news
  if (!one) return []
  return [more.length ? `${news.length} new reviews asked of you on GitHub` : `${one.who} asked for your review of ${pullName(one)}: "${one.title}"`]
}
