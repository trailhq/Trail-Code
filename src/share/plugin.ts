/**
 * What Trail's Claude Code plugin calls for everything but the two share tools
 * (server.ts): its hooks know which session they are in, whose turn it is and
 * what the person pressed, and the server doesn't.
 *
 * Every call but closeShare and those that ask Trail (shareChoices, members,
 * sharePeople, changePeople) is quick, reads and writes only
 * `~/.trail/live-shares/`, and works whether or not the server runs. Messages
 * reach the relay through the server, which looks every second.
 *
 * The rules a plugin has to keep are here where it calls:
 *  - noteShareCall and reply only from something the person did, and a reply
 *    only in the exact words they said yes to.
 *  - A visitor's message is submitted as claimNext gives it, only while the
 *    session is idle. The turn it starts is theirs (turnOf), and no tool runs
 *    in it.
 */
import { appSession, openSessions, type AppSession } from './open-sessions.js';
import { catchFiles, takeNotices } from './artifact-keep.js';
import { publishCall } from './artifact-publish.js';
import { namer } from './visitor-name.js';
import { changeSharePeople, members, shareChoices, sharePeople, type Choices } from './audience.js';
import type { Audience, Person } from '../cloud/shares.js';
import { noteCall, shareHome, shareOf, shares, type CallSession, type CallText, type Chosen, type Share } from './records.js';
import { openMessages, queueReply } from './replies.js';
import { isNotice, openRoom } from './room.js';
import { changeTodos, todoNews, todosOf, type ShareTodos, type TodoAsk } from './todos.js';
import { endShare } from './share-session.js';
import { claimNext, giveBack, leftToPerson, nextMessage, type Claimed } from './visitors.js';
import { endTurn, replacedBy, roomsOf, sessionOpen, startTurn, takeEnded, touchSession, type Turn } from './turns.js';

export { driveOf } from './visitor-turn.js';
export { timeLeft } from './visitors.js';
export type { Turn };

export interface LinkedShare {
  room: string;
  topic: string;
  audience?: Audience;
  host: string;
  link: string;
  expiresAt: number;
  /** Whether a visitor's message is due a turn here (claimNext). */
  next: boolean;
  /** Messages no turn will answer, one that only says they have the context too: what each says, unless it is for someone else there. */
  waiting: { seq: number; from: string; text?: string; owner?: true }[];
  /** An older Trail still sends for this share: visitors get no answers until the session is restarted. */
  outdated?: true;
  /** What visitors did to the shared todos: a line of Trail's, and the todo's own words. */
  todoNews: { seq: number; num: number; from: string; line: string; title: string }[];
}
export interface Look {
  shares: LinkedShare[];
  /** Shares of the session this one replaced (/clear). They stay with that one. */
  replaced: { room: string; topic: string }[];
  /** Shares of this session that are over, and lines about who has their context and what was held back from them. Each is given once. */
  ended: { topic: string; why: 'expired' | 'closed' }[];
  notices: string[];
}
export interface WaitingMessage {
  room: string;
  topic: string;
  seq: number;
  from: string;
  text: string;
  at: number;
  /** Written by the person themself, on the share's web page. */
  owner?: true;
  /** They only said they have the context: it waits for nothing. */
  notice?: true;
}
export interface ListedShare {
  room: string;
  topic: string;
  audience?: Audience;
  name: string;
  link: string;
  createdAt: number;
  expiresAt: number;
  /** Whether the session it was shared from is open. */
  sessionOpen: boolean;
  /** The Claude Code session it was shared from. */
  session: string;
  /** What waits on the person there, a visitor each, and who wrote, for the inbox. */
}

export type SharePlugin = ReturnType<typeof sharePlugin>;

export function sharePlugin({ env = process.env }: { env?: NodeJS.ProcessEnv } = {}) {
  const home = shareHome(env);
  const of = (rooms: string[]) => rooms.flatMap((room) => shareOf(home, room) ?? []);
  return {
    /** Before each share_session call, in a turn the person typed: which session it is from. */
    noteShareCall: (call: CallText & CallSession & Chosen): void => noteCall(home, call),
    /** Before that, for someone signed in to Trail: what they can be asked about who opens it, and the members they can pick. */
    shareChoices: ({ cwd }: { cwd: string }): Promise<Choices> => shareChoices(cwd, env),
    members: ({ cwd }: { cwd: string }) => members(cwd, env),
    /** Who can open a share now, and changing it. Only from the person's own typed turn, confirmed by name and email. */
    sharePeople: ({ room, cwd }: { room: string; cwd: string }): Promise<{ people: Person[]; members: Person[] } | { error: string }> => sharePeople(home, room, cwd, env),
    changePeople: ({ room, add, remove }: { room: string; add: string[]; remove: string[] }) => changeSharePeople(home, room, { add, remove }, env),

    /**
     * Every few seconds while a session runs: it is here, and what there is for it.
     * pid is the Claude Code process, the one that started the share server: by it
     * close_share knows a visitor's turn, and other sessions whether this one is open.
     */
    look({ session, pid }: { session: string; pid: number | null }): Look {
      touchSession(home, session, pid);
      return {
        shares: of(roomsOf(home, session)).map((s) => ({ room: s.room, topic: s.topic, ...(s.audience && { audience: s.audience }), host: s.name, link: s.link, expiresAt: s.expiresAt, next: nextMessage(home, s, session) !== null, waiting: leftToPerson(s).map((m) => ({ seq: m.seq, from: m.from, ...(!m.aside && { text: m.body, ...(m.owner && { owner: true as const }) }) })), todoNews: todoNews(s), ...(openRoom(s.folder).outdated() && { outdated: true as const }) })),
        replaced: of(replacedBy(home, session, pid)).map(({ room, topic }) => ({ room, topic })),
        ended: takeEnded(home, session),
        notices: takeNotices(home, session),
      };
    },

    /** Takes the next message for a turn of this session, whose prompt it is. Null when there is none, or another process took it. */
    claimNext: ({ session, room }: { session: string; room: string }): Claimed | null => claimNext(home, session, room),
    /** That turn couldn't be started. */
    giveBack: ({ session, room, seq, refused }: { session: string; room: string; seq: number; refused?: boolean }): void => giveBack(home, session, room, seq, refused === true),

    /**
     * What visitors wrote to this session's shares that has no reply yet. Of
     * someone who only said they have the context, that too, marked, when the
     * person's own words (`typed`) name them: they can be written to.
     */
    messages: ({ session, typed = '' }: { session: string; typed?: string }): WaitingMessage[] =>
      of(roomsOf(home, session)).flatMap((s) =>
        openMessages(s)
          .filter((m) => !isNotice(m) || namer(m.from)(typed))
          .map((m) => ({ room: s.room, topic: s.topic, seq: m.seq, from: m.from, text: m.body, at: m.ts, ...(m.owner && { owner: true as const }), ...(isNotice(m) && { notice: true as const }) })),
      ),
    /** The person's reply to one, in the words they said yes to. Why it can't go, or null once it is on its way. */
    reply({ session, room, seq, text }: { session: string; room: string; seq: number; text: string }): string | null {
      const share = roomsOf(home, session).includes(room) ? shareOf(home, room) : null;
      return share ? queueReply(share, seq, text) : 'the share is over';
    },

    /** The todos this session's shares keep with their visitors. */
    todos: ({ session }: { session: string }): ShareTodos[] => of(roomsOf(home, session)).map(todosOf),
    /** One change to a share's todos, asked by the person or pressed in their pane, from any session of theirs. Why it can't be made, or null. */
    changeTodos({ room, ask }: { room: string; ask: TodoAsk }): string | null {
      const share = shareOf(home, room);
      return share && Date.now() < share.expiresAt ? changeTodos(share, ask) : 'the share is over';
    },

    /** At every prompt: the visitor's turn it starts, whose `rules` are to be told to the agent, or null when it is the person's own. */
    promptSubmitted: ({ session, prompt }: { session: string; prompt: string }): Turn | null => startTurn(home, session, prompt),
    /** At every turn's end. */
    turnEnded: (session: string): void => endTurn(home, session),

    /** After a tool that may have published something succeeded: its files are copied, since sessions delete them. */
    notePublished({ session, tool, input, cwd }: { session: string; tool: string; input: unknown; cwd: string }): boolean {
      const call = publishCall(tool, input, cwd);
      return Boolean(call) && catchFiles(home, session, call!.files);
    },

    /** A session of the Claude app, by its id there: open, closed or archived. Null for one that isn't on this computer. */
    appSession: (id: string): AppSession | null => appSession(id, env),
    /** The shares open now of sessions in the Claude app, by the session's id there. */
    appShares: (): { app: string; room: string; topic: string; link: string; expiresAt: number; audience?: Audience }[] => {
      const app = new Map([...openSessions(env)].map(([id, x]) => [x.session, id]));
      return shares(home).flatMap((s) => {
        const id = s.app ?? app.get(s.session);
        return id ? [{ app: id, room: s.room, topic: s.topic, link: s.link, expiresAt: s.expiresAt, ...(s.audience && { audience: s.audience }) }] : [];
      });
    },
    /** Every share open on this computer. */
    listShares: (): ListedShare[] =>
      shares(home).map((s: Share) => ({
        room: s.room, session: s.session, topic: s.topic, ...(s.audience && { audience: s.audience }), name: s.name, link: s.link, createdAt: s.createdAt, expiresAt: s.expiresAt,
        sessionOpen: sessionOpen(home, s.room),
      })),
    /** Closes one, as close_share does. Asks the relay; rejects when it can't be reached, and nothing changed then. */
    async closeShare(room: string): Promise<'closed' | 'gone' | 'unsupported'> {
      const s = shareOf(home, room);
      return s ? endShare(home, s, env) : 'gone';
    },
  };
}
