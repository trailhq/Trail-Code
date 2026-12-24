/**
 * What visitors of a share are told by itself, and how long one is open.
 *
 * Nothing a visitor writes starts a turn: it would run on the account of the
 * person who shared, which is theirs alone to use. It waits for that person
 * (replies.ts, needs.ts), and a visitor's own Claude works on their own.
 */
import { shareOf, updateShare, type Share } from './records.js';
import { waitingMessages } from './replies.js';
import { openRoom } from './room.js';
import { sessionOpen } from './turns.js';

const MIN_MS = 60_000;
export const DEFAULT_HOURS = 3;
export const MAX_HOURS = 24;

export const CLOSED_LINE = (name: string) => `${name}'s session is closed right now. Your question waits until it's open again.`;
export interface Line {
  to: string[];
  body: string;
}

/** With the session closed, one line for each visitor whose message nobody was told about, noted as told. It answers nothing: the message stays open. */
export function linesDue(home: string, room: string, now = Date.now()): Line[] {
  const share = shareOf(home, room);
  if (!share || sessionOpen(home, room, now)) return [];
  const open = waitingMessages(share);
  const fresh = open.filter((m) => !share.told?.includes(m.seq));
  if (fresh.length) updateShare(home, room, (s: Share) => ({ ...s, told: open.map((m) => m.seq) }));
  return [...new Set(fresh.map((m) => m.from))].map((name) => ({ to: [name], body: CLOSED_LINE(share.name) }));
}

/** One of those couldn't be sent: due again for whoever it was for. */
export function lineUnsent(home: string, room: string, { to }: Line): void {
  updateShare(home, room, (s) => {
    const theirs = new Set(openRoom(s.folder).messages().filter((m) => to.includes(m.from)).map((m) => m.seq));
    return { ...s, told: (s.told ?? []).filter((seq) => !theirs.has(seq)) };
  });
}

export function timeLeft(ms: number): string {
  const minutes = Math.floor(ms / MIN_MS);
  if (minutes < 1) return 'under a minute';
  const [h, m] = [Math.floor(minutes / 60), minutes % 60];
  return [h && `${h}h`, m && `${m}m`].filter(Boolean).join(' ');
}
