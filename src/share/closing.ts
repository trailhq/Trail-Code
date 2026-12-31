/**
 * Closing a share that can be read after its end. It is in two places: Trail
 * has what opens it, and the relay has the sealed page. Either one gone, nobody
 * new opens it any more; the other that couldn't be reached is tried again from
 * `closing.json`, by any session's server, until it is gone too.
 *
 * Each close is noted there before its first call, so that one cut off half way
 * is finished too. A share that is being made is in there as well, until its
 * record is kept: one whose making stopped half way has nothing else here to
 * close it by.
 */
import path from 'node:path';
import { readJsonSafe, writePrivate } from '../util/private-fs.js';
import { closeWithTrail, type AtTrail } from './audience.js';
import { dropEndedShare, forgetShare, isEnded } from './ending.js';
import { running } from './open-sessions.js';
import { closeSeat, locked, shareOf, type Share } from './records.js';
import { closeRoom, relayTrouble } from './relay.js';

const AGAIN_MS = 60_000;
/** By then both have deleted it by themselves. */
const LONGEST_MS = 32 * 24 * 60 * 60_000;
/** How long one being made is left alone, and for how long at most while its process runs. */
const MAKING_MS = 5 * 60_000;
const MAKING_MOST_MS = 60 * 60_000;

export type Closable = Pick<Share, 'room' | 'relayUrl' | 'member' | 'cloud' | 'access'>;
interface Left extends Closable {
  left: ('trail' | 'relay')[];
  since: number;
  triedAt: number;
  /** The process that is making it. */
  making?: number;
}

/** What a close left to do, for a person; null when both deleted it. */
export type StillLeft = string | null;

/** Neither could be reached, so nothing changed. Its message says why, and what would make it work. */
export class NothingClosed extends Error {}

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

/** Tries each part. What is left, how it went at Trail, and why the relay's is left. */
async function attempt(share: Closable, parts: Left['left'], env: NodeJS.ProcessEnv): Promise<{ left: Left['left']; atTrail: AtTrail; why: unknown }> {
  const left: Left['left'] = [];
  let why: unknown;
  const atTrail = parts.includes('trail') ? await closeWithTrail(share, env) : 'gone';
  if (atTrail !== 'gone') left.push('trail');
  if (parts.includes('relay')) {
    try {
      if ((await closeRoom(closeSeat(share))) !== 'ok') throw new Error("the relay can't close a share");
    } catch (err) {
      why = err;
      left.push('relay');
    }
  }
  return { left, atTrail, why };
}

/**
 * Closes it at both, Trail first, and says what is still to do. Throws when
 * neither could be reached: then nothing changed, unless `always`, for one that
 * was never shown to anyone and has to go whenever it can.
 */
export async function closeBoth(home: string, share: Closable, env: NodeJS.ProcessEnv, { always = false } = {}): Promise<StillLeft> {
  const { room, relayUrl, member, cloud, access } = share;
  const note = (left: Left['left'], now = Date.now()) =>
    change(home, (list) => ({ list: [...list.filter((l) => l.room !== room), ...(left.length ? [{ room, relayUrl, member, cloud, access, left, since: now, triedAt: now }] : [])], got: null }));
  note(['trail', 'relay']);
  const { left, atTrail, why } = await attempt(share, ['trail', 'relay'], env);
  const who = share.cloud?.account ?? 'the account it was shared with';
  if (left.length === 2 && !always) {
    // The person is told that nothing changed, so nothing closes it later.
    note([]);
    throw new NothingClosed(`${relayTrouble(why, share.relayUrl)}${atTrail === 'not signed in' ? ` Trail can only be asked while this computer is signed in to Trail as ${who}.` : ''}`);
  }
  note(left);
  if (!left.length) return null;
  const again = 'This computer tries again by itself while Claude Code is open.';
  if (left[0] === 'relay') return `Closed at Trail, which deleted its key and title: it lets nobody in any more. Whoever has it open now can go on for up to 10 minutes. The relay still has the page, encrypted, because it couldn't be asked to delete it. ${again}`;
  const trail = 'Closed at the relay: nobody can open, read or ask there any more. Trail still has its key and title';
  return atTrail === 'not signed in' ? `${trail}: only the account that shared it can delete them. They go by themselves once this computer is signed in to Trail as ${who} and Claude Code is open.` : `${trail}, because it couldn't be asked to delete them. ${again}`;
}

/** Notes a share that is being made, before anything more of it leaves this computer. */
export function noteMaking(home: string, { room, relayUrl, member, cloud, access }: Closable, now = Date.now()): void {
  change(home, (list) => ({ list: [...list.filter((l) => l.room !== room), { room, relayUrl, member, cloud, access, left: ['trail', 'relay'], since: now, triedAt: 0, making: process.pid }], got: null }));
}

/** It is made, and its record kept: the note goes. False when another process has begun to close it. */
export const doneMaking = (home: string, room: string): boolean =>
  change(home, (list) => ({ list: list.filter((l) => l.room !== room || !l.making), got: list.some((l) => l.room === room && l.making) }));

/** Tries what is left again, each at most once a minute whichever process asks. */
export async function finishClosing(home: string, env: NodeJS.ProcessEnv, now = Date.now()): Promise<void> {
  const due = (l: Left) => (l.making ? now - l.since >= (running(l.making) ? MAKING_MOST_MS : MAKING_MS) : now - l.triedAt >= AGAIN_MS);
  if (!all(home).some(due)) return;
  const mine = change(home, (was) => {
    // One whose record was kept after all is a share like any other, open or ended.
    const list = was.filter((l) => now - l.since < LONGEST_MS && !(l.making && due(l) && (shareOf(home, l.room) || isEnded(home, l.room))));
    return { list: list.map(({ making, ...l }) => (due({ making, ...l }) ? { ...l, triedAt: now } : { ...l, ...(making && { making }) })), got: list.filter(due) };
  });
  for (const l of mine) {
    const { left } = await attempt(l, l.left, env);
    // The rest of a close that was cut off: here it goes once one of the two has closed it.
    if (left.length < 2) {
      const share = shareOf(home, l.room);
      if (share) forgetShare(home, share, null);
      dropEndedShare(home, l.room);
    }
    change(home, (list) => ({ list: list.flatMap((x) => (x.room !== l.room ? [x] : left.length ? [{ ...x, left }] : [])), got: null }));
  }
}
