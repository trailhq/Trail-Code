/**
 * The connection a share is kept live over: one WebSocket to its room, with
 * the messages sealed for it. It connects again after a cut, asks for what it
 * missed, and stops for good when the share is over.
 *
 * It says no version of trail's, and asks to be left out of the relay's usage
 * counts (count=0).
 */
import { randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';
import { changeIn } from '../../plugin/rooms/server/src/shared-todos.mjs';
import { canOf, revOf, type FullAccess } from './access.js';
import { plainWords } from './clean.js';
import { isAside, isPlainName } from './names.js';
import { relayConfig } from './relay.js';
import type { LogLine, Message, Room, Seat } from './room.js';
import { decrypt, encrypt } from './seal.js';

const RETRY_MS = 1000;
const MAX_RETRY_MS = 30_000;
/** A socket can die without closing (sleep, another network). The relay lets one go that hasn't pinged for a minute. */
const HEARTBEAT_MS = 20_000;
const MISSED = 2;
const SEND_MS = 10_000;
const KINDS = ['ask', 'tell', 'answer'];
/** How the share's page names itself in what it sends. */
const WEB_CLIENT = 'coffeehouse-web';

export type Over = 'expired' | 'closed';

export interface Outgoing {
  /** status: how a visitor's message stands (changes.ts). */
  kind: 'tell' | 'answer' | 'work' | 'status';
  body: string;
  replyTo?: number;
  to?: string[];
  /** Its own id, for one that may be sent again: the relay keeps one message an id. */
  id?: string;
}
interface Waiting {
  frame: string;
  written: boolean;
  resolve: (seq: number) => void;
  reject: (why: string) => void;
}

export interface ConnectionOptions {
  seat: Seat;
  room: Room;
  log?: (line: string) => void;
  /** What the share's owner asks from a browser: the relay's own frame. */
  onOwner?: (frame: unknown) => void;
  /** On every connect: who was removed from the share, by name. */
  onRemoved?: (names: unknown) => void;
  /** On every connect and change, in a share with permissions: who is let in, and what each may ask for. Null when it isn't known any more. */
  onAccess?: (frame: unknown) => void;
  /** A share with permissions: messages are kept as the person will see them, with nothing in them that doesn't show. */
  plain?: boolean;
  heartbeatMs?: number;
  retryMs?: number;
}

export class ShareConnection {
  /** Why it stopped for good; null while the share is on. */
  over: Over | null = null;

  private ws: WebSocket | null = null;
  private stopped = false;
  private why = 'still connecting';
  private headers: boolean | null = null;
  private retry: number;
  private retrying: NodeJS.Timeout | undefined;
  private heartbeat: NodeJS.Timeout | undefined;
  private heard = 0;
  private handling: Promise<void> = Promise.resolve();
  private readonly waiting = new Map<string, Waiting>();
  private readonly opts: Required<ConnectionOptions>;

  constructor(opts: ConnectionOptions) {
    this.opts = { log: () => {}, onOwner: () => {}, onRemoved: () => {}, onAccess: () => {}, plain: false, heartbeatMs: HEARTBEAT_MS, retryMs: RETRY_MS, ...opts };
    this.retry = this.opts.retryMs;
  }

  get open(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }
  /** When the relay last said anything. */
  get heardAt(): number {
    return this.heard;
  }

  connect(): void {
    if (this.stopped) return;
    void this.dial().catch((err) => {
      this.why = `the relay can't be reached: ${(err as Error).message}`;
      this.again();
    });
  }

  close(): void {
    this.stopped = true;
    clearTimeout(this.retrying);
    clearInterval(this.heartbeat);
    for (const w of [...this.waiting.values()]) w.reject('the connection was closed');
    this.ws?.close();
  }

  /** Resolves once connected; rejects when it isn't in time. */
  async ready(timeoutMs = SEND_MS): Promise<void> {
    const until = Date.now() + timeoutMs;
    while (!this.open) {
      if (this.over || this.stopped || Date.now() > until) throw new Error(this.over ? 'the share is over' : this.why);
      await new Promise((r) => setTimeout(r, 20));
    }
  }

  /** Sends one message; its number once the relay has it. Nothing is kept to go out later, out of its place. */
  async send({ kind, body, replyTo, to, id = randomUUID() }: Outgoing, timeoutMs = SEND_MS): Promise<number> {
    if (this.over || this.stopped) throw new Error('the share is over');
    const { seat } = this.opts;
    const payload = await encrypt(seat.key, { v: 1, from: seat.name, id, kind, body, reply_to: replyTo ?? null, ...(to?.length && { to }) }, seat.room);
    return new Promise((resolve, reject) => {
      const done = () => {
        clearTimeout(timer);
        this.waiting.delete(id);
      };
      const w: Waiting = {
        frame: JSON.stringify({ type: 'send', id, payload }),
        written: false,
        resolve: (seq) => (done(), resolve(seq)),
        reject: (why) => (done(), reject(new Error(why))),
      };
      const timer = setTimeout(() => w.reject(w.written ? "the relay didn't confirm it; it may still have arrived" : `not connected (${this.why})`), timeoutMs);
      this.waiting.set(id, w);
      if (this.open) this.write(w);
    });
  }

  /** Tells the relay, once a connection, that no visitor may make changes: its page shows who may, and may hold a list from an earlier version. */
  sayNobodyMayChange(): void {
    if (!this.open || this.saidOn === this.ws) return;
    this.ws!.send(JSON.stringify({ type: 'may_change', names: [] }));
    this.saidOn = this.ws;
  }
  private saidOn: WebSocket | null = null;

  /** Tells the relay whether full access is on at this computer: once a connection, and when it changes. */
  sayFullAccess(state: FullAccess): void {
    if (!this.open || (this.toldFull?.on === this.ws && this.toldFull.state === state)) return;
    this.ws!.send(JSON.stringify({ type: 'full_access', state }));
    this.toldFull = { on: this.ws!, state };
  }
  private toldFull: { on: WebSocket; state: FullAccess } | null = null;

  /** Tells the owner's browser what became of what it asked. False when it can't be now. */
  answerOwner(answer: { id: string; ok: boolean; reason?: string }): boolean {
    if (!this.open) return false;
    this.ws!.send(JSON.stringify({ type: 'owner_answer', ...answer }));
    return true;
  }

  /** Again after a cut is harmless: the relay keeps one message an id. */
  private write(w: Waiting): void {
    this.ws!.send(w.frame);
    w.written = true;
  }

  private again(): void {
    if (this.stopped) return;
    clearTimeout(this.retrying);
    this.retrying = setTimeout(() => this.connect(), this.retry);
    this.retry = Math.min(this.retry * 2, MAX_RETRY_MS);
  }

  private end(over: Over): void {
    this.over = over;
    this.close();
  }

  private async dial(): Promise<void> {
    const { seat, room, log } = this.opts;
    this.headers ??= (await relayConfig(seat.relayUrl)).headers;
    if (this.stopped) return;
    const url = new URL(`/rooms/${seat.room}/ws?count=0`, seat.relayUrl);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    if (!this.headers) for (const [k, v] of [['token', seat.token], ['name', seat.name], ['member', seat.member]] as const) url.searchParams.set(k, v);
    const ws = new WebSocket(url, this.headers ? { headers: { 'X-Coffeehouse-Token': seat.token, 'X-Coffeehouse-Name': seat.name, 'X-Coffeehouse-Member-Secret': seat.member } } : {});
    this.ws = ws;

    ws.on('open', () => {
      this.retry = this.opts.retryMs;
      this.lost();
      ws.send(JSON.stringify({ type: 'sync', since: room.state().lastSeq }));
      for (const w of this.waiting.values()) this.write(w);
      this.watch(ws);
    });
    ws.on('message', (data) => {
      const raw = String(data);
      this.heard = Date.now();
      if (raw === 'pong') return;
      // One at a time: a message is numbered past the one before it.
      this.handling = this.handling.then(() => this.handle(raw)).catch((err) => log(`trail share: dropped a frame: ${(err as Error).message}`));
    });
    ws.on('unexpected-response', (_req, res) => {
      let text = '';
      const refused = () => {
        this.why = `the relay refused the connection (${res.statusCode})`;
        // Asked again before the next try: it may read the credentials elsewhere now.
        this.headers = null;
        if (res.statusCode === 410) this.end(/expired/.test(text) ? 'expired' : 'closed');
        ws.terminate();
      };
      res.setEncoding('utf8').on('data', (d: string) => (text = (text + d).slice(0, 500))).on('end', refused).on('error', refused);
    });
    ws.on('error', (err) => {
      this.why = err.message;
    });
    ws.on('close', (code, reason) => {
      if (this.ws !== ws) return;
      clearInterval(this.heartbeat);
      this.lost();
      // 4003: the relay ended the room for this member, and says how.
      if (code === 4003 && !this.over) this.end(/expired/.test(String(reason)) ? 'expired' : 'closed');
      this.again();
    });
  }

  /** Who is let in isn't known any more, once what the relay said last is handled. One closed here may be another process's to keep by now. */
  private lost(): void {
    this.handling = this.handling.then(() => (this.stopped ? undefined : this.opts.onAccess(null))).catch(() => {});
  }

  private watch(ws: WebSocket): void {
    clearInterval(this.heartbeat);
    this.heard = Date.now();
    this.heartbeat = setInterval(() => {
      if (Date.now() - this.heard > this.opts.heartbeatMs * MISSED) {
        this.why = 'the relay stopped answering';
        clearInterval(this.heartbeat);
        ws.terminate();
      } else if (ws.readyState === WebSocket.OPEN) ws.send('ping');
    }, this.opts.heartbeatMs);
    this.heartbeat.unref();
  }

  private async handle(raw: string): Promise<void> {
    const { seat, room, log } = this.opts;
    const frame = JSON.parse(raw);
    if (frame.type === 'error') {
      log(`trail share: the relay said: ${frame.error}`);
      this.waiting.get(frame.id)?.reject(String(frame.error));
      return;
    }
    if (frame.type === 'owner') return this.opts.onOwner(frame);
    if (frame.type === 'room') return this.opts.onRemoved(frame.removed);
    if (frame.type === 'access') return this.opts.onAccess(frame);
    if (frame.type === 'presence') return room.met(frame.members, seat.name);
    if (frame.type !== 'msg' || !Number.isInteger(frame.seq) || frame.room !== undefined) return;
    const m = await this.opened(frame);
    if (m && 'todo' in m) room.appendTodo(m.todo);
    else if (m) room.append(m);
    else room.seen(frame.seq);
    if (frame.from === seat.name && frame.owner !== true) this.waiting.get(frame.id)?.resolve(frame.seq);
  }

  /** The message, or the change to the shared todos, when it is one to keep. Who sent it is what is sealed inside, and the relay must say the same. */
  private async opened(frame: any): Promise<Message | { todo: LogLine } | null> {
    const { seat, log } = this.opts;
    let b: any;
    try {
      b = await decrypt(seat.key, frame.payload, seat.room);
    } catch {
      log(`trail share: message ${frame.seq} doesn't open with this share's key`);
      return null;
    }
    if (b?.from !== frame.from || b.id !== frame.id || !isPlainName(b.from)) return null;
    if (b.kind === 'work' && frame.owner !== true && changeIn(b.body)) return { todo: { seq: frame.seq, from: b.from, ts: Number(frame.ts) || Date.now(), body: b.body } };
    if (!KINDS.includes(b.kind)) return null;
    return { seq: frame.seq, from: b.from, ts: Number(frame.ts) || Date.now(), id: b.id, kind: b.kind, body: this.opts.plain ? plainWords(String(b.body ?? '')) : String(b.body ?? ''), replyTo: Number.isInteger(b.reply_to) ? b.reply_to : null, web: b.client?.name === WEB_CLIENT, ...(isAside(seat.name, b.to, String(b.body ?? '')) && { aside: true as const }), ...(frame.owner === true ? { owner: true as const } : { ...(canOf(frame.can) && { can: canOf(frame.can) }), ...(revOf(frame.rev) && { rev: revOf(frame.rev) }) }) };
  }
}
