// Teammates' questions, answered without a turn in the person's session: the
// module asks Claude once, on the session's own conversation, with no tool
// and nothing shown there ($.model.fork), and what comes back is only words.
// This file reads those words; statusline.ts asks for them and passes each
// reply through the checks a woken turn's answers pass before one is sent.

// What the hook script took for this session (check-inbox/background.mjs):
// the questions, whether a reply to each may go without the person, and what
// to ask Claude.
export type Asks = { asks: { seq: number; sends: boolean }[]; prompt?: string }
export type Reply = { seq: number; pass: boolean; text: string }

const MAX_REPLY = 8000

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
  for (const r of list as { number?: unknown; do?: unknown; text?: unknown }[]) {
    if (!r || typeof r.number !== 'number' || out.has(r.number) || !asks.some(a => a.seq === r.number)) continue
    if ((r.do !== 'answer' && r.do !== 'pass') || typeof r.text !== 'string' || !r.text.trim() || r.text.length > MAX_REPLY) continue
    out.set(r.number, { seq: r.number, pass: r.do === 'pass', text: r.text.trim() })
  }
  return [...out.values()]
}
