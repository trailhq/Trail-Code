/**
 * Who is let in to a share that is private until its page says otherwise, and
 * what each may ask of this session.
 *
 * The relay says both, from the passes people came with, on frames of its own
 * (connection.ts), and it is kept in the share's folder:
 *
 *   access.json  { heard, rev, can?, people: [{ name, can?, until, said }] }
 *
 * It counts only while the relay is heard from. With the connection down, or
 * nobody keeping it, nobody is known to be let in, and nothing of theirs runs.
 *
 * Saving full access for someone on the page is the person's yes to it. They
 * can turn it off for a share from their session, which holds until they turn
 * it on again there (`fullRefused`).
 *
 * What someone may do is decided from these frames and that alone, never from
 * what a prompt, a transcript or a learning says.
 */
import path from 'node:path';
import { readJsonSafe, writePrivate } from '../util/private-fs.js';
import { updateShare, type Share } from './records.js';
import type { Message } from './room.js';

/** What someone may ask for: changes the person says yes to, or changes made at once. */
export type Can = 'suggest' | 'full';
/** What a message may start: nothing, a turn of words, one that can suggest a change, or one that makes it. */
export type Does = 'held' | 'words' | 'suggest' | 'full';
export type FullAccess = 'allowed' | 'refused';

interface Person {
  name: string;
  can?: Can;
  /** When their newest pass ends, by this computer's clock at most as long from when it was first heard as a pass can last. */
  until: number;
  /** The same as the relay put it. */
  said: number;
}
interface Access {
  /** When the relay was last heard from; 0 when it isn't connected. */
  heard: number;
  rev: number;
  /** The highest anyone was given. */
  can?: Can;
  people: Person[];
}

/** The relay answers every 20 seconds; past two of those it isn't known to be there. */
const FRESH_MS = 45_000;
/** No pass lasts longer. */
const PASS_MS = 15 * 60_000;

const file = (folder: string) => path.join(folder, 'access.json');
const read = (folder: string): Access | null => {
  const a = readJsonSafe<Access>(file(folder));
  return a && Number.isSafeInteger(a.rev) && typeof a.heard === 'number' && Array.isArray(a.people) ? a : null;
};
const write = (folder: string, a: Access) => writePrivate(file(folder), JSON.stringify(a));
export const canOf = (v: unknown): Can | undefined => (v === 'full' || v === 'suggest' ? v : undefined);
export const revOf = (v: unknown): number | undefined => (Number.isSafeInteger(v) && (v as number) >= 1 ? (v as number) : undefined);
const withCan = (v: unknown) => (canOf(v) ? { can: canOf(v)! } : {});

/** The relay's "access" frame. Whether it is one that can be used: any other leaves nobody known to be let in. */
export function noteAccess(folder: string, frame: unknown, now = Date.now()): boolean {
  const f = (frame ?? {}) as { rev?: unknown; can?: unknown; people?: unknown };
  const was = read(folder);
  const rev = revOf(f.rev);
  // The settings' number only goes up: a lower one is no news of who is in now.
  if (rev === undefined || !Array.isArray(f.people) || (was && rev < was.rev)) {
    forgetAccess(folder);
    return false;
  }
  const people = f.people.flatMap((p: any): Person[] => {
    if (typeof p?.name !== 'string' || !Number.isFinite(p.until)) return [];
    const known = was?.people.find((x) => x.name === p.name && x.said === p.until);
    return [{ name: p.name, ...withCan(p.can), until: Math.min(p.until, known?.until ?? now + PASS_MS), said: p.until }];
  });
  write(folder, { heard: now, rev, ...withCan(f.can), people });
  return true;
}

/** The relay is still there. Only for a connection that said who is let in. */
export function heardRelay(folder: string, at: number): void {
  const a = read(folder);
  if (a && a.heard > 0 && at > a.heard) write(folder, { ...a, heard: at });
}

/** The connection is down, or new: nobody is known to be let in until the relay says so again. */
export function forgetAccess(folder: string): void {
  const a = read(folder);
  if (a && a.heard !== 0) write(folder, { ...a, heard: 0 });
}

/** What the relay says now, or null when that isn't known. */
function accessOf(share: Pick<Share, 'folder'>, now: number): Access | null {
  const a = read(share.folder);
  return a && a.heard > 0 && Math.abs(now - a.heard) < FRESH_MS ? a : null;
}

/** Whether someone is let in now, and what they may ask for. */
export type Standing = { known: false } | { known: true; in: boolean; can?: Can };
export function standing(share: Share, name: string, now = Date.now()): Standing {
  if (share.removed?.includes(name)) return { known: true, in: false };
  const a = accessOf(share, now);
  if (!a) return { known: false };
  const mine = a.people.filter((p) => p.name === name && now < p.until);
  if (!mine.length) return { known: true, in: false };
  const can = mine.every((p) => p.can === 'full') ? 'full' : mine.every((p) => p.can) ? 'suggest' : undefined;
  return { known: true, in: true, ...(can && { can }) };
}
export const accessKnown = (share: Share, now = Date.now()): boolean => accessOf(share, now) !== null;

/** Whether who wrote a message is let in now: the person themself, while the relay is there, or someone it names. */
export function isIn(share: Share, m: Pick<Message, 'from' | 'owner'>, now = Date.now()): boolean {
  if (m.owner) return accessKnown(share, now);
  const is = standing(share, m.from, now);
  return is.known && is.in;
}

/**
 * What a message may start now: the lower of what its sender could ask for
 * when they sent it and can ask for now, both by the relay's word, and only
 * while they are let in. The person's own from the web page has full access:
 * they could give it to anyone there. Turned off, theirs suggest like the rest.
 */
export function mayDo(share: Share, m: Message, now = Date.now()): Does {
  if (m.owner) return !accessKnown(share, now) ? 'held' : fullAccess(share) === 'allowed' ? 'full' : 'suggest';
  const is = standing(share, m.from, now);
  if (!is.known || !is.in) return 'held';
  if (!m.can || !m.rev || !is.can) return 'words';
  return m.can === 'full' && is.can === 'full' && fullAccess(share) === 'allowed' ? 'full' : 'suggest';
}

// ---- Full access ----

/** On, unless the person turned it off for this share here. */
export const fullAccess = (share: Pick<Share, 'fullRefused'>): FullAccess => (share.fullRefused ? 'refused' : 'allowed');
/** The person's own word, typed in their session or pressed in its pane. */
export const setFullAccess = (home: string, room: string, on: boolean): void => updateShare(home, room, ({ fullRefused: _, ...s }) => (on ? s : { ...s, fullRefused: true }));
/** Who is let in now with full access, and who with less. Nobody while that isn't known. */
export function whoHasFull(share: Share, now = Date.now()): { full: string[]; less: string[] } {
  const names = [...new Set(accessOf(share, now)?.people.map((p) => p.name) ?? [])];
  const is = names.map((name) => ({ name, now: standing(share, name, now) })).flatMap(({ name, now: s }) => (s.known && s.in ? [{ name, full: s.can === 'full' }] : []));
  return { full: is.filter((p) => p.full).map((p) => p.name), less: is.filter((p) => !p.full).map((p) => p.name) };
}
