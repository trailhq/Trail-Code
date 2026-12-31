// What an opened row of Home shows, the same for a teammate's ask, a session
// of the person's that is stopped until they answer, and a question one ended
// on: what to decide, a line or two on where it stands, one line saying where
// it is from, and one row of buttons. The first two are house-heads.ts's.
// How it looks is house-kit.tsx's (originLine, openBody).

import type { Action } from './house-model'

// Where a row came from. `words` are all a closed row says of it. Opened, the
// link follows them, and how long it has waited comes last.
// `away`: said on a line of its own where there is no session to press.
// `meta`: the session it is from and that session's folder, drawn apart from
// the words as what they are; `go` jumps to the session, where links open.
export type Meta = { session: string; folder: string | null; go: Action | null }
export type Origin = { meta?: Meta; words: string; open: Action | null; wait: string; away: string | null }

// The person's own words, as an answer: a box that is there as long as the row
// is open. `edit` puts a draft of their Claude's in it to change (`typing`: it
// has the keyboard); `sends` is what its button says.
export type Own = { placeholder: string; sends: string; edit: Action | null; typing: boolean; send: (typed?: string) => void }

export const joined = (parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(' · ')

// A pull request's title as a person would say it: no "feat(rooms):" first.
export function plainTitle(title: string): string {
  const said = title.trim().replace(/^[a-z]+(?:\([^)]*\))?!?:\s+(?=\S)/, '')
  return said ? said[0]!.toUpperCase() + said.slice(1) : title.trim()
}
