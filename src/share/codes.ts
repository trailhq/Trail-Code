/**
 * The short code in a share's link, like K7QM-4XPA-9RTW-HD3F: 16 characters
 * of Crockford base32, 80 bits.
 *
 * The relay is given the code's lookup and what the page needs (the room, its
 * token and key, the page's key) sealed under another key. Both come from one
 * scrypt call on the code, so whoever holds the lookups pays scrypt for every
 * guess. The relay never sees the code.
 */
import { randomBytes, scrypt as scryptCb } from 'node:crypto';
import { decrypt, encrypt } from './seal.js';
import { cleanLabel, isPlainName } from './names.js';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/** On the wire, like the strings in seal.ts. */
const CONTEXT = 'coffeehouse-code';
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

/** What a code opens. */
export interface Invite {
  relayUrl: string;
  room: string;
  token: string;
  key: string;
  /** Who shared it, and what it is about. */
  by?: string;
  house?: string;
  /** The key the page's snapshot opens with. */
  snapshotKey?: string;
  expiresAt?: number;
}

export function newCode(): string {
  // 80 bits, five at a time.
  let bits = 0n;
  for (const b of randomBytes(10)) bits = (bits << 8n) | BigInt(b);
  let out = '';
  for (let i = 15; i >= 0; i--) out += ALPHABET[Number((bits >> BigInt(i * 5)) & 31n)];
  return out.match(/.{4}/g)!.join('-');
}

/** The 16 characters of a code as typed: case, spaces and dashes don't matter, I and L read as 1 and O as 0. */
function sixteenOf(code: string): string {
  const chars = code.replace(/[\s-]/g, '').toUpperCase().replace(/[IL]/g, '1').replace(/O/g, '0');
  if (chars.length !== 16 || [...chars].some((c) => !ALPHABET.includes(c))) throw new Error("that isn't a share's code");
  return chars;
}

/** The lookup is the first half of one scrypt output, the sealing key the second. */
async function codeKeys(code: string): Promise<{ lookup: string; key: string }> {
  const sixteen = sixteenOf(code);
  const both = await new Promise<Buffer>((resolve, reject) => scryptCb(sixteen, CONTEXT, 64, SCRYPT, (err, out) => (err ? reject(err) : resolve(out))));
  return { lookup: both.subarray(0, 32).toString('base64url'), key: both.subarray(32).toString('base64url') };
}

export const codeLookup = async (code: string): Promise<string> => (await codeKeys(code)).lookup;

export async function sealInvite(
  code: string,
  seat: Pick<Invite, 'relayUrl' | 'room' | 'token' | 'key'>,
  about: { by?: string | null; house?: string | null; snapshotKey?: string | null; expiresAt?: number | null } = {},
): Promise<string> {
  const house = cleanLabel(about.house);
  return encrypt(
    (await codeKeys(code)).key,
    {
      u: seat.relayUrl,
      r: seat.room,
      t: seat.token,
      k: seat.key,
      ...(isPlainName(about.by) && { b: about.by }),
      ...(house && { h: house }),
      ...(about.snapshotKey && { s: about.snapshotKey }),
      ...(Number.isFinite(about.expiresAt) && { e: about.expiresAt }),
    },
    CONTEXT,
  );
}

export async function openInvite(code: string, sealed: string): Promise<Invite> {
  const refused = () => new Error("this code doesn't open the share");
  const o = await decrypt((await codeKeys(code)).key, sealed, CONTEXT).catch(() => {
    throw refused();
  });
  if (![o?.u, o?.r, o?.t, o?.k].every((v) => typeof v === 'string' && v)) throw refused();
  const house = cleanLabel(o.h);
  return {
    relayUrl: o.u,
    room: o.r,
    token: o.t,
    key: o.k,
    ...(isPlainName(o.b) && { by: o.b as string }),
    ...(house && { house }),
    ...(typeof o.s === 'string' && /^[A-Za-z0-9_-]{43}$/.test(o.s) && { snapshotKey: o.s }),
    ...(Number.isFinite(o.e) && { expiresAt: o.e }),
  };
}
