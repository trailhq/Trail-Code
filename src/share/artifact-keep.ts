/**
 * This computer's own copy of what a shared session publishes, which its page
 * is sent (artifact-send.ts). A session often deletes the files right after it
 * publishes them, so they are copied the moment the call succeeds
 * (catchFiles, from the session's hook), and each later publish is put on top
 * of what is kept, as claude.ai does with its own copy.
 *
 * Only what was published is kept: a file read later than its publish counts
 * only if it hasn't changed since. A version that can't be put together, or
 * that looks like it holds a key, isn't shown; the last good one stays up.
 *
 * <share folder>/artifacts/
 *   caught/<files' hash>-<time>/0, 1, …   copied by the hook, used once
 *   blobs/<sha256>                        the kept files, once each
 *   state.json                            Kept
 *   told.json                             how many notices the session was told
 */
import { isUtf8 } from 'node:buffer';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { readJsonSafe, writePrivate } from '../util/private-fs.js';
import { PAGE, type Publish, type PublishCall } from './artifact-publish.js';
import { heldFor } from './clean.js';
import { shares, type Share } from './records.js';

/** What the relay takes. In an object so a test can lower one. */
export const LIMITS = { artifact: 20_000_000, share: 100_000_000, files: 200 };
const CAUGHT_FOR_MS = 10 * 60_000;

const TYPES: Record<string, string> = {
  html: 'text/html', htm: 'text/html', svg: 'image/svg+xml', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript',
  json: 'application/json', md: 'text/markdown', txt: 'text/plain', csv: 'text/csv', xml: 'application/xml',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon',
  mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', wasm: 'application/wasm',
};
const typeOf = (name: string) => TYPES[path.extname(name).slice(1).toLowerCase()] ?? 'application/octet-stream';
/** Whether to look in it for keys: all but what is really a picture, a sound or the like, whatever its name says. */
const hasText = (type: string, data: Buffer) => !/^(?:image\/(?!svg)|video|audio|font|application\/wasm)/.test(type) || isUtf8(data);
/** Pictures, sounds and fonts written into a page: no text anyone put there. */
const EMBEDDED = /data:(?:image|video|audio|font|application)\/[\w.+-]+;base64,[A-Za-z0-9+/=]*/g;

export interface KeptFile {
  path: string;
  type: string;
  size: number;
  /** null: what it holds isn't known here. */
  sha: string | null;
  big?: true;
  holds?: string;
}
export interface ShownFile {
  path: string;
  type: string;
  size: number;
  sha: string;
}
export interface Item {
  id: string;
  title: string;
  v: number;
  at: number;
  /**
   * How the newest version stands: "held" looks like it holds a key, "gone"
   * can't be put together here, "type" runs only on claude.ai, "dropped" gave
   * way to a newer one.
   */
  state: 'ok' | 'held' | 'big' | 'gone' | 'type' | 'dropped';
  claudeVersion: string | null;
  type?: true;
  files: KeptFile[];
  /** The last good version. */
  shown: { v: number; entry: string; files: ShownFile[] } | null;
  /** When it was last updated, in publishes. */
  last: number;
}
/** done: how many publishes were looked at. rest: published, but not on the page. */
export interface Kept {
  done: number;
  items: Item[];
  rest: Item[];
  notices: string[];
}

type Folder = Pick<Share, 'folder'>;
const dirOf = (share: Folder) => path.join(share.folder, 'artifacts');
export const blobFile = (share: Folder, sha: string): string => path.join(dirOf(share), 'blobs', sha);
const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
const listHash = (files: PublishCall['files']) => sha256(JSON.stringify(files.map((f) => [f.as, f.path]))).slice(0, 32);
const makeDir = (dir: string) => fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

const fileAt = (file: string) => {
  const s = fs.statSync(file, { throwIfNoEntry: false });
  return s?.isFile() ? s : null;
};

export const sharedBy = (home: string, session: string | null | undefined): Share[] => (session ? shares(home).filter((s) => s.session === session) : []);

/** Copies the files a session has just published, if it is one being shared. One too big is left: only its size is needed. */
export function catchFiles(home: string, session: string, files: PublishCall['files'], now = Date.now()): boolean {
  const mine = files.length && files.length <= LIMITS.files ? sharedBy(home, session) : [];
  for (const share of mine) {
    const dir = path.join(dirOf(share), 'caught', `${listHash(files)}-${now}`);
    const tmp = `${dir}.tmp`;
    makeDir(tmp);
    files.forEach((f, i) => {
      const s = fileAt(f.path);
      if (!s || s.size > LIMITS.artifact) return;
      fs.copyFileSync(f.path, path.join(tmp, String(i)));
      fs.chmodSync(path.join(tmp, String(i)), 0o600);
    });
    fs.renameSync(tmp, dir);
  }
  return mine.length > 0;
}

function caughtDirs(share: Folder): { name: string; hash: string; at: number }[] {
  const dir = path.join(dirOf(share), 'caught');
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .map((name) => ({ name, hash: name.split('-')[0]!, at: Number(name.split('-')[1]) }))
    .filter((c) => Number.isFinite(c.at))
    .sort((a, b) => a.at - b.at);
}

export const keptState = (share: Folder): Kept => ({ done: 0, items: [], rest: [], notices: [], ...readJsonSafe<Partial<Kept>>(path.join(dirOf(share), 'state.json')) });

/** A name inside the artifact, or null for one that would leave it. */
function nameOf(as: unknown): string | null {
  const name = path.posix.normalize(String(as).replace(/^(?:\.?\/)+/, ''));
  return name && name !== '.' && !name.startsWith('..') && !/[\\\0]/.test(name) ? name : null;
}
const unknown = (name: string): KeptFile => ({ path: name, type: typeOf(name), size: 0, sha: null });

function keepBytes(share: Folder, name: string, data: Buffer): KeptFile {
  if (data.length > LIMITS.artifact) return { ...unknown(name), size: data.length, big: true };
  const sha = sha256(data);
  const file = blobFile(share, sha);
  if (!fs.existsSync(file)) {
    makeDir(path.dirname(file));
    fs.writeFileSync(`${file}.tmp`, data, { mode: 0o600 });
    fs.renameSync(`${file}.tmp`, file);
  }
  const type = typeOf(name);
  const holds = heldFor(hasText(type, data) ? `${name}\n${data.toString('utf8').replace(/\0/g, '').replace(EMBEDDED, '')}` : name);
  return { path: name, type, size: data.length, sha, ...(holds && { holds }) };
}

/** The published files' own bytes: as the hook caught them, else from disk when they haven't changed since. */
function published(share: Folder, p: Publish): KeptFile[] {
  const hash = listHash(p.call.files);
  const caught = caughtDirs(share).find((c) => c.hash === hash && c.at >= p.askedAt);
  const dir = caught && path.join(dirOf(share), 'caught', caught.name);
  const got = p.call.files.map((f, i) => {
    const name = nameOf(f.as);
    if (!name) return unknown(String(f.as));
    const copy = dir && path.join(dir, String(i));
    if (copy && fileAt(copy)) return keepBytes(share, name, fs.readFileSync(copy));
    const s = fileAt(f.path);
    if (!s || s.ctimeMs > p.at) return unknown(name);
    if (s.size > LIMITS.artifact) return { ...unknown(name), size: s.size, big: true as const };
    return keepBytes(share, name, fs.readFileSync(f.path));
  });
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
  return got;
}

/** The kept text with the call's replacements made in order, each found exactly once as claude.ai requires, or null. */
function edited(share: Folder, file: KeptFile | undefined, edits: NonNullable<PublishCall['edits']>): Buffer | null {
  if (!file?.sha) return null;
  let text = fs.readFileSync(blobFile(share, file.sha), 'utf8');
  for (const e of edits) {
    if (typeof e?.old_text !== 'string' || !e.old_text || typeof e.new_text !== 'string') return null;
    const at = text.indexOf(e.old_text);
    if (at < 0 || text.indexOf(e.old_text, at + 1) >= 0) return null;
    text = text.slice(0, at) + e.new_text + text.slice(at + e.old_text.length);
  }
  return Buffer.from(text, 'utf8');
}

/** The artifact's files after one publish. */
function filesAfter(share: Folder, item: Item, { call, ...p }: Publish): KeptFile[] {
  // Changed elsewhere in between: what is kept isn't what this one was put on top of.
  const elsewhere = call.base && item.claudeVersion && call.base !== item.claudeVersion;
  const before = call.replace ? [] : item.files.map((f) => (elsewhere ? { ...f, sha: null } : f));
  const files = new Map(before.map((f) => [f.path, f]));
  for (const r of call.remove) files.delete(nameOf(r) ?? '');
  if (call.how === 'content') files.set(PAGE, keepBytes(share, PAGE, Buffer.from(call.content ?? '', 'utf8')));
  else if (call.how === 'edits') {
    const name = nameOf(call.path) ?? PAGE;
    const now = edited(share, files.get(name), call.edits ?? []);
    files.set(name, now ? keepBytes(share, name, now) : unknown(name));
  } else if (call.files.length > LIMITS.files) return call.files.map((f) => ({ ...unknown(String(f.as)), big: true }));
  else for (const f of published(share, { call, ...p })) files.set(f.path, f);
  return [...files.values()];
}

function stateOf({ type, files }: Item): Item['state'] {
  if (type) return 'type';
  if (files.some((f) => f.big) || files.length > LIMITS.files || files.reduce((n, f) => n + f.size, 0) > LIMITS.artifact) return 'big';
  if (!files.length || files.some((f) => !f.sha)) return 'gone';
  return files.some((f) => f.holds) ? 'held' : 'ok';
}

const entryOf = (files: KeptFile[]) => (files.find((f) => f.path === PAGE) ?? files.find((f) => f.type === 'text/html') ?? files[0]!).path;

function take(share: Pick<Share, 'folder' | 'stream'>, state: Kept, p: Publish): void {
  const known = state.items.find((i) => i.id === p.id) ?? state.rest.find((i) => i.id === p.id);
  const item: Item = known ?? { id: p.id, title: p.title, v: 0, at: 0, state: 'gone', claudeVersion: null, files: [], shown: null, last: 0 };
  if (!known) state.rest.push(item);
  if (p.call.how === 'type') item.type = true;
  item.files = item.type ? [] : filesAfter(share, item, p);
  item.claudeVersion = p.version;
  // Not on the page: kept for what is published on top of it, and not shown.
  if (p.entry === null || share.stream.withheld?.includes(`${p.id}.${p.v}`)) return;
  if (state.rest.includes(item)) {
    state.rest = state.rest.filter((i) => i !== item);
    state.items.push(item);
  }
  Object.assign(item, { title: p.title, v: p.v, at: p.at, state: stateOf(item), last: state.done });
  if (item.state === 'ok') item.shown = { v: p.v, entry: entryOf(item.files), files: item.files.map(({ path: name, type, size, sha }) => ({ path: name, type, size, sha: sha! })) };
  if (item.state === 'held') {
    const f = item.files.find((x) => x.holds)!;
    state.notices.push(`"${item.title}" isn't shown to the people in your shared session: ${heldFor(f.path) ? 'one of its files' : f.path} looks like it holds ${f.holds}.`);
  }
  makeRoom(state, item);
}

/** Past the share's size, the artifact updated longest ago gives way. */
function makeRoom(state: Kept, newest: Item): void {
  const size = () => state.items.reduce((n, i) => n + (i.shown?.files.reduce((k, f) => k + f.size, 0) ?? 0), 0);
  while (size() > LIMITS.share) {
    const oldest = state.items.filter((i) => i.shown && i !== newest).sort((a, b) => a.last - b.last)[0];
    if (!oldest) return;
    Object.assign(oldest, { state: 'dropped', shown: null, files: oldest.files.map((f) => ({ ...f, sha: null })) });
  }
}

function tidy(share: Folder, state: Kept, now: number): void {
  const used = new Set([...state.items, ...state.rest].flatMap((i) => [...i.files, ...(i.shown?.files ?? [])].map((f) => f.sha)));
  const blobs = path.join(dirOf(share), 'blobs');
  for (const f of fs.existsSync(blobs) ? fs.readdirSync(blobs) : []) if (!used.has(f)) fs.rmSync(path.join(blobs, f), { force: true });
  for (const c of caughtDirs(share)) if (now - c.at > CAUGHT_FOR_MS) fs.rmSync(path.join(dirOf(share), 'caught', c.name), { recursive: true, force: true });
}

/** Brings the copies up to date with the session's publishes, each looked at once, and gives what is kept. */
export function keepPublishes(share: Pick<Share, 'folder' | 'stream'>, publishes: Publish[], now = Date.now()): Kept {
  const state = keptState(share);
  if (publishes.length <= state.done) return state;
  makeDir(dirOf(share));
  for (; state.done < publishes.length; state.done++) take(share, state, publishes[state.done]!);
  writePrivate(path.join(dirOf(share), 'state.json'), JSON.stringify(state));
  tidy(share, state, now);
  return keptState(share);
}

/**
 * What this session hasn't yet been told was held back from its share, each
 * once. Counted in a file of its own: the server writes state.json, and the
 * session's hooks read this.
 */
export function takeNotices(home: string, session: string): string[] {
  return sharedBy(home, session).flatMap((share) => {
    const { notices } = keptState(share);
    const file = path.join(dirOf(share), 'told.json');
    const told = Number(readJsonSafe<number>(file)) || 0;
    if (notices.length <= told) return [];
    writePrivate(file, String(notices.length));
    return notices.slice(told);
  });
}
