// What a row of Running says: the job as its title, and under it what the
// session does now and what it has done. The session writes both for Home once
// it has worked a while (../../hooks/brief.ts jobPrompt), as it does for a
// decision; until then they are its name and its own steps (Doing in
// ../../hooks/asks.ts). Of one that says nothing only its name is known.
// Nothing here asks a model.

import type { Running } from '../../hooks/asks'
import type { Head } from './house-heads'

const cut = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1).replace(/\s\S*$/, '')}…`)
const bare = (text: string) => text.trim().replace(/[.:;]+$/, '')
// Names the app gives a chat before it has a real one, and greetings.
const NAMELESS = /^(?:(?:new|untitled) (?:session|chat|conversation)|untitled|hi|hey|hello|test|ok|yes|continue|go(?: ahead)?)(?: \(fork\))?[.!]*$/i
export const named = (title: string | undefined): string | null => (title && title.trim().length > 2 && !NAMELESS.test(title.trim()) ? title.trim() : null)

const DONE_SAID = 2
export type Run = Pick<Running, 'title' | 'you' | 'now' | 'did' | 'of' | 'folder' | 'headline' | 'brief'>
// `review`: what it reviews, for one with no name of its own.
function steps(r: Partial<Run>): string {
  const did = r.did ?? []
  const done = did.length ? `Done${r.of ? ` ${did.length} of ${r.of}` : ''}: ${did.slice(-DONE_SAID).map(bare).join('; ')}.` : null
  return [r.now ? `Now: ${bare(r.now)}.` : null, done].filter(Boolean).join(' ')
}
export function runHead(r: Partial<Run>, review: string | null): Head {
  const title = r.headline ?? named(r.title) ?? review ?? (named(r.you) ? cut(r.you!.trim(), 90) : null) ?? `A session${r.folder ? ` in ${r.folder}` : ''}`
  return { title, brief: r.brief ?? (steps(r) || 'Working. It hasn’t said what it is on.') }
}
// Once it is open: what the row had no room for.
export function runMore(r: Partial<Run>, title: string): string[] {
  const earlier = (r.did ?? []).slice(0, -DONE_SAID)
  return [r.brief ? steps(r) : null, earlier.length ? `Before that: ${earlier.map(bare).join('; ')}.` : null, r.you && !title.startsWith(r.you.slice(0, 40)) ? `You asked: “${cut(r.you, 200)}”` : null].filter((l): l is string => Boolean(l))
}
