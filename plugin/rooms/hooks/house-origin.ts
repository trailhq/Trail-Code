// What an opened row of Inbox shows, the same for a teammate's ask, a session
// of the person's that is stopped until they answer, and a question one ended
// on: one title, one line saying where it is from, and one row of buttons.
// How it looks is house-kit.tsx's (originLine, openBody).

import type { Action } from './house-model'

// Where a row came from. `words` are all a closed row says of it. Opened, the
// link follows them, and how long it has waited comes last.
// `away`: said on a line of its own where there is no session to press.
export type Origin = { words: string; open: Action | null; wait: string; away: string | null }

// The person's own words, as an answer. The box shows once Type is pressed
// (`typing`); `draft` is what it starts with.
export type Own = { placeholder: string; type: Action; typing: boolean; send: (typed?: string) => void }

export const joined = (parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(' · ')

// One title in place of a title and a line of explanation under it.
export function titleOf(ask: string, detail?: string | null): string {
  const [a, b] = [ask.trim(), (detail ?? '').trim()]
  if (!b || a === b) return a
  return /[.?!:…]["”’)]*$/.test(a) ? `${a} ${b}` : `${a}. ${b}`
}

// A pull request's title as a person would say it: no "feat(rooms):" first.
export function plainTitle(title: string): string {
  const said = title.trim().replace(/^[a-z]+(?:\([^)]*\))?!?:\s+(?=\S)/, '')
  return said ? said[0]!.toUpperCase() + said.slice(1) : title.trim()
}
