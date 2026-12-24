/**
 * The todos whoever shared a session keeps with its visitors: one list, which
 * either side adds to, gives out and ticks off. The rules are the visitors'
 * side's too (plugin/rooms/server/src/shared-todos.mjs). In the share's folder:
 *
 *   todos.jsonl     every change, as the relay numbered it (room.ts)
 *   todos-out.json  [{ id, body, at }], this person's changes until the relay
 *                   has them; they count here at once
 *
 * The person's own todos are another list, which nothing here reads.
 */
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { HOST_OUT, sharedFrom } from '../../plugin/rooms/server/src/shared-todo-files.mjs';
import { bodyOf, changesFor, newsInWords, todosInWords, type NewsLine, type SharedTodo, type TodoAsk } from '../../plugin/rooms/server/src/shared-todos.mjs';
import { readJsonSafe, writePrivate } from '../util/private-fs.js';
import { blank } from './clean.js';
import type { Outgoing } from './connection.js';
import { locked, type Share } from './records.js';
import { openRoom } from './room.js';

export type { TodoAsk };

interface Out {
  id: string;
  body: string;
  at: number;
}
const file = (share: Share) => path.join(share.folder, HOST_OUT);
const going = (share: Share): Out[] => readJsonSafe<Out[]>(file(share)) ?? [];

export interface ShareTodos {
  room: string;
  topic: string;
  me: string;
  people: string[];
  todos: SharedTodo[];
  /** The list, for the agent. */
  words: string;
}
export function todosOf(share: Share): ShareTodos {
  const { todos, people } = sharedFrom(share.folder, share.name);
  return { room: share.room, topic: share.topic, me: share.name, people: people.filter((n) => n === share.name || !share.removed?.includes(n)), todos, words: todosInWords(todos, share.name) };
}
/** What visitors did to the list, for the person, first to come first. */
export const todoNews = (share: Share): NewsLine[] => newsInWords(sharedFrom(share.folder, share.name).news, share.name);

/** One change the person asked for. Why it can't be made, or null once it counts here and is on its way. */
export function changeTodos(share: Share, ask: TodoAsk, now = Date.now()): string | null {
  const { secrets, invites } = blank([...(ask.add ?? []), ask.title ?? ''].join('\n'));
  if (secrets || invites) return 'it looks like it holds a key, a password or an invite';
  if (openRoom(share.folder).outdated()) return 'Trail was updated while the shared session was open, so nobody would see it. Restart Claude Code there first';
  return locked(file(share), () => {
    const { todos, people } = todosOf(share);
    const { changes, why } = changesFor(todos, ask, { me: share.name, host: share.name, people }, () => randomUUID().slice(0, 13));
    if (!changes) return why ?? 'nothing to change was said';
    writePrivate(file(share), JSON.stringify([...going(share), ...changes.map((c) => ({ id: `todo-${randomUUID()}`, body: bodyOf(c), at: now }))]));
    return null;
  });
}

/** Sends what waits, in order. One that fails stays with those after it, and goes again under the same id, so the relay keeps it once. */
export async function sendTodos(share: Share, send: (m: Outgoing) => Promise<unknown>): Promise<void> {
  for (const { id, body } of going(share)) {
    await send({ kind: 'work', body, id });
    locked(file(share), () => writePrivate(file(share), JSON.stringify(going(share).filter((o) => o.id !== id))));
  }
}
