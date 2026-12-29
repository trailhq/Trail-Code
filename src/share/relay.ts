/**
 * What a share asks of the relay over HTTP. Every request goes to the relay
 * that made the room, and a redirect is refused: the member secret in it goes
 * nowhere else. The connection messages go over is connection.ts.
 */
import { createHash } from 'node:crypto';
import { LIVE_RELAY } from './address.js';
import type { Seat } from './room.js';

/** How every relay, however old, answers an address it doesn't have. */
const FALLBACK = /relay\. POST \/rooms/i;
const TIMEOUT_MS = 60_000;
/** For a close: with Trail asked first (cloud/shares.ts), it answers within what the pane waits for (plugin/hooks/engine.ts). */
const CLOSE_MS = 15_000;

const ask = (relayUrl: string, path: string, init: RequestInit, fetchImpl: typeof fetch) => fetchImpl(new URL(path, relayUrl), { redirect: 'error', ...init, signal: init.signal ?? AbortSignal.timeout(TIMEOUT_MS) });
const post = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

/** "ok", or a refusal the caller acts on; any other throws with the relay's words. */
export type Said = 'ok' | 'unsupported' | 'closed' | 'too big' | 'full';
async function said(res: Response): Promise<Said> {
  if (res.ok) return 'ok';
  const why = await res.text();
  if (res.status === 404 && FALLBACK.test(why)) return 'unsupported';
  if (res.status === 410) return 'closed';
  if (res.status === 413) return why === 'the share is full' ? 'full' : 'too big';
  throw new Error(why.slice(0, 200) || `the relay answered ${res.status}`);
}

export interface RelayConfig {
  /** Whether it takes public rooms, which a share's is. */
  open: boolean;
  /** The longest it keeps a share open; null when it can't end one, being older than live shares. */
  hours: number | null;
  /** Whether it keeps what a session publishes. */
  artifacts: boolean;
  /** Whether it reads a connection's credentials from headers. */
  headers: boolean;
  /** Whether it can keep a share to people with a signed pass. */
  passes: boolean;
  /** Whether it reads from a pass what its holder may ask for, and says who is let in. */
  can: boolean;
  /** For how many days at most it keeps a share to be read after its end; null when it deletes one at its end. */
  keepDays: number | null;
}

/**
 * What the relay keeps. A 404 is a relay from before it said; any other
 * failure throws, since taking it for an old one would put the credentials in
 * the address, where they end up in logs.
 */
export async function relayConfig(relayUrl: string, fetchImpl: typeof fetch = fetch): Promise<RelayConfig> {
  const res = await ask(relayUrl, '/config', {}, fetchImpl);
  if (!res.ok && res.status !== 404) throw new Error(`the relay answered ${res.status}`);
  const c: any = res.ok ? await res.json().catch(() => null) : null;
  return {
    open: !Array.isArray(c?.rooms?.visibilities) || c.rooms.visibilities.includes('public'),
    hours: Number.isInteger(c?.rooms?.shareHours) ? c.rooms.shareHours : null,
    artifacts: Boolean(c?.rooms?.artifacts),
    headers: c?.credentials === 'headers',
    passes: Number.isInteger(c?.rooms?.passes?.maxSeconds),
    can: c?.rooms?.passes?.can === true,
    keepDays: Number.isInteger(c?.rooms?.keepDays) ? c.rooms.keepDays : null,
  };
}

/** Whether the relay keeps shared pages. Asked with a room id none takes, so that asking makes nothing. */
export async function keepsShares(relayUrl: string, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  const res = await ask(relayUrl, '/rooms/probe-not-a-room/snapshot', {}, fetchImpl);
  return !(res.status === 404 && FALLBACK.test(await res.text()));
}

interface MadeRoom {
  room: string;
  token: string;
  expiresAt: number;
}
/**
 * Makes a share's room. `member`: its secret, which alone can then change or
 * close the share; the relay gets its hash. `passes`: only people with a
 * signed pass open it. `ownerKey`: the key its owner's passes are signed with.
 * `keepDays`: for how long it can be read after its end.
 *
 * An older relay leaves out what it doesn't know and makes an open room, so a
 * room that wasn't confirmed as asked for is closed again, and this throws.
 */
export async function createShareRoom(relayUrl: string, { member, hours, passes = false, ownerKey, keepDays }: { member: string; hours: number; passes?: boolean; ownerKey?: string; keepDays?: number }, fetchImpl: typeof fetch = fetch): Promise<MadeRoom> {
  const creator = createHash('sha256').update(member).digest('base64url');
  const res = await ask(relayUrl, '/rooms', post({ creator, visibility: 'public', kind: 'share', hours, ...(passes && { passes: true }), ...(ownerKey && { ownerKey }), ...(keepDays && { keep_days: keepDays }) }), fetchImpl);
  if (!res.ok) throw new Error(`the relay refused it: ${(await res.text()).slice(0, 200) || res.status}`);
  const made = (await res.json()) as MadeRoom & { passes?: unknown; ownerKey?: unknown; keepDays?: unknown };
  const closed = !passes || made.passes === true;
  const owned = !ownerKey || made.ownerKey === ownerKey;
  if (!closed || !owned || (keepDays && made.keepDays !== keepDays)) {
    await closeRoom({ relayUrl, room: made.room, member }, fetchImpl).catch(() => null);
    throw new Error(`The relay didn't confirm ${!closed ? 'that only the people you choose can open it' : !owned ? "the share's owner" : 'how long it can be read after its end'}.`);
  }
  return { room: made.room, token: made.token, expiresAt: made.expiresAt };
}

type Member = Pick<Seat, 'relayUrl' | 'room' | 'member'>;

export const uploadSnapshot = async (s: Member, data: string, fetchImpl: typeof fetch = fetch): Promise<Said> => said(await ask(s.relayUrl, `/rooms/${s.room}/snapshot`, post({ member: s.member, data }), fetchImpl));

/** The sealed invite a code opens, kept under the code's lookup. */
export const uploadCode = async (s: Member & Pick<Seat, 'token'>, { lookup, sealed }: { lookup: string; sealed: string }, fetchImpl: typeof fetch = fetch): Promise<Said> =>
  said(await ask(s.relayUrl, `/rooms/${s.room}/codes`, post({ token: s.token, member: s.member, lookup, sealed }), fetchImpl));

/** One sealed piece of a published file. */
export const putPiece = async (s: Member, file: string, n: number, bytes: Uint8Array, fetchImpl: typeof fetch = fetch): Promise<Said> =>
  said(await ask(s.relayUrl, `/rooms/${s.room}/artifacts/pieces/${file}/${n}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Coffeehouse-Member-Secret': s.member }, body: new Uint8Array(bytes) }, fetchImpl));

/** The sealed list of what was published, and the files the relay is to keep. */
export const putArtifacts = async (s: Member, { data, keep }: { data: string; keep: string[] }, fetchImpl: typeof fetch = fetch): Promise<Said> =>
  said(await ask(s.relayUrl, `/rooms/${s.room}/artifacts`, post({ member: s.member, data, keep }), fetchImpl));

/** Ends the share: its page, its messages and its code go. One already closed is closed. */
export async function closeRoom(s: Member, fetchImpl: typeof fetch = fetch): Promise<'ok' | 'unsupported'> {
  const how = await said(await ask(s.relayUrl, `/rooms/${s.room}/close`, { ...post({ member: s.member }), signal: AbortSignal.timeout(CLOSE_MS) }, fetchImpl));
  return how === 'unsupported' ? how : 'ok';
}

const NETWORK = /fetch failed|ECONNREFUSED|ECONNRESET|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|UND_ERR_|network error|timed? ?out/i;
/** Why the relay couldn't be asked, for a person: "fetch failed" tells nobody anything. A bug is said as it is. */
export function relayTrouble(err: unknown, relayUrl: string): string {
  const e = err as { name?: string; message?: string; cause?: { code?: string; message?: string } };
  const why = String(e?.message ?? err);
  const network = e?.name === 'AbortError' || e?.name === 'TimeoutError' || NETWORK.test(why) || NETWORK.test(String(e?.cause?.code ?? e?.cause?.message ?? ''));
  if (!network) return why;
  const where = new URL(relayUrl).origin === LIVE_RELAY ? '' : ` (${new URL(relayUrl).host})`;
  return `Trail couldn't reach its server${where}. Check your connection and try again.`;
}
