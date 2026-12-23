/**
 * Which Claude Code session a share belongs to, and whether the turn that
 * session is in is a visitor's, in links.json:
 *
 *   links  [{ session, room, pid, seenAt }]. A resumed session keeps its id.
 *          seenAt is when its plugin last asked, so whether that session is
 *          open is a question of time.
 *   turns  by session, the visitor's turn it is in or about to be in.
 *   ended  what a session is told once about a share of its that is over.
 *
 * A turn is a visitor's by the line its prompt carries (visitor-turn.ts),
 * whatever is noted here: one that isn't expected may only talk.
 */
import path from 'node:path';
import { readJsonSafe, writePrivate } from '../util/private-fs.js';
import { locked, shareOf, type Way } from './records.js';
import { driveOf, talkRules, unwrapPluginPrompt } from './visitor-turn.js';

/** A session asks every few seconds while it runs; past this it is closed. */
const OPEN_MS = 60_000;
/** How often its last-seen time is written while nothing changes. */
const TOUCH_MS = 15_000;
/** A cleared session's process asks again within seconds. Much later, its number is another's. */
const REPLACED_MS = 10 * 60_000;
/** How long a turn may take to start once its message was claimed. A running one has no limit: it is the visitor's until it ends or the next prompt comes. */
const TURN_MS = 10 * 60_000;
/** How long a closed session can still hear that a share of its is over. */
const ENDED_MS = 7 * 24 * 60 * 60_000;

interface Link {
  session: string;
  room: string;
  pid: number | null;
  seenAt: number;
}
export interface Turn {
  /** The share and the message; null for a visitor's line nobody claimed. */
  room: string | null;
  seq: number | null;
  from: string;
  way: Way;
  /** Whether they could be let in while it runs: they see on the page what it does. */
  canDrive: boolean;
  /** Nobody has decided on them yet: the first tool their turn needs asks the person. */
  undecided: boolean;
  /** Written by the person who shared, at a browser: not their typed word here, so it only gets an answer. */
  owner?: true;
  /** What the agent is told in it. */
  rules: string;
  /** The session's permission mode as the turn began, as Claude Code said it. */
  mode: string | null;
}
interface KeptTurn extends Turn {
  prompt: string;
  at: number;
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
  /** The one running and the one waiting to start, newest last. */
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

/** The sessions that answer for this share. */
export const sessionsOf = (home: string, room: string): string[] => read(home).links.filter((l) => l.room === room).map((l) => l.session);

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

/** A turn is about to start in this session, from this prompt. */
export const noteTurn = (home: string, session: string, turn: Omit<Turn, 'mode' | 'undecided'> & { prompt: string }, now = Date.now()): void =>
  change(home, (all) => {
    // Turns of sessions long gone are forgotten here.
    all.turns = Object.fromEntries(Object.entries(all.turns).filter(([, list]) => list.some((t) => now - t.at < ENDED_MS)));
    const rest = (all.turns[session] ?? []).filter((t) => t.running || now - t.at < TURN_MS);
    all.turns[session] = [...rest, { ...turn, undecided: false, mode: null, at: now, running: false }];
  });
export const forgetTurn = (home: string, session: string, room: string, seq: number): void =>
  change(home, (all) => {
    all.turns[session] = (all.turns[session] ?? []).filter((t) => t.running || t.room !== room || t.seq !== seq);
  });

/**
 * A prompt is here: the visitor's turn it starts, with its rules, or null when
 * it is the person's own. Either way, the turn before it is over.
 */
export function startTurn(home: string, session: string, prompt: string, mode: string | null, now = Date.now()): Turn | null {
  const words = unwrapPluginPrompt(prompt);
  const visitor = driveOf(prompt);
  if (!visitor && !(read(home).turns[session] ?? []).some((t) => t.running)) return null;
  let started: Turn | null = null;
  change(home, (all) => {
    const waiting = (all.turns[session] ?? []).filter((t) => !t.running);
    const noted = visitor && waiting.find((t) => t.prompt === words && now - t.at < TURN_MS);
    all.turns[session] = waiting.filter((t) => t !== noted);
    if (!visitor) return;
    const turn: KeptTurn = noted
      ? { ...noted, mode, at: now, running: true }
      : { room: null, seq: null, from: visitor.by, way: 'talk', canDrive: false, undecided: false, rules: talkRules({ from: visitor.by, host: 'the person here', topic: 'this session' }), prompt: '', mode, at: now, running: true };
    all.turns[session]!.push(turn);
    started = asOfNow(home, turn);
  });
  return started;
}
/** What the visitor may do is what the person says of them now, whatever it was when the turn began. */
function asOfNow(home: string, { room, seq, from, canDrive, owner, rules, mode }: KeptTurn): Turn {
  const share = room ? shareOf(home, room) : null;
  const out = share?.removed?.includes(from);
  const said = out ? 'talk' : Object.hasOwn(share?.visitors ?? {}, from) ? share!.visitors![from] : undefined;
  return { room, seq, from, way: canDrive && said === 'drive' ? 'drive' : 'talk', canDrive, undecided: Boolean(share) && canDrive && said === undefined, ...(owner && { owner }), rules, mode };
}

export function endTurn(home: string, session: string): void {
  if (!(read(home).turns[session] ?? []).some((t) => t.running)) return;
  change(home, (all) => {
    all.turns[session] = all.turns[session]!.filter((t) => !t.running);
  });
}

/**
 * The visitor's turn this session is in, or null when it is in none. What the
 * visitor may do is what they may do now: more than when the turn began, when
 * the person let them in since, and less when they were kept to talking, or
 * the share is over.
 */
export function turnOf(home: string, session: string): Turn | null {
  const t = read(home).turns[session]?.find((x) => x.running);
  return t ? asOfNow(home, t) : null;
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
