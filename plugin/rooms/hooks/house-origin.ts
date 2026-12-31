// Where a row of Home is from, and the box for the person's own words, the same
// for a teammate's ask, a session of the person's that is stopped until they
// answer, and a question one ended on. A row's line is drawn by house-kit.tsx
// (originLine), and a decision's own page by house-decision-page.tsx.

import type { Action } from './house-model'

// `words` are all a row says of it, with how long it has waited last. The link is
// for where it is opened.
// `meta`: the session it is from and that session's folder, drawn apart from
// the words as what they are; `go` jumps to the session, where links open.
export type Meta = { session: string; folder: string | null; go: Action | null }
export type Origin = { meta?: Meta; words: string; open: Action | null; wait: string }

// The person's own words, as an answer: a box that is there as long as its page
// is open. `edit` puts a draft of their Claude's in it to change (`typing`: it
// has the keyboard); `sends` is what its button says.
export type Own = { placeholder: string; sends: string; edit: Action | null; typing: boolean; send: (typed?: string) => void }

export const joined = (parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(' · ')

// A pull request's title as a person would say it: no "feat(rooms):" first.
export function plainTitle(title: string): string {
  const said = title.trim().replace(/^[a-z]+(?:\([^)]*\))?!?:\s+(?=\S)/, '')
  return said ? said[0]!.toUpperCase() + said.slice(1) : title.trim()
}
