/**
 * One share's room on the relay, as this computer has it, in the share's own
 * folder:
 *
 *   room.json       the seat: its address, its secrets and the person's name in it
 *   messages.jsonl  what was said there, once each
 *   state.json      how far it was read, which messages a turn was started
 *                   for, and which process listens
 *
 * The MCP server writes what arrives; the session's hooks claim messages. So
 * every change is made under a lock.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { appendPrivateFile } from '../util/private-file.js';
import { readJsonSafe, writePrivate } from '../util/private-fs.js';
import { locked, type Way } from './records.js';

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
  /** Sent from the share's page, which shows what a visitor's turn does. */
  web: boolean;
  /** Written by whoever shared the session, but in a browser: the relay's word, never the message's own. It goes by the session's name. */
  owner?: true;
}

/** A message a turn was started for: what the visitor could do, how many times, and when last. */
interface Claim {
  way: Way;
  n: number;
  at: number;
}
interface State {
  lastSeq: number;
  claims: Record<string, Claim>;
  listener?: { pid: number; at: number };
}

/** How long a process that listens is trusted to be there without saying so again. */
const LISTENER_MS = 15_000;

export type Room = ReturnType<typeof openRoom>;

export function openRoom(folder: string) {
  const at = (name: string) => path.join(folder, name);
  const state = (): State => ({ lastSeq: 0, claims: {}, ...readJsonSafe<Partial<State>>(at('state.json')) });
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
        appendPrivateFile(at('messages.jsonl'), `${JSON.stringify(m)}\n`);
        s.lastSeq = m.seq;
        return true;
      }),
    /** Read as far as `seq`, with nothing to keep. */
    seen: (seq: number): boolean => change((s) => seq > s.lastSeq && ((s.lastSeq = seq), true)),

    /** Questions from visitors, and from the owner at a browser, with no answer from `host` yet, first to come first. */
    open(host: string): Message[] {
      const all = messages();
      const answered = new Set(all.filter((m) => m.from === host && !m.owner && m.kind === 'answer').map((m) => m.replyTo));
      return all.filter((m) => m.kind === 'ask' && (m.from !== host || m.owner === true) && !answered.has(m.seq));
    },

    /** Takes a message for one turn: true for the one that got it. */
    claim: (seq: number, way: Way, now = Date.now()): boolean =>
      change((s) => {
        const was = s.claims[seq];
        if (was && was.at !== 0) return false;
        s.claims[seq] = { way, n: (was?.n ?? 0) + 1, at: now };
        return true;
      }),
    claimed: (seq: number): Way | null => {
      const c = state().claims[seq];
      return c && c.at !== 0 ? c.way : null;
    },
    claimOf: (seq: number): Claim | null => state().claims[seq] ?? null,
    /** The turn it was taken for does more than answer now, so it isn't taken for another. */
    drives: (seq: number): boolean => change((s) => Boolean(s.claims[seq]?.at) && ((s.claims[seq]!.way = 'drive'), true)),
    /** Gives it back, for another turn. How many it had is kept. */
    release: (seq: number): boolean => change((s) => Boolean(s.claims[seq]) && ((s.claims[seq]!.at = 0), true)),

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
