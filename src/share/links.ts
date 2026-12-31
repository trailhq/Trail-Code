/**
 * What links.json holds, and the two things every hook and trail command asks
 * of it (visitor-here.ts). Apart from turns.ts, which changes it, so that
 * asking loads nothing else.
 */
import path from 'node:path';
import { readJsonSafe } from '../util/private-fs.js';
import type { Mode } from './changes.js';

export interface Link {
  session: string;
  room: string;
  pid: number | null;
  seenAt: number;
}
/** A visitor's turn. No tool runs in it but as its mode says (plugin/hooks/register.ts). */
export interface Turn {
  /** The share and the message; null for a visitor's line nobody claimed. */
  room: string | null;
  seq: number | null;
  from: string;
  /** What the agent is told in it. */
  rules: string;
  /** `suggest`: it can say what it would change. `full`, `approved`: the session's tools run in it, each only while whoever asked is let in. Absent: words only. */
  mode?: 'suggest' | Mode;
  /** Not started: the hour has had its turns. What would have started it was stopped. */
  limit?: true;
  /** Not started: what it was taken up for doesn't hold any more. */
  over?: true;
}
/** Something a visitor's turn left running. */
interface Work {
  session: string;
  room: string;
  seq: number;
  at: number;
}
interface KeptTurn extends Turn {
  prompt: string;
  at: number;
  /** Not yet, for one whose message was only claimed. */
  running: boolean;
}
export interface Ended {
  session: string;
  room: string;
  topic: string;
  why: 'expired' | 'closed';
  /** Until when it can still be read, and the page where its owner opens it. */
  until?: number;
  page?: string;
  at: number;
  told?: boolean;
}
export interface Links {
  links: Link[];
  turns: Record<string, KeptTurn[]>;
  ended: Ended[];
  works?: Record<string, Work>;
  heard?: string[];
}

export const file = (home: string) => path.join(home, 'links.json');
export const read = (home: string): Links => ({ links: [], turns: {}, ended: [], ...readJsonSafe<Partial<Links>>(file(home)) });

/** The sessions with a share that run in this process. */
export const sessionsAt = (home: string, pid: number): string[] => [...new Set(read(home).links.filter((l) => l.pid === pid).map((l) => l.session))];

export const running = (all: Links, session: string) => all.turns[session]?.find((t) => t.running);

/** An earlier Trail kept another `mode` on its turns, which gives nothing. */
const MODES: readonly string[] = ['suggest', 'full', 'approved'] satisfies Turn['mode'][];

/** The visitor's turn this session is in, or null when it is in none. It has no time limit: it is the visitor's until it ends or the next prompt comes. */
export function turnOf(home: string, session: string): Turn | null {
  const t = running(read(home), session);
  return t ? { room: t.room ?? null, seq: t.seq ?? null, from: t.from, rules: t.rules, ...(t.mode && MODES.includes(t.mode) && { mode: t.mode }) } : null;
}
