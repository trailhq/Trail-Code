/** How a share ends on this computer: its record, its folder and its tie to a session go, and that session is told why. */
import { sharePage } from './address.js';
import type { Over } from './connection.js';
import { dropShare, removeFolder, shares, type Share } from './records.js';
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

/** Forgets one share. `why`: what its session is told; null when the person closed it there. */
export function forgetShare(home: string, share: Share, why: Over | null, now = Date.now()): void {
  const kept = why === 'expired' && share.keptUntil && share.cloud ? { until: share.keptUntil, page: sharePage(share.link, share.cloud.id) } : {};
  unlink(home, share.room, why && { topic: share.topic, why, ...kept }, now);
  dropShare(home, share.room);
  removeFolder(home, share.folder);
}

/** Forgets every share that is over, and gives their rooms. */
export function dropEnded(home: string, now = Date.now(), standing: (room: string) => Standing | undefined = () => undefined): string[] {
  return shares(home).flatMap((s) => {
    const why = endedWhy(s, standing(s.room), now);
    if (!why) return [];
    forgetShare(home, s, why, now);
    return [s.room];
  });
}
