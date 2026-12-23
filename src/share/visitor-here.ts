/**
 * Whether this process runs in a visitor's turn of a shared session: a hook
 * Claude Code fired in it, a trail command its agent ran, or the map's MCP
 * server answering it. Trail reads what the person types as their consent and
 * gives their agent their private learnings; in a visitor's turn it does
 * neither. In a session that shares nothing this is one look for a file.
 */
import { sessionsAt, turnOf } from './turns.js';
import { shareHome } from './records.js';
import { driveOf } from './visitor-turn.js';

/** Set by a hook in a visitor's turn, for itself and every trail command it starts. */
const VISITOR_ENV = 'TRAIL_VISITOR_TURN';

export function visitorHere(env: NodeJS.ProcessEnv = process.env, parent: number = process.ppid): boolean {
  if (env[VISITOR_ENV] === '1') return true;
  try {
    const home = shareHome(env);
    const session = env.CLAUDE_CODE_SESSION_ID?.trim();
    if (session && turnOf(home, session)) return true;
    // An MCP server isn't told its session; it is a child of the session's process.
    return sessionsAt(home, parent).some((s) => turnOf(home, s) !== null);
  } catch {
    return false;
  }
}

/** The same for a hook's payload. Marks this process, so what it runs knows too. */
export function visitorEvent(input: { prompt?: unknown; session_id?: unknown }, env: NodeJS.ProcessEnv = process.env): boolean {
  // Claude Code fires a hook, never another turn's trail: the payload alone says whose this is.
  delete env[VISITOR_ENV];
  const theirs = driveOf(input.prompt) !== null || visitorHere(typeof input.session_id === 'string' ? { ...env, CLAUDE_CODE_SESSION_ID: input.session_id } : env);
  if (theirs) env[VISITOR_ENV] = '1';
  return theirs;
}
