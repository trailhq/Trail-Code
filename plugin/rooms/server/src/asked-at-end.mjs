// The question a Claude Code session's turn ended on. The plugin's inbox
// (plugin/hooks/asks.ts) and the look at sessions that were open or closed
// before Trail was set up (open-sessions.mjs) read it the same way.

const cut = (text, max) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text)
const plain = (text) => text.replace(/\*\*|__|`/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/^#+\s*/gm, '')
const line = (text) => plain(text).replace(/\s+/g, ' ').trim()
const LIST = /^\s*(?:[-*•]|\d+[.)])\s/

/**
 * The question a turn ended on, or null. Only its last words count: a question
 * further up was the agent's own, or has been answered since. A list of choices
 * under the question belongs to it.
 */
export function askedAtEnd(answer) {
  const parts = answer.replace(/^```[\s\S]*?^```/gm, '').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)
  let last = parts.pop()
  let options
  if (last && last.split('\n').every((l) => LIST.test(l)) && parts.length) {
    options = last.split('\n').map((l) => cut(line(l.replace(LIST, '')), 200))
    last = parts.pop()
  }
  if (!last) return null
  const said = line(last)
  const sentences = said.match(/.+?(?:[.!?]+(?=["')\]]*(?:\s|$))["')\]]*|$)/g)?.map((x) => x.trim()).filter(Boolean) ?? []
  const at = sentences.findLastIndex((x) => /\?["')\]]*$/.test(x))
  // A sentence or so may follow ("I'd go with the first."); more than that and it was only passed on the way.
  if (at < 0 || sentences.slice(at + 1).join(' ').length > 160) return null
  const ask = sentences[at]
  if (/^(?:is there )?anything else\b/i.test(ask)) return null
  const before = [sentences.slice(0, at).join(' ') || (parts.length ? line(parts.at(-1)) : ''), sentences.slice(at + 1).join(' ')].filter(Boolean).join(' … ')
  return { ask: cut(ask, 300), ...(before && { detail: cut(before, 400) }), ...(options && { options: options.slice(0, 6) }) }
}
