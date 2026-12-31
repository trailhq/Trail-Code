/**
 * What whoever shared a session asks from the web page, signed in there
 * (relay frames of type "owner"; the relay makes them only for a connection
 * holding an owner's pass, and nothing a visitor sends becomes one).
 *
 * They come from a browser, so none of it is the person's typed word here.
 * Removing someone and letting them back in are done. Letting someone make
 * changes is always refused: nothing a visitor writes runs on this computer.
 */
import { isPlainName } from './names.js';
import { shareOf, updateShare, type Share } from './records.js';

/** What the owner's browser is told this computer made of it. */
export interface OwnerAnswer {
  id: string;
  ok: boolean;
  reason?: 'not_from_web' | 'unknown';
}

const ID = /^[A-Za-z0-9_-]{1,64}$/;
/** Only in a share whose names stay with one person can anything hang on a name. */
const keepsNames = (s: Share) => s.ownerKey !== undefined;

/** Does what one frame asks. The answer to send back, or null when nothing is. */
export function ownerAsked(home: string, room: string, frame: unknown): OwnerAnswer | null {
  const f = (frame ?? {}) as { id?: unknown; action?: unknown; name?: unknown };
  const share = shareOf(home, room);
  if (!share || typeof f.id !== 'string' || !ID.test(f.id)) return null;
  const { id, name } = f as { id: string; name?: unknown };
  // The relay has closed it, and the connection says so itself.
  if (f.action === 'close') return null;
  if (!isPlainName(name) || name === share.name || !keepsNames(share)) return { id, ok: false, reason: 'unknown' };
  // Everyone is kept to talking already.
  if (f.action === 'talk_only') return { id, ok: true };
  if (f.action === 'allow_changes') return { id, ok: false, reason: 'not_from_web' };
  if (f.action !== 'remove' && f.action !== 'readmit') return { id, ok: false, reason: 'unknown' };
  updateShare(home, room, (s) => {
    const others = (s.removed ?? []).filter((n) => n !== name);
    return { ...s, removed: f.action === 'remove' ? [...others, name] : others };
  });
  return { id, ok: true };
}

/** Who the relay says is out, as it says on every connect: some may have been removed while this computer slept, and some let back in. */
export function noteRemoved(home: string, room: string, names: unknown): void {
  const removed = Array.isArray(names) ? names.filter(isPlainName) : [];
  const share = shareOf(home, room);
  if (!share || !keepsNames(share) || JSON.stringify(removed) === JSON.stringify(share.removed ?? [])) return;
  updateShare(home, room, (s) => ({ ...s, removed }));
}
