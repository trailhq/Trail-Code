// Teammates' questions, answered without a turn in the person's session: the
// module asks Claude once, on the session's own conversation, with no tool
// and nothing shown there ($.model.fork), and what comes back is only words.
// This file reads those words; statusline.ts asks for them and passes each
// reply through the checks a woken turn's answers pass before one is sent.

// What the hook script took for this session (check-inbox/background.mjs):
// the questions, whether a reply to each may go without the person, and what
// to ask Claude.
export type Asks = { asks: { seq: number; sends: boolean }[]; prompt?: string }
// `offer`: what the person is shown to settle it themselves: what it is about,
// and the answers that fit it, each sent as it is on their press.
export type Offer = { about?: string; choices?: string[] }
export type Reply = { seq: number; pass: boolean; text: string; offer?: Offer }

const MAX_REPLY = 8000
const MAX_ABOUT = 300
const MAX_CHOICE = 60
const MAX_CHOICES = 4

// One line, as it is shown on a button or under a title.
const line = (x: unknown): string => (typeof x === 'string' ? x.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2060-\u2069]+/g, ' ').replace(/\s+/g, ' ').trim() : '')
// One answer alone is no choice, and one too long for a button isn't a short
// answer: either way none is offered.
function offerIn(r: { about?: unknown; choices?: unknown }): Offer | undefined {
  const about = line(r.about)
  const given = Array.isArray(r.choices) ? [...new Set(r.choices.map(line).filter(Boolean))] : []
  const choices = given.length >= 2 && given.length <= MAX_CHOICES && given.every(c => c.length <= MAX_CHOICE) ? given : []
  const offer = { ...(about && about.length <= MAX_ABOUT ? { about } : {}), ...(choices.length ? { choices } : {}) }
  return Object.keys(offer).length ? offer : undefined
}

// The replies in what Claude said, for the questions asked and no other, one
// each. Anything that isn't in the shape asked for is left out: its question
// then waits for the person.
export function repliesIn(said: string, asks: Asks['asks']): Reply[] {
  const from = said.indexOf('{')
  const to = said.lastIndexOf('}')
  let list: unknown
  try {
    list = (JSON.parse(said.slice(from, to + 1)) as { replies?: unknown }).replies
  } catch {
    return []
  }
  if (from < 0 || !Array.isArray(list)) return []
  const out = new Map<number, Reply>()
  for (const r of list as { number?: unknown; do?: unknown; text?: unknown; about?: unknown; choices?: unknown }[]) {
    if (!r || typeof r.number !== 'number' || out.has(r.number) || !asks.some(a => a.seq === r.number)) continue
    if ((r.do !== 'answer' && r.do !== 'pass') || typeof r.text !== 'string' || !r.text.trim() || r.text.length > MAX_REPLY) continue
    const offer = offerIn(r)
    out.set(r.number, { seq: r.number, pass: r.do === 'pass', text: r.text.trim(), ...(offer ? { offer } : {}) })
  }
  return [...out.values()]
}
