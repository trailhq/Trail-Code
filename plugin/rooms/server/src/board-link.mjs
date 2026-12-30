// A connection's side of the boards: asks the relay for them once it says it
// keeps them (its `rooms` frame lists "board"), unseals what comes, keeps this
// computer's copy (board.json) and sends the changes. The relay decides each
// (relay/src/board.js); its frames are in relay/src/protocol.js.
//
// The words of a record, and a board's name, are sealed with the house's key,
// bound to the house and to that record or board, so the relay can't pass one's
// words off as another's.

import { randomUUID } from "node:crypto";
import { GENERAL, boardFrom, recordFrom, sealedName, sealedWords } from "./board.mjs";
import { decrypt, encrypt } from "./crypto.mjs";

const ANSWER_MS = 10_000;
const wordsContext = (house, id) => `coffeehouse-board/${house}/${id}`;
const whyContext = (house, id) => `coffeehouse-board-why/${house}/${id}`;
const nameContext = (house, id) => `coffeehouse-board-name/${house}/${id}`;

export class BoardLink {
  // `conn`: the RelayConnection it is part of.
  constructor(conn) {
    this.conn = conn;
    this.records = new Map();
    this.boards = new Map(); // all but General
    this.ended = {}; // board -> { done, closed }
    this.asks = new Map(); // id -> { resolve, reject }
    this.reset();
  }

  // A new connection: it asks again, and nothing sent on the old one is
  // answered on it.
  reset() {
    this.asked = false;
    this.known = false; // whether the relay said if it keeps a Board, and gave it
    this.coming = null;
    for (const { reject } of [...this.asks.values()]) reject(new Error("the connection dropped before the relay answered"));
  }

  get kept() {
    return this.conn.features.has("board");
  }

  // After each `rooms` frame, which says what the relay takes.
  begin() {
    if (this.asked) return;
    this.asked = true;
    if (this.kept) return this.conn.ws.send(JSON.stringify({ type: "board" }));
    this.known = true;
    this.save();
  }

  save() {
    const board = this.kept ? { records: [...this.records.values()], boards: [...this.boards.values()], ended: this.ended } : null;
    this.conn.quietly(() => this.conn.store.saveBoard(board));
  }

  async unseal(wire) {
    const { key, room } = this.conn.room;
    try {
      const words = await decrypt(key, wire.payload, wordsContext(room, wire.id));
      return recordFrom(wire, words, wire.reason ? await decrypt(key, wire.reason, whyContext(room, wire.id)).catch(() => null) : null);
    } catch {
      this.conn.log("trail: a record on a board couldn't be read, so it isn't shown");
      return null;
    }
  }

  async unsealBoard(wire) {
    const { key, room } = this.conn.room;
    try {
      return boardFrom(wire, await decrypt(key, wire.payload, nameContext(room, wire.id)));
    } catch {
      this.conn.log("trail: a board's name couldn't be read, so what is on it is shown on General");
      return null;
    }
  }

  async keep(wire) {
    const r = await this.unseal(wire);
    if (r && r.version > (this.records.get(r.id)?.version ?? 0)) this.records.set(r.id, r);
  }
  async keepBoard(wire) {
    const b = await this.unsealBoard(wire);
    if (b && b.version > (this.boards.get(b.id)?.version ?? 0)) this.boards.set(b.id, b);
  }

  // A frame about the boards. Whether it was one.
  async took(frame) {
    if (frame.type === "error") {
      const ask = this.asks.get(frame.id);
      if (!ask) return false;
      if (frame.record) await this.keep(frame.record);
      if (frame.board) await this.keepBoard(frame.board);
      if (frame.record || frame.board) this.save();
      ask.resolve({ refused: String(frame.code ?? ""), error: String(frame.error ?? "") });
      return true;
    }
    if (!["board", "board_change", "board_gone", "board_named", "board_dropped"].includes(frame.type)) return false;
    if (frame.type === "board") {
      if (frame.first) this.coming = { records: new Map(), boards: new Map() };
      for (const wire of Array.isArray(frame.boards) ? frame.boards : []) {
        const b = await this.unsealBoard(wire);
        if (b) this.coming?.boards.set(b.id, b);
      }
      for (const wire of Array.isArray(frame.records) ? frame.records : []) {
        const r = await this.unseal(wire);
        if (r) this.coming?.records.set(r.id, r);
      }
      if (!frame.last || !this.coming) return true;
      ({ records: this.records, boards: this.boards } = this.coming);
      this.coming = null;
      this.known = true;
    } else if (frame.type === "board_change") await this.keep(frame.record);
    else if (frame.type === "board_gone") this.records.delete(frame.record);
    else if (frame.type === "board_named") await this.keepBoard(frame.board);
    else {
      // The relay put what was on it on General, at the version it had.
      this.boards.delete(frame.board);
      for (const r of this.records.values()) if (r.board === frame.board) r.board = GENERAL;
    }
    const n = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);
    if (frame.ended && typeof frame.ended === "object") this.ended = Object.fromEntries(Object.entries(frame.ended).map(([id, of]) => [id, { done: n(of?.done), closed: n(of?.closed) }]));
    this.save();
    this.asks.get(frame.id)?.resolve({});
    return true;
  }

  // Waits a moment for a connection just made. Whether there is a Board.
  async ready(maxMs = 5000) {
    for (const end = Date.now() + maxMs; !this.known && Date.now() < end; ) await new Promise((r) => setTimeout(r, 50));
    if (!this.known) throw new Error(this.conn.lastError ?? "not connected to the relay");
    return this.kept;
  }

  // Sends one change (boardChange in board.mjs): {} once the relay took it,
  // or { refused: its code, error }.
  async change({ record, board, version, name, drop, state, assignee, words, why, remove }, timeoutMs = ANSWER_MS) {
    const { key, room } = this.conn.room;
    const id = randomUUID();
    const frame = drop
      ? { type: "board_drop", id, board, version }
      : name
      ? { type: "board_name", id, board, version, payload: await encrypt(key, sealedName(name), nameContext(room, board)) }
      : remove
      ? { type: "board_remove", id, record, version }
      : {
          type: "board_put",
          id,
          record,
          version,
          state,
          ...(board && { board }),
          ...(assignee && { assignee }),
          ...(words && { payload: await encrypt(key, sealedWords(words), wordsContext(room, record)) }),
          ...(why && { reason: await encrypt(key, { v: 1, why }, whyContext(room, record)) }),
        };
    if (this.conn.ws?.readyState !== 1 /* OPEN */) throw new Error(this.conn.lastError ?? "not connected to the relay");
    return new Promise((resolve, reject) => {
      const over = (how) => (v) => {
        clearTimeout(timer);
        this.asks.delete(id);
        how(v);
      };
      const timer = setTimeout(over(() => reject(new Error("the relay didn't answer, so look at the board before trying again"))), timeoutMs);
      this.asks.set(id, { resolve: over(resolve), reject: over(reject) });
      this.conn.ws.send(JSON.stringify(frame));
    });
  }
}
