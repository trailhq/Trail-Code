// The Board: one list of records for everyone in a coffeehouse, in a table of
// its own rather than among the messages, so what is said never fills it.
//
// The relay knows how a record stands and who has it, so that it decides who
// was first and who may change what. Its words (payload: title, note, link;
// reason: why it was closed) are sealed by the clients like any message.
//
// `room` is '' for the coffeehouse's one Board, and `epoch` 0, its key. A room
// inside it may have a Board of its own one day: its id, and its key's epoch.
//
// A change names the version it was made from. One made from an older version
// is refused with the record as it stands, so of two people who claim one the
// second is told, and nobody's change is written over unseen.

import { nameSkeleton } from "./protocol.js";

// Unfinished at once, in all, how many of the newest finished (and closed) are
// sent, and how many records go in one frame.
export const BOARD_OPEN_MAX = 200;
export const BOARD_MAX = 5000;
export const BOARD_ENDED_SENT = 50;
export const BOARD_PART = 40;
const HOUSE = "";
const LEFT = "state IN ('open', 'assigned')";

export function createBoardTable(sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS board_records (
    room TEXT NOT NULL DEFAULT '',
    id TEXT NOT NULL,
    num INTEGER NOT NULL,
    version INTEGER NOT NULL,
    state TEXT NOT NULL,
    assignee TEXT,
    added_by TEXT NOT NULL,
    changed_by TEXT NOT NULL,
    payload TEXT NOT NULL,
    reason TEXT,
    epoch INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (room, id),
    UNIQUE (room, num)
  )`);
  // The highest number given on each: one taken off is never given again.
  sql.exec(`CREATE TABLE IF NOT EXISTS board_numbers (room TEXT PRIMARY KEY, last INTEGER NOT NULL)`);
}

const wireOf = (r) => ({
  id: r.id,
  num: r.num,
  version: r.version,
  state: r.state,
  assignee: r.assignee,
  addedBy: r.added_by,
  changedBy: r.changed_by,
  payload: r.payload,
  ...(r.reason && { reason: r.reason }),
  epoch: r.epoch,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});
const rowOf = (sql, id) => sql.exec(`SELECT * FROM board_records WHERE room = ? AND id = ?`, HOUSE, id).toArray()[0] ?? null;
const countOf = (sql, where) => sql.exec(`SELECT COUNT(*) AS n FROM board_records WHERE room = ? AND ${where}`, HOUSE).one().n;
export const endedCounts = (sql) => ({ done: countOf(sql, "state = 'done'"), closed: countOf(sql, "state = 'closed'") });

// The Board as frames, for someone who asked: `last` on the last of them.
export function boardFrames(sql) {
  const ended = (state) => sql.exec(`SELECT * FROM board_records WHERE room = ? AND state = ? ORDER BY updated_at DESC, num DESC LIMIT ?`, HOUSE, state, BOARD_ENDED_SENT).toArray();
  const records = [...sql.exec(`SELECT * FROM board_records WHERE room = ? AND ${LEFT}`, HOUSE).toArray(), ...ended("done"), ...ended("closed")].sort((a, b) => a.num - b.num).map(wireOf);
  const parts = [];
  for (let i = 0; i === 0 || i < records.length; i += BOARD_PART) parts.push({ type: "board", first: i === 0, last: i + BOARD_PART >= records.length, records: records.slice(i, i + BOARD_PART) });
  Object.assign(parts.at(-1), { ended: endedCounts(sql) });
  return parts;
}

const no = (code, error, row = null) => ({ refused: { code, error, ...(row && { record: wireOf(row) }) } });
const changed = (row) => (row ? no("changed", "it changed just then", row) : no("gone", "it was taken off the Board"));

// One change: { record } as it is now, or { refused }. `by`: { name, creator };
// `isMember`: whether a name is one.
export function putRecord(sql, frame, by, isMember, now = Date.now()) {
  const was = rowOf(sql, frame.record);
  const mine = (row) => by.creator || nameSkeleton(row.added_by) === nameSkeleton(by.name);
  if (frame.version === 0) {
    // Sent again after a lost answer: the one it made.
    if (was) return was.version === 1 && nameSkeleton(was.added_by) === nameSkeleton(by.name) && was.payload === frame.payload ? { record: wireOf(was) } : changed(was);
  } else if (!was || was.version !== frame.version) return changed(was);

  let { state, assignee } = frame;
  if (state === "assigned" && !isMember(assignee)) {
    // Reopened for whoever had it, who has left since: it is nobody's.
    if (!was || !["done", "closed"].includes(was.state) || was.assignee !== assignee) return no("not_member", `${assignee} isn't in this team room`);
    [state, assignee] = ["open", null];
  }
  if (was && frame.payload !== undefined && frame.payload !== was.payload && !mine(was)) return no("not_yours", `only ${was.added_by} or whoever made this team room can reword it`);
  const unfinished = (s) => s === "open" || s === "assigned";
  if (unfinished(state) && !(was && unfinished(was.state)) && countOf(sql, LEFT) >= BOARD_OPEN_MAX) return no("full", `the Board holds ${BOARD_OPEN_MAX} unfinished records`);
  if (!was) {
    if (countOf(sql, "1 = 1") >= BOARD_MAX) return no("full", `the Board holds ${BOARD_MAX} records`);
    const num = sql.exec(`INSERT INTO board_numbers (room, last) VALUES (?, 1) ON CONFLICT (room) DO UPDATE SET last = last + 1 RETURNING last`, HOUSE).one().last;
    sql.exec(
      `INSERT INTO board_records (room, id, num, version, state, assignee, added_by, changed_by, payload, reason, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)`,
      HOUSE, frame.record, num, state, assignee, by.name, by.name, frame.payload, frame.reason ?? null, now, now,
    );
  } else {
    // Why it was closed stays while it is: another change to it leaves it out.
    const reason = state !== "closed" ? null : (frame.reason ?? (was.state === "closed" ? was.reason : null));
    sql.exec(
      `UPDATE board_records SET version = version + 1, state = ?, assignee = ?, payload = ?, reason = ?, changed_by = ?, updated_at = ? WHERE room = ? AND id = ?`,
      state, assignee, frame.payload ?? was.payload, reason, by.name, now, HOUSE, frame.record,
    );
  }
  return { record: wireOf(rowOf(sql, frame.record)) };
}

export function removeRecord(sql, frame, by) {
  const was = rowOf(sql, frame.record);
  if (!was || was.version !== frame.version) return changed(was);
  if (!by.creator && nameSkeleton(was.added_by) !== nameSkeleton(by.name)) return no("not_yours", `only ${was.added_by} or whoever made this team room can take it off`);
  sql.exec(`DELETE FROM board_records WHERE room = ? AND id = ?`, HOUSE, frame.record);
  return { gone: frame.record };
}

// What someone who isn't a member any more had not finished is nobody's. The
// records that changed.
export function freeRecords(sql, isMember, now = Date.now()) {
  return sql
    .exec(`SELECT id, assignee FROM board_records WHERE room = ? AND state = 'assigned'`, HOUSE)
    .toArray()
    .filter((r) => !isMember(r.assignee))
    .map((r) => {
      sql.exec(`UPDATE board_records SET version = version + 1, state = 'open', assignee = NULL, updated_at = ? WHERE room = ? AND id = ?`, now, HOUSE, r.id);
      return wireOf(rowOf(sql, r.id));
    });
}

// The same account under a new name keeps what it has and what it added.
// `old`: skeletons of the names it gave up.
export function renameOnBoard(sql, old, name) {
  const was = (n) => n !== null && old.includes(nameSkeleton(n));
  return sql
    .exec(`SELECT id, assignee, added_by, changed_by FROM board_records WHERE room = ?`, HOUSE)
    .toArray()
    .filter((r) => was(r.assignee) || was(r.added_by))
    .map((r) => {
      const now = (n) => (was(n) ? name : n);
      sql.exec(`UPDATE board_records SET version = version + 1, assignee = ?, added_by = ?, changed_by = ? WHERE room = ? AND id = ?`, now(r.assignee), now(r.added_by), now(r.changed_by), HOUSE, r.id);
      return wireOf(rowOf(sql, r.id));
    });
}
