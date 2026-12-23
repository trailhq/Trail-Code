/**
 * What visitors of a share may do and are told. Everyone may talk: their
 * question is a turn that answers in words. Someone the person let in may use
 * the session: what they write runs as a turn (`drive`). That is kept in the
 * share's record, for this share only, and is gone with it.
 */
import { blank } from './clean.js';
import { isPlainName } from './names.js';
import { shareOf, updateShare, type Share, type Way } from './records.js';
import { openRoom, type Message } from './room.js';
import { forgetTurn, noteTurn, roomsOf, sessionOpen, sessionsOf, turnOf } from './turns.js';
import { askRules, driveLine, driveRules, ownerRules, talkLine, talkRules } from './visitor-turn.js';

const MIN_MS = 60_000;
const HOUR_MS = 60 * MIN_MS;
export const DEFAULT_HOURS = 3;
export const MAX_HOURS = 24;
const ANSWERS_AN_HOUR = 30;

// ---- Who may do what ----

/** What the person decided for this visitor, or null when they haven't. */
export function visitorWay(share: Share, name: string): Way | null {
  const way = Object.hasOwn(share.visitors ?? {}, name) ? share.visitors![name] : null;
  return way === 'drive' || way === 'talk' ? way : null;
}

/** Who wrote in this share, first to write first. canDrive: they are on its page, which shows what their turn does. */
export function wroteIn(share: Share): { name: string; canDrive: boolean }[] {
  const seen = new Map<string, boolean>();
  for (const m of openRoom(share.folder).messages()) if (m.from !== share.name) seen.set(m.from, seen.get(m.from) === true || m.web);
  // Let in from the web, they may not have written yet.
  for (const [name, way] of Object.entries(share.visitors ?? {})) if (way === 'drive' && !seen.has(name)) seen.set(name, true);
  return [...seen].map(([name, canDrive]) => ({ name, canDrive }));
}
/** Those the person hasn't decided on. */
export const askingVisitors = (share: Share) => wroteIn(share).filter((v) => visitorWay(share, v.name) === null);

/** The person's decision on someone who wrote there. False when it can't be. Only a person's own action may call this. */
export function allowVisitor(home: string, room: string, name: string, way: Way): boolean {
  const share = shareOf(home, room);
  const visitor = share && wroteIn(share).find((v) => v.name === name);
  if (!visitor || share!.removed?.includes(name) || !isPlainName(name) || (way !== 'drive' && way !== 'talk') || (way === 'drive' && !visitor.canDrive)) return false;
  updateShare(home, room, (s) => ({ ...s, visitors: { ...s.visitors, [name]: way }, webAsks: (s.webAsks ?? []).filter((a) => a.name !== name) }));
  // Let in while their question is being answered: that turn may change things, so it must not run again.
  if (way === 'drive') for (const session of sessionsOf(home, room)) {
    const turn = turnOf(home, session);
    if (turn?.room === room && turn.from === name && turn.seq !== null) openRoom(share!.folder).drives(turn.seq);
  }
  return true;
}

// ---- The hour's limit ----

const lately = (share: Share, now: number) => share.answered.filter((at) => now - at < HOUR_MS);
export const overLimit = (share: Share, now = Date.now()): boolean => lately(share, now).length >= ANSWERS_AN_HOUR;
export const noteAnswered = (home: string, room: string, now = Date.now()): void => updateShare(home, room, (s) => ({ ...s, answered: [...lately(s, now), now] }));

// ---- Which message is next ----

/** How long after each try a question still open gets another turn: one can fail, or be stopped. After the last it is the person's. */
const AGAIN_MS = [MIN_MS, 10 * MIN_MS];

/** What waits for an answer or a turn. A message that ran waits for nothing. */
function waiting(share: Share): { message: Message; way: Way }[] {
  const room = openRoom(share.folder);
  return room
    .open(share.name)
    .filter((m) => room.claimed(m.seq) !== 'drive' && (m.owner || !share.removed?.includes(m.from)))
    .map((message) => ({ message, way: visitorWay(share, message.from) === 'drive' && message.web && !message.owner ? 'drive' : 'talk' }));
}

/** The message this session should have a turn for now, or null. */
export function nextMessage(home: string, share: Share, session: string, now = Date.now()): { message: Message; way: Way } | null {
  if (now >= share.expiresAt) return null;
  const room = openRoom(share.folder);
  const full = overLimit(share, now);
  const running = turnOf(home, session);
  const due = ({ message, way }: { message: Message; way: Way }) => {
    if (way === 'talk' && full) return false;
    const tried = room.claimOf(message.seq);
    if (!tried?.at) return true;
    const again = AGAIN_MS[tried.n - 1];
    return again !== undefined && now - tried.at >= again && !(running?.room === share.room && running.seq === message.seq);
  };
  return waiting(share).find(due) ?? null;
}

export interface Claimed {
  seq: number;
  from: string;
  way: Way;
  /** To submit as the turn's prompt, exactly as it is. */
  prompt: string;
  /** To tell the agent once that prompt is here (startTurn gives them again). */
  rules: string;
}

/** Takes the next message for a turn of this session, or null when there is none, or another process has it. */
export function claimNext(home: string, session: string, room: string, now = Date.now()): Claimed | null {
  const share = roomsOf(home, session).includes(room) ? shareOf(home, room) : null;
  const next = share && nextMessage(home, share, session, now);
  if (!share || !next) return null;
  const { message: m, way } = next;
  const store = openRoom(share.folder);
  const tries = store.claimOf(m.seq);
  if (tries?.at) store.release(m.seq);
  if (!store.claim(m.seq, way, now)) return null;
  const said = { from: m.from, text: m.body, topic: share.topic, host: share.name };
  const rules = m.owner ? ownerRules(said) : way === 'drive' ? driveRules(said) : m.web && visitorWay(share, m.from) === null ? askRules(said) : talkRules(said);
  const turn = { seq: m.seq, from: m.from, way, canDrive: m.web === true && !m.owner, ...(m.owner && { owner: true as const }), prompt: way === 'drive' ? driveLine(said) : talkLine(said), rules };
  noteTurn(home, session, { room, ...turn }, now);
  return turn;
}

/** The turn couldn't be started: the message waits for another. */
export function giveBack(home: string, session: string, room: string, seq: number): void {
  const share = shareOf(home, room);
  if (!share) return;
  forgetTurn(home, session, room, seq);
  openRoom(share.folder).release(seq);
}

/** The question no turn could answer, which is the person's now. */
export function stuckQuestion(share: Share, now = Date.now()): { seq: number; from: string } | null {
  const room = openRoom(share.folder);
  const m = waiting(share).find(({ message }) => {
    const tried = room.claimOf(message.seq);
    return tried?.at && tried.n > AGAIN_MS.length && now - tried.at >= MIN_MS;
  })?.message;
  return m ? { seq: m.seq, from: m.from } : null;
}

// ---- What visitors are told by itself ----

export const CLOSED_LINE = (name: string) => `${name}'s session is closed right now. Your question waits until it's open again.`;
export const LIMIT_LINE = 'This shared session has answered as much as it can this hour. Your question waits.';
export interface Line {
  to: string[];
  body: string;
}

/**
 * The lines to send now, noted as told: with the session closed, one for each
 * visitor whose question nobody was told about; over the limit, one an hour to
 * whoever waits. Neither answers a question, which stays open.
 */
export function linesDue(home: string, room: string, now = Date.now()): Line[] {
  const share = shareOf(home, room);
  if (!share) return [];
  const open = waiting(share);
  const names = (list: { message: Message }[]) => [...new Set(list.map(({ message }) => message.from))];
  if (!sessionOpen(home, room, now)) {
    const fresh = open.filter(({ message }) => !share.told?.includes(message.seq));
    if (fresh.length) updateShare(home, room, (s) => ({ ...s, told: open.map(({ message }) => message.seq) }));
    return names(fresh).map((name) => ({ to: [name], body: CLOSED_LINE(share.name) }));
  }
  const asked = open.filter(({ way }) => way === 'talk');
  if (!asked.length || !overLimit(share, now) || now - (share.limitToldAt ?? 0) < HOUR_MS) return [];
  updateShare(home, room, (s) => ({ ...s, limitToldAt: now }));
  return [{ to: names(asked), body: LIMIT_LINE }];
}

/** One of those couldn't be sent: due again for whoever it was for. */
export function lineUnsent(home: string, room: string, { to, body }: Line): void {
  updateShare(home, room, (s) => {
    if (body === LIMIT_LINE) return { ...s, limitToldAt: 0 };
    const theirs = new Set(openRoom(s.folder).messages().filter((m) => to.includes(m.from)).map((m) => m.seq));
    return { ...s, told: (s.told ?? []).filter((seq) => !theirs.has(seq)) };
  });
}

/** A visitor's turn waits for the person to say whether they may make changes: what the share is told. */
export function noteAsk(home: string, room: string, from: string, seq: number | null = null, now = Date.now()): boolean {
  if (!shareOf(home, room)) return false;
  updateShare(home, room, (s) => ({ ...s, wait: { text: `Waiting for ${s.name} to let ${from} make changes`, at: now, ...(seq !== null && { lets: seq }) } }));
  return true;
}

/** A visitor's turn waits for the person to allow `step` ("Bash: npm publish"): what the share is told. Only the tool's name, when the rest looks like it holds a key. */
export function noteWait(home: string, room: string, step: string, now = Date.now()): boolean {
  const share = shareOf(home, room);
  if (!share || !step.trim()) return false;
  const b = blank(step.trim());
  const said = b.secrets || b.invites ? step.trim().split(':')[0]! : step.trim().slice(0, 200);
  updateShare(home, room, (s) => ({ ...s, wait: { text: `Waiting for ${share.name} to allow: ${said}`, at: now } }));
  return true;
}

export function timeLeft(ms: number): string {
  const minutes = Math.floor(ms / MIN_MS);
  if (minutes < 1) return 'under a minute';
  const [h, m] = [Math.floor(minutes / 60), minutes % 60];
  return [h && `${h}h`, m && `${m}m`].filter(Boolean).join(' ');
}
