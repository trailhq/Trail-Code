/** Names and topics as they may be shown: a visitor's reach the agent, so only plain text gets through. */

/** The relay's own rule for a name: ASCII only, so no lookalike from another script. */
const PLAIN_NAME = /^[A-Za-z0-9 .'_-]{1,32}$/;

export const isPlainName = (name: unknown): name is string => typeof name === 'string' && PLAIN_NAME.test(name) && name.trim() !== '';

/** A label on one line, plain characters only, at most 60. */
export function cleanLabel(text: unknown): string {
  return String(text ?? '')
    .replace(/[^\w ./'@:#();,!?-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
}
