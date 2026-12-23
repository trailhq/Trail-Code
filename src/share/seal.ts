/**
 * How a shared session is sealed: AES-256-GCM, the 12-byte IV before the
 * ciphertext, with additional data that says what each thing is and where it
 * belongs. The relay keeps only what these return.
 *
 * The strings below are on the wire: the relay and every page that opens a
 * share use the same ones, so changing one breaks links already sent.
 */
import { webcrypto } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';

const { subtle } = webcrypto;
const encode = (text: string) => new TextEncoder().encode(text);

const SNAPSHOT = 'coffeehouse-snapshot/v1';
/** Which piece of which file a sealed piece is, so one can't stand in for another. */
export interface Place {
  room: string;
  file: string;
  n: number;
  of: number;
}
const pieceOf = ({ room, file, n, of }: Place) => `coffeehouse-artifact/v1|${room}|${file}|${n}|${of}`;
const listOf = (room: string) => `coffeehouse-artifacts/v1|${room}`;

export function newKey(): string {
  return Buffer.from(webcrypto.getRandomValues(new Uint8Array(32))).toString('base64url');
}

async function importKey(key: string) {
  const raw = Buffer.from(key, 'base64url');
  if (raw.length !== 32) throw new Error('a key is 32 bytes');
  return subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

async function seal(plain: Uint8Array, key: string, context: string): Promise<Buffer> {
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const cipher = await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encode(context) }, await importKey(key), new Uint8Array(plain));
  return Buffer.concat([iv, new Uint8Array(cipher)]);
}

async function open(sealed: Uint8Array, key: string, context: string): Promise<Buffer> {
  const bytes = new Uint8Array(sealed);
  if (bytes.length < 13) throw new Error('too short to be sealed');
  return Buffer.from(await subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12), additionalData: encode(context) }, await importKey(key), bytes.subarray(12)));
}

const text = (sealed: Buffer) => sealed.toString('base64url');
const bytes = (sealed: string) => Buffer.from(sealed, 'base64url');
const zipped = (value: unknown) => gzipSync(Buffer.from(JSON.stringify(value), 'utf8'));
const unzipped = (plain: Buffer) => JSON.parse(gunzipSync(plain).toString('utf8'));

/** One message, sealed for `context`: the room it is for. */
export const encrypt = async (key: string, message: unknown, context: string): Promise<string> => text(await seal(encode(JSON.stringify(message)), key, context));
export const decrypt = async (key: string, payload: string, context: string): Promise<any> => JSON.parse((await open(bytes(payload), key, context)).toString('utf8'));

/** The page, gzipped then sealed. `key`: the one its link holds, when the page is brought up to date. */
export async function sealSnapshot(snapshot: unknown, key: string = newKey()): Promise<{ data: string; key: string }> {
  return { data: text(await seal(zipped(snapshot), key, SNAPSHOT)), key };
}
export const openSnapshot = async (data: string, key: string): Promise<any> => unzipped(await open(bytes(data), key, SNAPSHOT));

/** What the session published, sealed with the page's key: files in pieces, and the list that names them. */
export const sealPiece = (piece: Uint8Array, key: string, place: Place): Promise<Buffer> => seal(piece, key, pieceOf(place));
export const openPiece = (sealed: Uint8Array, key: string, place: Place): Promise<Buffer> => open(sealed, key, pieceOf(place));
export const sealList = async (list: unknown, key: string, room: string): Promise<string> => text(await seal(zipped(list), key, listOf(room)));
export const openList = async (data: string, key: string, room: string): Promise<any> => unzipped(await open(bytes(data), key, listOf(room)));
