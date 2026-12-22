/**
 * What a shared session published, on its way to its page: each kept file
 * (artifact-keep.ts) sealed with the page's key and put on the relay in
 * pieces, then one sealed list of what there is, the only thing the page goes
 * by. A version is named there only once all of it is up, so the page never
 * reads half of one; until then the last whole one stays, marked as having a
 * newer one coming.
 *
 * <share folder>/artifacts/sent.json keeps how far that got, so a restart
 * goes on where it stopped.
 */
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { readJsonSafe, writePrivate } from '../util/private-fs.js';
import { blobFile, keptState, type Item } from './artifact-keep.js';
import type { Share } from './records.js';
import type { Said } from './relay.js';
import { sealList, sealPiece } from './seal.js';

/** A piece before it is sealed, as the relay takes them. */
export const PIECE = 1_500_000;
const FIRST_WAIT_MS = 2000;
const MAX_WAIT_MS = 60_000;
/** A relay that keeps no artifacts is asked again after this: it may be updated while the share is open. */
const ASK_AGAIN_MS = 10 * 60_000;

/** One file by the id the relay knows it by, its next piece and how many there are. */
interface Up {
  file: string;
  next: number;
  pieces: number;
}
interface Listed {
  v: number;
  entry: string;
  files: { path: string; type: string; size: number; file: string; pieces: number }[];
}
interface Sent {
  /** The list's number, and a hash of what the last one said. */
  n: number;
  last: string | null;
  /** By content; and by artifact, the last version that is all there. */
  files: Record<string, Up>;
  up: Record<string, Listed>;
}

/** What sending needs of the relay. */
export interface ArtifactRelay {
  config(): Promise<{ artifacts?: unknown } | null>;
  putPiece(file: string, n: number, bytes: Uint8Array): Promise<Said>;
  putList(list: { data: string; keep: string[] }): Promise<Said>;
}
type Sending = Pick<Share, 'room' | 'folder' | 'pageKey'>;

const sentFile = (share: Sending) => path.join(share.folder, 'artifacts', 'sent.json');
const save = (share: Sending, sent: Sent) => writePrivate(sentFile(share), JSON.stringify(sent));

/** By room, what this process knows of its relay. */
const relays = new Map<string, { takes?: boolean; askAt?: number; until?: number; wait?: number; closed?: boolean }>();

/**
 * One pass: sends what is new, and nothing when nothing is. Throws when the
 * relay can't be reached or has no room left; the next passes then wait, 2
 * seconds and twice as long each time, up to a minute.
 */
export async function sendArtifacts({ share, api, now = Date.now() }: { share: Sending; api: ArtifactRelay; now?: number }): Promise<void> {
  const relay = relays.get(share.room) ?? {};
  relays.set(share.room, relay);
  if (relay.closed || now < (relay.until ?? 0) || !keptState(share).items.length) return;
  try {
    if (relay.takes !== true) {
      if (now < (relay.askAt ?? 0)) return;
      relay.takes = Boolean((await api.config())?.artifacts);
    }
    const said = relay.takes ? await pass(share, api) : 'unsupported';
    if (said === 'closed') relay.closed = true;
    else if (said === 'unsupported') Object.assign(relay, { takes: false, askAt: now + ASK_AGAIN_MS });
    else if (said !== 'ok') throw new Error(`the share is ${said}`);
    Object.assign(relay, { until: 0, wait: 0 });
  } catch (err) {
    relay.wait = Math.min(MAX_WAIT_MS, relay.wait ? relay.wait * 2 : FIRST_WAIT_MS);
    relay.until = now + relay.wait;
    throw err;
  }
}

const isUp = (f: Up | undefined) => f !== undefined && f.next >= f.pieces;

async function pass(share: Sending, api: ArtifactRelay): Promise<Said> {
  const sent: Sent = { n: 0, last: null, files: {}, up: {}, ...readJsonSafe<Partial<Sent>>(sentFile(share)) };
  for (;;) {
    const { items } = keptState(share);
    note(sent, items);
    const list = items.map((i) => listed(i, sent));
    // Everything named, and everything on its way.
    const keep = [...new Set([...Object.values(sent.files), ...Object.values(sent.up).flatMap((s) => s.files)].map((f) => f.file))].sort();
    const hash = createHash('sha256').update(JSON.stringify([list, keep])).digest('hex');
    if (hash !== sent.last) {
      const n = sent.n + 1;
      const said = await api.putList({ data: await sealList({ v: 1, n, items: list }, share.pageKey, share.room), keep });
      if (said !== 'ok') return said;
      Object.assign(sent, { n, last: hash });
      save(share, sent);
    }
    const next = [...items].sort((a, b) => b.last - a.last).flatMap((i) => i.shown?.files ?? []).find((f) => !isUp(sent.files[f.sha]));
    if (!next) return 'ok';
    const said = await sendFile(share, api, sent, next.sha);
    if (said !== 'ok') return said;
  }
}

/** An id for each file to be shown, and none for one that no longer is. */
function note(sent: Sent, items: Item[]): void {
  const files: Sent['files'] = {};
  for (const f of items.flatMap((i) => i.shown?.files ?? [])) files[f.sha] = sent.files[f.sha] ?? { file: randomBytes(16).toString('base64url'), next: 0, pieces: Math.max(1, Math.ceil(f.size / PIECE)) };
  sent.files = files;
  const up: Sent['up'] = {};
  for (const { id, shown } of items) {
    if (!shown) continue;
    if (shown.files.every((f) => isUp(files[f.sha]))) {
      up[id] = { v: shown.v, entry: shown.entry, files: shown.files.map(({ path: name, type, size, sha }) => ({ path: name, type, size, file: files[sha]!.file, pieces: files[sha]!.pieces })) };
    } else if (sent.up[id]) up[id] = sent.up[id];
  }
  sent.up = up;
}

function listed(item: Item, sent: Sent) {
  const shown = sent.up[item.id];
  const coming = item.state === 'ok' && shown?.v !== item.v;
  return { id: item.id, title: item.title.slice(0, 200), v: item.v, at: item.at, state: coming ? 'coming' : item.state, ...(shown && { shown }) };
}

/** "ok" also when it is no longer wanted: the next look at the list decides. */
async function sendFile(share: Sending, api: ArtifactRelay, sent: Sent, sha: string): Promise<Said> {
  const wanted = () => keptState(share).items.some((i) => i.shown?.files.some((f) => f.sha === sha));
  let data: Buffer;
  try {
    data = readFileSync(blobFile(share, sha));
  } catch (err) {
    if (!wanted()) return 'ok';
    throw err;
  }
  const f = sent.files[sha]!;
  while (f.next < f.pieces) {
    if (!wanted()) return 'ok';
    const n = f.next;
    const said = await api.putPiece(f.file, n, await sealPiece(data.subarray(n * PIECE, (n + 1) * PIECE), share.pageKey, { room: share.room, file: f.file, n, of: f.pieces }));
    if (said !== 'ok') return said;
    f.next = n + 1;
    save(share, sent);
  }
  return 'ok';
}
