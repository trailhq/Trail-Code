/**
 * The two things a person asks for: share this session, and close a share.
 *
 * The person asking to share is their yes, and the plugin holds the call to a
 * turn they typed. A preview is made only when asked for, and a yes to it
 * shares exactly what it showed.
 */
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { saveShareLink } from '../cloud/shares.js';
import { CantShare, cloudOf, closeWithTrail, makeRoom } from './audience.js';
import { relayUrl, shareLink } from './address.js';
import { keepPublishes } from './artifact-keep.js';
import { leftOff } from './artifact-publish.js';
import { closeBoth, doneMaking, noteMaking, NothingClosed, type StillLeft } from './closing.js';
import { codeLookup, newCode, sealInvite } from './codes.js';
import { dropEndedShare, endedShares, forgetShare } from './ending.js';
import { hostName, isPlainName } from './names.js';
import { savePage } from './page.js';
import { writePreviewPage } from './preview-page.js';
import { callKey, closeSeat, dropShare, notePreview, removeFolder, saveShare, sessionOfCall, type CallSession, type Chosen, shareFolderName, shares, shownPreview, transcriptAllowed, type Share } from './records.js';
import { closeRoom, keepsShares, relayConfig, relayTrouble, uploadCode, uploadSnapshot, type RelayConfig } from './relay.js';
import { openRoom, type Seat } from './room.js';
import type { ShareRunner } from './runner.js';
import { newKey, sealSnapshot } from './seal.js';
import { listTitle } from './title.js';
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
    return { text: err instanceof Refusal ? err.message : err instanceof CantShare ? `${err.message} Nothing was shared.` : trouble(err), isError: true };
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

type Call = CallSession & Chosen & {
  /** The person pressed or typed it, and no turn asked: nothing of the session's work is part of the asking. */
  pressed?: true;
  app?: string;
};

/** Asked of the agent. Which session it is, its own hook noted for this call; never a path the agent names. */
export const shareSession = (desk: Desk, args: Record<string, unknown>): Promise<Answer> =>
  made(desk, () => {
    const asked = read(args);
    return { asked, call: sessionOfCall(desk.home, asked) };
  });

/** Pressed on a todo, or /share-session typed: which session it is comes from that, and no agent has a part in it. */
export const shareNow = (desk: Desk, { topic, ...call }: Omit<Call, 'pressed'> & { topic: string }): Promise<Answer> =>
  made(desk, () => ({ asked: read({ topic, summary: 'Shared from Trail.' }), call: { ...call, pressed: true } }));

function made(desk: Desk, what: () => { asked: Asked; call: Call | null }): Promise<Answer> {
  let relay = '';
  return answered(
    async () => {
      const { asked, call } = what();
      if (!call || !transcriptAllowed(call.transcript, { env: desk.env })) return refuse("Sharing works in Claude Code with Trail's plugin, which tells it which session this is. Nothing was shared.");
      if (turnOf(desk.home, call.session)) return refuse(`Nothing was shared. ${VISITORS_TURN}`);
      relay = relayUrl(desk.env);
      const { name, ...work } = prepare(desk, asked, call);
      const relayHas = await relayConfig(relay);
      if (relayHas.hours === null || !(await keepsShares(relay))) return refuse(`The relay at ${relay} doesn't keep live shares (it's older than them). Nothing was shared.`);
      if (!relayHas.open) return refuse(`The relay at ${relay} keeps private rooms only, and anyone with the link opens a share. Nothing was shared.`);
      if (asked.hours > relayHas.hours) return refuse(`Nothing was shared: the relay at ${relay} keeps a share open for ${relayHas.hours} hours at most.`);
      // The plugin's hooks ask Trail and the relay first. One from before this kind of share doesn't.
      if (!work.chosen.private) return refuse('Nothing was shared: Trail was updated while this session was open. Restart it (quit, then claude --resume), and ask to share again.');
      if (asked.preview) return preview(desk, asked, call.session, name, work);
      return await share(desk, asked, call, name, relay, relayHas, work);
    },
    (err) => `${relay ? relayTrouble(err, relay) : (err as Error).message} Nothing was shared.`,
  );
}

type Work = Omit<ReturnType<typeof prepare>, 'name'>;

/** The page to share, and where the stream starts. */
function prepare(desk: Desk, asked: Asked, call: Call) {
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
  // The turn that asked to share is left out: visitors see the work. Pressed,
  // no turn asked: the page has every whole turn, and one that runs now goes to
  // it live, from its start.
  const shown = call.pressed ? Math.max(0, ...all.turnEnds) : beforeShareTurn(all, count);
  let page = firstEntries(all, shown);
  const outside = asked.dropOutside ? page.outside.map((o) => o.index) : [];
  if (outside.length) page = dropEntries(page, outside);
  if (!page.entries.length) refuse(call.pressed ? 'There is nothing to share yet. Try again once Claude has finished its first answer.' : 'This session has nothing to share yet.');
  const chosen: Chosen = { ...(call.private && { private: true as const }), propose: (seen ?? call).propose };
  const publishes = call.pressed ? all.publishes.filter((p) => p.entry === null || p.entry < shown) : all.publishes;
  return { name, chosen, key, repoDir, page, count, atYes: call.pressed ? shown : all.entries.length, turns: all.turnEnds.length, publishes, withheld: leftOff(publishes, { count: shown, drop: outside }) };
}

function preview(desk: Desk, { topic, hours, dropOutside }: Asked, session: string, name: string, { chosen, key, page, count }: Work): string {
  notePreview(desk.home, key, session, { count, dropOutside, name, hours, ...chosen });
  let file: string | null = null;
  try {
    file = writePreviewPage(desk.home, key, page, { name, title: page.title ?? topic });
  } catch (err) {
    desk.log(`trail share: couldn't write the preview page: ${(err as Error).message}`);
  }
  return previewText({ snapshot: page, name, topic, hours, page: file });
}

async function share(desk: Desk, { topic, summary, hours }: Asked, call: Call, name: string, relay: string, has: RelayConfig, work: Work): Promise<string> {
  const { home, runner } = desk;
  const { page, publishes } = work;
  const made = await makeRoom({ env: desk.env, cwd: call.cwd, relay, has, hours, name, propose: work.chosen.propose, note: (s) => noteMaking(home, s), undo: (s) => closeBoth(home, s, desk.env, { always: true }) });
  // Proves to the relay who made the room.
  const { member, cloud, ownerKey } = made;
  const at = { room: made.room, relayUrl: relay, member, cloud, access: true as const };
  const seat: Seat = { relayUrl: relay, room: made.room, token: made.token, key: newKey(), member, name };
  const folder = path.join(home, shareFolderName(topic, made.room));
  try {
    // Before anything of the session is anywhere: a share Trail can't open for the people let in isn't made.
    const code = newCode();
    const title = page.title ?? topic;
    const savedTitle = listTitle(title);
    const its = cloudOf(at, desk.env);
    if (!its || (await saveShareLink(its, cloud.id, { code, title: savedTitle })) !== true) throw new Refusal("Trail couldn't save what opens it. Try again.");
    // The files flagged for the person, and the summary, stay here.
    const { outside: _, ...shown } = page;
    const sealed = await sealSnapshot({ ...shown, by: name });
    const put = await uploadSnapshot(seat, sealed.data);
    if (put === 'too big') throw new Refusal('This session is too long to share (a shared page holds about 1.9 MB, sealed).');
    if (put !== 'ok') throw new Refusal(`The relay refused the page (${put}).`);
    openRoom(folder).saveSeat(seat);
    savePage(folder, { ...shown, by: name, summary });
    const conn = runner.join(folder, seat, true);
    await conn.ready();
    await conn.send({ kind: 'tell', body: firstMessage({ name, topic }) });
    // The relay gives this to anyone with the link, pass or none, so it says neither whose it is nor what about.
    const kept = await uploadCode(seat, { lookup: await codeLookup(code), sealed: await sealInvite(code, seat, { snapshotKey: sealed.key, expiresAt: made.expiresAt }) });
    if (kept !== 'ok') throw new Refusal(`The relay didn't keep the share's code (${kept}).`);
    const record: Share = {
      room: made.room, relayUrl: relay, member, folder, session: call.session, ...(call.app && { app: call.app }), name, topic, link: shareLink({ code, relayUrl: relay, env: desk.env }),
      createdAt: Date.now(), expiresAt: made.expiresAt, keptUntil: made.keptUntil, title, savedTitle, pageKey: sealed.key,
      access: true, ownerKey, cloud,
      // The rest of the turn that asked (its reply with the link) isn't sent: the stream starts with the turn after it.
      stream: { transcript: call.transcript, repoDir: work.repoDir, start: work.atYes, sent: work.atYes, sentAt: 0, turns: work.turns, skipTurn: !call.pressed, withheld: work.withheld },
    };
    // A pressed one may run elsewhere, or not at all: it says where it is by itself (look).
    linkSession(home, { session: call.session, room: made.room, pid: call.pressed ? null : desk.pid });
    saveShare(home, record);
    // Another process took this one for dead and closes it.
    if (!doneMaking(home, made.room)) throw new Refusal('It took too long to share.');
    track('share_started', {}, { host: 'claude-code' });
    // Copied now, while the files are still there.
    try {
      keepPublishes(record, publishes);
    } catch (err) {
      desk.log(`trail share: couldn't keep what "${topic}" published: ${(err as Error).message}`);
    }
    return sharedText({ snapshot: page, link: record.link, name, hours, account: cloud.account });
  } catch (err) {
    runner.leave(made.room);
    await closeBoth(home, at, desk.env, { always: true });
    unlink(home, made.room, null);
    dropShare(home, made.room);
    removeFolder(home, folder);
    throw err instanceof Refusal ? new Refusal(`${err.message} Nothing was shared.`) : err;
  }
}

const DELETED = 'Closed for everyone, and deleted: nobody can open, read or ask there again. Encrypted recovery copies can take up to 30 more days to clear.';
const when = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ');
const quoted = (list: { topic: string }[]) => list.map((s) => `"${s.topic}"`).join(', ');

/** Closes a share: one that is open, or one that ended and can still be read. With one open and none named, that one. */
export function closeShare(desk: Desk, args: Record<string, unknown>): Promise<Answer> {
  let at = '';
  let over = false;
  return answered(
    async () => {
      if (sessionsAt(desk.home, desk.pid).some((s) => turnOf(desk.home, s))) return refuse(`Nothing was closed. ${VISITORS_TURN}`);
      const open = shares(desk.home);
      const ended = endedShares(desk.home).filter((e) => !open.some((s) => s.room === e.room));
      if (!open.length && !ended.length) return refuse('No shared session is open, and none that ended is kept to be read.');
      const want = typeof args.share === 'string' ? args.share.trim().toLowerCase() : '';
      const named = (s: { topic: string; room: string }) => s.topic.toLowerCase() === want || s.room === want;
      const live = want ? open.filter(named) : open;
      const past = want ? ended.filter(named) : open.length ? [] : ended;
      const hits = [...live, ...past];
      if (hits.length !== 1) {
        const twice = (topic: string) => [...open, ...ended].filter((s) => s.topic.toLowerCase() === topic.toLowerCase()).length > 1;
        const id = (s: { topic: string; room: string }) => (twice(s.topic) ? `, id ${s.room}` : '');
        const list = [...open.map((s) => `- "${s.topic}", shared ${when(s.createdAt)}, open now${id(s)}`), ...ended.map((e) => `- "${e.topic}", shared ${when(e.createdAt)}, ended, and may still be read until ${when(e.keptUntil).slice(0, 10)}${id(e)}`)].join('\n');
        return refuse(`${want ? `No single share is called "${String(args.share)}".` : open.length ? 'More than one session is shared.' : 'No shared session is open, and more than one that ended may still be read.'} Ask the user which to close, then call again with share set to its topic, or to its id where two have the same one:\n${list}`);
      }
      at = hits[0]!.relayUrl;
      const others = ended.filter((e) => e.room !== hits[0]!.room);
      const also = others.length ? `\nEnded, and may still be read by the people let in: ${quoted(others)}. To close one, call this again with share set to its topic, if the user wants that.` : '';
      if (!live.length) {
        over = true;
        const left = await closeBoth(desk.home, past[0]!, desk.env);
        dropEndedShare(desk.home, past[0]!.room);
        return `${left ?? DELETED}${also}`;
      }
      const got = await endShare(desk.home, live[0]!, desk.env);
      if (got === 'unsupported') return refuse(`The relay at ${at} can't close a share. Nothing changed.`);
      desk.runner.leave(live[0]!.room);
      return `${live[0]!.keptUntil ? (got.left ?? DELETED) : 'Closed. The page now says the session was closed, and nobody can read or ask there again.'}${also}`;
    },
    (err) => `Couldn't close it: ${at && !(err instanceof NothingClosed) ? relayTrouble(err, at) : (err as Error).message} Nothing changed; ${over ? 'the people let in can still read it' : 'its page is still up'}.`,
  );
}

/** Closes a share, then forgets it here. In that order: one that is still up must stay closable. `left`: what is still to do. */
export async function endShare(home: string, s: Share, env: NodeJS.ProcessEnv = process.env): Promise<{ left: StillLeft } | 'unsupported'> {
  let left: StillLeft = null;
  if (s.keptUntil) left = await closeBoth(home, s, env);
  else if ((await closeRoom(closeSeat(s))) === 'unsupported') return 'unsupported';
  forgetShare(home, s, null);
  // Its time may have run out meanwhile, as another process saw it.
  dropEndedShare(home, s.room);
  if (!s.keptUntil) await closeWithTrail(s, env);
  track('share_closed', {}, { host: 'claude-code' });
  return { left };
}
