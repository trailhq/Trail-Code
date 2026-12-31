/** Names and topics as they may be shown: a visitor's reach the agent, so only plain text gets through. */

import { execFileSync } from 'node:child_process';
import { userInfo } from 'node:os';
import { readCloud } from '../cloud/workspace.js';

/** The relay's own rule for a name: ASCII only, so no lookalike from another script. */
const PLAIN_NAME = /^[A-Za-z0-9 .'_-]{1,32}$/;

export const isPlainName = (name: unknown): name is string => typeof name === 'string' && PLAIN_NAME.test(name) && name.trim() !== '';

/** Whether a message is for others and not for `name`: sent to them alone, with no @their name or @their first name in it. One sent to nobody is for whoever shared the session. */
export function isAside(name: string, to: unknown, body: string): boolean {
  if (!Array.isArray(to) || !to.length || to.includes(name)) return false;
  const said = body.toLowerCase();
  return ![name, name.split(' ')[0]!].some((n) => {
    const at = `@${n.toLowerCase()}`;
    for (let i = said.indexOf(at); i !== -1; i = said.indexOf(at, i + 1)) if (!/[\w-]/.test(said[i + at.length] ?? '') && !/\w/.test(said[i - 1] ?? '')) return true;
    return false;
  });
}

/** Letters that don't come apart into a plain one and its accent. */
const PLAIN_FOR: Record<string, string> = { ß: 'ss', æ: 'ae', Æ: 'AE', œ: 'oe', Œ: 'OE', ø: 'o', Ø: 'O', ł: 'l', Ł: 'L', đ: 'd', Đ: 'D', ð: 'd', þ: 'th', ı: 'i', '’': "'" };

/** A person's name in the letters the relay takes, or null when it can't be written in them, or is an email address. */
export function plainName(given: unknown): string | null {
  if (typeof given !== 'string' || given.includes('@')) return null;
  const plain = [...given.normalize('NFKD').replace(/\p{M}/gu, '')].map((c) => PLAIN_FOR[c] ?? c).join('');
  // A name in another script, cut down to what is left of it, is nobody's.
  if (/[^\x00-\x7F]/.test(plain.replace(/[^\p{L}]/gu, ''))) return null;
  const words = plain.replace(/[^A-Za-z0-9 .'_-]+/g, ' ').trim().split(/\s+/);
  let name = '';
  for (const w of words) {
    if (name && name.length + 1 + w.length > 32) break;
    name = name ? `${name} ${w}` : w.slice(0, 32);
  }
  return /[A-Za-z]/.test(name) && isPlainName(name) ? name : null;
}

/** Who is sharing, found and never asked: their Trail account, else git's user.name in this folder, else the computer's account. */
export function hostName(cwd: string, env: NodeJS.ProcessEnv = process.env): string {
  const tries = [
    () => readCloud(env)?.user?.name,
    () => execFileSync('git', ['config', 'user.name'], { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5_000, windowsHide: true }),
    () => userInfo().username,
  ];
  for (const find of tries) {
    try {
      const name = plainName(find());
      if (name) return name;
    } catch {
      // Not there: the next one.
    }
  }
  return 'Owner';
}

/** A label on one line, plain characters only, at most 60. */
export function cleanLabel(text: unknown): string {
  return String(text ?? '')
    .replace(/[^\w ./'@:#();,!?-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
}
