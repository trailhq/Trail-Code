/**
 * Trail's side of a shared session: who may be offered it, the workspace's
 * members, and the share's registration, which is what lets Trail sign the
 * passes its visitors come with (`/api/cli/shares…`).
 *
 * It also keeps, sealed, the share's code and the title of its page, so that
 * the people let in find it again by signing in (`saveShareLink`). Never sent:
 * the room's token or key, or anything said in the session.
 */
import { remoteKey } from '../notes/home.js';
import { authed, cloudIn, isError, readClouds, type ApiError, type Cloud } from './workspace.js';

export type Audience = 'private' | 'team' | 'link';
export interface Person {
  id: string;
  name: string;
  email: string;
  /** Whether Trail can see that they can open the repo; null when it wasn't asked about one. */
  can_open_repo: boolean | null;
  /** Their name in the share, once they have opened it. */
  shown_as?: string | null;
}
export interface Options {
  workspace: { id: string; name: string };
  repo: { key: string; name: string } | null;
  audiences: Audience[];
  default: Audience;
  /** The id of the key passes are signed with, and the relays they are signed for. */
  key: string;
  relays: string[];
  /** Whether it keeps shares that are private until their page says who is let in. */
  access?: boolean;
  /** For how many days after its end a share can still be read, where it keeps what opens one. */
  keep_days?: number;
}
export interface Registered {
  id: string;
  /** Absent in a share that is private until its page says otherwise. */
  audience?: Audience;
  people: Person[];
  /** Who asked to be let in to such a share, and still waits. */
  requests: { email: string; at: number }[];
}

/** `local/…`: a folder on this computer, which nobody else can open in Trail. */
export const onlyHere = (repo: string): boolean => repo.startsWith('local/');

/** The connection a share from this folder is registered with, and the repo's key; null when signed out. */
export function cloudAt(cwd: string, env: NodeJS.ProcessEnv): { cloud: Cloud; repo: string | null } | null {
  const all = readClouds(env);
  if (!all.length) return null;
  const repo = remoteKey(cwd)?.key ?? null;
  return { cloud: (repo && cloudIn(all, repo)) || all[0]!, repo: repo && !onlyHere(repo) ? repo : null };
}

type Fetch = typeof fetch;
const SHARES = '/api/cli/shares';
const about = (repo: string | null) => (repo ? `?repo=${encodeURIComponent(repo)}` : '');
const id = (share: string) => encodeURIComponent(share);
const odd: ApiError = { error: "Trail's answer couldn't be read" };
const isPerson = (p: any): p is Person => typeof p?.id === 'string' && typeof p.name === 'string' && typeof p.email === 'string';
const peopleIn = (r: any): Person[] => (Array.isArray(r?.people) ? r.people.filter(isPerson) : []);

export async function shareOptions(c: Cloud, repo: string | null, fetchImpl?: Fetch): Promise<Options | ApiError> {
  const r = await authed<Options>(c, 'GET', `${SHARES}/options${about(repo)}`, undefined, { fetchImpl, timeoutMs: 8_000 });
  if (isError(r)) return r;
  const good = Array.isArray(r?.audiences) && Array.isArray(r.relays) && typeof r.key === 'string' && /^[A-Za-z0-9._-]{1,64}$/.test(r.key) && typeof r.workspace?.name === 'string';
  return good ? r : odd;
}

export async function shareMembers(c: Cloud, repo: string | null, fetchImpl?: Fetch): Promise<Person[] | ApiError> {
  const r = await authed<{ people: Person[] }>(c, 'GET', `${SHARES}/people${about(repo)}`, undefined, { fetchImpl, timeoutMs: 8_000 });
  return isError(r) ? r : Array.isArray(r?.people) ? peopleIn(r) : odd;
}

export interface Registration {
  room: string;
  relay: string;
  key: string;
  /** Private until its page says who is let in. */
  access: true;
  repo?: string;
  name: string;
  ends_at: string;
  /** Whom the person named as they shared it, for the page to fill in. It lets nobody in. */
  propose?: string[];
}
const requestsIn = (r: any): Registered['requests'] =>
  (Array.isArray(r?.requests) ? r.requests : []).flatMap((x: any) => {
    const at = typeof x?.at === 'number' ? x.at : Date.parse(x?.at);
    return typeof x?.email === 'string' && /^[^\s\p{C}]{3,254}$/u.test(x.email) && Number.isFinite(at) ? [{ email: x.email, at }] : [];
  });
const read = (r: Registered | ApiError): Registered | ApiError => (isError(r) ? r : typeof r?.id === 'string' && r.id ? { id: r.id, audience: r.audience, people: peopleIn(r), requests: requestsIn(r) } : odd);
/** Registers it; once more when no answer came, which is safe. An answer that doesn't say it is private is an error. */
export async function registerShare(c: Cloud, share: Registration, fetchImpl?: Fetch): Promise<Registered | ApiError> {
  const send = () => authed<Registered>(c, 'POST', SHARES, share, { fetchImpl, timeoutMs: 8_000 });
  let r = await send();
  if (isError(r) && (r.status === undefined || r.status >= 500)) r = await send();
  if (isError(r)) return r;
  const { access, private: closed } = r as { access?: unknown; private?: unknown };
  return access === true && closed === true ? read(r) : odd;
}
export const readShare = async (c: Cloud, share: string, fetchImpl?: Fetch) => read(await authed<Registered>(c, 'GET', `${SHARES}/${id(share)}`, undefined, { fetchImpl, timeoutMs: 8_000 }));
export const changePeople = async (c: Cloud, share: string, change: { add?: string[]; remove?: string[] }, fetchImpl?: Fetch) =>
  read(await authed<Registered>(c, 'POST', `${SHARES}/${id(share)}/people`, change, { fetchImpl, timeoutMs: 8_000 }));
/** Keeps what opens the share, and what it is called, for the people let in. What went wrong never says either. */
export async function saveShareLink(c: Cloud, share: string, link: { code: string; title: string }, fetchImpl: Fetch = fetch): Promise<true | ApiError> {
  const once: Fetch = (url, init) => fetchImpl(url, { ...init, redirect: 'error' });
  const r = await authed<unknown>(c, 'PUT', `${SHARES}/${id(share)}/link`, link, { fetchImpl: once, timeoutMs: 8_000 });
  if (isError(r)) return { error: "Trail didn't save it", ...(r.status && { status: r.status }) };
  return r === null ? true : odd;
}
/** Takes it off the person's list, and deletes what opens it. "unknown": Trail has no such share of this account. */
export async function closeRegistered(c: Cloud, share: string, fetchImpl?: Fetch): Promise<'gone' | 'unknown' | 'away'> {
  const r = await authed<unknown>(c, 'POST', `${SHARES}/${id(share)}/close`, {}, { fetchImpl, timeoutMs: 8_000 });
  if (!isError(r)) return 'gone';
  // Only in Trail's own words: whatever stands before it can answer 404 too.
  return r.status === 404 && r.code === 'not_found' ? 'unknown' : 'away';
}
