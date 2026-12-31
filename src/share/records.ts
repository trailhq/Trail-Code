/**
 * What this computer keeps of the sessions a person shared, in
 * `~/.trail/live-shares/`, readable by them alone:
 *
 *   shares.json            one record a share (Share)
 *   links.json             which Claude Code session each belongs to (links.ts)
 *   closing.json           closed shares whose deletion isn't done everywhere yet, and ones being made (closing.ts)
 *   ended.json             shares whose time is up, by what closing them needs, while they can be read (ending.ts)
 *   calls.json             which session a share_session call came from
 *   shown.json, previews/  what a preview showed
 *   share-<topic>-<room>/  one share: its room (room.ts), page.json, artifacts/
 */
import { createHash } from 'node:crypto';
import { rmSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { readJsonSafe, trailPath, withLock, writePrivate } from '../util/private-fs.js';
import type { Seat } from './room.js';
import type { Audience } from '../cloud/shares.js';

export const shareHome = (env: NodeJS.ProcessEnv = process.env): string => trailPath(env, 'live-shares');

/** How far the session's transcript has been sent (stream.ts). */
export interface Stream {
  transcript: string;
  repoDir: string | null;
  /** The entry the stream begins with; what was before it is in page.json. */
  start: number;
  sent: number;
  sentAt: number;
  turns: number;
  /** The turn that shared is still going, or just over: none of it is sent. */
  skipTurn?: boolean;
  /** Publishes (as "a1.2") the page leaves out. */
  withheld?: string[];
  stopped?: boolean;
  /** A turn ended whose page isn't up yet. */
  pageDue?: boolean;
  /** The transcript's size when all of it had been sent. */
  size?: number | null;
}

export interface Share {
  room: string;
  relayUrl: string;
  member: string;
  folder: string;
  /** The Claude Code session that was shared, and the name visitors see. */
  session: string;
  /** Its id in the Claude app, where the person shared it from there with one press. */
  app?: string;
  name: string;
  topic: string;
  link: string;
  createdAt: number;
  expiresAt: number;
  /** Until when it can be read after that, by whoever is let in. Absent in one that is deleted at its end. */
  keptUntil?: number;
  /** What its page is called now, and what Trail was last told it is (title.ts). */
  title?: string;
  savedTitle?: string;
  pageKey: string;
  stream: Stream;
  /** When each turn of the last hour was started for a visitor. */
  answered?: number[];
  /** The questions whose visitors were told the session is closed, and when they were last told of the limit. */
  told?: number[];
  limitToldAt?: number;
  /** Who can open it. Absent when it was made with no Trail account. */
  audience?: Audience;
  /** Private until its owner opens it on its page, where who is let in and what they may ask for is set (access.ts). It has no audience. */
  access?: true;
  /** In such a share: the person turned full access off here. */
  fullRefused?: true;
  /** Its registration with Trail: its id there, the Trail, the workspace's id and name, and the account it is under. */
  cloud?: { id: string; url: string; workspace: string; name: string; account?: string };
  /** The key its owner's passes are signed with: without one, nobody manages it from the web. */
  ownerKey?: string;
  /** Removed from it, by name. What they write waits for nobody until they are let back in. */
  removed?: string[];
}

/** Runs `fn` under the file's lock; throws when another process keeps it. */
export function locked<T>(file: string, fn: () => T): T {
  const got = withLock(file, fn, 5000);
  if (!got.ok) throw new Error(`${path.basename(file)} is busy`);
  return got.value;
}

const sharesFile = (home: string) => path.join(home, 'shares.json');

export function shares(home: string): Share[] {
  const list = readJsonSafe<unknown>(sharesFile(home));
  return Array.isArray(list) ? list.filter((s) => s && typeof s.room === 'string' && typeof s.folder === 'string') : [];
}
export const shareOf = (home: string, room: string): Share | null => shares(home).find((s) => s.room === room) ?? null;

const changeShares = (home: string, fn: (list: Share[]) => Share[]) => locked(sharesFile(home), () => writePrivate(sharesFile(home), JSON.stringify(fn(shares(home)), null, 2)));

export const saveShare = (home: string, share: Share): void =>
  changeShares(home, (list) => (list.some((s) => s.room === share.room) ? list.map((s) => (s.room === share.room ? share : s)) : [...list, share]));

/** Changes one share's record; nothing when it is gone. */
export function updateShare(home: string, room: string, fn: (s: Share) => Share): void {
  if (shareOf(home, room)) changeShares(home, (list) => list.map((s) => (s.room === room ? fn(s) : s)));
}
export const dropShare = (home: string, room: string): void => changeShares(home, (list) => list.filter((s) => s.room !== room));

const REMOVE_TRIES = 5;
/**
 * Removes a share's folder, and nothing that isn't one of `home`'s. Another
 * process may still write there until it sees that the share is over, so it is
 * tried a few times, each listing the folder anew (Node 20's own `maxRetries`
 * doesn't). Never throws: by now the share is closed. What stays, or is written
 * after this, goes when a share server next starts an hour or more later
 * (runner.ts, `tidy`).
 */
export function removeFolder(home: string, folder: string): void {
  if (path.dirname(path.resolve(folder)) !== path.resolve(home) || !path.basename(folder).startsWith('share-')) return;
  for (let i = 0; i < REMOVE_TRIES; i++) {
    try {
      return rmSync(folder, { recursive: true, force: true });
    } catch {
      // Written to in the middle, or held open.
    }
  }
}

/** share-<a few words of the topic>-<six of the room's id>. */
export function shareFolderName(topic: string, room: string): string {
  let slug = '';
  for (const w of topic.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)) {
    if ((slug ? slug.length + 1 : 0) + w.length > 30) break;
    slug = slug ? `${slug}-${w}` : w;
  }
  return ['share', slug, room.slice(0, 6)].filter(Boolean).join('-');
}

// ---- Which session a share call comes from ----
//
// The session's own hook notes it just before the call, under the call's topic
// and summary. It can't be put in the call: Claude Code's auto mode refuses a
// call whose input a hook changed. And it is never asked of the agent, which
// could name another file to publish.

const CALL_MS = 10 * 60_000;
const CALLS_KEPT = 20;
type Kept<T> = Record<string, T & { at: number }>;
const kept = <T>(file: string): Kept<T> => {
  const all = readJsonSafe<Kept<T>>(file);
  return all && typeof all === 'object' && !Array.isArray(all) ? all : {};
};
/** Adds one to a file of dated notes, and drops those past `ms` and all but the newest. */
function keep<T extends object>(file: string, key: string, value: T, ms: number, now: number): void {
  locked(file, () => {
    const rest = Object.entries(kept<T>(file)).filter(([k, v]) => k !== key && now - (v?.at ?? 0) < ms);
    const newest = rest.sort((a, b) => b[1].at - a[1].at).slice(0, CALLS_KEPT - 1);
    writePrivate(file, JSON.stringify(Object.fromEntries([[key, { ...value, at: now }], ...newest])));
  });
}

/**
 * What the session's own hook found before the call: that a private share can
 * be made here (`private`), and whom the person named, for its page to fill in.
 * Never read from the agent's call. An older Trail's server knows no
 * `private` and makes nothing of it.
 */
export interface Chosen {
  private?: true;
  propose?: string[];
}
const chosen = ({ private: closed, propose }: Chosen): Chosen => ({ ...(closed === true && { private: true as const }), ...(Array.isArray(propose) && { propose: propose.filter((p) => typeof p === 'string') }) });
export interface CallText {
  topic: unknown;
  summary: unknown;
}
export function callKey({ topic, summary }: CallText): string {
  const t = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  return createHash('sha256').update(JSON.stringify([t(topic), t(summary)])).digest('base64url');
}

/** A session, as Claude Code tells its hooks: its id, its transcript and its folder. */
export interface CallSession {
  session: string;
  transcript: string;
  cwd: string;
}
const callsFile = (home: string) => path.join(home, 'calls.json');
export const noteCall = (home: string, { topic, summary, session, transcript, cwd, private: closed, propose }: CallText & CallSession & Chosen, now = Date.now()): void =>
  keep(callsFile(home), callKey({ topic, summary }), { session, transcript, cwd, private: closed, propose }, CALL_MS, now);

export function sessionOfCall(home: string, call: CallText, now = Date.now()): (CallSession & Chosen) | null {
  const v = kept<CallSession & Chosen>(callsFile(home))[callKey(call)];
  if (!v || now - v.at >= CALL_MS || ![v.session, v.transcript, v.cwd].every((x) => typeof x === 'string' && x)) return null;
  return { session: v.session, transcript: v.transcript, cwd: v.cwd, ...chosen(v) };
}

/** Whether `file` is a Claude Code transcript: anything else is never read, so it can't be published. */
export function transcriptAllowed(file: unknown, { env = process.env, home = homedir() }: { env?: NodeJS.ProcessEnv; home?: string } = {}): file is string {
  if (typeof file !== 'string' || !path.isAbsolute(file) || !file.endsWith('.jsonl')) return false;
  const rel = path.relative(path.resolve(env.CLAUDE_CONFIG_DIR?.trim() || path.join(home, '.claude'), 'projects'), path.resolve(file));
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

// ---- What a preview showed, so that its yes shares exactly that ----

const PREVIEW_MS = 30 * 60_000;
export interface Shown extends Chosen {
  /** How many of the session's entries there were. */
  count: number;
  dropOutside: boolean;
  name: string;
  hours: number;
}
const shownFile = (home: string) => path.join(home, 'shown.json');
export const notePreview = (home: string, key: string, session: string, shown: Shown, now = Date.now()): void => keep(shownFile(home), `${session}:${key}`, shown, PREVIEW_MS, now);
export function shownPreview(home: string, key: string, session: string, now = Date.now()): Shown | null {
  const v = kept<Shown>(shownFile(home))[`${session}:${key}`];
  return v && Number.isInteger(v.count) && now - v.at < PREVIEW_MS ? { count: v.count, dropOutside: v.dropOutside === true, name: v.name, hours: v.hours, ...chosen(v) } : null;
}

/** What closing a share needs, from its record: it works with the share's folder gone. */
export const closeSeat = (s: Pick<Share, 'relayUrl' | 'room' | 'member'>): Pick<Seat, 'relayUrl' | 'room' | 'member'> => ({ relayUrl: s.relayUrl, room: s.room, member: s.member });
