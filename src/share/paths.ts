/**
 * A folder as a session's text may write it. On Windows one folder has many
 * spellings, since Claude Code runs its commands in Git Bash there:
 * C:\Users\me, C:/Users/me, /c/Users/me (or /mnt/c, in WSL), in any case, and
 * with its backslashes doubled inside JSON.
 *
 * Told from the folder itself, not the platform, so tests on any system see it.
 */
import path from 'node:path';

const DRIVE = /^[A-Za-z]:[\\/]/;
const SEP = String.raw`(?:\\{1,2}|/)`;
const plain = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The path rules a folder goes by. */
export const rulesOf = (dir: string): typeof path.posix => (DRIVE.test(dir) ? path.win32 : path);

/** A path Git Bash wrote (/c/x) as Windows has it, when `dir` is a folder there; any other as it is. */
export const asIn = (dir: string, p: string): string => (rulesOf(dir) === path.win32 ? p.replace(/^\/(?:mnt\/)?([A-Za-z])(?=\/|$)/, '$1:') : p);

/** Matches the folder in a text, however written; what follows it is left. */
function matcher(dir: string): RegExp | null {
  const rules = rulesOf(dir);
  const { root } = rules.parse(dir);
  const parts = dir.slice(root.length).split(rules === path.win32 ? /[\\/]+/ : /\/+/).filter(Boolean).map(plain);
  if (!parts.length) return null;
  if (!DRIVE.test(dir)) return new RegExp(`/${parts.join('/')}`, 'g');
  const d = dir[0]!;
  return new RegExp(`(?:${d}:|/mnt/${d}|/${d})${SEP}${parts.join(SEP)}(?!\\w)`, 'gi');
}

/** The folder's full path, as its system has it: one Git Bash wrote is translated like any other path. */
export const fullPath = (dir: string): string => rulesOf(dir).resolve(asIn(dir, dir));

/** As it is given, and in full. */
const matchers = (dir: string): RegExp[] => [...new Set([dir, fullPath(dir)])].flatMap((d) => matcher(d) ?? []);

/** The repo's files from its top, and the home folder as ~. */
export function shortener(repoDir: string | null, home: string | null): (text: string) => string {
  const repo = repoDir ? matchers(repoDir).flatMap((m): [RegExp, string][] => [[new RegExp(`${m.source}${SEP}`, m.flags), ''], [m, '.']]) : [];
  const own = home ? matchers(home).map((m): [RegExp, string] => [m, '~']) : [];
  return (text) => [...repo, ...own].reduce((t, [from, to]) => t.replace(from, to), text);
}

/** Whether a text names the folder. */
export const names = (dir: string): ((text: string) => boolean) => {
  const all = matchers(dir);
  return (text) => all.some((m) => text.search(m) >= 0);
};
