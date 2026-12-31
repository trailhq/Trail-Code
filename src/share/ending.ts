/**
 * How a share ends on this computer: its record, its folder and its tie to a
 * session go, and that session is told why. Of one that can still be read, what
 * closing it needs stays in `ended.json` until that is over too. Nothing but
 * close_share reads it: such a share is no longer a live one.
 */
import path from 'node:path';
import { readJsonSafe, writePrivate } from '../util/private-fs.js';
import { sharePage } from './address.js';
import type { Over } from './connection.js';
import { dropShare, locked, removeFolder, shares, type Share } from './records.js';
import { unlink } from './turns.js';

/** How a share's connection stands, as far as this process knows. */
export interface Standing {
  open?: boolean;
  over?: Over | null;
}

/**
 * Why a share is over, or null. The relay's word decides, and its clock. This
 * computer's decides only while nothing is connected, as after a sleep.
 */
export const endedWhy = ({ expiresAt }: Pick<Share, 'expiresAt'>, { open = false, over = null }: Standing = {}, now = Date.now()): Over | null => over ?? (!open && now >= expiresAt ? 'expired' : null);

export type Ended = Pick<Share, 'room' | 'relayUrl' | 'member' | 'cloud' | 'access' | 'topic' | 'createdAt'> & { keptUntil: number };
const endedFile = (home: string) => path.join(home, 'ended.json');
const allEnded = (home: string): Ended[] => {
  const list = readJsonSafe<Ended[]>(endedFile(home));
  return Array.isArray(list) ? list.filter((e) => e && typeof e.room === 'string') : [];
};
const changeEnded = (home: string, fn: (list: Ended[]) => Ended[]) => locked(endedFile(home), () => writePrivate(endedFile(home), JSON.stringify(fn(allEnded(home)))));

/** The shares whose time is up and which can still be read. */
export const endedShares = (home: string, now = Date.now()): Ended[] => allEnded(home).filter((e) => e.keptUntil > now);
export const isEnded = (home: string, room: string): boolean => allEnded(home).some((e) => e.room === room);
export function dropEndedShare(home: string, room: string): void {
  if (isEnded(home, room)) changeEnded(home, (list) => list.filter((e) => e.room !== room));
}

/** Forgets one share. `why`: what its session is told; null when the person closed it there. */
export function forgetShare(home: string, share: Share, why: Over | null, now = Date.now()): void {
  const kept = why === 'expired' && share.keptUntil && share.cloud ? { until: share.keptUntil, page: sharePage(share.link, share.cloud.id) } : {};
  if (why === 'expired' && share.keptUntil && share.keptUntil > now) {
    const { room, relayUrl, member, cloud, access, topic, createdAt, keptUntil } = share;
    changeEnded(home, (list) => [...list.filter((e) => e.room !== room), { room, relayUrl, member, cloud, access, topic, createdAt, keptUntil }]);
  }
  unlink(home, share.room, why && { topic: share.topic, why, ...kept }, now);
  dropShare(home, share.room);
  removeFolder(home, share.folder);
}

/** Forgets every share that is over, and gives their rooms. */
export function dropEnded(home: string, now = Date.now(), standing: (room: string) => Standing | undefined = () => undefined): string[] {
  if (allEnded(home).some((e) => e.keptUntil <= now)) changeEnded(home, (list) => list.filter((e) => e.keptUntil > now));
  return shares(home).flatMap((s) => {
    const why = endedWhy(s, standing(s.room), now);
    if (!why) return [];
    forgetShare(home, s, why, now);
    return [s.room];
  });
}
