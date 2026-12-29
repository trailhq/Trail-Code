/**
 * One share's room on the relay, as this computer has it, in the share's own
 * folder:
 *
 *   room.json       the seat: its address, its secrets and the person's name in it
 *   messages.jsonl  what was said there, once each
 *   todos.jsonl     every change to its shared todos (todos.ts), once each
 *   state.json      how far it was read, which messages a turn was started
 *                   for, which process listens, and who has been there
 *
 * The MCP server writes what arrives; the session's hooks claim messages. So
 * every change is made under a lock.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { HOST_LOG } from '../../plugin/rooms/server/src/shared-todo-files.mjs';
import type { LogLine } from '../../plugin/rooms/server/src/shared-todos.mjs';
import { appendPrivateFile } from '../util/private-file.js';
import { readJsonSafe, writePrivate } from '../util/private-fs.js';
import type { Can } from './access.js';
import { isPlainName } from './names.js';
import { locked } from './records.js';

export type { LogLine };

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
  /** What its sender could ask for when they sent it, under which settings of the share (access.ts): the relay's word too, never the message's own. */
  can?: Can;
  rev?: number;
  /** When it got here, by this computer's clock, as the session's own lines are dated. `ts` is the relay's. */
  heard?: number;
}

/** Someone saying they have read the session, as their Claude is asked to pass on (src/join.ts): it asks for nothing. */
const GOT_CONTEXT = /^\W*(?:(?<who>[\w.'’ -]+?)(?:['’]ve| have| has)? )?got the context\W*$/i;
export function isNotice(m: Pick<Message, 'from' | 'body'>): boolean {
  const said = GOT_CONTEXT.exec(m.body);
  return said !== null && ['', 'i', 'we', m.from.toLowerCase()].includes((said.groups!.who ?? '').toLowerCase());
}

/** The id of what the person answered with themselves, told by it from what a visitor's turn said (stream.ts `answerTalk`). */
export const replyId = (room: string, seq: number): string => `reply-${room}-${seq}`;
const isReply = (m: Pick<Message, 'id'>): boolean => m.id.startsWith('reply-');

/** A message a turn was started for: how many times, and when last (0: given back). */
interface Claim {
  n: number;
  at: number;
  /** How many of those turns Claude Code wouldn't start. */
  refused?: number;
  /** Since when it is the person's, whatever else it had. */
  left?: number;
}
interface State {
  lastSeq: number;
  claims: Record<string, Claim>;
  /** answers: it sends what a visitor's turn said. One of an older Trail doesn't say so, or says `true`: it does in a terminal only. */
  listener?: { pid: number; at: number; answers?: true | typeof ANSWERS; /** It keeps who is let in (access.ts), which a share with permissions can't do without. */ access?: true };
  /** Everyone who has been there but whoever shared it. */
  people?: string[];
}
const PEOPLE_MAX = 50;

/** How long a process that listens is trusted to be there without saying so again. */
const LISTENER_MS = 15_000;
/** This Trail's: it knows a turn's end in the Claude app too. Truthy, so that one that says `true` gives way. */
const ANSWERS = 2;

/** Whether who listens knows all that a share of this kind needs. */
const knows = (is: State['listener'], access: boolean): boolean => is?.answers === ANSWERS && (!access || is.access === true);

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

  const keep = <T extends { seq: number }>(name: string, line: T): boolean =>
    change((s) => {
      if (line.seq <= s.lastSeq) return false;
      appendPrivateFile(at(name), `${JSON.stringify(line)}\n`);
      s.lastSeq = line.seq;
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
    append: (m: Message): boolean => keep('messages.jsonl', { ...m, heard: Date.now() }),
    appendTodo: (line: LogLine): boolean => keep(HOST_LOG, line),
    /** Read as far as `seq`, with nothing to keep. */
    seen: (seq: number): boolean => change((s) => seq > s.lastSeq && ((s.lastSeq = seq), true)),

    /** Who is there now, as the relay says: they can be given a todo when they are away too. */
    met(names: unknown, host: string): void {
      const known = state().people ?? [];
      const fresh = (Array.isArray(names) ? names : []).filter((n): n is string => isPlainName(n) && n !== host && !known.includes(n));
      if (fresh.length) change((s) => ((s.people = [...new Set([...(s.people ?? []), ...fresh])].slice(-PEOPLE_MAX)), true));
    },

    /**
     * What visitors, and the owner at a browser, wrote to `host`, first to come
     * first, each with its answer. One the person wrote answers all its reader
     * wrote up to it; what a turn said answers the message it was started for.
     */
    asked(host: string): { m: Message; answer?: Message }[] {
      const all = messages();
      const answers = all.filter((m) => m.from === host && !m.owner && m.kind === 'answer').map((answer) => ({ answer, to: all.find((m) => m.seq === answer.replyTo) }));
      return all
        .filter((m) => m.kind === 'ask' && (m.from !== host || m.owner === true))
        .map((m) => ({ m, answer: answers.find(({ answer, to }) => to?.seq === m.seq || (isReply(answer) && to?.from === m.from && to.seq >= m.seq))?.answer }));
    },

    /** Takes a message for one turn: true for the one that got it. */
    claim: (seq: number, now = Date.now()): boolean =>
      change((s) => {
        const was = s.claims[seq];
        if (was && was.at !== 0) return false;
        s.claims[seq] = { ...was, n: (was?.n ?? 0) + 1, at: now };
        return true;
      }),
    claimOf: (seq: number): Claim | null => state().claims[seq] ?? null,
    /** Gives it back, for another turn. How many it had is kept. */
    release: (seq: number, refused = false): boolean =>
      change((s) => {
        const was = s.claims[seq];
        if (!was) return false;
        was.at = 0;
        if (refused) was.refused = (was.refused ?? 0) + 1;
        return true;
      }),
    /** Leaves it to the person: it gets no other turn. */
    leave: (seq: number, now = Date.now()): boolean => change((s) => Boolean(s.claims[seq]) && !s.claims[seq]!.left && ((s.claims[seq]!.left = now), true)),

    /** Whether this process is the one that connects and streams, from now on. Asked again every few seconds. One of an older Trail gives way at once. `access`: a share with permissions, which one that doesn't know them gives way in too. */
    listen(pid: number, now = Date.now(), access = false): boolean {
      const is = state().listener;
      if (knows(is, access) && is!.pid === pid && now - is!.at < LISTENER_MS / 3) return true;
      return change((s) => {
        if (knows(s.listener, access) && s.listener!.pid !== pid && now - s.listener!.at < LISTENER_MS) return false;
        s.listener = { pid, at: now, answers: ANSWERS, access: true };
        return true;
      });
    },
    /**
     * Whether an older Trail listens: Claude Code loads an update's hooks into
     * a session that is open, and leaves the server it started running. What
     * that one doesn't know of (a turn's answer, the todos) never goes out.
     */
    outdated: (access = false): boolean => {
      const { listener } = state();
      return listener !== undefined && !knows(listener, access);
    },
    stopListening: (pid: number): boolean => change((s) => s.listener?.pid === pid && (delete s.listener, true)),
  };
}
