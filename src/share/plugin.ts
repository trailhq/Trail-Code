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
 *  - noteShareCall, allowVisitor and webDecided only from something the person did.
 *  - A turn is a visitor's when turnOf says so. In one with way "talk" no tool
 *    runs, though the first one it needs asks the person when `undecided`; in one with way "drive" each call goes through the session's own
 *    permission settings, and none in a mode that doesn't ask.
 *  - isShareTool names the tools that never run in a visitor's turn.
 */
import { homedir } from 'node:os';
import { catchFiles, takeNotices } from './artifact-keep.js';
import { publishCall } from './artifact-publish.js';
import { shortener } from './paths.js';
import { needsOf, writersOf, type Need } from './needs.js';
import { changeSharePeople, members, shareChoices, sharePeople, type Choices } from './audience.js';
import type { Audience, Person } from '../cloud/shares.js';
import { noteCall, shareHome, shareOf, shares, type CallSession, type CallText, type Chosen, type Share, type Way } from './records.js';
import { openRoom } from './room.js';
import { endShare } from './share-session.js';
import { endTurn, replacedBy, roomsOf, sessionOpen, startTurn, takeEnded, touchSession, turnOf, type Turn } from './turns.js';
import { webDecided, webQuestion } from './web-owner.js';
import { allowVisitor, askingVisitors, claimNext, giveBack, nextMessage, noteAsk, noteWait, stuckQuestion, visitorWay, wroteIn, type Claimed } from './visitors.js';

export { isShareTool } from './snapshot.js';
export { driveOf } from './visitor-turn.js';
export { timeLeft } from './visitors.js';
export type { Claimed, Turn, Way };

export interface LinkedShare {
  room: string;
  topic: string;
  audience?: Audience;
  host: string;
  link: string;
  expiresAt: number;
  /** The message a turn is due for now, or null. */
  next: { seq: number; from: string; way: Way } | null;
  /** Visitors who wrote and whom the person hasn't decided on, who could be let in. */
  asking: string[];
  /** A question every turn failed to answer: the person's now. */
  stuck: { seq: number; from: string } | null;
}
export interface Look {
  shares: LinkedShare[];
  /** Shares of the session this one replaced (/clear). It doesn't answer for them; that one, resumed, does. */
  replaced: { room: string; topic: string }[];
  /** Shares of this session that are over, and lines about artifacts held back from them. Each is given once. */
  ended: { topic: string; why: 'expired' | 'closed' }[];
  notices: string[];
  /** The web asked to let this visitor make changes, and the person was never asked whether it may on this computer. */
  webAsk: { name: string } | null;
}
export interface ListedShare {
  room: string;
  topic: string;
  audience?: Audience;
  name: string;
  link: string;
  createdAt: number;
  expiresAt: number;
  /** Whether the session it was shared from is open, and so answers. */
  sessionOpen: boolean;
  /** Questions with no answer yet. */
  waiting: number;
  /** Everyone who wrote there. way: what the person decided, or null; canDrive: whether they can be let in. */
  visitors: { name: string; way: Way | null; canDrive: boolean }[];
  /** The Claude Code session it was shared from. */
  session: string;
  /** What waits on the person there, and who wrote, for the inbox. */
  needs: Need[];
  writers: string[];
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
        shares: of(roomsOf(home, session)).map((s) => {
          const next = nextMessage(home, s, session);
          return { room: s.room, topic: s.topic, ...(s.audience && { audience: s.audience }), host: s.name, link: s.link, expiresAt: s.expiresAt, next: next && { seq: next.message.seq, from: next.message.from, way: next.way }, asking: askingVisitors(s).filter((v) => v.canDrive).map((v) => v.name), stuck: stuckQuestion(s) };
        }),
        replaced: of(replacedBy(home, session, pid)).map(({ room, topic }) => ({ room, topic })),
        ended: takeEnded(home, session),
        notices: takeNotices(home, session),
        webAsk: webQuestion(home, session),
      };
    },

    /** Takes the next message for a turn that is about to start; null when there is none any more. Submit its `prompt` exactly as it is. */
    claimNext: ({ session, room }: { session: string; room: string }): Claimed | null => claimNext(home, session, room),
    /** That turn couldn't be started. */
    giveBack: ({ session, room, seq }: { session: string; room: string; seq: number }): void => giveBack(home, session, room, seq),

    /** At every prompt: the visitor's turn it starts, whose `rules` are to be told to the agent, or null when it is the person's own. */
    promptSubmitted: ({ session, prompt, mode }: { session: string; prompt: string; mode: string | null }): Turn | null => startTurn(home, session, prompt, mode),
    /** At any time: the visitor's turn this session is in, and what they may do in it now. */
    turnOf: (session: string): Turn | null => turnOf(home, session),
    /** At every turn's end. */
    turnEnded: (session: string): void => endTurn(home, session),

    /** The person's decision on a visitor. False when it can't be: nobody of that name wrote there, or they couldn't see what their turn does. */
    allowVisitor: ({ room, name, way }: { room: string; name: string; way: Way }): boolean => allowVisitor(home, room, name, way),
    /** The person's answer to whether the web may decide who makes changes, on this computer; null when they gave none. */
    webDecided: (allow: boolean | null): void => webDecided(home, allow),
    /** This visitor's turn waits for the person to say whether they may make changes: its share is told. */
    noteAsk(session: string): boolean {
      const turn = turnOf(home, session);
      return Boolean(turn?.room) && noteAsk(home, turn!.room!, turn!.from, turn!.seq);
    },
    /** A visitor's turn waits for the person to allow `step`, like "Bash: npm publish": its share is told. */
    noteWait(session: string, step: string): boolean {
      const share = shareOf(home, turnOf(home, session)?.room ?? '');
      if (!share) return false;
      // Paths as the rest of the page has them: from the repo's top, the home folder as ~.
      return noteWait(home, share.room, shortener(share.stream.repoDir, homedir())(step));
    },

    /** After a tool that may have published something succeeded: its files are copied, since sessions delete them. */
    notePublished({ session, tool, input, cwd }: { session: string; tool: string; input: unknown; cwd: string }): boolean {
      const call = publishCall(tool, input, cwd);
      return Boolean(call) && catchFiles(home, session, call!.files);
    },

    /** Every share open on this computer. */
    listShares: (): ListedShare[] =>
      shares(home).map((s: Share) => ({
        room: s.room, session: s.session, topic: s.topic, ...(s.audience && { audience: s.audience }), name: s.name, link: s.link, createdAt: s.createdAt, expiresAt: s.expiresAt,
        sessionOpen: sessionOpen(home, s.room),
        waiting: openRoom(s.folder).open(s.name).filter((m) => openRoom(s.folder).claimed(m.seq) !== 'drive').length,
        visitors: wroteIn(s).map((v) => ({ ...v, way: visitorWay(s, v.name) })),
        needs: needsOf(home, s),
        writers: writersOf(s),
      })),
    /** Closes one, as close_share does. Asks the relay; rejects when it can't be reached, and nothing changed then. */
    async closeShare(room: string): Promise<'closed' | 'gone' | 'unsupported'> {
      const s = shareOf(home, room);
      return s ? endShare(home, s, env) : 'gone';
    },
  };
}
