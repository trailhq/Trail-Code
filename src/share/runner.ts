/**
 * Keeps this computer's shares live, from inside the MCP server: their
 * connections, the work, replies and artifacts on their way, the lines
 * visitors are told by itself, and their end.
 *
 * Every Claude Code session runs its own server, so for each share one of them
 * listens (room.ts, `listen`) and the others stand by to take over.
 */
import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { forgetAccess, fullAccess, heardRelay, noteAccess } from './access.js';
import { noteHeld, sendStatuses } from './changes.js';
import { readRequests } from './requests.js';
import { sendArtifacts } from './artifact-send.js';
import { ShareConnection } from './connection.js';
import { finishClosing } from './closing.js';
import { dropEnded } from './ending.js';
import { removeFolder, shareOf, shares, type Share } from './records.js';
import { putArtifacts, putPiece, relayConfig, uploadSnapshot } from './relay.js';
import { sendReplies, waitingMessages } from './replies.js';
import { sendTodos } from './todos.js';
import { openRoom, type Seat } from './room.js';
import { streamShare } from './stream.js';
import { saveTitle } from './title.js';
import { linesDue, lineUnsent } from './visitors.js';
import { noteRemoved, ownerAsked } from './web-owner.js';

const EVERY_MS = 1000;
/** How long after Trail couldn't be told a title it is told again. */
const TITLE_AGAIN_MS = 60_000;
/** A share's folder with no record is one whose making was cut short; by then its room is of no use. */
const LEFT_BEHIND_MS = 60 * 60_000;

interface Live {
  seat: Seat;
  conn: ShareConnection;
  /** What is going on for it now, one of each at a time: a video on its way never holds up the work. */
  busy: Set<string>;
  /** The relay said who is let in, on this connection. */
  access: boolean;
  titleAt?: number;
}

export class ShareRunner {
  private readonly live = new Map<string, Live>();
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly home: string,
    private readonly log: (line: string) => void,
    private readonly pid = process.pid,
    private readonly env: NodeJS.ProcessEnv = process.env,
  ) {}

  start(): void {
    this.tidy();
    const look = () => {
      try {
        this.look();
      } catch (err) {
        this.log(`trail share: ${(err as Error).message}`);
      }
    };
    look();
    this.timer = setInterval(look, EVERY_MS);
  }

  /** Lets another server take over at once. */
  stop(): void {
    clearInterval(this.timer);
    for (const s of shares(this.home)) if (this.live.has(s.room) && openRoom(s.folder).stopListening(this.pid) && s.access) forgetAccess(s.folder);
    for (const room of [...this.live.keys()]) this.leave(room);
  }

  /** Connects to a room, before its share is on record too: making one needs its first message sent. `access`: it is one with permissions. */
  join(folder: string, seat: Seat, access = false): ShareConnection {
    const known = this.live.get(seat.room);
    if (known) return known.conn;
    const room = openRoom(folder);
    room.listen(this.pid, Date.now(), true);
    const conn: ShareConnection = new ShareConnection({
      seat,
      room,
      plain: access,
      log: this.log,
      onOwner: (frame) => {
        const answer = ownerAsked(this.home, seat.room, frame);
        if (answer) conn.answerOwner(answer);
      },
      onRemoved: (names) => noteRemoved(this.home, seat.room, names),
      onAccess: (frame) => {
        live.access = frame !== null && noteAccess(folder, frame);
        if (frame === null) forgetAccess(folder);
      },
    });
    const live: Live = { seat, conn, busy: new Set(), access: false };
    this.live.set(seat.room, live);
    conn.connect();
    return conn;
  }
  leave(room: string): void {
    this.live.get(room)?.conn.close();
    this.live.delete(room);
  }

  private closing = false;
  private look(): void {
    if (!this.closing) {
      this.closing = true;
      finishClosing(this.home, this.env)
        .catch((err) => this.log(`trail share: ${(err as Error).message}`))
        .finally(() => (this.closing = false));
    }
    const mine = new Set<string>();
    for (const s of shares(this.home)) {
      const room = openRoom(s.folder);
      const seat = this.live.get(s.room)?.seat ?? room.seat();
      if (!seat || !room.listen(this.pid, Date.now(), s.access)) continue;
      mine.add(s.room);
      this.join(s.folder, seat, s.access === true);
    }
    // One that another server listens to is that server's to end.
    dropEnded(this.home, Date.now(), (room) => (mine.has(room) ? this.live.get(room)?.conn : { open: true }));
    for (const [room, l] of this.live) {
      const share = shareOf(this.home, room);
      if (share && !mine.has(room)) this.leave(room);
      else if (!share && this.known.has(room)) this.leave(room);
      else if (share && l.conn.open) this.serve(share, l);
      if (share) this.known.add(room);
    }
  }
  /** Rooms whose share was on record: one that isn't any more is over, one that never was is being made. */
  private readonly known = new Set<string>();

  private serve(share: Share, live: Live): void {
    const { seat, conn, busy, access } = live;
    const { home, log } = this;
    const once = (what: string, run: () => Promise<unknown>) => {
      if (busy.has(what)) return;
      busy.add(what);
      run()
        .catch((err) => log(`trail share: ${what} of "${share.topic}": ${(err as Error).message}`))
        .finally(() => busy.delete(what));
    };
    if (share.access) {
      if (access) heardRelay(share.folder, conn.heardAt);
      conn.sayFullAccess(fullAccess(share));
      const room = openRoom(share.folder);
      noteHeld(share, waitingMessages(share).filter((m) => !m.aside && !room.claimOf(m.seq)?.at));
      once('how messages stand', () => sendStatuses(share, (m) => conn.send(m)));
      once('the requests for access', () => readRequests(share, this.env));
    } else if (share.ownerKey) conn.sayNobodyMayChange();
    for (const line of linesDue(home, share.room)) {
      conn.send({ kind: 'tell', ...line }).catch((err) => {
        lineUnsent(home, share.room, line);
        log(`trail share: couldn't tell visitors of "${share.topic}": ${(err as Error).message}`);
      });
    }
    once('the replies', () => sendReplies(share, (m) => conn.send(m)));
    once('the todos', () => sendTodos(share, (m) => conn.send(m)));
    once('the work', () => streamShare({ home, share, send: (m) => conn.send(m), upload: (data) => uploadSnapshot(seat, data), log }));
    if (Date.now() >= (live.titleAt ?? 0)) {
      once('the title', () =>
        saveTitle(home, share, this.env).catch((err) => {
          live.titleAt = Date.now() + TITLE_AGAIN_MS;
          throw err;
        }),
      );
    }
    once('the artifacts', () =>
      sendArtifacts({ share, api: { config: () => relayConfig(seat.relayUrl), putPiece: (file, n, bytes) => putPiece(seat, file, n, bytes), putList: (list) => putArtifacts(seat, list) } }),
    );
  }

  private tidy(): void {
    let names: string[];
    try {
      names = readdirSync(this.home);
    } catch {
      return; // nothing was ever shared
    }
    const known = new Set(shares(this.home).map((s) => path.basename(s.folder)));
    for (const name of names) {
      const folder = path.join(this.home, name);
      if (name.startsWith('share-') && !known.has(name) && Date.now() - (statSync(folder, { throwIfNoEntry: false })?.mtimeMs ?? Infinity) > LEFT_BEHIND_MS) removeFolder(this.home, folder);
    }
  }
}
