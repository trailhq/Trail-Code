/**
 * What is taken out of a session before anyone else sees it: keys, passwords,
 * and the codes that let someone into a share or a room. Two passes, and
 * whatever either finds goes: the shapes below, then trail's own redaction
 * (src/trace/redact.ts).
 *
 * The text is whole transcripts, so no pattern may start again at every
 * character of a long run (test/share-snapshot.test.ts holds them to a
 * megabyte).
 */
import { REDACTED, redactText } from '../trace/redact.js';

const UNSEEN = /[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Default_Ignorable_Code_Point}]/gu;
/**
 * `text` with only what shows on a screen: line ends as one kind, and nothing
 * that is invisible or turns the text around. What joins or colours an emoji
 * stays where it does that. The same as in plugin/hooks/visitor.ts, which can't
 * import this; a test holds them equal.
 */
export const plainWords = (text: string): string =>
  text.replace(/\r\n?|[\u2028\u2029]/g, '\n').replace(UNSEEN, (c, at: number, all: string) => {
    if (c === '\n' || c === '\t') return c;
    const before = all.slice(Math.max(0, at - 4), at);
    if (c === '\ufe0f' || c === '\ufe0e') return /\p{Emoji}$/u.test(before) ? c : '';
    return c === '\u200d' && /\p{Extended_Pictographic}[\ufe0f\u{1f3fb}-\u{1f3ff}]?$/u.test(before) && /^\p{Extended_Pictographic}/u.test(all.slice(at + 1, at + 3)) ? c : '';
  });

/** What stands on the page where something was. */
export const REMOVED = '[removed]';

/** Shapes that are a secret wherever they stand. */
const SECRETS = [
  /\b(?:sk|pk|rk)[-_](?:live|test|ant|proj|or)?[-_A-Za-z0-9]{20,}/,
  /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{16,})/,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/,
  /\bAIza[A-Za-z0-9_-]{30,}/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/,
  /\b[a-z][a-z0-9+.-]{0,30}:\/\/[^\s/:@]+:[^\s/@]{3,}@/i,
  /\b[A-Z][A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS?)\s*[=:]\s*["']?(?<v>[^\s"'<$]{8,})/,
  /\b(?:password|passwd|api[ _-]?key|secret|token)\s*(?:is|=|:)\s*["'`]?(?<v>(?=[^\s"'`]*\d)[^\s"'`]{8,})/i,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/,
  /\b(?:npm_|hf_)[A-Za-z0-9]{20,}/,
  /\bBearer\s+(?<v>[A-Za-z0-9._~+/-]{16,}=*)/,
];
/** A value set under a key-like name. Code that only names one (`token = getToken()`) is kept: see isCode. */
const KEY_NAMED = /(?:api[_-]?key|secret|token|password|passwd|auth|credentials?|access[_-]?key)[\w.-]{0,64}["']?\s*[:=]\s*(?<q>["']?)(?<v>[^\s"',}]{8,})/i;
const isCode = (m: RegExpMatchArray) => !m.groups?.q && (/\(/.test(m.groups!.v!) || /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+$/.test(m.groups!.v!));
/** Codes and invites that let someone in: a share's, or a Coffeehouse room's. */
const INVITES = [/\bup\d+\.[A-Za-z0-9_-]{16,}/, /\b[0-9A-HJKMNP-TV-Z]{4}(?:-[0-9A-HJKMNP-TV-Z]{4}){3}\b/i];

const everywhere = (re: RegExp) => ({ re, all: new RegExp(re.source, `${re.flags}gd`) });
const BLANK = [...SECRETS, KEY_NAMED, ...INVITES].map(everywhere);

/**
 * `text` with every secret and invite made "[removed]". A pattern with a
 * group named v removes only that group, so a setting keeps its name.
 * Matches that overlap are one, so a key two patterns see counts once.
 */
export function blank(text: unknown): { text: string; secrets: number; invites: number } {
  let t = String(text ?? '');
  const spans: { from: number; to: number; invite: boolean }[] = [];
  for (const { re, all } of BLANK) {
    for (const m of t.matchAll(all)) {
      if (re === KEY_NAMED && isCode(m)) continue;
      const [from, to] = m.indices!.groups?.v ?? m.indices![0]!;
      spans.push({ from, to, invite: INVITES.includes(re) });
    }
  }
  spans.sort((a, b) => a.from - b.from);
  const merged: typeof spans = [];
  for (const s of spans) {
    const last = merged.at(-1);
    if (last && s.from < last.to) {
      last.to = Math.max(last.to, s.to);
      last.invite &&= s.invite;
    } else merged.push({ ...s });
  }
  let out = '';
  let at = 0;
  for (const s of merged) {
    // In trail's own marker, so its pass below knows what is already gone.
    out += t.slice(at, s.from) + REDACTED;
    at = s.to;
  }
  t = out + t.slice(at);
  const more = redactText(t);
  const invites = merged.filter((s) => s.invite).length;
  return { text: more.text.split(REDACTED).join(REMOVED), invites, secrets: merged.length - invites + more.found.length };
}

/** Whether a text looks like it holds a key. */
export const looksSecret = (text: unknown): boolean => blank(text).secrets > 0;

/**
 * What a published file has that keeps it from being shown whole, or null. A
 * value that only sits under a key-like name, as in any form or script,
 * doesn't count: the file is shown as it is or not at all.
 */
export function heldFor(text: string): 'a key' | 'an invite' | null {
  const has = (list: RegExp[]) => BLANK.some(({ re }) => list.includes(re) && re.test(text));
  return has(SECRETS) ? 'a key' : has(INVITES) ? 'an invite' : null;
}

const EMAIL = /[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
/** Text without the email addresses `shown` doesn't itself hold. */
export const removeEmails = (text: unknown, shown: string): string => String(text).replace(EMAIL, (m) => (shown.includes(m) ? m : REMOVED));
