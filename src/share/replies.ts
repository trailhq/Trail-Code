/**
 * What visitors wrote that waits for the person who shared, and the person's
 * replies on their way out, in the share's own folder:
 *
 *   replies.json  [{ seq, to, body }], each until the relay has it
 *
 * The session's hooks write a reply once the person has said yes to its exact
 * words; the MCP server, which holds the connection, sends it (runner.ts).
 */
import path from 'node:path';
import { readJsonSafe, writePrivate } from '../util/private-fs.js';
import { blank } from './clean.js';
import type { Outgoing } from './connection.js';
import { locked, type Share } from './records.js';
import { isNotice, openRoom, type Message } from './room.js';

export const MAX_REPLY_CHARS = 4000;

interface Reply {
  seq: number;
  to: string;
  body: string;
}
const file = (share: Share) => path.join(share.folder, 'replies.json');
const replies = (share: Share): Reply[] => readJsonSafe<Reply[]>(file(share)) ?? [];

/** Messages with no reply, or one on its way, first to come first: what the person is shown. Someone removed from the share asks nothing any more. */
export function openMessages(share: Share): Message[] {
  const going = replies(share);
  return openRoom(share.folder)
    .asked(share.name)
    .filter(({ m, answer }) => !answer && !going.some((r) => r.to === m.from && r.seq >= m.seq) && (m.owner || !share.removed?.includes(m.from)))
    .map(({ m }) => m);
}
/** Those that wait for the person. */
export const waitingMessages = (share: Share): Message[] => openMessages(share).filter((m) => !isNotice(m));
/** Those that only say someone has the context: they wait for nothing, and can be written back to. */
export const arrivals = (share: Share): Message[] => openMessages(share).filter(isNotice);

/** Those who wrote there, and when this computer first heard from each. */
export function firstHeard(share: Share): Map<string, number> {
  const by = new Map<string, number>();
  for (const m of openRoom(share.folder).messages()) if (m.from !== share.name && !by.has(m.from)) by.set(m.from, m.heard ?? m.ts);
  return by;
}
/** When something visitors wrote waited for an answer, as [from, until]. */
export const waitsOf = (share: Share): [number, number][] =>
  openRoom(share.folder)
    .asked(share.name)
    .filter(({ m }) => !isNotice(m))
    .map(({ m, answer }) => [m.heard ?? m.ts, answer ? (answer.heard ?? answer.ts) : Infinity]);

/** Only for words the person said yes to. Why it can't go, or null once it is on its way. */
export function queueReply(share: Share, seq: number, text: string): string | null {
  const body = text.trim();
  if (!body || body.length > MAX_REPLY_CHARS) return `a reply is 1 to ${MAX_REPLY_CHARS} characters`;
  const { secrets, invites } = blank(body);
  if (secrets || invites) return 'it looks like it holds a key, a password or an invite';
  return locked(file(share), () => {
    const m = openMessages(share).find((x) => x.seq === seq);
    if (!m) return 'that message has a reply already, or is gone';
    writePrivate(file(share), JSON.stringify([...replies(share), { seq, to: m.from, body }]));
    return null;
  });
}

/** Sends what waits. One that fails stays, and goes again under the same id, so the relay keeps it once. */
export async function sendReplies(share: Share, send: (m: Outgoing) => Promise<unknown>): Promise<void> {
  for (const { seq, to, body } of replies(share)) {
    await send({ kind: 'answer', body, replyTo: seq, to: [to], id: `answer-${share.room}-${seq}` });
    locked(file(share), () => writePrivate(file(share), JSON.stringify(replies(share).filter((r) => r.seq !== seq))));
  }
}
