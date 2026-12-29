/**
 * A shared session's work, sent to its room as it happens.
 *
 * A turn goes out as it happens, from its first step on. While something a
 * visitor wrote waits for an answer it goes at its end: whether it is about
 * them, and so isn't sent, may show only there (snapshot.ts, `settled`).
 *
 * The session's transcript, the one it was shared from and no other, is made
 * fit to share exactly as the page is (snapshot.ts), and the entries that are
 * new go as a message of kind `work` ({ entries, end?, stop? }): at most one
 * every five seconds, and one at each turn's end, when the page is brought up
 * to date too. How far that got is in the share's record, so nothing goes
 * twice across restarts.
 *
 * What a message can't hold whole, such as a long answer, goes in pieces: the
 * first marked more: true, each after it cont: true (with more: true but the
 * last), which the page joins back into one.
 */
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { readJsonSafe, writePrivate } from '../util/private-fs.js';
import { keepPublishes } from './artifact-keep.js';
import { runAnswered, runOf, unansweredRuns } from './changes.js';
import type { Outgoing } from './connection.js';
import { firstHeard } from './replies.js';
import { emailsOut, readPage, withoutEmails } from './page.js';
import { updateShare, type Share, type Stream } from './records.js';
import type { Said } from './relay.js';
import { openRoom, type Message } from './room.js';
import { sealSnapshot } from './seal.js';
import { asShown, buildSnapshot, deep, type Built, type Entry } from './snapshot.js';
import { untagged } from './visitor-turn.js';
import { waitsOf } from './visitors.js';

export const WORK_EVERY_MS = 5000;
/** A room holds 10,000 messages: the stream stops short of that, so replies and the closing line still fit. */
export const WORK_STOP_AT = 8000;
/** The relay takes 64 KB of sealed payload a message; a body of this many bytes stays under it once sealed. */
export const WORK_MAX_CHARS = 40_000;
/** Text a piece holds, in bytes as JSON, leaving room for the rest of the entry. */
const PIECE_BYTES = WORK_MAX_CHARS - 4000;
/** Past this many pieces an entry is cut; the page still has it whole. */
export const MAX_PIECES = 40;
const PAGE_TRIES = 8;
const CUT = '\n… (cut: too long to send)';

const bytes = (s: string) => Buffer.byteLength(s, 'utf8');

/** Text in pieces of at most PIECE_BYTES as JSON, cut at a line's end where one is near, never inside a character. */
export function splitText(text: string): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest) {
    // The most that fits.
    let lo = 1;
    let hi = Math.min(rest.length, PIECE_BYTES);
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (bytes(JSON.stringify(rest.slice(0, mid))) <= PIECE_BYTES) lo = mid;
      else hi = mid - 1;
    }
    let n = lo;
    if (n < rest.length) {
      const line = rest.lastIndexOf('\n', n - 1) + 1;
      if (line > n / 2) n = line;
      const c = rest.charCodeAt(n - 1);
      if (n > 1 && c >= 0xd800 && c <= 0xdbff) n--;
    }
    out.push(rest.slice(0, n));
    rest = rest.slice(n);
  }
  return out;
}

/** One entry as what can be sent: itself, or its text in pieces. A step's input and output, already short, are cut instead. */
function pieces(entry: Entry): Entry[] {
  if (bytes(JSON.stringify({ entries: [entry] })) <= WORK_MAX_CHARS) return [entry];
  if (entry.kind !== 'tool' && typeof entry.text === 'string') {
    let parts = splitText(entry.text);
    if (parts.length > MAX_PIECES) parts = [...parts.slice(0, MAX_PIECES - 1), parts[MAX_PIECES - 1] + CUT];
    const last = parts.length - 1;
    return parts.map((text, i) => ({ ...entry, text, ...(i > 0 && { cont: true as const }), ...(i < last && { more: true as const }) }));
  }
  return [{ ...entry, ...(entry.result && { result: entry.result.slice(0, WORK_MAX_CHARS / 8) + CUT }), ...(entry.input && { input: Object.fromEntries(Object.entries(entry.input).map(([k, v]) => [k, v.slice(0, 2000)])) }) }];
}

/** Entries in bodies each under the relay's size. */
function chunk(entries: Entry[]): Entry[][] {
  const out: Entry[][] = [];
  let now: Entry[] = [];
  for (const e of entries) {
    if (now.length && bytes(JSON.stringify({ entries: [...now, e], end: true })) > WORK_MAX_CHARS) {
      out.push(now);
      now = [];
    }
    now.push(e);
  }
  if (now.length || !out.length) out.push(now);
  return out;
}

export interface Look {
  entries: Entry[];
  stream: Stream;
  now: number;
  /** How many turns the session has ended, and how many entries there were at each one's end. */
  turns: number;
  turnEnds?: number[];
  /** The last entry is a visitor's message whose turn was stopped: no line of the transcript ends that one. */
  stoppedLast?: boolean;
  /** The room's latest message number. */
  roomSeq: number;
}

/** What to send now. `upload`: a turn ended, so the page is due. Pure. */
export function nextWork({ entries, stream, now, turns, turnEnds = [], stoppedLast = false, roomSeq }: Look): { bodies: string[]; stream: Stream; upload: boolean } {
  let s = stream;
  const none = { bodies: [], stream: s, upload: false };
  if (s.stopped) return none;
  // The rest of the turn that shared (its reply with the link) isn't sent:
  // nothing goes until it ends, and then from the entry after it.
  if (s.skipTurn) {
    if (turnEnds.length <= s.turns) return none;
    const after = turnEnds[s.turns]!;
    s = { ...s, sent: after, start: after, turns: s.turns + 1, skipTurn: false };
  }
  if (roomSeq >= WORK_STOP_AT) return { bodies: [JSON.stringify({ entries: [], stop: 'full' })], stream: { ...s, stopped: true, turns }, upload: false };
  const ended = turns > s.turns;
  let ready = entries.slice(s.sent);
  // A step whose output hasn't come yet waits for it, unless the turn is over.
  if (!ended) {
    const running = (e: Entry) => e.kind === 'tool' && e.result === undefined && e.error !== true && !e.refused && !e.artifact;
    let k = ready.length;
    while (k > 0 && running(ready[k - 1]!)) k--;
    ready = ready.slice(0, k);
  }
  if (!ended && (!ready.length || now - s.sentAt < WORK_EVERY_MS)) return none;
  const parts = chunk(ready.flatMap(pieces));
  const bodies = parts.map((p, i) => JSON.stringify({ entries: p, ...((ended || stoppedLast) && i === parts.length - 1 && { end: true }) }));
  return { bodies, stream: { ...s, sent: s.sent + ready.length, sentAt: now, turns }, upload: ended };
}

export interface Streaming {
  home: string;
  share: Share;
  send: (m: Outgoing) => Promise<unknown>;
  /** Puts the sealed page up, and says how it went. */
  upload: (data: string) => Promise<Said>;
  log?: (line: string) => void;
  now?: number;
}

/**
 * One look at a share: what its session did since the last is sent, the page
 * brought up to date at a turn's end, and a question answered with what its
 * turn said. A look that fails is made good by the next.
 */
export async function streamShare({ home, share, send, upload, log = () => {}, now = Date.now() }: Streaming): Promise<void> {
  const save = (change: Partial<Stream>) => updateShare(home, share.room, (s) => ({ ...s, stream: { ...s.stream, ...change } }));
  await emptyOutbox(share, send);
  let { stream } = share;
  let text: string;
  try {
    if (statSync(stream.transcript).size === stream.size) return;
    text = readFileSync(stream.transcript, 'utf8');
  } catch {
    return; // not there now
  }
  // A last line still being written waits for the next look.
  const whole = text.slice(0, text.lastIndexOf('\n') + 1);
  const where = { repoDir: stream.repoDir, home: homedir() };
  const snapshot = buildSnapshot(whole, { ...where, host: share.name, visitors: firstHeard(share), waits: waitsOf(share), since: share.createdAt });
  if (stream.skipTurn) {
    // What is published in the rest of the turn that shared is left out with
    // it. Noted before any is kept: each is looked at once.
    const end = snapshot.turnEnds[stream.turns] ?? Infinity;
    const skipped = snapshot.publishes.filter((p) => p.entry !== null && p.entry >= stream.start && p.entry < end).map((p) => `${p.id}.${p.v}`);
    const withheld = [...new Set([...(stream.withheld ?? []), ...skipped])];
    stream = { ...stream, withheld };
    save({ withheld });
  }
  // What a turn published goes when the turn does.
  const waits = snapshot.publishes.findIndex((p) => p.entry !== null && p.entry >= snapshot.settled);
  // A copy that couldn't be made never holds up the work itself.
  try {
    keepPublishes({ ...share, stream }, waits < 0 ? snapshot.publishes : snapshot.publishes.slice(0, waits), now);
  } catch (err) {
    log(`trail share: couldn't keep what "${share.topic}" published: ${(err as Error).message}`);
  }
  // A visitor's turn goes to the page as its answer goes to them.
  const clean = emailsOut(share.folder);
  const entries = snapshot.entries.slice(0, snapshot.settled).map((e, i) => (snapshot.theirs.has(i) ? deep(e, clean) : e));
  const out = nextWork({ entries, stream, now, turns: snapshot.turnEnds.length, turnEnds: snapshot.turnEnds, stoppedLast: snapshot.stopped.has(entries.length - 1), roomSeq: openRoom(share.folder).state().lastSeq });
  // Kept before it is sent, so that what fails half way goes on from there.
  const pageDue = out.upload || stream.pageDue === true;
  fillOutbox(share, out.bodies);
  save({ ...out.stream, pageDue, size: null });
  await emptyOutbox(share, send);
  // With the stream as it is now: skipping the turn that shared moves its start.
  if (snapshot.title && snapshot.title !== share.title && share.keptUntil) updateShare(home, share.room, (s) => ({ ...s, title: snapshot.title! }));
  if (pageDue) await freshPage({ ...share, stream: out.stream }, snapshot.title, entries, upload);
  await answerTalk({ share, snapshot, where, send, now });
  const caughtUp = out.stream.sent >= entries.length && whole.length === text.length;
  save({ pageDue: false, size: caughtUp ? bytes(text) : null });
}

// ---- Work on its way ----
//
// Each message has an id made from what it says and where in the room it
// stands, so one sent again after a failure is kept once by the relay.

interface Work {
  id: string;
  body: string;
}
const outboxFile = (share: Share) => path.join(share.folder, 'outbox.json');
const outbox = (share: Share): Work[] => readJsonSafe<Work[]>(outboxFile(share)) ?? [];

function fillOutbox(share: Share, bodies: string[]): void {
  if (!bodies.length) return;
  const from = share.stream.sent;
  const work = bodies.map((body, i) => ({ id: createHash('sha256').update(JSON.stringify([share.room, from, i, body, share.stream.turns])).digest('base64url'), body }));
  writePrivate(outboxFile(share), JSON.stringify(work));
}
async function emptyOutbox(share: Share, send: Streaming['send']): Promise<void> {
  let left = outbox(share);
  while (left.length) {
    await send({ kind: 'work', ...left[0]! });
    left = left.slice(1);
    writePrivate(outboxFile(share), JSON.stringify(left));
  }
}

/**
 * The page as it was shared, with what the session did since, sealed with the
 * link's key. Past the relay's size, the newest whole turns that fit, after an
 * entry saying how many earlier ones were left out.
 */
async function freshPage(share: Share, title: string | null, entries: Entry[], upload: Streaming['upload']): Promise<void> {
  const page = readPage(share.folder);
  if (!page) return;
  const { summary: _, ...kept } = page;
  // As the session is called now: Claude Code may name it after it was shared.
  const shown = { ...kept, title: title ?? kept.title };
  const since = entries.slice(share.stream.start);
  const all = [...page.entries, ...since];
  const starts = all.flatMap((e, i) => (e.kind === 'user' ? [i] : []));
  let drop = 0;
  for (let i = 0; i < PAGE_TRIES; i++) {
    const list: Entry[] = drop ? [{ kind: 'gap', turns: drop }, ...all.slice(starts[drop] ?? all.length)] : all;
    // streamed: how many of the stream's entries the page holds, so whoever
    // opens it is shown the rest from the room, and nothing twice.
    const { data } = await sealSnapshot({ ...shown, entries: list, streamed: since.length }, share.pageKey);
    if ((await upload(data)) !== 'too big') return;
    drop = Math.min(starts.length - 1, Math.max(drop + 1, Math.ceil((drop + starts.length) / 2)));
    if (drop <= 0) return;
  }
}

/** The clock of the claim and the transcript's are this computer's, a moment apart at most. */
const CLOCK_MS = 1000;

/**
 * A question from a visitor who may only talk ran as a turn of its own: once
 * that turn has ended, its words go to them as the answer, so it reads as the
 * session said it, in the person's terminal and on the page alike. Never words
 * a key was taken out of: the question then waits for another turn. Where the
 * person typed into that turn, the answer ends there: the rest answers them.
 * With nothing said before, the question is theirs to answer. So is one whose
 * turn they stopped, and none of what it had said goes to anyone.
 *
 * In a share with permissions a turn with tools is answered the same way. The
 * one that made a change the person said yes to is that message's second, so
 * its words go as an answer of their own.
 */
async function answerTalk({ share, snapshot, where, send, now }: { share: Share; snapshot: Built; where: Parameters<typeof asShown>[1]; send: Streaming['send']; now: number }): Promise<void> {
  const room = openRoom(share.folder);
  const asks = room.asked(share.name).flatMap(({ m, answer }) => (answer || room.claimOf(m.seq)?.left ? [] : [m]));
  const runs = share.access ? unansweredRuns(share).flatMap((r) => room.messages().find((m) => m.seq === r.seq) ?? []) : [];
  if (!asks.length && !runs.length) return;
  const { entries, turnEnds, held, typedOver, stopped } = snapshot;
  for (const [i, e] of entries.entries()) {
    if (e.kind !== 'user' || (!e.talk && !share.access)) continue;
    // The turn of this question, not of one asked before in the same words.
    const its = (since: (m: Message) => number | undefined) => (m: Message) => {
      const at = since(m);
      return m.from === e.by && at !== undefined && (!e.at || Date.parse(e.at) >= at - CLOCK_MS) && asShown(untagged(m.body), where) === e.text;
    };
    const run = e.talk ? undefined : runs.find(its((m) => runOf(share, m.seq)?.at));
    const ask = run ?? asks.find(its((m) => (e.talk || runOf(share, m.seq)?.mode === 'full' ? room.claimOf(m.seq)?.at : undefined)));
    if (!ask) continue;
    const list = run ? runs : asks;
    const leave = () => {
      list.splice(list.indexOf(ask), 1);
      if (run) runAnswered(share, ask.seq);
      else room.leave(ask.seq, now);
    };
    if (stopped.has(i)) {
      leave();
      continue;
    }
    const ended = turnEnds.find((n) => n > i);
    if (ended === undefined) continue;
    const next = entries.findIndex((x, j) => j > i && x.kind === 'user');
    const said = entries.slice(i + 1, next === -1 ? ended : Math.min(next, ended)).flatMap((x, j) => (x.kind === 'assistant' ? [{ text: x.text!, held: held.has(i + 1 + j) }] : []));
    if (!said.length && typedOver.has(i)) leave();
    if (!said.length || said.some((x) => x.held)) continue;
    // One message holds so much: a longer answer is in the stream whole.
    const answer = withoutEmails(said.map((x) => x.text).join('\n\n'), share.folder);
    const body = bytes(answer) > WORK_MAX_CHARS ? `${splitText(answer)[0]}\n… (the rest is on the page)` : answer;
    list.splice(list.indexOf(ask), 1);
    await send({ kind: 'answer', body, replyTo: ask.seq, to: [ask.from], id: `${run ? 'did' : 'answer'}-${share.room}-${ask.seq}` });
    if (run) runAnswered(share, ask.seq);
  }
}
