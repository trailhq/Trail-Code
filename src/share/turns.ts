/**
 * Which Claude Code session a share belongs to, and whether the turn that
 * session is in is a visitor's, in links.json:
 *
 *   links  [{ session, room, pid, seenAt }]. A resumed session keeps its id.
 *          seenAt is when its plugin last asked, so whether that session is
 *          open is a question of time.
 *   turns  by session, the visitor's turn it is in or about to be in.
 *   ended  what a session is told once about a share of its that is over.
 *   works  what a visitor's turn with tools left running (a command in the
 *          background, a subagent), by its id: still that visitor's.
 *   heard  the sessions whose last words were a visitor's, in a share with
 *          permissions: nothing runs there until the person types.
 *
 * A turn is a visitor's by the line its prompt carries (visitor-turn.ts),
 * whatever is noted here. They may only talk in it, but for one noted with a
 * `mode`, in a share with permissions (access.ts).
 */
import path from 'node:path';
import { readJsonSafe, writePrivate } from '../util/private-fs.js';
import { runEnded, runOf, runStarted, stopRun, type Mode } from './changes.js';
import { countTurn, overLimit } from './limit.js';
import { locked, shareOf } from './records.js';
import { driveOf, talkRules, unwrapPluginPrompt } from './visitor-turn.js';

/** A session asks every few seconds while it runs; past this it is closed. */
const OPEN_MS = 60_000;
/** How often its last-seen time is written while nothing changes. */
const TOUCH_MS = 15_000;
/** A cleared session's process asks again within seconds. Much later, its number is another's. */
const REPLACED_MS = 10 * 60_000;
/** How long a turn may take to start once its message was claimed. */
const TURN_MS = 10 * 60_000;
/** How long a closed session can still hear that a share of its is over. */
const ENDED_MS = 7 * 24 * 60 * 60_000;

interface Link {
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
  works?: Record<string, Work>;
  heard?: string[];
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

const running = (all: Links, session: string) => all.turns[session]?.find((t) => t.running);

/** A turn is about to start in this session, from this prompt. */
export const noteTurn = (home: string, session: string, turn: Turn & { prompt: string }, now = Date.now()): void =>
  change(home, (all) => {
    // Turns of sessions long gone are forgotten here.
    all.turns = Object.fromEntries(Object.entries(all.turns).filter(([, list]) => list.some((t) => now - t.at < ENDED_MS)));
    const rest = (all.turns[session] ?? []).filter((t) => t.running || now - t.at < TURN_MS);
    all.turns[session] = [...rest, { ...turn, at: now, running: false }];
  });
export const forgetTurn = (home: string, session: string, room: string, seq: number): void =>
  change(home, (all) => {
    all.turns[session] = (all.turns[session] ?? []).filter((t) => t.running || t.room !== room || t.seq !== seq);
  });

/**
 * A prompt is here: the visitor's turn it starts, with its rules, or null when
 * it is the person's own. Either way, the turn before it is over.
 */
export function startTurn(home: string, session: string, prompt: string, now = Date.now()): Turn | null {
  const words = unwrapPluginPrompt(prompt);
  const visitor = driveOf(prompt);
  if (!visitor && !turnOf(home, session)) return null;
  settle(home, session, now);
  change(home, (all) => {
    const waiting = (all.turns[session] ?? []).filter((t) => !t.running);
    const noted = visitor && waiting.find((t) => t.prompt === words && now - t.at < TURN_MS);
    all.turns[session] = waiting.filter((t) => t !== noted);
    if (!visitor) return;
    const plain: Turn & { prompt: string } = { room: null, seq: null, from: visitor.by, rules: talkRules({ from: visitor.by, host: 'the person here', topic: 'this session' }), prompt: '' };
    all.turns[session]!.push({ ...(noted || plain), at: now, running: true });
  });
  return begun(home, session);
}
/** The turn the session is in now, noted as begun where tools run in it. One that may have none left is words only. */
function begun(home: string, session: string): Turn | null {
  const turn = turnOf(home, session);
  if (!turn || !withTools(turn)) return turn;
  const share = shareOf(home, turn.room!);
  if (share) runStarted(share, turn.seq!);
  return turn;
}
/** An earlier Trail kept another `mode` on its turns, which gives nothing. */
const MODES: readonly string[] = ['suggest', 'full', 'approved'] satisfies Turn['mode'][];
const withTools = (t: Turn | null): boolean => t?.room != null && t.seq !== null && (t.mode === 'full' || t.mode === 'approved');

/** The visitor's turn a session is in is over: so says its message, in a share with permissions. */
function settle(home: string, session: string, now: number): void {
  const turn = turnOf(home, session);
  const share = turn?.room != null && turn.seq !== null ? shareOf(home, turn.room) : null;
  if (!share?.access) return;
  runEnded(share, { seq: turn!.seq!, from: turn!.from }, now);
  change(home, (all) => {
    all.heard = [...new Set([...(all.heard ?? []), session])];
  });
}

// ---- What a visitor's turn left running ----

/** Notes work by its id, for the message whose turn started it: the one the session is in, that of other work (`of`), or, that turn being over by now, the one said (`grant`). False when it is none that had tools. */
export function noteWork(home: string, session: string, id: string, of?: string, now = Date.now(), grant?: { room: string; seq: number }): boolean {
  const turn = turnOf(home, session);
  const share = grant && roomsOf(home, session).includes(grant.room) ? shareOf(home, grant.room) : null;
  const said = share && runOf(share, grant!.seq) ? { room: grant!.room, seq: grant!.seq } : null;
  const known = said ?? (of !== undefined ? workOf(home, session, of) : turn && withTools(turn) ? { room: turn.room!, seq: turn.seq! } : null);
  if (!known) return false;
  change(home, (all) => {
    const kept = Object.entries(all.works ?? {}).filter(([, w]) => now - w.at < ENDED_MS);
    all.works = { ...Object.fromEntries(kept), [id]: { session, ...known, at: now } };
  });
  return true;
}
export function workOf(home: string, session: string, id: string): { room: string; seq: number } | null {
  const works = read(home).works ?? {};
  const w = Object.hasOwn(works, id) ? works[id]! : null;
  return w?.session === session ? { room: w.room, seq: w.seq } : null;
}
/** Everything one message's turn left running here. */
export const worksOf = (home: string, session: string, room: string, seq: number): string[] =>
  Object.entries(read(home).works ?? {}).flatMap(([id, w]) => (w.session === session && w.room === room && w.seq === seq ? [id] : []));

/** A turn begins because such work ended or spoke up: it is that visitor's, as the turn that left it was. Words only once the share is over, or when it is about anything else too. It counts toward the hour as any other; past that the work is stopped and nothing starts. Null when none of it is such work. */
export function startWorkTurn(home: string, session: string, ids: string[], rules: (from: string) => string, now = Date.now()): Turn | null {
  const works = ids.map((id) => workOf(home, session, id));
  const work = works.find((w) => w !== null);
  if (!work) return null;
  const alone = works.every((w) => w?.room === work.room && w.seq === work.seq);
  const share = shareOf(home, work.room);
  const run = share && alone ? runOf(share, work.seq) : null;
  const from = run?.from ?? 'a visitor';
  settle(home, session, now);
  if (share && overLimit(share, now)) {
    stopRun(share, work.seq, now);
    change(home, (all) => {
      all.turns[session] = (all.turns[session] ?? []).filter((t) => !t.running);
    });
    return { room: work.room, seq: work.seq, from, rules: rules(from), limit: true };
  }
  if (share) countTurn(home, share.room, now);
  change(home, (all) => {
    all.turns[session] = [...(all.turns[session] ?? []).filter((t) => !t.running), { room: work.room, seq: work.seq, from, ...(run && { mode: run.mode }), rules: rules(from), prompt: '', at: now, running: true }];
  });
  return begun(home, session);
}

/** The person typed here: what runs next is theirs. */
export function personHere(home: string, session: string): void {
  if (!read(home).heard?.includes(session)) return;
  change(home, (all) => {
    all.heard = all.heard?.filter((s) => s !== session);
  });
}

export function endTurn(home: string, session: string): void {
  if (!turnOf(home, session)) return;
  settle(home, session, Date.now());
  change(home, (all) => {
    all.turns[session] = all.turns[session]!.filter((t) => !t.running);
  });
}

/** The visitor's turn this session is in, or null when it is in none. It has no time limit: it is the visitor's until it ends or the next prompt comes. */
export function turnOf(home: string, session: string): Turn | null {
  const t = running(read(home), session);
  return t ? { room: t.room ?? null, seq: t.seq ?? null, from: t.from, rules: t.rules, ...(t.mode && MODES.includes(t.mode) && { mode: t.mode }) } : null;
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
