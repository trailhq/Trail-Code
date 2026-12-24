/**
 * Which Claude Code session a share belongs to, and whether the turn that
 * session is in is a visitor's, in links.json:
 *
 *   links  [{ session, room, pid, seenAt }]. A resumed session keeps its id.
 *          seenAt is when its plugin last asked, so whether that session is
 *          open is a question of time.
 *   turns  by session, the visitor's turn it is in.
 *   ended  what a session is told once about a share of its that is over.
 *
 * A turn is a visitor's by the line its prompt carries (visitor-turn.ts).
 * Trail starts none, but holds one that comes all the same.
 */
import path from 'node:path';
import { readJsonSafe, writePrivate } from '../util/private-fs.js';
import { locked } from './records.js';
import { driveOf, talkRules } from './visitor-turn.js';

/** A session asks every few seconds while it runs; past this it is closed. */
const OPEN_MS = 60_000;
/** How often its last-seen time is written while nothing changes. */
const TOUCH_MS = 15_000;
/** A cleared session's process asks again within seconds. Much later, its number is another's. */
const REPLACED_MS = 10 * 60_000;
/** How long a closed session can still hear that a share of its is over. */
const ENDED_MS = 7 * 24 * 60 * 60_000;

interface Link {
  session: string;
  room: string;
  pid: number | null;
  seenAt: number;
}
/** A visitor's turn. No tool runs in it (plugin/hooks/register.ts). */
export interface Turn {
  from: string;
  /** What the agent is told in it. */
  rules: string;
}
interface KeptTurn extends Turn {
  at: number;
  /** Trail before 0.33 also kept turns still to start. */
  running: boolean;
}
interface Ended {
  session: string;
  room: string;
  topic: string;
  why: 'expired' | 'closed';
  at: number;
  told?: boolean;
}
interface Links {
  links: Link[];
  turns: Record<string, KeptTurn[]>;
  ended: Ended[];
}

const file = (home: string) => path.join(home, 'links.json');
const read = (home: string): Links => ({ links: [], turns: {}, ended: [], ...readJsonSafe<Partial<Links>>(file(home)) });
/** `fn` changes what it is given; nothing is written when it returns false. */
const change = (home: string, fn: (all: Links) => boolean | void): void =>
  locked(file(home), () => {
    const all = read(home);
    if (fn(all) !== false) writePrivate(file(home), JSON.stringify(all, null, 2));
  });

export const linkSession = (home: string, { session, room, pid }: { session: string; room: string; pid: number | null }, now = Date.now()): void =>
  change(home, (all) => {
    all.links = [...all.links.filter((l) => l.room !== room), { session, room, pid, seenAt: now }];
  });

/** The shares this session answers for. */
export const roomsOf = (home: string, session: string): string[] => read(home).links.filter((l) => l.session === session).map((l) => l.room);

/** The sessions with a share that run in this process. */
export const sessionsAt = (home: string, pid: number): string[] => [...new Set(read(home).links.filter((l) => l.pid === pid).map((l) => l.session))];

/** This session is here, in this process. */
export function touchSession(home: string, session: string, pid: number | null, now = Date.now()): void {
  const stale = (l: Link) => l.session === session && (l.pid !== pid || now - l.seenAt >= TOUCH_MS);
  if (!read(home).links.some(stale)) return;
  change(home, (all) => {
    for (const l of all.links) if (l.session === session) Object.assign(l, { pid, seenAt: now });
  });
}

/** Whether the session that shared this room is open on this computer. */
export const sessionOpen = (home: string, room: string, now = Date.now()): boolean => read(home).links.some((l) => l.room === room && now - l.seenAt < OPEN_MS);

/**
 * The shares of a session this one took the place of: /clear starts a new one
 * in the same process. It lacks what that one knew, so it doesn't answer for it.
 */
export const replacedBy = (home: string, session: string, pid: number | null, now = Date.now()): string[] =>
  pid === null ? [] : read(home).links.filter((l) => l.pid === pid && l.session !== session && now - l.seenAt < REPLACED_MS).map((l) => l.room);

/**
 * A prompt is here: the visitor's turn it starts, with its rules, or null when
 * it is the person's own. Either way, the turn before it is over.
 */
export function startTurn(home: string, session: string, prompt: string, now = Date.now()): Turn | null {
  const visitor = driveOf(prompt);
  if (!visitor && !turnOf(home, session)) return null;
  const turn = visitor && { from: visitor.by, rules: talkRules({ from: visitor.by, host: 'the person here', topic: 'this session' }) };
  change(home, (all) => {
    // Turns of sessions long gone are forgotten here.
    all.turns = Object.fromEntries(Object.entries(all.turns).filter(([id, list]) => id !== session && list.some((t) => now - t.at < ENDED_MS)));
    if (turn) all.turns[session] = [{ ...turn, at: now, running: true }];
  });
  return turn;
}

export function endTurn(home: string, session: string): void {
  if (!turnOf(home, session)) return;
  change(home, (all) => {
    delete all.turns[session];
  });
}

/** The visitor's turn this session is in, or null when it is in none. It has no time limit: it is the visitor's until it ends or the next prompt comes. */
export function turnOf(home: string, session: string): Turn | null {
  const t = read(home).turns[session]?.find((x) => x.running);
  return t ? { from: t.from, rules: t.rules } : null;
}

/** A share is over: its session isn't tied to it any more, and will be told why, unless the person closed it there. */
export const unlink = (home: string, room: string, over: { topic: string; why: Ended['why'] } | null, now = Date.now()): void =>
  change(home, (all) => {
    const mine = over ? all.links.filter((l) => l.room === room).map((l) => ({ session: l.session, room, ...over, at: now })) : [];
    all.links = all.links.filter((l) => l.room !== room);
    all.ended = [...all.ended.filter((e) => now - e.at < ENDED_MS), ...mine];
  });

/** What this session shared that is over now, told once. */
export function takeEnded(home: string, session: string): { topic: string; why: Ended['why'] }[] {
  const untold = (e: Ended) => e.session === session && !e.told;
  if (!read(home).ended.some(untold)) return [];
  let mine: Ended[] = [];
  change(home, (all) => {
    mine = all.ended.filter(untold);
    for (const e of mine) e.told = true;
  });
  return mine.map(({ topic, why }) => ({ topic, why }));
}
