/**
 * What visitors of a share get from the session: a message they write to it
 * starts a turn there, once it is idle, which answers in words and runs no
 * tool. What no turn could answer waits for the person (replies.ts). And what
 * visitors are told by itself, and how long a share is open.
 */
import { approved, claimRun, runOf, suggestionOf, unclaimRun } from './changes.js';
import { isIn, mayDo } from './access.js';
import { roomsOf, forgetTurn, noteTurn, sessionOpen, turnOf, type Turn } from './turns.js';
import { shareOf, updateShare, type Share } from './records.js';
import { openMessages, waitingMessages } from './replies.js';
import { isNotice, openRoom, type Message } from './room.js';
import { approvedRules, driveLine, fullRules, ownerRules, suggestRules, talkLine, talkRules } from './visitor-turn.js';

const MIN_MS = 60_000;
const HOUR_MS = 60 * MIN_MS;
export const DEFAULT_HOURS = 3;
export const MAX_HOURS = 24;
/** Anyone with the link can write, and each turn is on the person's plan, whether or not it comes to an answer. */
export const ANSWERS_AN_HOUR = 30;

// ---- The hour's limit ----

const lately = (share: Share, now: number) => (share.answered ?? []).filter((at) => now - at < HOUR_MS);
export const overLimit = (share: Share, now = Date.now()): boolean => lately(share, now).length >= ANSWERS_AN_HOUR;
const count = (home: string, room: string, now: number): void => updateShare(home, room, (s) => ({ ...s, answered: [...lately(s, now), now] }));

// ---- Which message is next ----

/** How long after each try a question still open gets another turn: one can fail, or be stopped. After the last it is the person's. */
const AGAIN_MS = [MIN_MS, 10 * MIN_MS];
/** Since when a message is the person's, as no turn will answer it: one for someone else there, one left to them (`giveBack`, and stream.ts `answerTalk`), or tried as often as one is. Null while a turn may. */
const leftSince = (share: Share, m: Message): number | null => {
  if (m.aside) return m.heard ?? m.ts;
  const tried = openRoom(share.folder).claimOf(m.seq);
  if (share.access && !tried?.left) {
    // A change waits in its own list, and its turn isn't run again: one that ended with nothing said is the person's to hear of.
    const run = runOf(share, m.seq);
    if (run) return run.state === 'done' ? run.endedAt! + MIN_MS : null;
    if (suggestionOf(share, m.seq)) return null;
  }
  if (tried?.left) return tried.left;
  return tried?.at && tried.n > AGAIN_MS.length ? tried.at + MIN_MS : null;
};

/** The messages for the session: one with someone else's @name in it isn't. */
const forIt = (share: Share): Message[] => waitingMessages(share).filter((m) => !m.aside);

/** Whether someone may ask for anything now: in a share with permissions, only while they are let in. */
const isHeard = (share: Share, m: Message, now: number): boolean => !share.access || isIn(share, m, now);

/** The message this session should have a turn for now, or null. In a share with permissions, a change the person said yes to comes first. */
export function nextMessage(home: string, share: Share, session: string, now = Date.now()): Message | null {
  const room = openRoom(share.folder);
  // With nobody to send its answer, a turn would only be run again.
  if (now >= share.expiresAt || overLimit(share, now) || room.outdated(share.access)) return null;
  const yes = share.access ? approved(share, now) : null;
  if (yes) return room.messages().find((m) => m.seq === yes.seq) ?? null;
  const running = turnOf(home, session);
  const due = (m: Message) => {
    const tried = room.claimOf(m.seq);
    if (tried?.left || !isHeard(share, m, now)) return false;
    if (share.access && (runOf(share, m.seq) || suggestionOf(share, m.seq))) return false;
    if (!tried?.at) return true;
    const again = AGAIN_MS[tried.n - 1];
    return again !== undefined && now - tried.at >= again && !(running?.room === share.room && running.seq === m.seq);
  };
  return forIt(share).find(due) ?? null;
}

/** What the person is shown, as no turn will answer it: also that someone has the context, which asks for nothing, and every message while no answer could be sent. */
export function leftToPerson(share: Share, now = Date.now()): Message[] {
  const outdated = openRoom(share.folder).outdated(share.access);
  return openMessages(share).filter((m) => isHeard(share, m, now) && (outdated || isNotice(m) || (leftSince(share, m) ?? Infinity) <= now));
}
/** When a message was the person's to answer, as [from, until]. One a turn answered in time never was. */
export const waitsOf = (share: Share): [number, number][] =>
  openRoom(share.folder)
    .asked(share.name)
    .flatMap(({ m, answer }) => {
      const from = isNotice(m) ? null : leftSince(share, m);
      const until = answer ? (answer.heard ?? answer.ts) : Infinity;
      return from === null || until <= from ? [] : [[from, until]];
    });

export interface Claimed {
  seq: number;
  from: string;
  /** To submit as the turn's prompt, exactly as it is. */
  prompt: string;
  mode?: Turn['mode'];
}

/** Takes the next message for a turn of this session, or null when there is none, or another process has it. */
export function claimNext(home: string, session: string, room: string, now = Date.now()): Claimed | null {
  const share = roomsOf(home, session).includes(room) ? shareOf(home, room) : null;
  const m = share && nextMessage(home, share, session, now);
  if (!share || !m) return null;
  const store = openRoom(share.folder);
  const said = { from: m.from, text: m.body, topic: share.topic, host: share.name };
  const starts = (turn: Pick<Turn, 'mode' | 'rules'>, prompt = talkLine(said)): Claimed => {
    count(home, room, now);
    noteTurn(home, session, { room, seq: m.seq, from: m.from, prompt, ...turn }, now);
    return { seq: m.seq, from: m.from, prompt, ...(turn.mode && { mode: turn.mode }) };
  };
  const yes = share.access ? approved(share, now) : null;
  if (yes?.seq === m.seq) return claimRun(share, m, 'approved', now) ? starts({ mode: 'approved', rules: approvedRules(said, yes.plan) }, driveLine(said)) : null;
  if (store.claimOf(m.seq)?.at) store.release(m.seq);
  if (!store.claim(m.seq, now)) return null;
  if (share.access) {
    const does = mayDo(home, share, m, now);
    if (does === 'suggest') return starts({ mode: 'suggest', rules: suggestRules(said, m.owner) });
    if (does === 'full' && claimRun(share, m, 'full', now)) return starts({ mode: 'full', rules: fullRules(said) }, driveLine(said));
    if (does !== 'words') return void store.release(m.seq), null;
  }
  return starts({ rules: m.owner ? ownerRules(said) : talkRules(said) });
}

/** How often Claude Code may refuse to start a message's turn before it is the person's. */
const REFUSALS = 3;

/** The turn wasn't started: the message waits for another, unless Claude Code keeps refusing (`refused`). */
export function giveBack(home: string, session: string, room: string, seq: number, refused = false, now = Date.now()): void {
  const share = shareOf(home, room);
  if (!share) return;
  forgetTurn(home, session, room, seq);
  const wasYes = share.access && suggestionOf(share, seq)?.state === 'run';
  if (share.access) unclaimRun(share, seq, refused);
  // The message itself had its turn before the yes.
  if (wasYes) return updateShare(home, room, (s) => ({ ...s, answered: (s.answered ?? []).slice(0, -1) }));
  const at = openRoom(share.folder).claimOf(seq)?.at;
  updateShare(home, room, (s) => ({ ...s, answered: (s.answered ?? []).filter((t, i, all) => t !== at || all.indexOf(t) !== i) }));
  const store = openRoom(share.folder);
  store.release(seq, refused);
  if ((store.claimOf(seq)?.refused ?? 0) >= REFUSALS) store.leave(seq, now);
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
  const open = waitingMessages(share).filter((m) => isHeard(share, m, now));
  const names = (list: Message[]) => [...new Set(list.map((m) => m.from))];
  if (!sessionOpen(home, room, now)) {
    const fresh = open.filter((m) => !share.told?.includes(m.seq));
    if (fresh.length) updateShare(home, room, (s) => ({ ...s, told: open.map((m) => m.seq) }));
    return names(fresh).map((name) => ({ to: [name], body: CLOSED_LINE(share.name) }));
  }
  const asked = forIt(share).filter((m) => isHeard(share, m, now));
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

export function timeLeft(ms: number): string {
  const minutes = Math.floor(ms / MIN_MS);
  if (minutes < 1) return 'under a minute';
  const [h, m] = [Math.floor(minutes / 60), minutes % 60];
  return [h && `${h}h`, m && `${m}m`].filter(Boolean).join(' ');
}
