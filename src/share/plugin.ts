/**
 * What Trail's Claude Code plugin calls for everything but the two share tools
 * (server.ts): its hooks know which session they are in, whose turn it is and
 * what the person pressed, and the server doesn't.
 *
 * Every call but closeShare, those that ask Trail (shareReady, sharePeople,
 * changePeople) and mayRun, which may wait for someone, is quick, reads and writes only
 * `~/.trail/live-shares/`, and works whether or not the server runs. Messages
 * reach the relay through the server, which looks every second.
 *
 * The rules a plugin has to keep are here where it calls:
 *  - noteShareCall and reply only from something the person did, and a reply
 *    only in the exact words they said yes to.
 *  - A visitor's message is submitted as claimNext gives it, only while the
 *    session is idle. The turn it starts is theirs (turnOf), and no tool runs
 *    in it but as its mode says: `propose` in one that can suggest, and in one
 *    with tools each call only after mayRun said yes to it.
 *  - decide and answerFullAccess only from what the person pressed.
 */
import { appSession, openSessions, type AppSession } from './open-sessions.js';
import { catchFiles, takeNotices } from './artifact-keep.js';
import { publishCall } from './artifact-publish.js';
import { namer } from './visitor-name.js';
import { answerFull, fullAccess, fullNow, keepFull, takeBackFull, wantsFull, type FullAccess, type FullKept } from './access.js';
import { changeSharePeople, sharePeople, shareReady, type Ready } from './audience.js';
import { askAgain, decide, propose, runMay, saidYes, stopRun, waitingSuggestions, type Suggestion, type Yes } from './changes.js';
import { requestsOf, type AccessRequest } from './requests.js';
import { signIn, waitDetached } from './sign-in.js';
import type { Audience, Person } from '../cloud/shares.js';
import { noteCall, shareHome, shareOf, shares, type CallSession, type CallText, type Chosen, type Share } from './records.js';
import { openMessages, queueReply } from './replies.js';
import { isNotice, openRoom } from './room.js';
import { changeTodos, todoNews, todosOf, type ShareTodos, type TodoAsk } from './todos.js';
import { endShare } from './share-session.js';
import { claimNext, giveBack, leftToPerson, nextMessage, type Claimed } from './visitors.js';
import { endTurn, noteWork, personHere, replacedBy, roomsOf, sessionOpen, startTurn, startWorkTurn, takeEnded, touchSession, turnOf, worksOf, type Turn } from './turns.js';
import { workRules } from './visitor-turn.js';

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
  /** In a share with permissions: what waits on the person, and full access on this computer. */
  access?: true;
  waits?: Waits;
  /** An older Trail still sends for this share: visitors get no answers until the session is restarted. */
  outdated?: true;
  /** What visitors did to the shared todos: a line of Trail's, and the todo's own words. */
  todoNews: { seq: number; num: number; from: string; line: string; title: string }[];
}
export interface Waits {
  /** Changes asked for by someone let in now, first to come first. */
  suggestions: { id: string; seq: number; from: string; text: string; plan: string; at: number; owner?: true }[];
  /** Changes written down as said yes to, for the plugin to compare with what it remembers. */
  approved: Yes[];
  /** Someone was given full access, and the person hasn't said here whether that is on. */
  asksFull: boolean;
  full: FullAccess;
  /** Who asks to be let in. Answered on the page. */
  requests: AccessRequest[];
}
/** Which message's turn, or what it left running. */
export interface Grant {
  room: string;
  seq: number;
  /** The plugin took it up for a yes of the person's to one change. */
  approved?: boolean;
}
export interface Look {
  shares: LinkedShare[];
  /** Shares of the session this one replaced (/clear). They stay with that one. */
  replaced: { room: string; topic: string }[];
  /** Shares of this session that are over, and lines about who has their context and what was held back from them. Each is given once. */
  ended: { topic: string; why: 'expired' | 'closed' }[];
  notices: string[];
  /** For each turn or work asked about, whether it may go on. */
  may: (Grant & { may: 'yes' | 'wait' | 'no' })[];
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
  /** Who can open it is set on its page, under this Trail account. */
  access?: true;
  account?: string;
  /** The person said no here to anything of visitors' running on this computer. */
  refused?: true;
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

/** How long a tool of a visitor's turn waits for whoever asked to come in again, and how often it looks. */
const IN_AGAIN_MS = 30_000;
const LOOK_MS = 250;

export interface PluginOptions {
  env?: NodeJS.ProcessEnv;
  waitMs?: number;
  /** Starts what waits for a sign-in in the browser. */
  startWait?: () => void;
}
const wordsOf = ({ id, seq, from, text, plan, owner }: Suggestion): Yes => ({ id, seq, from, text, plan, ...(owner && { owner }) });
const kindOf = (s: Share) => ({ ...(s.audience && { audience: s.audience }), ...(s.access && { access: true as const, ...(s.cloud?.account && { account: s.cloud.account }) }) });

export function sharePlugin({ env = process.env, waitMs = IN_AGAIN_MS, startWait = waitDetached }: PluginOptions = {}) {
  const home = shareHome(env);
  const of = (rooms: string[]) => rooms.flatMap((room) => shareOf(home, room) ?? []);
  /** Whether a turn, or work it left, may go on: for a share of this session's alone. */
  const may = (session: string, { room, seq, approved }: Grant, given: string | null): 'yes' | 'wait' | 'no' => {
    const share = roomsOf(home, session).includes(room) ? shareOf(home, room) : null;
    return share?.access ? runMay(home, share, seq, Date.now(), given, approved === true) : 'no';
  };
  const waits = (s: Share, given: string | null): Waits => ({
    suggestions: waitingSuggestions(s).map((x) => ({ ...wordsOf(x), at: x.at })),
    approved: saidYes(s).map(wordsOf),
    asksFull: fullAccess(home, s, given) === 'waiting' && wantsFull(s),
    full: fullAccess(home, s, given),
    requests: requestsOf(s),
  });
  return {
    /** Before each share_session call, in a turn the person typed: which session it is from. */
    noteShareCall: (call: CallText & CallSession & Chosen): void => noteCall(home, call),
    /** Before that: whether a private share can be made from here, and if not why. */
    shareReady: ({ cwd }: { cwd: string }): Promise<Ready> => shareReady(cwd, env),
    /** The link that signs this computer in to Trail, whose sign-in is waited for in the background. */
    signIn: ({ cwd }: { cwd: string }): { url: string } => signIn(cwd, env, startWait),
    /** Who can open a share now, and changing it. Only from the person's own typed turn, confirmed by name and email. */
    sharePeople: ({ room, cwd }: { room: string; cwd: string }): Promise<{ people: Person[]; members: Person[] } | { error: string }> => sharePeople(home, room, cwd, env),
    changePeople: ({ room, add, remove }: { room: string; add: string[]; remove: string[] }) => changeSharePeople(home, room, { add, remove }, env),

    /**
     * Every few seconds while a session runs: it is here, and what there is for it.
     * pid is the Claude Code process, the one that started the share server: by it
     * close_share knows a visitor's turn, and other sessions whether this one is open.
     * grants: the visitors' turns and work with tools that go on in it.
     * given, here and below: the id of the person's yes to full access (access.ts), as the plugin keeps it.
     * yeses, here and in claimNext: those to one change that no turn took up yet, as the plugin remembers them.
     */
    look({ session, pid, grants = [], given = null, yeses = [] }: { session: string; pid: number | null; grants?: Grant[]; given?: string | null; yeses?: (Yes & { room: string })[] }): Look {
      touchSession(home, session, pid);
      return {
        shares: of(roomsOf(home, session)).map((s) => ({ room: s.room, topic: s.topic, ...kindOf(s), ...(s.access && { waits: waits(s, given) }), host: s.name, link: s.link, expiresAt: s.expiresAt, next: nextMessage(home, s, session, Date.now(), yeses.filter((y) => y.room === s.room)) !== null, waiting: leftToPerson(s).map((m) => ({ seq: m.seq, from: m.from, ...(!m.aside && { text: m.body, ...(m.owner && { owner: true as const }) }) })), todoNews: todoNews(s), ...(openRoom(s.folder).outdated(s.access) && { outdated: true as const }) })),
        replaced: of(replacedBy(home, session, pid)).map(({ room, topic }) => ({ room, topic })),
        ended: takeEnded(home, session),
        notices: takeNotices(home, session),
        may: grants.map((g) => ({ ...g, may: may(session, g, given) })),
      };
    },

    /** Takes the next message for a turn of this session, whose prompt it is. Null when there is none, or another process took it. */
    claimNext: ({ session, room, given = null, yeses = [] }: { session: string; room: string; given?: string | null; yeses?: Yes[] }): Claimed | null => claimNext(home, session, room, Date.now(), given, yeses),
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

    // ---- In a share with permissions ----

    /** In a turn that can suggest: what Claude would do. Why it isn't kept, or null once the person will be asked. */
    propose({ session, plan }: { session: string; plan: string }): string | null {
      const turn = turnOf(home, session);
      const share = turn?.mode === 'suggest' && turn.room ? shareOf(home, turn.room) : null;
      const m = share?.access && openRoom(share.folder).messages().find((x) => x.seq === turn!.seq);
      return m ? propose(share!, m, String(plan ?? '')) : 'this turn has no change to suggest';
    },
    /** The person's yes or no to one, by the id of the words they saw. False when it can't be answered any more, or not now. */
    decide({ session, room, id, yes }: { session: string; room: string; id: string; yes: boolean }): boolean {
      const share = roomsOf(home, session).includes(room) ? shareOf(home, room) : null;
      return share !== null && decide(share, id, yes === true);
    },
    /** One written down as said yes to that the plugin remembers no such yes to: the person is asked again. */
    askAgain({ session, room, id }: { session: string; room: string; id: string }): boolean {
      const share = roomsOf(home, session).includes(room) ? shareOf(home, room) : null;
      return share !== null && askAgain(share, id);
    },
    /** The person's answer to whether people they let in can run things on this computer: a yes's id, for the plugin to keep. */
    answerFullAccess: ({ room, yes }: { room: string; yes: boolean }): string | null => answerFull(home, room, yes === true),
    /** They took that yes back. */
    takeBackFullAccess: (): void => takeBackFull(home),
    /** What the person has said about it: read before a visitor's turn runs its first tool. */
    fullAccessNow: (): FullKept => fullNow(home),
    /** After such a turn: what was changed toward more since, with no answer of the person's, is put back. Whether anything was. */
    keepFullAccess: (was: FullKept): boolean => keepFull(home, was),
    /**
     * Before every tool of a visitor's turn that has them, and of what it left
     * running. After a change to the share's settings whoever asked has to come
     * in again, which is waited for.
     */
    async mayRun({ session, room, seq, approved, given = null }: Grant & { session: string; given?: string | null }): Promise<boolean> {
      for (const until = Date.now() + waitMs; ; ) {
        const now = may(session, { room, seq, approved }, given);
        if (now !== 'wait') return now === 'yes';
        if (Date.now() >= until) return false;
        await new Promise((r) => setTimeout(r, LOOK_MS));
      }
    },
    /** Nothing more of it runs. What it left running, by id, to be stopped too. */
    stopTurn({ session, room, seq }: Grant & { session: string }): string[] {
      const share = shareOf(home, room);
      if (share) {
        stopRun(share, seq);
        openRoom(share.folder).leave(seq);
      }
      return worksOf(home, session, room, seq);
    },
    /** A turn with tools, or work of one (`of`), left something running: that of `grant`. */
    noteWork: ({ session, id, of, grant }: { session: string; id: string; of?: string; grant?: Grant }): boolean => noteWork(home, session, id, of, Date.now(), grant),
    /** A turn begins because such work ended. */
    workStarted: ({ session, ids }: { session: string; ids: string[] }): Turn | null => startWorkTurn(home, session, ids, workRules),
    /** The person typed. */
    personHere: ({ session }: { session: string }): void => personHere(home, session),

    /** After a tool that may have published something succeeded: its files are copied, since sessions delete them. */
    notePublished({ session, tool, input, cwd }: { session: string; tool: string; input: unknown; cwd: string }): boolean {
      const call = publishCall(tool, input, cwd);
      return Boolean(call) && catchFiles(home, session, call!.files);
    },

    /** A session of the Claude app, by its id there: open, closed or archived. Null for one that isn't on this computer. */
    appSession: (id: string): AppSession | null => appSession(id, env),
    /** The shares open now of sessions in the Claude app, by the session's id there. */
    appShares: (): { app: string; room: string; topic: string; link: string; expiresAt: number; audience?: Audience; access?: true; account?: string }[] => {
      const app = new Map([...openSessions(env)].map(([id, x]) => [x.session, id]));
      return shares(home).flatMap((s) => {
        const id = s.app ?? app.get(s.session);
        return id ? [{ app: id, room: s.room, topic: s.topic, link: s.link, expiresAt: s.expiresAt, ...kindOf(s) }] : [];
      });
    },
    /** Every share open on this computer. */
    listShares: (): ListedShare[] =>
      shares(home).map((s: Share) => ({
        room: s.room, session: s.session, topic: s.topic, ...kindOf(s), ...(s.access && fullAccess(home, s) === 'refused' && { refused: true as const }), name: s.name, link: s.link, createdAt: s.createdAt, expiresAt: s.expiresAt,
        sessionOpen: sessionOpen(home, s.room),
      })),
    /** Closes one, as close_share does. Asks the relay; rejects when it can't be reached, and nothing changed then. */
    async closeShare(room: string): Promise<'closed' | 'gone' | 'unsupported'> {
      const s = shareOf(home, room);
      return s ? endShare(home, s, env) : 'gone';
    },
  };
}
