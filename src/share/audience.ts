/**
 * Who can open a share. A new one is private: Trail signs a pass for its owner
 * alone until they say on its page who else is let in, and the relay lets
 * nobody in without one (access.ts). What the relay or Trail can't do stops
 * the share before anything of the session is sent.
 *
 * One made by an earlier Trail keeps what it was made with (`audience`: the
 * members the person picked, their team, or anyone with the link), and who can
 * open it is still changed from here.
 */
import { randomBytes } from 'node:crypto';
import { changePeople, closeRegistered, cloudAt, onlyHere, readShare, registerShare, shareMembers, shareOptions, type Options, type Person } from '../cloud/shares.js';
import { isError, readClouds, type ApiError, type Cloud } from '../cloud/workspace.js';
import { relayUrl } from './address.js';
import type { Closable } from './closing.js';
import { isPlainName } from './names.js';
import { shareOf, updateShare, type Share } from './records.js';
import { createShareRoom, relayConfig, type RelayConfig } from './relay.js';

const bare = (url: string) => url.replace(/\/+$/, '');

/** Whether a session can be shared from here, and if not why, in words for the person. `out`: they sign in to Trail first. */
export type Ready = { state: 'ready'; account: string } | { state: 'out' } | { state: 'no'; why: string };

const OLD_RELAY = "The relay that carries shares can't keep one private yet.";
const OLD_TRAIL = "Your workspace's Trail can't keep a share private yet.";
const SIGN_IN_AGAIN = "Trail no longer accepts this computer's sign-in. Run `trail logout`, then share again to sign in.";
const RELAY_KEEPS_NONE = "The relay that carries shares can't keep one to read after it ends yet.";
const TRAIL_KEEPS_NONE = "Your workspace's Trail can't keep a share to read after it ends yet.";
const MAX_KEEP_DAYS = 30;
/** What Trail or the relay lacks for a share that is private until its page says otherwise, and can be read for a while after its end; or null. */
function lacks(may: Options, has: RelayConfig, relay: string): string | null {
  if (may.access !== true) return OLD_TRAIL;
  if (!has.passes || !has.can || !may.relays.some((r) => typeof r === 'string' && bare(r) === bare(relay))) return OLD_RELAY;
  const days = may.keep_days;
  if (!Number.isInteger(days) || days! < 1 || days! > MAX_KEEP_DAYS) return TRAIL_KEEPS_NONE;
  return has.keepDays !== null && has.keepDays >= days! ? null : RELAY_KEEPS_NONE;
}
const cantSay = (e: ApiError): string => (e.status === 401 ? SIGN_IN_AGAIN : e.status === 404 ? OLD_TRAIL : "Trail couldn't be reached. Try again.");

export async function shareReady(cwd: string, env: NodeJS.ProcessEnv): Promise<Ready> {
  const at = cloudAt(cwd, env);
  if (!at) return { state: 'out' };
  const relay = relayUrl(env);
  const [may, has] = await Promise.all([shareOptions(at.cloud, at.repo), relayConfig(relay).catch(() => null)]);
  const why = isError(may) ? cantSay(may) : has ? lacks(may, has, relay) : "The relay that carries shares couldn't be reached. Try again.";
  return why ? { state: 'no', why } : { state: 'ready', account: at.cloud.user?.email ?? '' };
}

// ---- Making the room ----

export interface Made {
  room: string;
  token: string;
  expiresAt: number;
  /** Until when it can be read after that. */
  keptUntil: number;
  member: string;
  ownerKey: string;
  cloud: NonNullable<Share['cloud']>;
}
export class CantShare extends Error {}

const DAY_MS = 24 * 60 * 60_000;
const PROPOSED = 20;
const PROPOSED_CHARS = 100;

/**
 * The share's room, which nobody enters without a pass Trail signed, and its
 * registration there as private, before anything of the session is in it.
 * Whatever Trail or the relay can't do stops the share: there is no other kind
 * to make instead. `propose`: whom the person named, for its page to fill in.
 * `note` is told of the room before anything more is sent, and again once it is
 * registered; `undo` closes one that was noted.
 */
export async function makeRoom({ env, cwd, relay, has, hours, name, propose = [], note, undo }: { env: NodeJS.ProcessEnv; cwd: string; relay: string; has: RelayConfig; hours: number; name: string; propose?: string[]; note: (share: Closable) => void; undo: (share: Closable) => Promise<unknown> }): Promise<Made> {
  const at = cloudAt(cwd, env);
  if (!at) throw new CantShare("This computer isn't signed in to Trail.");
  const names = propose.map((p) => p.trim().slice(0, PROPOSED_CHARS)).filter(Boolean).slice(0, PROPOSED);
  for (let tries = 1; ; tries++) {
    const may = await shareOptions(at.cloud, at.repo);
    if (isError(may)) throw new CantShare(cantSay(may));
    const missing = lacks(may, has, relay);
    if (missing) throw new CantShare(missing);
    const member = randomBytes(32).toString('base64url');
    const keepDays = may.keep_days!;
    const made = await createShareRoom(relay, { member, hours, passes: true, ownerKey: may.key, keepDays }).catch((err) => {
      throw /refused it|didn't confirm/.test((err as Error).message) ? new CantShare(`${OLD_RELAY} (${(err as Error).message})`) : err;
    });
    const noted = { relayUrl: relay, room: made.room, member, access: true as const };
    note(noted);
    if (!Number.isFinite(made.expiresAt)) {
      await undo(noted);
      throw new CantShare("The relay didn't say when the share ends.");
    }
    const got = await registerShare(at.cloud, {
      room: made.room, relay: bare(relay), key: may.key, access: true, ...(may.repo && !onlyHere(may.repo.key) && { repo: may.repo.key }), name,
      ends_at: new Date(made.expiresAt).toISOString(), ...(names.length && { propose: names }),
    });
    if (!isError(got)) {
      const cloud = { id: got.id, url: at.cloud.url, workspace: at.cloud.workspace.id, name: may.workspace.name, ...(at.cloud.user?.email && { account: at.cloud.user.email }) };
      note({ ...noted, cloud });
      return { ...made, keptUntil: made.expiresAt + keepDays * DAY_MS, member, ownerKey: may.key, cloud };
    }
    await undo(noted);
    if (got.code === 'old_key' && tries === 1) continue;
    throw new CantShare(got.status === 401 ? SIGN_IN_AGAIN : `Trail couldn't register it (${got.error}).`);
  }
}

// ---- One that is open ----

/**
 * The sign-in to ask Trail about a share with: one of the account that made
 * it, where that is known. A new one is its owner's whichever workspace of
 * theirs that is for.
 */
export function cloudOf(share: Pick<Share, 'cloud' | 'access'>, env: NodeJS.ProcessEnv): Cloud | null {
  const { cloud } = share;
  const there = cloud ? readClouds(env).filter((c) => c.url === cloud.url && (!cloud.account || c.user?.email === cloud.account)) : [];
  return there.find((c) => c.workspace.id === cloud!.workspace) ?? (share.access ? there[0] : null) ?? null;
}

/** How a share stands at Trail after a close: nothing of it is there, its account isn't signed in here, or it couldn't be asked. */
export type AtTrail = 'gone' | 'not signed in' | 'away';
/** Off the person's list, with what opens it. */
export async function closeWithTrail(share: Pick<Share, 'cloud' | 'access'>, env: NodeJS.ProcessEnv): Promise<AtTrail> {
  if (!share.cloud) return 'gone';
  const cloud = cloudOf(share, env);
  if (!cloud) return 'not signed in';
  const got = await closeRegistered(cloud, share.cloud.id);
  // Trail answers the same about a share of someone else's: it is gone only when this is surely the account that made it.
  return got === 'unknown' ? (share.cloud.account ? 'gone' : 'not signed in') : got;
}

const gone = { error: "this share isn't registered with a Trail account signed in here" };
/** Who can open it now, and the members who could be added. */
export async function sharePeople(home: string, room: string, cwd: string, env: NodeJS.ProcessEnv): Promise<{ people: Person[]; members: Person[] } | { error: string }> {
  const share = shareOf(home, room);
  const cloud = share && cloudOf(share, env);
  if (!cloud) return gone;
  const repo = cloudAt(cwd, env)?.repo ?? null;
  const [now, all] = await Promise.all([readShare(cloud, share.cloud!.id), shareMembers(cloud, repo)]);
  if (isError(now)) return { error: now.error };
  if (isError(all)) return { error: all.error };
  return { people: now.people, members: all };
}

/** Changes them. Someone taken out asks nothing of the person any more, though their pass opens the share for up to ten minutes more. */
export async function changeSharePeople(home: string, room: string, change: { add: string[]; remove: string[] }, env: NodeJS.ProcessEnv): Promise<{ people: Person[] } | { error: string }> {
  const share = shareOf(home, room);
  const cloud = share && cloudOf(share, env);
  if (!cloud) return gone;
  const before = change.remove.length ? await readShare(cloud, share.cloud!.id) : null;
  if (before && isError(before)) return { error: before.error };
  const now = await changePeople(cloud, share.cloud!.id, { ...(change.add.length && { add: change.add }), ...(change.remove.length && { remove: change.remove }) });
  if (isError(now)) return { error: now.code === 'ended' ? 'the share is over' : now.code === 'not_private' ? 'a team share only takes back someone who was removed' : now.code === 'not_a_member' ? "someone named isn't in the workspace" : now.error };
  const names = (before?.people ?? []).filter((p) => change.remove.includes(p.id)).map((p) => p.shown_as).filter(isPlainName);
  // Someone added back is heard again at once, before the relay next says who is out.
  const back = now.people.map((p) => p.shown_as);
  updateShare(home, room, (s) => ({ ...s, removed: [...new Set([...(s.removed ?? []), ...names])].filter((n) => !back.includes(n)) }));
  return { people: now.people };
}
