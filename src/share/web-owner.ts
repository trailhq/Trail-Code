/**
 * What whoever shared a session asks from the web page, signed in there
 * (relay frames of type "owner"; the relay makes them only for a connection
 * holding an owner's pass, and nothing a visitor sends becomes one).
 *
 * They come from a browser, so none of it is the person's typed word here.
 * Keeping someone to talking, or removing them, is always done. Letting
 * someone make changes is a Trail login deciding what runs on this computer:
 * the person is asked once per computer whether the web may do that at all.
 */
import path from 'node:path';
import { readJsonSafe, writePrivate } from '../util/private-fs.js';
import { isPlainName } from './names.js';
import { locked, shareOf, shares, updateShare, type Share } from './records.js';
import { openRoom } from './room.js';
import { roomsOf, sessionOpen, sessionsOf, turnOf } from './turns.js';

/** What the owner's browser is told this computer made of it. */
export interface OwnerAnswer {
  id: string;
  ok: boolean;
  reason?: 'not_from_web' | 'asking' | 'session_closed' | 'removed' | 'unknown';
}

// ---- Whether the web may let someone make changes, for this computer ----

const file = (home: string) => path.join(home, 'web-decides.json');
/** What the person said, or null when they were never asked. */
export function webMayDecide(home: string): boolean | null {
  const v = readJsonSafe<{ allow?: unknown }>(file(home))?.allow;
  return typeof v === 'boolean' ? v : null;
}
/** Only from the person's own answer or typed words. */
export function setWebMayDecide(home: string, allow: boolean, now = Date.now()): void {
  locked(file(home), () => writePrivate(file(home), JSON.stringify({ allow, at: now })));
}

// ---- What they ask ----

const ID = /^[A-Za-z0-9_-]{1,64}$/;
/** Only in a share whose names stay with one person can a right hang on a name. */
const keepsNames = (s: Share) => s.ownerKey !== undefined;

/**
 * Does what one frame asks. The answer to send back, or null when nothing is.
 * What it changed, the page hears from `mayChange`.
 */
export function ownerAsked(home: string, room: string, frame: unknown, now = Date.now()): OwnerAnswer | null {
  const f = (frame ?? {}) as { id?: unknown; action?: unknown; name?: unknown };
  const share = shareOf(home, room);
  if (!share || typeof f.id !== 'string' || !ID.test(f.id)) return null;
  const id = f.id;
  // The relay has closed it, and the connection says so itself.
  if (f.action === 'close') return null;
  const name = f.name;
  if (!isPlainName(name) || name === share.name || !keepsNames(share)) return { id, ok: false, reason: 'unknown' };

  if (f.action === 'talk_only' || f.action === 'remove') {
    updateShare(home, room, (s) => keptToTalk(s, [name], f.action === 'remove'));
    return { id, ok: true };
  }
  if (f.action === 'readmit') {
    // Back as someone nobody has decided on.
    updateShare(home, room, (s) => ({ ...s, removed: (s.removed ?? []).filter((n) => n !== name), visitors: Object.fromEntries(Object.entries(s.visitors ?? {}).filter(([n]) => n !== name)) }));
    return { id, ok: true };
  }
  if (f.action !== 'allow_changes') return { id, ok: false, reason: 'unknown' };
  if (share.removed?.includes(name)) return { id, ok: false, reason: 'removed' };
  const may = webMayDecide(home);
  if (may === false) return { id, ok: false, reason: 'not_from_web' };
  if (may) {
    letIn(home, room, name);
    return { id, ok: true };
  }
  // Never asked: only the shared session itself can ask, so it has to be open.
  if (!sessionOpen(home, room, now)) return { id, ok: false, reason: 'session_closed' };
  updateShare(home, room, (s) => ({ ...s, webAsks: [...withoutAsks(s, [name]), { name, at: now }] }));
  return { id, ok: false, reason: 'asking' };
}

/** Who may make changes in it now, for its page to show. */
export const mayChange = (s: Share): string[] =>
  Object.entries(s.visitors ?? {}).filter(([n, way]) => way === 'drive' && !s.removed?.includes(n)).map(([n]) => n).sort().slice(0, 200);

/** A newer word on someone: what was still to be asked about them isn't any more. */
const withoutAsks = (s: Share, names: string[]) => (s.webAsks ?? []).filter((a) => !names.includes(a.name));
const keptToTalk = (s: Share, names: string[], out: boolean): Share => ({
  ...s,
  visitors: { ...s.visitors, ...Object.fromEntries(names.map((n) => [n, 'talk' as const])) },
  webAsks: withoutAsks(s, names),
  ...(out && { removed: [...new Set([...(s.removed ?? []), ...names])] }),
});

/** As a person pressing it on the page: they needn't have written yet. A turn of theirs that runs goes on with it. */
function letIn(home: string, room: string, name: string): void {
  updateShare(home, room, (s) => (s.removed?.includes(name) ? s : { ...s, visitors: { ...s.visitors, [name]: 'drive' } }));
  const share = shareOf(home, room);
  if (share?.visitors?.[name] !== 'drive') return;
  for (const session of sessionsOf(home, room)) {
    const turn = turnOf(home, session);
    if (turn?.room === room && turn.from === name && turn.seq !== null) openRoom(share.folder).drives(turn.seq);
  }
}

/** Who the relay says is out, as it says on every connect: some may have been removed while this computer slept, and some let back in. */
export function noteRemoved(home: string, room: string, names: unknown): void {
  const out = Array.isArray(names) ? names.filter(isPlainName) : [];
  const share = shareOf(home, room);
  if (!share || !keepsNames(share) || JSON.stringify(out) === JSON.stringify(share.removed ?? [])) return;
  updateShare(home, room, (s) => {
    const back = (s.removed ?? []).filter((n) => !out.includes(n));
    const visitors = Object.fromEntries(Object.entries(s.visitors ?? {}).filter(([n]) => !back.includes(n)));
    return keptToTalk({ ...s, visitors, removed: [] }, out, true);
  });
}

// ---- The question, which the session's plugin puts to the person ----

/** Whom the web asked to let in, while the person was never asked whether it may. Null when there is nothing to ask. */
export function webQuestion(home: string, session: string): { name: string } | null {
  if (webMayDecide(home) !== null) return null;
  const first = roomsOf(home, session).flatMap((room) => shareOf(home, room)?.webAsks ?? [])[0];
  return first ? { name: first.name } : null;
}

/** The person's answer, for this computer; null when they put the question away, and it is asked another time. */
export function webDecided(home: string, allow: boolean | null): void {
  if (allow !== null) setWebMayDecide(home, allow);
  for (const { room, webAsks } of shares(home)) {
    if (!webAsks?.length) continue;
    // As they stand now: some may have been taken back while the question was up.
    let asks: { name: string }[] = [];
    updateShare(home, room, (s) => ((asks = s.webAsks ?? []), { ...s, webAsks: [] }));
    if (allow) for (const a of asks) letIn(home, room, a.name);
  }
}
