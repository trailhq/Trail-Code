// What a shared session published, for its page to show beside the chat: a
// sealed list of what there is, and the files it names, sealed in pieces.
// All of it is ciphertext here; the key is in the share's link. The plugin
// (plugin/rooms/server/src/artifact-send.mjs) puts a version's pieces first and
// the list that names them last, so a page never reads half a version.
//
// A file the newest list doesn't name is no longer shown. It stays a minute
// more, for a page part way through it, and goes with the next write.

import { credentialsFrom } from "./credentials.js";
import { sha256, validateMemberSecret } from "./protocol.js";

// One artifact's size and a share's, as files, and a piece's before it is
// sealed: what /config tells the plugin.
export const ARTIFACTS = { artifactBytes: 20_000_000, shareBytes: 100_000_000, pieceBytes: 1_500_000 };
// A sealed piece: a row holds at most 2 MB.
export const MAX_PIECE = ARTIFACTS.pieceBytes + 100;
// A file is one artifact at most.
const MAX_PIECES = Math.ceil(ARTIFACTS.artifactBytes / ARTIFACTS.pieceBytes);
// A share's artifacts, and one more while a new version takes an old one's
// place. In an object so a test can lower it.
export const limits = { kept: ARTIFACTS.shareBytes + ARTIFACTS.artifactBytes + 1_000_000 };
const MAX_LIST = 400_000;
const MAX_KEEP = 4000;
const DROPPED_FOR_MS = 60_000;
const FILE = /^[A-Za-z0-9_-]{22}$/;

export const ARTIFACT_PATH = /^\/rooms\/([^/]+)\/artifacts(?:\/pieces\/([^/]+)\/([^/]+))?$/;

// The bytes last: SQLite reads a row in order, and the sizes are added up on
// every write.
export function createArtifactTables(sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS artifact_list (id INTEGER PRIMARY KEY CHECK (id = 1), data TEXT NOT NULL)`);
  sql.exec(`CREATE TABLE IF NOT EXISTS artifact_pieces (file TEXT NOT NULL, n INTEGER NOT NULL, size INTEGER NOT NULL, dropped_at INTEGER, data BLOB NOT NULL, PRIMARY KEY (file, n))`);
}

// Files the newest list doesn't name, without the minute more: for a share that
// ended, where no next write would take them away.
export const dropReplaced = (sql) => sql.exec(`DELETE FROM artifact_pieces WHERE dropped_at IS NOT NULL`);

export function dropArtifacts(sql) {
  sql.exec(`DELETE FROM artifact_list`);
  sql.exec(`DELETE FROM artifact_pieces`);
}

const text = (words, status) => new Response(words, { status });

// Why this can't write here, or null: only the creator of a shared session's
// room does.
async function writeRefusal(room, member) {
  let secretHash;
  try {
    secretHash = await sha256(validateMemberSecret(member));
  } catch (err) {
    return text(err.message, 400);
  }
  if (!room.isCreator(secretHash)) return text("only the coffeehouse's creator can put artifacts in it", 403);
  if (room.meta("kind") !== "share") return text("only a shared session's coffeehouse keeps artifacts", 403);
  return null;
}

const clearDropped = (sql, now) => sql.exec(`DELETE FROM artifact_pieces WHERE dropped_at <= ?`, now - DROPPED_FOR_MS);

async function putPiece(room, request, file, n) {
  const refused = await writeRefusal(room, credentialsFrom(request).member);
  if (refused) return refused;
  if (Number(request.headers.get("Content-Length")) > MAX_PIECE) return text("the piece is too big", 413);
  const data = new Uint8Array(await request.arrayBuffer());
  if (!data.length) return text("expected the piece's bytes", 400);
  if (data.length > MAX_PIECE) return text("the piece is too big", 413);
  const late = room.tooLate();
  if (late) return late;
  clearDropped(room.sql, Date.now());
  const kept = room.sql.exec(`SELECT COALESCE(SUM(size), 0) AS size FROM artifact_pieces WHERE NOT (file = ? AND n = ?)`, file, n).toArray()[0].size;
  if (kept + data.length > limits.kept) return text("the share is full", 413);
  room.sql.exec(`INSERT OR REPLACE INTO artifact_pieces (file, n, data, size, dropped_at) VALUES (?, ?, ?, ?, NULL)`, file, n, data, data.length);
  return new Response(null, { status: 204 });
}

async function putList(room, request) {
  let body;
  try {
    body = await request.json();
  } catch {
    return text("expected a JSON body", 400);
  }
  const refused = await writeRefusal(room, body?.member);
  if (refused) return refused;
  const late = room.tooLate();
  if (late) return late;
  if (typeof body.data !== "string" || !body.data) return text("expected data", 400);
  if (!Array.isArray(body.keep) || body.keep.length > MAX_KEEP || !body.keep.every((f) => typeof f === "string" && FILE.test(f))) return text("expected the files to keep", 400);
  if (body.data.length > MAX_LIST) return text("the list is too big", 413);
  const now = Date.now();
  room.sql.exec(`INSERT OR REPLACE INTO artifact_list (id, data) VALUES (1, ?)`, body.data);
  const keep = new Set(body.keep);
  for (const { file, dropped } of room.sql.exec(`SELECT file, MAX(dropped_at) AS dropped FROM artifact_pieces GROUP BY file`).toArray()) {
    if (keep.has(file) && dropped !== null) room.sql.exec(`UPDATE artifact_pieces SET dropped_at = NULL WHERE file = ?`, file);
    if (!keep.has(file) && dropped === null) room.sql.exec(`UPDATE artifact_pieces SET dropped_at = ? WHERE file = ?`, now, file);
  }
  clearDropped(room.sql, now);
  return new Response(null, { status: 204 });
}

function getList(room) {
  const row = room.sql.exec(`SELECT data FROM artifact_list WHERE id = 1`).toArray()[0];
  return row ? Response.json({ data: row.data }) : text("no artifacts", 404);
}

function getPiece(room, file, n) {
  const row = room.sql.exec(`SELECT data FROM artifact_pieces WHERE file = ? AND n = ?`, file, n).toArray()[0];
  return row ? new Response(row.data, { headers: { "Content-Type": "application/octet-stream" } }) : text("no such piece", 404);
}

// A request to ARTIFACT_PATH, in a room that is open, or a read in one that is
// kept after its end.
export async function artifacts(room, request) {
  const [, , file, place] = new URL(request.url).pathname.match(ARTIFACT_PATH);
  const write = request.method === "POST";
  if (!room.meta("token_hash")) return text("no such room", 404);
  if (file === undefined) return write ? putList(room, request) : getList(room);
  const n = /^\d{1,2}$/.test(place) ? Number(place) : -1;
  if (!FILE.test(file) || n < 0 || n >= MAX_PIECES) return text("no such piece can be", 400);
  return write ? putPiece(room, request, file, n) : getPiece(room, file, n);
}
