// The boards: lists of records for everyone in a coffeehouse, in tables of
// their own rather than among the messages, so what is said never fills them.
//
// The relay knows how a record stands, who has it and which board it is on, so
// that it decides who was first and who may change what. Its words (payload:
// title, note, link; reason: why it was closed) are sealed by the clients like
// any message, and so is a board's name.
//
// The first board, GENERAL, is always there and has no row. Anyone adds more.
// A record's number is its own across all of them, so moving it keeps it.
//
// `room` is '' for the coffeehouse's boards, and `epoch` 0, its key. A room
// inside it may have boards of its own one day: its id, and its key's epoch.
//
// A change names the version it was made from. One made from an older version
// is refused with the record as it stands, so of two people who claim one the
// second is told, and nobody's change is written over unseen.

import { nameSkeleton } from "./protocol.js";

// Unfinished at once, and records in all, over every board. How many of the
// newest finished (and closed) are sent of each board, and of all of them; how
// many records go in one frame; and how many boards there may be.
export const BOARD_OPEN_MAX = 200;
export const BOARD_MAX = 5000;
export const BOARD_ENDED_SENT = 50;
export const BOARD_ENDED_ALL = 300;
export const BOARD_PART = 40;
export const BOARDS_MAX = 50;
export const GENERAL = "general";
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

// Which board each record is on, and every board but the first.
export function createBoardsTable(sql) {
  const has = sql.exec(`PRAGMA table_info(board_records)`).toArray().some((c) => c.name === "board");
  if (!has) sql.exec(`ALTER TABLE board_records ADD COLUMN board TEXT NOT NULL DEFAULT '${GENERAL}'`);
  sql.exec(`CREATE TABLE IF NOT EXISTS boards (
    id TEXT PRIMARY KEY,
    version INTEGER NOT NULL,
    added_by TEXT NOT NULL,
    changed_by TEXT NOT NULL,
    payload TEXT NOT NULL,
    epoch INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`);
}

const wireOf = (r) => ({
  id: r.id,
  board: r.board,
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
// How many have ended on each board that has any: { board: { done, closed } }.
export function endedCounts(sql) {
  const counts = {};
  for (const { board, state, n } of sql.exec(`SELECT board, state, COUNT(*) AS n FROM board_records WHERE room = ? AND state IN ('done', 'closed') GROUP BY board, state`, HOUSE).toArray()) (counts[board] ??= { done: 0, closed: 0 })[state] = n;
  return counts;
}

const boardWire = (b) => ({ id: b.id, version: b.version, addedBy: b.added_by, changedBy: b.changed_by, payload: b.payload, epoch: b.epoch, createdAt: b.created_at, updatedAt: b.updated_at });
const boardRow = (sql, id) => sql.exec(`SELECT * FROM boards WHERE id = ?`, id).toArray()[0] ?? null;

// Every board as frames, for someone who asked: the boards' names on the first
// of them, and `last` on the last. What ended is the newest of each board, so
// that a busy one doesn't leave a quiet one with none.
export function boardFrames(sql) {
  const left = sql.exec(`SELECT * FROM board_records WHERE room = ? AND ${LEFT}`, HOUSE).toArray();
  const ended = sql
    .exec(
      `SELECT * FROM (SELECT *, ROW_NUMBER() OVER (PARTITION BY board, state ORDER BY updated_at DESC, num DESC) AS nth FROM board_records WHERE room = ? AND state IN ('done', 'closed'))
       WHERE nth <= ? ORDER BY updated_at DESC, num DESC LIMIT ?`,
      HOUSE, BOARD_ENDED_SENT, BOARD_ENDED_ALL,
    )
    .toArray();
  const records = [...left, ...ended].sort((a, b) => a.num - b.num).map(wireOf);
  const parts = [];
  for (let i = 0; i === 0 || i < records.length; i += BOARD_PART) parts.push({ type: "board", first: i === 0, last: i + BOARD_PART >= records.length, records: records.slice(i, i + BOARD_PART) });
  Object.assign(parts[0], { boards: sql.exec(`SELECT * FROM boards ORDER BY created_at, id`).toArray().map(boardWire) });
  Object.assign(parts.at(-1), { ended: endedCounts(sql) });
  return parts;
}

const no = (code, error, row = null) => ({ refused: { code, error, ...(row && { record: wireOf(row) }) } });
const changed = (row) => (row ? no("changed", "it changed just then", row) : no("gone", "it was taken off its board"));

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
  // Left out, it stays on its board. A new one is on the first.
  const board = frame.board ?? was?.board ?? GENERAL;
  if (board !== GENERAL && board !== was?.board && !boardRow(sql, board)) return no("board_gone", "that board was taken off");
  const unfinished = (s) => s === "open" || s === "assigned";
  if (unfinished(state) && !(was && unfinished(was.state)) && countOf(sql, LEFT) >= BOARD_OPEN_MAX) return no("full", `the boards hold ${BOARD_OPEN_MAX} unfinished records between them`);
  if (!was) {
    if (countOf(sql, "1 = 1") >= BOARD_MAX) return no("full", `the boards hold ${BOARD_MAX} records between them`);
    const num = sql.exec(`INSERT INTO board_numbers (room, last) VALUES (?, 1) ON CONFLICT (room) DO UPDATE SET last = last + 1 RETURNING last`, HOUSE).one().last;
    sql.exec(
      `INSERT INTO board_records (room, id, num, version, board, state, assignee, added_by, changed_by, payload, reason, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      HOUSE, frame.record, num, board, state, assignee, by.name, by.name, frame.payload, frame.reason ?? null, now, now,
    );
  } else {
    // Why it was closed stays while it is: another change to it leaves it out.
    const reason = state !== "closed" ? null : (frame.reason ?? (was.state === "closed" ? was.reason : null));
    sql.exec(
      `UPDATE board_records SET version = version + 1, board = ?, state = ?, assignee = ?, payload = ?, reason = ?, changed_by = ?, updated_at = ? WHERE room = ? AND id = ?`,
      board, state, assignee, frame.payload ?? was.payload, reason, by.name, now, HOUSE, frame.record,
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

// ---- The boards themselves ----

const boardChanged = (row) => (row ? { refused: { code: "changed", error: "it changed just then", board: boardWire(row) } } : no("board_gone", "that board was taken off"));
const notTheirs = (row, by) => !by.creator && nameSkeleton(row.added_by) !== nameSkeleton(by.name);

// Makes a board (version 0) or names one again: { board } as it is now, or
// { refused }. `by`, as for a record: whoever made it may, and the creator.
export function nameBoard(sql, frame, by, now = Date.now()) {
  const was = boardRow(sql, frame.board);
  if (frame.version === 0) {
    // Sent again after a lost answer: the one it made.
    if (was) return was.version === 1 && !notTheirs(was, { name: by.name }) && was.payload === frame.payload ? { board: boardWire(was) } : boardChanged(was);
    if (sql.exec(`SELECT COUNT(*) AS n FROM boards`).one().n >= BOARDS_MAX) return no("boards_full", `this team room holds ${BOARDS_MAX} boards beside the first`);
    sql.exec(`INSERT INTO boards (id, version, added_by, changed_by, payload, created_at, updated_at) VALUES (?, 1, ?, ?, ?, ?, ?)`, frame.board, by.name, by.name, frame.payload, now, now);
  } else {
    if (!was || was.version !== frame.version) return boardChanged(was);
    if (notTheirs(was, by)) return no("not_yours", `only ${was.added_by} or whoever made this team room can rename it`);
    sql.exec(`UPDATE boards SET version = version + 1, payload = ?, changed_by = ?, updated_at = ? WHERE id = ?`, frame.payload, by.name, now, frame.board);
  }
  return { board: boardWire(boardRow(sql, frame.board)) };
}

// Takes a board off. Nothing on it is lost: its records are on the first one
// from then on, at the version they had, as nothing else about them changed.
export function dropBoard(sql, frame, by) {
  const was = boardRow(sql, frame.board);
  if (!was || was.version !== frame.version) return boardChanged(was);
  if (notTheirs(was, by)) return no("not_yours", `only ${was.added_by} or whoever made this team room can take it off`);
  sql.exec(`UPDATE board_records SET board = ? WHERE room = ? AND board = ?`, GENERAL, HOUSE, frame.board);
  sql.exec(`DELETE FROM boards WHERE id = ?`, frame.board);
  return { dropped: frame.board };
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

// The same account under a new name keeps what it has and what it added, as
// { records, boards } that changed. `old`: skeletons of the names it gave up.
export function renameOnBoard(sql, old, name) {
  const was = (n) => n !== null && old.includes(nameSkeleton(n));
  const now = (n) => (was(n) ? name : n);
  const boards = sql
    .exec(`SELECT id, added_by, changed_by FROM boards`)
    .toArray()
    .filter((b) => was(b.added_by))
    .map((b) => {
      sql.exec(`UPDATE boards SET version = version + 1, added_by = ?, changed_by = ? WHERE id = ?`, now(b.added_by), now(b.changed_by), b.id);
      return boardWire(boardRow(sql, b.id));
    });
  const records = sql
    .exec(`SELECT id, assignee, added_by, changed_by FROM board_records WHERE room = ?`, HOUSE)
    .toArray()
    .filter((r) => was(r.assignee) || was(r.added_by))
    .map((r) => {
      sql.exec(`UPDATE board_records SET version = version + 1, assignee = ?, added_by = ?, changed_by = ? WHERE room = ? AND id = ?`, now(r.assignee), now(r.added_by), now(r.changed_by), HOUSE, r.id);
      return wireOf(rowOf(sql, r.id));
    });
  return { records, boards };
}
