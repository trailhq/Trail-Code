/**
 * Closing a share that can be read after its end. It is in two places: Trail
 * has what opens it, and the relay has the sealed page. Either one gone, nobody
 * opens it any more; the other that couldn't be reached is tried again from
 * `closing.json`, by any session's server, until it is gone too.
 */
import path from 'node:path';
import { readJsonSafe, writePrivate } from '../util/private-fs.js';
import { closeWithTrail } from './audience.js';
import { closeSeat, locked, type Share } from './records.js';
import { closeRoom } from './relay.js';

const AGAIN_MS = 60_000;
/** By then both have deleted it by themselves. */
const LONGEST_MS = 32 * 24 * 60 * 60_000;

type Closable = Pick<Share, 'room' | 'relayUrl' | 'member' | 'cloud' | 'access'>;
interface Left extends Closable {
  left: ('trail' | 'relay')[];
  since: number;
  triedAt: number;
}

const file = (home: string) => path.join(home, 'closing.json');
const all = (home: string): Left[] => {
  const list = readJsonSafe<Left[]>(file(home));
  return Array.isArray(list) ? list : [];
};
const change = <T>(home: string, fn: (list: Left[]) => { list: Left[]; got: T }): T =>
  locked(file(home), () => {
    const { list, got } = fn(all(home));
    writePrivate(file(home), JSON.stringify(list));
    return got;
  });

/** Tries each part. What is left, and why the relay's is. */
async function attempt(share: Closable, parts: Left['left'], env: NodeJS.ProcessEnv): Promise<{ left: Left['left']; why: unknown }> {
  const left: Left['left'] = [];
  let why: unknown;
  if (parts.includes('trail') && !(await closeWithTrail(share, env))) left.push('trail');
  if (parts.includes('relay')) {
    try {
      if ((await closeRoom(closeSeat(share))) !== 'ok') throw new Error("the relay can't close a share");
    } catch (err) {
      why = err;
      left.push('relay');
    }
  }
  return { left, why };
}

/**
 * Closes it at both, Trail first. Throws when neither could be reached: then
 * nothing changed, unless `always`, for one that was never shown to anyone and
 * has to go whenever it can.
 */
export async function closeBoth(home: string, share: Closable, env: NodeJS.ProcessEnv, { always = false } = {}): Promise<void> {
  const { left, why } = await attempt(share, ['trail', 'relay'], env);
  if (!left.length) return;
  if (left.length === 2 && !always) throw why;
  const { room, relayUrl, member, cloud, access } = share;
  const now = Date.now();
  change(home, (list) => ({ list: [...list.filter((l) => l.room !== room), { room, relayUrl, member, cloud, access, left, since: now, triedAt: now }], got: null }));
}

/** Tries what is left again, each at most once a minute whichever process asks. */
export async function finishClosing(home: string, env: NodeJS.ProcessEnv, now = Date.now()): Promise<void> {
  const due = (l: Left) => now - l.triedAt >= AGAIN_MS;
  if (!all(home).some(due)) return;
  const mine = change(home, (list) => ({ list: list.filter((l) => now - l.since < LONGEST_MS).map((l) => (due(l) ? { ...l, triedAt: now } : l)), got: list.filter(due) }));
  for (const l of mine) {
    const { left } = await attempt(l, l.left, env);
    change(home, (list) => ({ list: list.flatMap((x) => (x.room !== l.room ? [x] : left.length ? [{ ...x, left }] : [])), got: null }));
  }
}
