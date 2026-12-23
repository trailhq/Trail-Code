/**
 * The two things a person asks for: share this session, and close a share.
 *
 * The person asking to share is their yes, and the plugin holds the call to a
 * turn they typed. A preview is made only when asked for, and a yes to it
 * shares exactly what it showed.
 */
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { relayUrl, shareLink } from './address.js';
import { keepPublishes } from './artifact-keep.js';
import { leftOff } from './artifact-publish.js';
import { codeLookup, newCode, sealInvite } from './codes.js';
import { forgetShare } from './ending.js';
import { hostName, isPlainName } from './names.js';
import { savePage } from './page.js';
import { writePreviewPage } from './preview-page.js';
import { callKey, closeSeat, notePreview, removeFolder, saveShare, sessionOfCall, shareFolderName, shares, shownPreview, transcriptAllowed, type Share } from './records.js';
import { closeRoom, createShareRoom, keepsShares, relayConfig, relayTrouble, uploadCode, uploadSnapshot } from './relay.js';
import { openRoom, type Seat } from './room.js';
import type { ShareRunner } from './runner.js';
import { newKey, sealSnapshot } from './seal.js';
import { beforeShareTurn, buildSnapshot, dropEntries, firstEntries } from './snapshot.js';
import { linkSession, sessionsAt, turnOf, unlink } from './turns.js';
import { DEFAULT_HOURS, MAX_HOURS } from './visitors.js';
import { firstMessage, previewText, sharedText } from './words.js';
import { track } from '../telemetry/track.js';

export interface Answer {
  text: string;
  isError?: true;
}
export interface Desk {
  home: string;
  env: NodeJS.ProcessEnv;
  runner: ShareRunner;
  /** The Claude Code process this server answers. */
  pid: number;
  log: (line: string) => void;
}

/** Something the person or the agent can put right, said as it is. */
class Refusal extends Error {}
const refuse = (why: string): never => {
  throw new Refusal(why);
};
const answered = async (run: () => Promise<string>, trouble: (err: unknown) => string): Promise<Answer> => {
  try {
    return { text: await run() };
  } catch (err) {
    return { text: err instanceof Refusal ? err.message : trouble(err), isError: true };
  }
};

interface Asked {
  topic: string;
  summary: string;
  name: string | null;
  hours: number;
  dropOutside: boolean;
  preview: boolean;
  confirm: boolean;
}

function read(args: Record<string, unknown>): Asked {
  const text = (key: string, min: number, max: number) => {
    const v = typeof args[key] === 'string' ? (args[key] as string).trim() : '';
    return v.length >= min && v.length <= max ? v : refuse(`Nothing was shared: ${key} has to be ${min} to ${max} characters.`);
  };
  const name = args.name === undefined ? null : typeof args.name === 'string' ? args.name.trim() : '';
  if (name !== null && !isPlainName(name)) refuse("Nothing was shared: name has to be 1 to 32 plain letters (A to Z), digits, spaces or . ' _ -");
  const hours = args.hours ?? DEFAULT_HOURS;
  if (!Number.isInteger(hours) || (hours as number) < 1 || (hours as number) > MAX_HOURS) refuse(`Nothing was shared: hours has to be a whole number from 1 to ${MAX_HOURS}.`);
  return { topic: text('topic', 3, 80), summary: text('summary', 10, 1200), name, hours: hours as number, dropOutside: args.drop_outside === true, preview: args.preview === true, confirm: args.confirm === true };
}

/** The repo's folder: the nearest with .git, else the one given. */
function repoOf(cwd: string): string {
  for (let dir = path.resolve(cwd); ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, '.git'))) return dir;
    if (dir === path.dirname(dir)) return path.resolve(cwd);
  }
}

/**
 * The name visitors see: the one the person asked for, else the one found.
 * Never one an earlier share used, and never what the session is about, which
 * an agent told to fill in a name has put there.
 */
function nameFor(desk: Desk, asked: Asked, cwd: string, title: string | null): string {
  const same = (a: string | null) => a !== null && a.trim().toLowerCase() === asked.name?.toLowerCase();
  return asked.name && !same(asked.topic) && !same(title) ? asked.name : hostName(cwd, desk.env);
}

const VISITORS_TURN = "A visitor is using this session, and only its own person can share it or close a share. Say so in plain words.";

export function shareSession(desk: Desk, args: Record<string, unknown>): Promise<Answer> {
  let relay = '';
  return answered(
    async () => {
      const asked = read(args);
      // Which session this is, as its own hook noted it for this call; never a path the agent names.
      const call = sessionOfCall(desk.home, asked);
      if (!call || !transcriptAllowed(call.transcript, { env: desk.env })) return refuse("Sharing works in Claude Code with Trail's plugin, which tells it which session this is. Nothing was shared.");
      if (turnOf(desk.home, call.session)) return refuse(`Nothing was shared. ${VISITORS_TURN}`);
      relay = relayUrl(desk.env);
      const { name, ...work } = prepare(desk, asked, call);
      const relayHas = await relayConfig(relay);
      if (relayHas.hours === null || !(await keepsShares(relay))) return refuse(`The relay at ${relay} doesn't keep live shares (it's older than them). Nothing was shared.`);
      if (!relayHas.open) return refuse(`The relay at ${relay} keeps private rooms only, and anyone with the link opens a share. Nothing was shared.`);
      if (asked.hours > relayHas.hours) return refuse(`Nothing was shared: the relay at ${relay} keeps a share open for ${relayHas.hours} hours at most.`);
      if (asked.preview) return preview(desk, asked, call.session, name, work);
      return await share(desk, asked, call, name, relay, work);
    },
    (err) => `${relay ? relayTrouble(err, relay) : (err as Error).message} Nothing was shared.`,
  );
}

type Work = Omit<ReturnType<typeof prepare>, 'name'>;

/** The page to share, and where the stream starts. */
function prepare(desk: Desk, asked: Asked, call: { session: string; transcript: string; cwd: string }) {
  let jsonl = '';
  try {
    jsonl = readFileSync(call.transcript, 'utf8');
  } catch (err) {
    refuse(`Couldn't read this session's transcript (${(err as Error).message}). Nothing was shared.`);
  }
  const key = callKey(asked);
  const repoDir = repoOf(call.cwd);
  const read = (host: string | null) => buildSnapshot(jsonl, { repoDir, home: homedir(), topic: asked.topic, host });
  const name = nameFor(desk, asked, call.cwd, read(null).title);
  const all = read(name);
  // A yes to a preview shares exactly what it showed, never what the session did after it.
  const seen = asked.confirm && !asked.preview ? shownPreview(desk.home, key, call.session) : null;
  const again = (what: string) => refuse(`Nothing was shared: ${what}. Preview again, and share after the user's yes to that.`);
  if (asked.confirm && !asked.preview && !seen) again('there is no preview from the last half hour with this topic and summary');
  if (seen && seen.dropOutside !== asked.dropOutside) again(`the preview the user saw was made with drop_outside ${seen.dropOutside ? 'on' : 'off'}`);
  if (seen && seen.name !== name) again(`the preview the user saw had the name "${seen.name}"`);
  if (seen && seen.hours !== asked.hours) again(`the preview the user saw had it open for ${seen.hours} hours`);
  const count = seen?.count ?? all.entries.length;
  // The turn that asked to share is left out: visitors see the work.
  const shown = beforeShareTurn(all, count);
  let page = firstEntries(all, shown);
  const outside = asked.dropOutside ? page.outside.map((o) => o.index) : [];
  if (outside.length) page = dropEntries(page, outside);
  if (!page.entries.length) refuse('This session has nothing to share yet.');
  return { name, key, repoDir, page, count, atYes: all.entries.length, turns: all.turnEnds.length, publishes: all.publishes, withheld: leftOff(all.publishes, { count: shown, drop: outside }) };
}

function preview(desk: Desk, { topic, hours, dropOutside }: Asked, session: string, name: string, { key, page, count }: Work): string {
  notePreview(desk.home, key, session, { count, dropOutside, name, hours });
  let file: string | null = null;
  try {
    file = writePreviewPage(desk.home, key, page, { name, title: page.title ?? topic });
  } catch (err) {
    desk.log(`trail share: couldn't write the preview page: ${(err as Error).message}`);
  }
  return previewText({ snapshot: page, name, topic, hours, page: file });
}

async function share(desk: Desk, { topic, summary, hours }: Asked, call: { session: string; transcript: string }, name: string, relay: string, work: Work): Promise<string> {
  const { home, runner } = desk;
  const { page, publishes } = work;
  // Proves to the relay who made the room; it is given only its hash until then.
  const member = randomBytes(32).toString('base64url');
  const made = await createShareRoom(relay, { creator: createHash('sha256').update(member).digest('base64url'), hours });
  const seat: Seat = { relayUrl: relay, room: made.room, token: made.token, key: newKey(), member, name };
  const folder = path.join(home, shareFolderName(topic, made.room));
  try {
    if (!Number.isFinite(made.expiresAt)) throw new Refusal("The relay didn't say when the share ends.");
    // The files flagged for the person, and the summary, stay here.
    const { outside: _, ...shown } = page;
    const sealed = await sealSnapshot({ ...shown, by: name });
    const put = await uploadSnapshot(seat, sealed.data);
    if (put === 'too big') throw new Refusal('This session is too long to share (a shared page holds about 1.9 MB, sealed).');
    if (put !== 'ok') throw new Refusal(`The relay refused the page (${put}).`);
    openRoom(folder).saveSeat(seat);
    savePage(folder, { ...shown, by: name, summary });
    const conn = runner.join(folder, seat);
    await conn.ready();
    await conn.send({ kind: 'tell', body: firstMessage({ name, topic }) });
    const code = newCode();
    const kept = await uploadCode(seat, { lookup: await codeLookup(code), sealed: await sealInvite(code, seat, { by: name, house: topic, snapshotKey: sealed.key, expiresAt: made.expiresAt }) });
    if (kept !== 'ok') throw new Refusal(`The relay didn't keep the share's code (${kept}).`);
    const record: Share = {
      room: made.room, relayUrl: relay, member, folder, session: call.session, name, topic, link: shareLink({ code, relayUrl: relay, env: desk.env }),
      createdAt: Date.now(), expiresAt: made.expiresAt, answered: [], pageKey: sealed.key,
      // The rest of this turn (its reply with the link) isn't sent: the stream starts with the turn after it.
      stream: { transcript: call.transcript, repoDir: work.repoDir, start: work.atYes, sent: work.atYes, sentAt: 0, turns: work.turns, skipTurn: true, withheld: work.withheld },
    };
    linkSession(home, { session: call.session, room: made.room, pid: desk.pid });
    saveShare(home, record);
    track('share_started', {}, { host: 'claude-code' });
    // Copied now, while the files are still there.
    try {
      keepPublishes(record, publishes);
    } catch (err) {
      desk.log(`trail share: couldn't keep what "${topic}" published: ${(err as Error).message}`);
    }
    return sharedText({ snapshot: page, link: record.link, name, hours });
  } catch (err) {
    runner.leave(made.room);
    await closeRoom(seat).catch(() => null);
    unlink(home, made.room, null);
    removeFolder(home, folder);
    throw err instanceof Refusal ? new Refusal(`${err.message} Nothing was shared.`) : err;
  }
}

export function closeShare(desk: Desk, args: Record<string, unknown>): Promise<Answer> {
  let at = '';
  return answered(
    async () => {
      if (sessionsAt(desk.home, desk.pid).some((s) => turnOf(desk.home, s))) return refuse(`Nothing was closed. ${VISITORS_TURN}`);
      const open = shares(desk.home);
      if (!open.length) return refuse('No shared session is open.');
      const want = typeof args.share === 'string' ? args.share.trim().toLowerCase() : '';
      const hits = want ? open.filter((s) => s.topic.toLowerCase() === want || s.room === want) : open;
      if (hits.length !== 1) {
        const list = open.map((s) => `- "${s.topic}", shared ${new Date(s.createdAt).toISOString().slice(0, 16).replace('T', ' ')}`).join('\n');
        return refuse(`${want ? `No single share is called "${String(args.share)}".` : 'More than one session is shared.'} Ask the user which to close, then call again with share set to its topic:\n${list}`);
      }
      at = hits[0]!.relayUrl;
      if ((await endShare(desk.home, hits[0]!)) === 'unsupported') return refuse(`The relay at ${at} can't close a share. Nothing changed.`);
      desk.runner.leave(hits[0]!.room);
      return 'Closed. The page now says the session was closed, and nobody can read or ask there again.';
    },
    (err) => `Couldn't close it: ${at ? relayTrouble(err, at) : (err as Error).message} Nothing changed; its page is still up.`,
  );
}

/** Closes a share at its relay, then forgets it here. In that order: one the relay still has must stay closable. */
export async function endShare(home: string, s: Share): Promise<'closed' | 'unsupported'> {
  if ((await closeRoom(closeSeat(s))) === 'unsupported') return 'unsupported';
  forgetShare(home, s, null);
  track('share_closed', {}, { host: 'claude-code' });
  return 'closed';
}
