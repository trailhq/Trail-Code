/**
 * Changes visitors ask for in a share with permissions (access.ts), in the
 * share's own folder:
 *
 *   changes.json
 *     suggestions  what Claude would do for a message, until the person says
 *                  yes or no. A yes is for one turn, soon, and counts only
 *                  while the plugin remembers it (`Yes`).
 *     runs         the one turn a message had with tools, and how it stands.
 *                  A message never gets a second.
 *     said, out    what the page was last told of each message, and what is on
 *                  its way there (kind "status").
 *
 * The session's hooks write it and the MCP server sends from it, so every
 * change is made under a lock.
 */
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import path from 'node:path';
import { readJsonSafe, writePrivate } from '../util/private-fs.js';
import { accessKnown, mayDo, standing } from './access.js';
import { blank, plainWords } from './clean.js';
import type { Outgoing } from './connection.js';
import { withoutEmails } from './page.js';
import { locked, type Share } from './records.js';
import { openRoom, type Message } from './room.js';
import { asShown } from './snapshot.js';

export type Status = 'waiting' | 'running' | 'done' | 'declined' | 'held' | 'stopped';
export type Mode = 'full' | 'approved';

export interface Suggestion {
  /** Of these very words: the person's yes names it. */
  id: string;
  seq: number;
  from: string;
  owner?: true;
  text: string;
  plan: string;
  at: number;
  state: 'waiting' | 'approved' | 'declined' | 'run';
  approvedAt?: number;
  /** Since when whoever asked is out, while a yes waits for its turn. */
  outAt?: number;
}
/** The person's yes to one change, in the very words they saw, as the plugin they said it to remembers it. What is written here of a yes counts only with it. */
export type Yes = Pick<Suggestion, 'id' | 'seq' | 'from' | 'owner' | 'text' | 'plan'>;
export interface Run {
  seq: number;
  from: string;
  mode: Mode;
  at: number;
  state: 'claimed' | 'running' | 'done' | 'stopped';
  endedAt?: number;
  /** What an approved turn said went to whoever asked for it. */
  answered?: true;
}
interface Out {
  id: string;
  seq: number;
  to: string;
  state: Status;
  plan?: string;
}
interface Changes {
  suggestions: Suggestion[];
  runs: Run[];
  said: Record<string, Status>;
  out: Out[];
}

/** A yes that no turn took up by then is asked for again. */
const APPROVAL_MS = 10 * 60_000;
/** After any change to the settings everyone has to come in again. Out for longer than this, a yes to them is over. */
const OUT_MS = 30_000;
/** What the person can be shown whole (plugin/hooks/visitor.ts). */
export const MAX_PLAN_CHARS = 2000;
const MAX_PLAN_LINES = 20;

const file = (share: Share) => path.join(share.folder, 'changes.json');
const read = (share: Share): Changes => ({ suggestions: [], runs: [], said: {}, out: [], ...readJsonSafe<Partial<Changes>>(file(share)) });
/** `fn` changes what it is given; nothing is written when it returns false. */
const change = (share: Share, fn: (c: Changes) => boolean | void): boolean =>
  locked(file(share), () => {
    const c = read(share);
    if (fn(c) === false) return false;
    writePrivate(file(share), JSON.stringify(c));
    return true;
  });
const say = (c: Changes, { seq, from }: { seq: number; from: string }, state: Status, plan?: string): void => {
  if (c.said[seq] === state && state !== 'waiting') return;
  c.said[seq] = state;
  c.out.push({ id: `status-${seq}-${randomUUID()}`, seq, to: from, state, ...(plan && { plan }) });
};

export const suggestionOf = (share: Share, seq: number): Suggestion | null => read(share).suggestions.find((s) => s.seq === seq) ?? null;
export const runOf = (share: Share, seq: number): Run | null => read(share).runs.find((r) => r.seq === seq) ?? null;

// ---- Suggesting, and the person's answer ----

/** What Claude would do for a message, in its own turn. Why it can't be kept, or null. */
export function propose(share: Share, m: Message, plan: string, now = Date.now()): string | null {
  const words = withoutEmails(blank(plainWords(plan)).text.trim(), share.folder);
  if (!words) return 'it has to say what you would do';
  if (words.length > MAX_PLAN_CHARS || words.split('\n').length > MAX_PLAN_LINES) return `it can have at most ${MAX_PLAN_CHARS.toLocaleString('en-US')} characters and ${MAX_PLAN_LINES} lines, so the user can read all of it. Say it shorter`;
  const kept = change(share, (c) => {
    const was = c.suggestions.find((s) => s.seq === m.seq);
    if ((was && was.state !== 'waiting') || c.runs.some((r) => r.seq === m.seq)) return false;
    const one: Suggestion = { id: randomUUID(), seq: m.seq, from: m.from, ...(m.owner && { owner: true as const }), text: m.body, plan: words, at: now, state: 'waiting' };
    c.suggestions = [...c.suggestions.filter((s) => s !== was), one];
    say(c, m, 'waiting', words);
  });
  return kept ? null : 'the user answered this one already';
}

/** Whether whoever asked for it can still ask for it now. */
function canStillAsk(share: Share, s: Pick<Suggestion, 'from' | 'owner'>, now: number): boolean {
  if (s.owner) return accessKnown(share, now);
  const is = standing(share, s.from, now);
  return is.known && is.in && is.can !== undefined;
}
/** What to ask the person about: nothing of someone who isn't let in now. */
export const waitingSuggestions = (share: Share, now = Date.now()): Suggestion[] => read(share).suggestions.filter((s) => s.state === 'waiting' && canStillAsk(share, s, now));

/** The person's answer to one, by the id of the words they saw. False when it isn't theirs to answer any more. */
export const decide = (share: Share, id: string, yes: boolean, now = Date.now()): boolean =>
  change(share, (c) => {
    const s = c.suggestions.find((x) => x.id === id);
    if (!s || s.state !== 'waiting' || (yes && !canStillAsk(share, s, now))) return false;
    if (yes) Object.assign(s, { state: 'approved', approvedAt: now, outAt: undefined });
    else {
      s.state = 'declined';
      say(c, s, 'declined');
    }
  });

/** Whether a yes is over: not used in time, whoever asked was out for too long, or is back, or removed, and may no longer ask for it. */
function lapsed(share: Share, s: Suggestion, now: number): boolean {
  if (now - (s.approvedAt ?? 0) >= APPROVAL_MS || (s.outAt !== undefined && now - s.outAt >= OUT_MS)) return true;
  const is = s.owner ? null : standing(share, s.from, now);
  return share.removed?.includes(s.from) === true || (is?.known === true && is.in && is.can === undefined);
}
const isFor = (yes: Yes, s: Suggestion): boolean => yes.id === s.id && yes.seq === s.seq && yes.from === s.from && yes.text === s.text && yes.plan === s.plan && (yes.owner === true) === (s.owner === true);
/** The next change with a yes that still holds, of those the person gave (`yeses`). While whoever asked is out it waits. */
export const approved = (share: Share, now: number, yeses: Yes[]): Suggestion | null =>
  read(share).suggestions.find((s) => s.state === 'approved' && yeses.some((y) => isFor(y, s)) && !lapsed(share, s, now) && canStillAsk(share, s, now)) ?? null;
/** Those written down as said yes to, for the plugin to compare with what it remembers. */
export const saidYes = (share: Share): Suggestion[] => read(share).suggestions.filter((s) => s.state === 'approved');
/** The plugin knows of no such yes, as after a reload: the person is asked again. */
export const askAgain = (share: Share, id: string): boolean =>
  change(share, (c) => {
    const s = c.suggestions.find((x) => x.id === id && x.state === 'approved');
    if (!s) return false;
    Object.assign(s, { state: 'waiting', approvedAt: undefined, outAt: undefined });
  });

// ---- The turn that makes it ----

/** Takes a message for its one turn with tools: of full access, or of the person's `yes`. False when it had it. */
export const claimRun = (share: Share, m: { seq: number; from: string }, yes: Yes | null, now = Date.now()): boolean =>
  change(share, (c) => {
    if (c.runs.some((r) => r.seq === m.seq)) return false;
    if (yes) {
      const s = c.suggestions.find((x) => x.seq === m.seq && x.state === 'approved' && isFor(yes, x));
      if (!s) return false;
      s.state = 'run';
    }
    c.runs.push({ seq: m.seq, from: m.from, mode: yes ? 'approved' : 'full', at: now, state: 'claimed' });
  });
/** That turn didn't start. `refused`: Claude Code wouldn't, so the person is asked again. */
export const unclaimRun = (share: Share, seq: number, refused: boolean): boolean =>
  change(share, (c) => {
    const run = c.runs.find((r) => r.seq === seq && r.state === 'claimed');
    if (!run) return false;
    c.runs = c.runs.filter((r) => r !== run);
    const s = c.suggestions.find((x) => x.seq === seq && x.state === 'run');
    if (s) s.state = refused ? 'waiting' : 'approved';
  });
/** It started, or work it left running came back. */
export const runStarted = (share: Share, seq: number): boolean =>
  change(share, (c) => {
    const run = c.runs.find((r) => r.seq === seq);
    if (!run || run.state === 'stopped' || run.state === 'running') return false;
    run.state = 'running';
    say(c, run, 'running');
  });
/** Its turn is over. For a turn of words, what the page was told of its message is no longer so. */
export const runEnded = (share: Share, m: { seq: number; from: string }, now = Date.now()): boolean =>
  change(share, (c) => {
    const run = c.runs.find((r) => r.seq === m.seq);
    if (!run) {
      if (c.said[m.seq] !== 'held') return false;
      say(c, m, 'done');
      return;
    }
    if (run.state === 'stopped' || run.state === 'done') return false;
    Object.assign(run, { state: 'done', endedAt: now });
    say(c, run, 'done');
  });
/** Whoever asked for it may no longer. Nothing more of it runs. */
export const stopRun = (share: Share, seq: number, now = Date.now()): boolean =>
  change(share, (c) => {
    const run = c.runs.find((r) => r.seq === seq);
    if (!run || run.state === 'stopped') return false;
    Object.assign(run, { state: 'stopped', endedAt: now });
    say(c, run, 'stopped');
  });

/** Whether the next tool of a message's turn may run: yes, not (`no`), or not yet known. `byYes`: the plugin took it up for a yes of the person's. */
export function runMay(share: Share, seq: number, now = Date.now(), byYes = false): 'yes' | 'wait' | 'no' {
  const run = runOf(share, seq);
  const m = openRoom(share.folder).messages().find((x) => x.seq === seq);
  if (!run || run.state === 'stopped' || !m || now >= share.expiresAt || openRoom(share.folder).outdated(true)) return 'no';
  if (run.mode === 'approved' && !byYes) return 'no';
  if (m.owner) return !accessKnown(share, now) ? 'wait' : run.mode === 'approved' || mayDo(share, m, now) === 'full' ? 'yes' : 'no';
  if (share.removed?.includes(m.from)) return 'no';
  const is = standing(share, m.from, now);
  // After any change to the settings everyone has to come in again, which takes a moment.
  if (!is.known || !is.in) return 'wait';
  return (run.mode === 'full' ? mayDo(share, m, now) === 'full' : is.can !== undefined) ? 'yes' : 'no';
}

/** Whether a turn that was taken up for a message may still start as what it was taken up for. */
export function mayStart(share: Share, seq: number, mode: 'suggest' | Mode | undefined, now = Date.now()): boolean {
  if (!share.access) return true;
  if (mode === 'full' || mode === 'approved') return runMay(share, seq, now, mode === 'approved') === 'yes';
  const m = openRoom(share.folder).messages().find((x) => x.seq === seq);
  const does = m ? mayDo(share, m, now) : 'held';
  return mode === 'suggest' ? does === 'suggest' || does === 'full' : does !== 'held';
}

/** The approved turns whose words haven't gone to whoever asked. Whether one has ended, its transcript says. */
export const unansweredRuns = (share: Share): Run[] => read(share).runs.filter((r) => r.mode === 'approved' && !r.answered && r.state !== 'stopped');
export const runAnswered = (share: Share, seq: number): boolean =>
  change(share, (c) => {
    const run = c.runs.find((r) => r.seq === seq);
    if (!run) return false;
    run.answered = true;
  });

// ---- What the page is told ----

/**
 * Brings what the page says of waiting messages up to date with who is let in:
 * someone who isn't has theirs held, and a yes that is over is asked for again.
 * `open`: messages with no answer that no turn was started for.
 */
export function noteHeld(share: Share, open: Message[], now = Date.now()): void {
  if (!accessKnown(share, now)) return;
  const held = open.filter((m) => mayDo(share, m, now) === 'held');
  const was = read(share);
  const over = (s: Suggestion) => s.state === 'approved' && lapsed(share, s, now);
  const moved = (s: Suggestion) => s.state === 'approved' && (s.outAt !== undefined) === canStillAsk(share, s, now);
  const due =
    held.some((m) => was.said[m.seq] !== 'held') ||
    was.suggestions.some((s) => over(s) || moved(s) || (s.state === 'waiting' && (was.said[s.seq] === 'held') === canStillAsk(share, s, now)));
  if (!due) return;
  change(share, (c) => {
    for (const m of held) say(c, m, 'held');
    for (const s of c.suggestions) {
      if (over(s)) s.state = 'waiting';
      else if (moved(s)) s.outAt = s.outAt === undefined ? now : undefined;
      if (s.state !== 'waiting') continue;
      if (!canStillAsk(share, s, now)) say(c, s, 'held');
      else if (c.said[s.seq] !== 'waiting') say(c, s, 'waiting', s.plan);
    }
  });
}

/** Sends what is on its way, in order, a plan as the page shows this session's own words: with no path of this computer. One that fails goes again under the same id, so the relay keeps it once. */
export async function sendStatuses(share: Share, send: (m: Outgoing) => Promise<unknown>): Promise<void> {
  const where = { repoDir: share.stream?.repoDir ?? null, home: homedir() };
  for (const { id, seq, to, state, plan } of read(share).out) {
    await send({ kind: 'status', body: JSON.stringify({ state, ...(plan && { plan: asShown(plan, where) }) }), replyTo: seq, to: [to], id });
    change(share, (c) => void (c.out = c.out.filter((o) => o.id !== id)));
  }
}
