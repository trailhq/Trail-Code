/** Whether the person means a visitor by what they typed: their words name them. Pure. */

/** Names that are everyday words too: one counts only with its capital, or half a session would seem to name its visitor. */
const EVERYDAY = new Set('will mark may art bill grace hope joy rose grant chase dean frank guy max pat rob sue drew ray dev test guest user host admin me'.split(' '));

/** Tells whether some words name this visitor: their name or its first word, as a word of its own and in any case. */
export function namer(name: string): (words: string) => boolean {
  const looks = [...new Set([name.trim(), name.trim().split(/\s+/)[0]!])].filter(Boolean).map((w) => {
    const everyday = w.length < 2 || EVERYDAY.has(w.toLowerCase());
    const as = (everyday ? w[0]!.toUpperCase() + w.slice(1).toLowerCase() : w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?<![\\p{L}\\p{N}_])${as}(?![\\p{L}\\p{N}_])`, everyday ? 'u' : 'iu');
  });
  return (words) => looks.some((re) => re.test(words));
}
