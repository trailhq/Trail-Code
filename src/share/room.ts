/**
 * One share's room on the relay, as this computer has it, in the share's own
 * folder:
 *
 *   room.json       the seat: its address, its secrets and the person's name in it
 *   messages.jsonl  what was said there, once each
 *   state.json      how far it was read, and which process listens
 *
 * Each session's MCP server may write here, so every change is made under a
 * lock.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { appendPrivateFile } from '../util/private-file.js';
import { readJsonSafe, writePrivate } from '../util/private-fs.js';
import { locked } from './records.js';

export interface Seat {
  relayUrl: string;
  room: string;
  /** The room's token, its messages' key, and the secret that proves who made it. */
  token: string;
  key: string;
  member: string;
  name: string;
}

export interface Message {
  seq: number;
  from: string;
  ts: number;
  id: string;
  kind: 'ask' | 'tell' | 'answer';
  body: string;
  replyTo: number | null;
  /** Sent from the share's page. */
  web: boolean;
  /** Meant for others there, and not for whoever shared the session: neither sent to them nor with their @name in it. */
  aside?: true;
  /** Written by whoever shared the session, but in a browser: the relay's word, never the message's own. It goes by the session's name. */
  owner?: true;
  /** When it got here, by this computer's clock, as the session's own lines are dated. `ts` is the relay's. */
  heard?: number;
}

/** Someone saying they have read the session, as their Claude is asked to pass on (src/join.ts): it asks for nothing. */
const GOT_CONTEXT = /^\W*(?:(?<who>[\w.'’ -]+?)(?:['’]ve| have| has)? )?got the context\W*$/i;
export function isNotice(m: Pick<Message, 'from' | 'body'>): boolean {
  const said = GOT_CONTEXT.exec(m.body);
  return said !== null && ['', 'i', 'we', m.from.toLowerCase()].includes((said.groups!.who ?? '').toLowerCase());
}

interface State {
  lastSeq: number;
  listener?: { pid: number; at: number };
}

/** How long a process that listens is trusted to be there without saying so again. */
const LISTENER_MS = 15_000;

export type Room = ReturnType<typeof openRoom>;

export function openRoom(folder: string) {
  const at = (name: string) => path.join(folder, name);
  const state = (): State => ({ lastSeq: 0, ...readJsonSafe<Partial<State>>(at('state.json')) });
  /** `fn` changes the state it is given; false leaves it as it was. */
  const change = (fn: (s: State) => boolean): boolean =>
    locked(at('state.json'), () => {
      const s = state();
      if (!fn(s)) return false;
      writePrivate(at('state.json'), JSON.stringify(s));
      return true;
    });

  function messages(): Message[] {
    let text = '';
    try {
      text = readFileSync(at('messages.jsonl'), 'utf8');
    } catch {
      return [];
    }
    return text.split('\n').flatMap((line) => {
      try {
        return line ? [JSON.parse(line) as Message] : [];
      } catch {
        return []; // cut short by a crash
      }
    });
  }

  return {
    folder,
    state,
    messages,
    seat: () => readJsonSafe<Seat>(at('room.json')),
    saveSeat: (seat: Seat) => writePrivate(at('room.json'), JSON.stringify(seat)),

    /** Keeps a message, unless it was read before: the relay sends again what a cut connection may have missed. */
    append: (m: Message): boolean =>
      change((s) => {
        if (m.seq <= s.lastSeq) return false;
        appendPrivateFile(at('messages.jsonl'), `${JSON.stringify({ ...m, heard: Date.now() })}\n`);
        s.lastSeq = m.seq;
        return true;
      }),
    /** Read as far as `seq`, with nothing to keep. */
    seen: (seq: number): boolean => change((s) => seq > s.lastSeq && ((s.lastSeq = seq), true)),

    /** What visitors, and the owner at a browser, wrote to `host`, first to come first, each with its answer. One answers all its reader wrote up to it. */
    asked(host: string): { m: Message; answer?: Message }[] {
      const all = messages();
      const answers = all.filter((m) => m.from === host && !m.owner && m.kind === 'answer').map((answer) => ({ answer, to: all.find((m) => m.seq === answer.replyTo) }));
      return all
        .filter((m) => m.kind === 'ask' && (m.from !== host || m.owner === true))
        .map((m) => ({ m, answer: answers.find(({ to }) => to?.from === m.from && to.seq >= m.seq)?.answer }));
    },

    /** Whether this process is the one that connects and streams, from now on. Asked again every few seconds. */
    listen(pid: number, now = Date.now()): boolean {
      const is = state().listener;
      if (is?.pid === pid && now - is.at < LISTENER_MS / 3) return true;
      return change((s) => {
        if (s.listener && s.listener.pid !== pid && now - s.listener.at < LISTENER_MS) return false;
        s.listener = { pid, at: now };
        return true;
      });
    },
    stopListening: (pid: number): boolean => change((s) => s.listener?.pid === pid && (delete s.listener, true)),
  };
}
