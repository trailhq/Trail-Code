// The relay's directory: one Durable Object per entry, reached by name.
//
//   repo:<repoKey>  a repo's rooms. The key is a hash of the repo's first
//                   commit; a public room's invite is sealed under that
//                   commit (anyone who knows it can open it, as a public
//                   room intends), a private room's entry carries none.
//   code:<lookup>   an invite code's sealed copy. The lookup and the key
//                   come from one scrypt call on the code, so the relay can
//                   neither read the invite nor test guesses quickly.
//
// Each object holds one row: the room it belongs to, so the room can drop it.

import { DurableObject } from "cloudflare:workers";
import { ProtocolError } from "./protocol.js";

const LOOKUP = /^[A-Za-z0-9_-]{43}$/;

export function validateRepoKey(value) {
  if (typeof value !== "string" || !LOOKUP.test(value)) throw new ProtocolError("bad repo key");
  return value;
}
const SEALED = /^[A-Za-z0-9_-]{16,2048}$/;

export function validateLookup(value) {
  if (typeof value !== "string" || !LOOKUP.test(value)) throw new ProtocolError("bad code lookup");
  return value;
}

export function validateSealed(value) {
  if (typeof value !== "string" || !SEALED.test(value)) throw new ProtocolError("bad sealed invite");
  return value;
}

// Rooms one repo key can list: enough for real teams, and few enough that a
// client opens every sealed entry quickly.
export const MAX_REPO_ROOMS = 20;

export class Directory extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS code (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      room TEXT NOT NULL,
      sealed TEXT,
      created_at INTEGER NOT NULL,
      expires_at INTEGER
    )`);
    // A code that was used up, or whose room was rotated: kept without its
    // invite, with the reason, so whoever tries it learns why rather than
    // that the code never existed.
    try {
      this.sql.exec(`ALTER TABLE code ADD COLUMN retired TEXT`);
    } catch {
      // Already there.
    }
    this.sql.exec(`CREATE TABLE IF NOT EXISTS rooms (
      room TEXT PRIMARY KEY,
      visibility TEXT NOT NULL,
      label TEXT NOT NULL,
      sealed TEXT,
      ask TEXT NOT NULL,
      at INTEGER NOT NULL
    )`);
  }

  // A repo's room, registered or updated by one of its members (index.js
  // checks that). A private room's entry never carries an invite.
  // When the repo already lists MAX_REPO_ROOMS other rooms, an entry with an
  // invite (a room someone chose to share) takes the place of the oldest
  // public entry without one (listed by default, with only whom to ask), so
  // default listings never crowd out a chosen one. False when there's none.
  async setRoom({ room, visibility, label, sealed = null, ask = [] }) {
    const listed = this.sql.exec(`SELECT 1 FROM rooms WHERE room = ?`, room).toArray().length > 0;
    if (!listed && this.sql.exec(`SELECT COUNT(*) AS n FROM rooms`).toArray()[0].n >= MAX_REPO_ROOMS) {
      const oldest = sealed && visibility !== "private" ? this.sql.exec(`SELECT room FROM rooms WHERE visibility = 'public' AND sealed IS NULL ORDER BY at ASC LIMIT 1`).toArray()[0] : null;
      if (!oldest) return false;
      this.sql.exec(`DELETE FROM rooms WHERE room = ?`, oldest.room);
    }
    this.sql.exec(
      `INSERT OR REPLACE INTO rooms (room, visibility, label, sealed, ask, at) VALUES (?, ?, ?, ?, ?, ?)`,
      room,
      visibility,
      label,
      visibility === "private" ? null : sealed,
      JSON.stringify(ask),
      Date.now(),
    );
    return true;
  }

  async dropRoom(room) {
    this.sql.exec(`DELETE FROM rooms WHERE room = ?`, room);
  }

  // The room went private, or its invite changed: its entry keeps no invite.
  async clearInvite(room, visibility) {
    this.sql.exec(`UPDATE rooms SET sealed = NULL, visibility = ? WHERE room = ?`, visibility, room);
  }

  async listRooms() {
    return this.sql
      .exec(`SELECT room, visibility, label, sealed, ask FROM rooms ORDER BY at DESC`)
      .toArray()
      .map((r) => ({ room: r.room, visibility: r.visibility, label: r.label, ask: JSON.parse(r.ask), ...(r.sealed && { sealed: r.sealed }) }));
  }

  // expiresAt: when a private invite stops working; null for a public
  // room's standing code, which lasts until the room is rotated.
  // A code belongs to the first room that claims it, for good: anyone who
  // knows a code could otherwise seal their own room under it, or bring a
  // used or rotated code back. False when it's taken.
  async put({ room, sealed, expiresAt = null }) {
    this.sql.exec(`INSERT OR IGNORE INTO code (id, room, sealed, created_at, expires_at) VALUES (1, ?, ?, ?, ?)`, room, sealed, Date.now(), expiresAt);
    const row = this.sql.exec(`SELECT room, sealed, retired FROM code WHERE id = 1`).toArray()[0];
    return row.room === room && !row.retired && row.sealed === sealed;
  }

  async get() {
    const row = this.sql.exec(`SELECT sealed, expires_at, retired FROM code WHERE id = 1`).toArray()[0];
    if (row?.retired) return { retired: String(row.retired) };
    if (row?.expires_at != null && Date.now() > row.expires_at) {
      // Retired, not deleted: a deleted lookup could be claimed by another room.
      await this.retire("this invite expired; ask for a new one");
      return { retired: "this invite expired; ask for a new one" };
    }
    return row?.sealed ? { sealed: row.sealed } : null;
  }

  async retire(reason) {
    this.sql.exec(`UPDATE code SET sealed = NULL, retired = ?`, String(reason).slice(0, 200));
  }
}
