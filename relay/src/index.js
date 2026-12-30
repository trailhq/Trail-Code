// Coffeehouse relay: one Durable Object per room.
//
//   POST /rooms                                 -> { room, token } (a share's: passes, see passes.js; ownerKey, see share-owner.js; keepDays, see end())
//   GET  /rooms/:room/ws                        -> WebSocket (see protocol.js), credentials in headers (credentials.js)
//   GET  /config                                -> { github, credentials, rooms } (sign-in settings, see credentials.js; room policy, see rooms-policy.js)
//   POST /rooms/:room/sign-in                   -> { login } (see github.js)
//   POST /rooms/:room/leave                     -> { freed } (gives the leaver's name back, see members.js)
//   GET  /rooms/:room/badge/:key[.json]         -> "coffeehouse | N active · M members" (see badge.js)
//   GET  /metrics                               -> usage counts, when enabled (see metrics.js)
//   POST /metrics/pr                            -> 204 (a session's time to its first PR, see metrics.js)
//   POST /rooms/:room/codes                     -> { ok } (a member stores an invite code's sealed copy)
//   GET  /codes/:lookup                         -> { sealed } (see directory.js)
//   POST /rooms/:room/redeem                    -> { ok } (a private room's one-time invite admits a member)
//   POST /repos/:repoKey/rooms                  -> { ok } (a member lists the room under its repo)
//   DELETE /repos/:repoKey/rooms/:room          -> { ok } (the creator takes it off)
//   GET  /repos/:repoKey/rooms                  -> { rooms } (a repo's rooms, by its first commit)
//   POST /rooms/:room/snapshot                  -> 204 (the creator puts a shared session's sealed snapshot)
//   GET  /rooms/:room/snapshot                  -> { data } (anyone, or with a pass, see passes.js; CORS *)
//   POST /rooms/:room/artifacts                 -> 204 (the creator puts the sealed list of what the session published)
//   GET  /rooms/:room/artifacts                 -> { data } (as the snapshot)
//   POST /rooms/:room/artifacts/pieces/:file/:n -> 204 (the creator puts a sealed piece of a file)
//   GET  /rooms/:room/artifacts/pieces/:file/:n -> the piece (as the snapshot)
//   GET  /rooms/:room/messages                  -> { messages } (of a share kept after its end, with a pass; CORS *)
//   POST /rooms/:room/close                     -> 204 (its creator, or a pass of its owner's, closes a shared session's; 410 from then on)
//
// The room token is checked on every connection; only its SHA-256 is stored.

import { DurableObject } from "cloudflare:workers";
import { Directory, MAX_REPO_ROOMS, validateLookup, validateRepoKey, validateSealed } from "./directory.js";
import { MAX_KEEP_DAYS, MAX_SHARE_HOURS, effectiveVisibility, policyOf, roomsConfig } from "./rooms-policy.js";
import { BADGE_HEADERS, badgeJson, badgeKey, badgeSvg, isBadgeKey } from "./badge.js";
import { ARTIFACT_PATH, artifacts, createArtifactTables, dropArtifacts, dropReplaced } from "./artifacts.js";
import { allowed, clientKey, tooMany } from "./limits.js";
import { Metrics, installFrom, metricsResponse, prResponse } from "./metrics.js";
import { fullAccess, tellAccess } from "./access.js";
import { SignInError, admit, checkGitHubUser, claim, githubConfig, isOwner, publicConfig } from "./github.js";
import { leave } from "./members.js";
import { boardFrames, createBoardTable, createBoardsTable, dropBoard, endedCounts, freeRecords, nameBoard, putRecord, removeRecord, renameOnBoard } from "./board.js";
import { PASS_HEADER, closeRefusal, dropForPass, guard, isIn, passDue, passFrame, passRefusal, passesConfig, passesOn, readRefusal, trustsKey } from "./passes.js";
import { hasOwner, mayChange, nameRefusal, noteHost, ownerFrames, ownerHere, removedNames } from "./share-owner.js";
import { createKeyTables, dropDevice, dropFromRoom, dropName, hasKey, keysOf, publishKey, storeWrapped, wrappedFor } from "./room-keys.js";
import { SILENT_CLOSE, SWEEP_MS, isActive, isSilent, presenceOf, turnTime } from "./presence.js";
import { installTag, roomCounts } from "./room-counts.js";
import {
  BOARD_FRAMES,
  FEATURES,
  MAX_INNER_ROOMS,
  MAX_MESSAGES_PER_ROOM,
  MAX_ROOMS_PER_SEAT_PER_DAY,
  ProtocolError,
  parseClientFrame,
  randomRoomId,
  randomToken,
  safeEqual,
  nameSkeleton,
  sha256,
  validateMemberSecret,
  validateName,
  validateRoomId,
} from "./protocol.js";
import { credentialsFrom, relayConfig } from "./credentials.js";

// A code's sealed copy, for whoever has the code: the plugin, or the site's
// /join page, which opens the invite in the browser to show who it is from.
// The copy is useless without the code, and the lookup is derived from the
// code by scrypt, so any web page may ask (CORS *, as the badge does). A
// simple GET with no credentials, so browsers send no preflight.
async function lookupCode(lookup, request, env) {
  if (!(await allowed(env.LIMIT_CONNECTS, clientKey(request)))) return tooMany("code lookups");
  try {
    validateLookup(lookup);
  } catch {
    return new Response("no such code", { status: 404 });
  }
  const found = await env.DIRECTORY.getByName(`code:${lookup}`).get();
  if (found?.retired) return new Response(found.retired, { status: 410 });
  return found ? Response.json(found) : new Response("no such code", { status: 404 });
}

const CODE_CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Expose-Headers": "Retry-After" };

function withCors(response) {
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(CODE_CORS)) headers.set(k, v);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (request.method === "POST" && url.pathname === "/rooms") {
      if (!(await allowed(env.LIMIT_ROOMS, clientKey(request)))) return tooMany("new rooms");
      const room = randomRoomId();
      const token = randomToken();
      const stub = env.ROOMS.getByName(room);
      // The creator's member-secret hash, if the client sent it: their first
      // GitHub sign-in from that device makes them the room's owner.
      let creator = null;
      let visibility = null;
      // "share": a shared session's coffeehouse, the only kind that keeps a
      // snapshot and can be closed. Older clients never send it.
      let kind = null;
      // How many hours a share stays open; one made without it, as older
      // clients make them, stays open until its creator closes it.
      let hours;
      // How many days it can still be read after that.
      let keepDays;
      // Whether nobody may open it without a pass (passes.js).
      let passes;
      // The key its owner's passes are signed with (share-owner.js).
      let ownerKey = null;
      try {
        const body = await request.json();
        if (typeof body?.creator === "string" && /^[A-Za-z0-9_-]{43}$/.test(body.creator)) creator = body.creator;
        if (body?.visibility === "public" || body?.visibility === "private") visibility = body.visibility;
        if (body?.kind === "share") kind = "share";
        if (kind === "share") hours = body.hours;
        keepDays = body?.keep_days;
        passes = body?.passes ?? false;
        ownerKey = body?.ownerKey ?? null;
      } catch {
        // No body: a client from before sign-in.
      }
      if (hours !== undefined && !(Number.isInteger(hours) && hours >= 1 && hours <= MAX_SHARE_HOURS)) {
        return new Response(`hours must be a whole number from 1 to ${MAX_SHARE_HOURS}`, { status: 400 });
      }
      // Asked for and not possible is refused: never a share that is open.
      if (passes) {
        if (passes !== true) return new Response("passes is true or left out", { status: 400 });
        if (kind !== "share" || !creator) return new Response("only a shared session with a creator can need passes", { status: 400 });
        if (!passesOn(env)) return new Response("this relay takes no passes", { status: 400 });
      }
      if (keepDays !== undefined) {
        if (!Number.isInteger(keepDays) || keepDays < 1 || keepDays > MAX_KEEP_DAYS) return new Response(`keep_days must be a whole number from 1 to ${MAX_KEEP_DAYS}`, { status: 400 });
        if (!passes || hours === undefined) return new Response("only a shared session that needs passes and has hours can be kept", { status: 400 });
      }
      if (ownerKey !== null) {
        if (kind !== "share" || !creator) return new Response("only a shared session with a creator can have an owner's key", { status: 400 });
        if (!trustsKey(env, ownerKey)) return new Response("this relay doesn't trust that key", { status: 400 });
      }
      const expiresAt = hours === undefined ? null : Date.now() + hours * 60 * 60 * 1000;
      const policy = policyOf(env);
      if (policy.privateOnly && visibility === "public") return new Response("this relay allows private rooms only", { status: 400 });
      await stub.init(await sha256(token), creator, policy.privateOnly ? "private" : visibility, kind, expiresAt, passes === true, ownerKey, keepDays);
      ctx.waitUntil(record(new Metrics(env.METRICS).roomCreated(room)));
      return Response.json({ room, token, ...(expiresAt && { expiresAt }), ...(passes && { passes: true }), ...(ownerKey !== null && { ownerKey }), ...(keepDays && { keepDays }) });
    }

    if (request.method === "GET" && url.pathname === "/metrics") {
      return metricsResponse(request, env);
    }

    if (request.method === "POST" && url.pathname === "/metrics/pr") {
      if (!env.METRICS) return new Response("not found", { status: 404 });
      if (!(await allowed(env.LIMIT_PRS, clientKey(request)))) return tooMany("reports");
      return prResponse(request, env);
    }

    if (request.method === "GET" && url.pathname === "/config") {
      return Response.json({ ...relayConfig(publicConfig(githubConfig(env))), rooms: { ...roomsConfig(policyOf(env)), ...passesConfig(env) } });
    }

    const codes = url.pathname.match(/^\/rooms\/([^/]+)\/(?:codes|redeem)$/);
    if (codes && request.method === "POST") {
      if (!(await allowed(env.LIMIT_CONNECTS, clientKey(request)))) return tooMany("invite requests");
      try {
        validateRoomId(codes[1]);
      } catch (err) {
        return new Response(err.message, { status: 400 });
      }
      return env.ROOMS.getByName(codes[1]).fetch(request);
    }

    // A shared session's sealed snapshot, kept by the coffeehouse it was
    // shared in: its creator puts it, any page may read it (ciphertext; the
    // key is only in the link's #).
    // What it published (artifacts.js) is put and read the same way, and what
    // was said in one kept after its end is read so.
    const messages = url.pathname.match(MESSAGES_PATH);
    const snapshot = url.pathname.match(/^\/rooms\/([^/]+)\/snapshot$/) ?? url.pathname.match(ARTIFACT_PATH) ?? messages;
    // A page asks first whether it may send a pass's header (any page may:
    // it is the pass that counts).
    if (snapshot && request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET", "Access-Control-Allow-Headers": PASS_HEADER, "Access-Control-Max-Age": "86400" },
      });
    }
    if (snapshot && (request.method === "GET" || (request.method === "POST" && !messages))) {
      if (request.method === "POST" && !(await allowed(env.LIMIT_CONNECTS, clientKey(request)))) return tooMany("uploads");
      try {
        validateRoomId(snapshot[1]);
      } catch (err) {
        return withCors(new Response(err.message, { status: 400 }));
      }
      const res = await env.ROOMS.getByName(snapshot[1]).fetch(request);
      return request.method === "GET" ? withCors(res) : res;
    }

    // The creator, or its owner with a pass, closes a whole coffeehouse (a
    // shared session's).
    const closing = url.pathname.match(/^\/rooms\/([^/]+)\/close$/);
    if (closing && request.method === "POST") {
      if (!(await allowed(env.LIMIT_CONNECTS, clientKey(request)))) return tooMany("requests");
      try {
        validateRoomId(closing[1]);
      } catch (err) {
        return new Response(err.message, { status: 400 });
      }
      return env.ROOMS.getByName(closing[1]).fetch(request);
    }

    const code = url.pathname.match(/^\/codes\/([^/]+)$/);
    if (code && request.method === "GET") return withCors(await lookupCode(code[1], request, env));

    const repo = url.pathname.match(/^\/repos\/([^/]+)\/rooms(?:\/([^/]+))?$/);
    if (repo) {
      if (!policyOf(env).repoDirectory) return new Response("this relay has no repo directory", { status: 404 });
      try {
        validateRepoKey(repo[1]);
      } catch (err) {
        return new Response(err.message, { status: 400 });
      }
      if (request.method === "GET" && !repo[2]) {
        if (!(await allowed(env.LIMIT_CONNECTS, clientKey(request)))) return tooMany("repo lookups");
        return Response.json({ rooms: await repoRooms(env, repo[1]) });
      }
      if (!(await allowed(env.LIMIT_CONNECTS, clientKey(request)))) return tooMany("repo listings");
      let roomId;
      try {
        roomId = validateRoomId(request.method === "DELETE" ? repo[2] : (await request.clone().json())?.room);
      } catch {
        return new Response("bad room id", { status: 400 });
      }
      if ((request.method === "POST" && !repo[2]) || request.method === "DELETE") return env.ROOMS.getByName(roomId).fetch(request);
    }

    const signIn = url.pathname.match(/^\/rooms\/([^/]+)\/(sign-in|leave)$/);
    if (signIn && request.method === "POST") {
      if (signIn[2] === "leave" && !(await allowed(env.LIMIT_CONNECTS, clientKey(request)))) return tooMany("leave requests");
      try {
        validateRoomId(signIn[1]);
      } catch (err) {
        return new Response(err.message, { status: 400 });
      }
      return env.ROOMS.getByName(signIn[1]).fetch(request);
    }

    const badge = url.pathname.match(/^\/rooms\/([^/]+)\/badge\/([^/.]+)(\.json|\.svg)?$/);
    if (badge && request.method === "GET") {
      try {
        validateRoomId(badge[1]);
      } catch {
        return new Response("no such badge", { status: 404 });
      }
      if (!isBadgeKey(badge[2])) return new Response("no such badge", { status: 404 });
      return env.ROOMS.getByName(badge[1]).fetch(request);
    }

    const match = url.pathname.match(/^\/rooms\/([^/]+)\/ws$/);
    if (match && request.method === "GET") {
      if (!(await allowed(env.LIMIT_CONNECTS, clientKey(request)))) return tooMany("connections");
      if (request.headers.get("Upgrade") !== "websocket") {
        return new Response("expected a WebSocket upgrade", { status: 426 });
      }
      let room;
      try {
        room = validateRoomId(match[1]);
      } catch (err) {
        return new Response(err.message, { status: 400 });
      }
      return env.ROOMS.getByName(room).fetch(request);
    }

    return new Response("Coffeehouse relay. POST /rooms, then GET /rooms/:room/ws", { status: 404 });
  },
};

export { Directory };

// How many invite codes a public room keeps before it must be rotated.
// Not exported: the Workers runtime takes every export of this module for a
// handler, and refuses to start on anything else.
const MAX_CODES_PER_ROOM = 100;
// How many codes one member may make for a room. A client keeps the one it
// made, so more than one means it lost it; each member counts once against
// MAX_CODES_PER_ROOM.
const MAX_CODES_PER_MEMBER = 20;
// A shared session's sealed snapshot, as base64url text.
// The snapshot is kept in one row, and a Durable Object row holds at most
// 2 MB.
const MAX_SNAPSHOT = 1_900_000;
// What a closed coffeehouse says, to a connection it drops and to anyone
// who comes later.
const CLOSED = "this coffeehouse was closed";
// The same, when a shared session's time was up.
const EXPIRED = "this shared session expired";
// What a code says once its room's invite was changed, or it went private.
const ROTATED = "this room's invite was changed: pull the repo's latest .coffeehouse.json, or ask a member for the new invite";
const MADE_PRIVATE = "this room is now private: ask a member for a new invite";
const DAY_MS = 24 * 60 * 60 * 1000;
const MESSAGES_PATH = /^\/rooms\/([^/]+)\/messages$/;
// How much of a room's messages is held at a time, as sent, to be read from an
// ended share or by a connection catching up: all of them can be more than a
// Durable Object's memory holds.
const MESSAGE_BYTES_AT_ONCE = 1_000_000;
// How often a connection catching up is looked at, to send it more: at first,
// and at most, once it is slow to take it in.
const DRAIN_MS = 20;
const MAX_DRAIN_MS = 1000;
// One that has taken in nothing for this long is dropped, and so is one with
// this much waiting for it. A sync never comes near that much by itself.
const STALLED_MS = 60_000;
const MAX_WAITING_BYTES = 4_000_000;
// How long a connection's first sync is waited for, in the main room or one
// inside, when something is said there first.
const SYNC_WAIT_MS = 15_000;
// When a code the directory couldn't be told of is tried again: after a
// minute, then twice as long each time up to a day, for about ten days.
const RETIRE_AGAIN_MS = 60_000;
const MAX_RETIRE_TRIES = 20;
// Who was in a kept share, and what else of theirs goes when it is deleted.
const PEOPLE_TABLES = ["members", "devices", "admitted", "tickets", "reads", "rooms", "room_members", "room_reads", "member_installs", "member_keys", "room_keys"];
// A private room's invites that are neither used nor expired.
const MAX_OPEN_TICKETS = 100;
// How long an offer to hand a coffeehouse over stands. Long enough for
// someone away for a few days to see it, short enough that a forgotten offer
// doesn't hand the house over months later.
const HAND_OVER_MS = 7 * 24 * 60 * 60 * 1000;

// A repo's rooms, each with how many people are in it (a public room's). A
// room nobody is in any more, its last member gone, isn't offered: it's
// taken off the list here, so a newcomer starts a room of their own.
async function repoRooms(env, repoKey) {
  const entry = env.DIRECTORY.getByName(`repo:${repoKey}`);
  const listed = await entry.listRooms();
  const counted = await Promise.all(listed.map(async (r) => ({ r, seen: await env.ROOMS.getByName(r.room).listing() })));
  const rooms = [];
  for (const { r, seen } of counted) {
    if (seen.empty) {
      await entry.dropRoom(r.room);
      continue;
    }
    rooms.push(seen.members == null ? r : { ...r, members: seen.members });
  }
  return rooms;
}

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS members (name TEXT PRIMARY KEY, secret_hash TEXT NOT NULL)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS messages (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      sender TEXT NOT NULL,
      ts INTEGER NOT NULL,
      cid TEXT NOT NULL UNIQUE,
      payload TEXT NOT NULL
    )`);
    // Codes that no longer let anyone in, with what they are to say, until the
    // directory has been told (retireCodes).
    this.sql.exec(`CREATE TABLE IF NOT EXISTS retiring (lookup TEXT PRIMARY KEY, reason TEXT NOT NULL)`);
    // Connections catching up: how far each is, by room (catchUp).
    this.syncing = new WeakMap();
    // Those that have not asked to yet, though something was said: a timer for
    // each, by room, in case it never does (waitForSync).
    this.unasked = new WeakMap();
    this.metrics = new Metrics(env.METRICS);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    ctx.blockConcurrencyWhile(async () => this.migrate());
  }

  // Schema versions, recorded in meta so each step runs once per room.
  //   2: members are keyed by name skeleton instead of the name as typed.
  //      Rows are rewritten in insertion order; when two old names share a
  //      skeleton, the first owner keeps it.
  //   3: reads, how far each member has read (read receipts).
  //   4: GitHub sign-in (devices, removed, sender_login).
  //   5: codes, the invite codes this room's members made (directory.js).
  //   6: admitted and tickets, for private rooms.
  //   7: repos, the repo keys this room is listed under (directory.js).
  //   8: former_tokens, the room tokens rotated away (members keep using them).
  //   9: rooms inside this coffeehouse (rooms, room_messages, room_members,
  //      room_reads). The tables above stay as they are: they are the main
  //      room. visibility and epoch are kept for private rooms.
  //  10: private rooms' keys (member_keys, room_keys, see room-keys.js),
  //      and on each member row the name as they typed it (display, for
  //      someone added to a room by another) and their sealed look.
  migrate() {
    const row = this.sql.exec(`SELECT value FROM meta WHERE key = 'schema'`).toArray();
    const version = row.length ? Number(row[0].value) : 1;
    if (version < 2) {
      const members = this.sql.exec(`SELECT name, secret_hash FROM members ORDER BY rowid`).toArray();
      this.sql.exec(`DELETE FROM members`);
      for (const m of members) {
        this.sql.exec(`INSERT OR IGNORE INTO members (name, secret_hash) VALUES (?, ?)`, nameSkeleton(m.name), m.secret_hash);
      }
      this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('schema', '2')`);
    }
    if (version < 3) {
      this.sql.exec(`CREATE TABLE IF NOT EXISTS reads (name TEXT PRIMARY KEY, seq INTEGER NOT NULL)`);
      this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('schema', '3')`);
    }
    if (version < 4) {
      // GitHub sign-in: the account a name belongs to, the devices (member
      // secrets) that account signed in from and when, and accounts the
      // owner removed.
      this.sql.exec(`ALTER TABLE members ADD COLUMN github_id INTEGER`);
      this.sql.exec(`ALTER TABLE members ADD COLUMN login TEXT`);
      this.sql.exec(`CREATE TABLE IF NOT EXISTS devices (
        secret_hash TEXT PRIMARY KEY,
        github_id INTEGER NOT NULL,
        checked_at INTEGER NOT NULL
      )`);
      this.sql.exec(`CREATE TABLE IF NOT EXISTS removed (
        github_id INTEGER PRIMARY KEY,
        login TEXT NOT NULL,
        by_login TEXT NOT NULL,
        ts INTEGER NOT NULL
      )`);
      // Who GitHub said sent each message, when the sender was signed in.
      this.sql.exec(`ALTER TABLE messages ADD COLUMN sender_login TEXT`);
      this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('schema', '4')`);
    }
    if (version < 5) {
      this.sql.exec(`CREATE TABLE IF NOT EXISTS codes (lookup TEXT PRIMARY KEY, created_at INTEGER NOT NULL)`);
      this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('schema', '5')`);
    }
    if (version < 6) {
      // A private room lets in only the member secrets in admitted: its
      // members when it went private, and whoever redeemed a ticket since.
      this.sql.exec(`CREATE TABLE IF NOT EXISTS admitted (secret_hash TEXT PRIMARY KEY, via TEXT NOT NULL, at INTEGER NOT NULL)`);
      this.sql.exec(`CREATE TABLE IF NOT EXISTS tickets (
        hash TEXT PRIMARY KEY,
        lookup TEXT NOT NULL,
        created_by TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        redeemed_by TEXT,
        redeemed_name TEXT,
        redeemed_at INTEGER
      )`);
      this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('schema', '6')`);
    }
    if (version < 7) {
      this.sql.exec(`CREATE TABLE IF NOT EXISTS repos (repo_key TEXT PRIMARY KEY)`);
      this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('schema', '7')`);
    }
    if (version < 8) {
      this.sql.exec(`CREATE TABLE IF NOT EXISTS former_tokens (hash TEXT PRIMARY KEY, until INTEGER NOT NULL)`);
      this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('schema', '8')`);
    }
    if (version < 9) {
      this.sql.exec(`CREATE TABLE IF NOT EXISTS rooms (
        rid TEXT PRIMARY KEY,
        meta TEXT NOT NULL,
        visibility TEXT NOT NULL,
        created_by TEXT NOT NULL,
        created_by_name TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        archived_at INTEGER,
        epoch INTEGER NOT NULL DEFAULT 0
      )`);
      this.sql.exec(`CREATE TABLE IF NOT EXISTS room_messages (
        rid TEXT NOT NULL,
        seq INTEGER NOT NULL,
        sender TEXT NOT NULL,
        sender_login TEXT,
        ts INTEGER NOT NULL,
        cid TEXT NOT NULL UNIQUE,
        payload TEXT NOT NULL,
        epoch INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (rid, seq)
      )`);
      this.sql.exec(`CREATE TABLE IF NOT EXISTS room_members (
        rid TEXT NOT NULL,
        name TEXT NOT NULL,
        display TEXT NOT NULL,
        added_by TEXT NOT NULL,
        at INTEGER NOT NULL,
        PRIMARY KEY (rid, name)
      )`);
      this.sql.exec(`CREATE TABLE IF NOT EXISTS room_reads (rid TEXT NOT NULL, name TEXT NOT NULL, seq INTEGER NOT NULL, PRIMARY KEY (rid, name))`);
      this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('schema', '9')`);
    }
    if (version < 10) {
      createKeyTables(this.sql);
      this.sql.exec(`ALTER TABLE members ADD COLUMN display TEXT`);
      this.sql.exec(`ALTER TABLE members ADD COLUMN look TEXT`);
      this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('schema', '10')`);
    }
    if (version < 11) {
      // Which install each name has connected from, as this coffeehouse's own
      // scramble of it (room-counts.js), never the id: so an event in a room can
      // count users, an agent on its person's machine being the same one.
      this.sql.exec(`CREATE TABLE IF NOT EXISTS member_installs (name TEXT NOT NULL, tag TEXT NOT NULL, seen_at INTEGER NOT NULL, PRIMARY KEY (name, tag))`);
      this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('schema', '11')`);
    }
    //  12: snapshot, a shared session's sealed transcript (one per coffeehouse).
    if (version < 12) {
      this.sql.exec(`CREATE TABLE IF NOT EXISTS snapshot (id INTEGER PRIMARY KEY CHECK (id = 1), data TEXT NOT NULL, at INTEGER NOT NULL)`);
      this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('schema', '12')`);
    }
    //  13: artifacts, what a shared session published (artifacts.js).
    if (version < 13) {
      createArtifactTables(this.sql);
      this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('schema', '13')`);
    }
    //  14: board_records, the Board (board.js).
    if (version < 14) {
      createBoardTable(this.sql);
      this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('schema', '14')`);
    }
    //  15: boards, and which one each record is on (board.js).
    if (version < 15) {
      createBoardsTable(this.sql);
      this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('schema', '15')`);
    }
    // Who made each standing code (their member-secret hash), so a member's
    // newer code takes the place of their older one in the count. Added in
    // place rather than as a schema version: it needs no backfill (older
    // codes have no maker and keep counting), and a column that's there is fine.
    // Only a column already there is skipped: any other failure is real.
    const hasMember = this.sql.exec(`PRAGMA table_info(codes)`).toArray().some((c) => c.name === "member");
    if (!hasMember) this.sql.exec(`ALTER TABLE codes ADD COLUMN member TEXT`);
    // Whether a message came from the owner's browser (share-owner.js), added
    // the same way.
    const hasByOwner = this.sql.exec(`PRAGMA table_info(messages)`).toArray().some((c) => c.name === "by_owner");
    if (!hasByOwner) this.sql.exec(`ALTER TABLE messages ADD COLUMN by_owner INTEGER`);
    // What the sender's pass let them do, and under which settings (access.js).
    const hasCan = this.sql.exec(`PRAGMA table_info(messages)`).toArray().some((c) => c.name === "can");
    if (!hasCan) {
      this.sql.exec(`ALTER TABLE messages ADD COLUMN can TEXT`);
      this.sql.exec(`ALTER TABLE messages ADD COLUMN rev INTEGER`);
    }
  }

  // ---- Rooms inside this coffeehouse ----

  innerRoom(rid) {
    return this.sql.exec(`SELECT rid, visibility, epoch FROM rooms WHERE rid = ? AND archived_at IS NULL`, rid).toArray()[0] ?? null;
  }

  follows(rid, skeleton) {
    return this.sql.exec(`SELECT 1 FROM room_members WHERE rid = ? AND name = ?`, rid, skeleton).toArray().length > 0;
  }

  // A member's name as they type it: as they last connected with it, or,
  // from before the relay kept that, as someone online now uses it, or as
  // whoever asked typed it.
  displayOf(skeleton, typed) {
    const kept = this.memberRow(skeleton)?.display;
    if (kept) return kept;
    for (const ws of this.live()) {
      const n = ws.deserializeAttachment().name;
      if (nameSkeleton(n) === skeleton) return n;
    }
    return typed;
  }

  // The rooms as one member sees them. A private room is left out for
  // anyone who isn't in it, and carries its key wrapped for this device
  // (secretHash) when a member wrapped it for this device.
  roomsFrame(skeleton, secretHash = null) {
    const rooms = [];
    for (const r of this.sql.exec(`SELECT rid, meta, visibility, created_by_name, epoch FROM rooms WHERE archived_at IS NULL ORDER BY created_at, rid`).toArray()) {
      const members = this.sql.exec(`SELECT name, display FROM room_members WHERE rid = ? ORDER BY at, name`, r.rid).toArray();
      const joined = members.some((m) => m.name === skeleton);
      if (r.visibility === "private" && !joined) continue;
      const key = r.visibility === "private" ? wrappedFor(this.sql, r.rid, r.epoch, secretHash) : null;
      const last = this.sql.exec(`SELECT COALESCE(MAX(seq), 0) AS seq, COALESCE(MAX(ts), 0) AS ts FROM room_messages WHERE rid = ?`, r.rid).toArray()[0];
      rooms.push({
        id: r.rid,
        meta: r.meta,
        visibility: r.visibility,
        joined,
        members: members.map((m) => m.display),
        lastSeq: last.seq,
        lastTs: last.ts,
        epoch: r.epoch,
        createdBy: r.created_by_name,
        ...(key && { key }),
      });
    }
    // Archived rooms: gone from every list, their sealed names sent apart so
    // clients keep the names taken. Older clients ignore the field.
    const archived = this.sql
      .exec(`SELECT rid, meta, visibility FROM rooms WHERE archived_at IS NOT NULL ORDER BY created_at, rid`)
      .toArray()
      .filter((r) => r.visibility !== "private" || this.follows(r.rid, skeleton))
      .map((r) => ({ id: r.rid, meta: r.meta }));
    return { type: "rooms", rooms, ...(archived.length && { archived }), features: FEATURES };
  }

  // Tells every connection that asked for rooms how they now stand.
  broadcastRooms() {
    for (const ws of this.live()) {
      const a = ws.deserializeAttachment();
      if (a.rooms === true) this.sendTo(ws, JSON.stringify(this.roomsFrame(nameSkeleton(a.name), a.secretHash)));
    }
  }

  // ---- Catching a connection up ----

  // Sends it every message past one, then the read marks, as fast as it takes
  // them in. Clients keep only the newest number they have, so it must hear
  // each message in order: until it has caught up, what is said is left for
  // this to send (leftToSync). Asked again meanwhile, it goes back if it has to.
  startSync(ws, rid, since) {
    const key = rid ?? "";
    this.noteSynced(ws, key);
    const places = this.syncing.get(ws) ?? new Map();
    this.syncing.set(ws, places);
    const running = places.has(key);
    places.set(key, running ? Math.min(places.get(key), since) : since);
    if (!running) void this.catchUp(ws, rid, places, key);
  }

  async catchUp(ws, rid, places, key) {
    try {
      for (;;) {
        if (ws.bufferedAmount >= MESSAGE_BYTES_AT_ONCE && !(await this.drained(ws, rid))) return;
        const row = this.messageAfter(places.get(key), rid);
        if (!row) break;
        ws.send(JSON.stringify(toWire(row)));
        places.set(key, row.seq);
      }
      const reads = rid === null ? this.sql.exec(`SELECT name, seq FROM reads`) : this.sql.exec(`SELECT name, seq FROM room_reads WHERE rid = ?`, rid);
      for (const r of reads.toArray()) ws.send(JSON.stringify({ type: "read", ...(rid !== null && { room: rid }), name: r.name, seq: r.seq }));
    } catch (err) {
      // What is said next would leave a gap: it asks again, from what it has,
      // on its next connection.
      console.error(`a sync stopped: ${err?.message ?? err}`);
      this.letGo(ws, "catching up failed; reconnect");
    } finally {
      places.delete(key);
    }
  }

  // Waits until a connection that is catching up has taken in most of what it
  // was sent. Whether it is to be sent more.
  async drained(ws, rid) {
    let waiting = ws.bufferedAmount;
    let since = Date.now();
    let pause = DRAIN_MS;
    while (waiting > MESSAGE_BYTES_AT_ONCE / 2) {
      await new Promise((done) => setTimeout(done, pause));
      if (!this.maySync(ws, rid)) return false;
      const now = ws.bufferedAmount;
      if (now < waiting) {
        since = Date.now();
        pause = DRAIN_MS;
      } else if (Date.now() - since >= STALLED_MS) {
        this.letGo(ws, "nothing was taken in for a minute; reconnect");
        return false;
      } else pause = Math.min(pause * 2, MAX_DRAIN_MS);
      waiting = now;
    }
    return true;
  }

  // Whether a connection that was catching up is still here, and still in the
  // room.
  maySync(ws, rid) {
    if (this.stopped() || (ws.readyState ?? 1) !== 1 || !this.live().includes(ws)) return false;
    return rid === null || (this.innerRoom(rid) !== null && this.follows(rid, nameSkeleton(ws.deserializeAttachment().name)));
  }

  // Whether a connection is still to be sent this message by its sync, running
  // or not asked for yet, or, with no seq, a read mark, which a sync ends with.
  leftToSync(ws, rid, seq = Infinity) {
    const key = rid ?? "";
    if (this.owesSync(ws, key)) {
      this.waitForSync(ws, rid);
      return true;
    }
    const at = this.syncing.get(ws)?.get(key);
    return at !== undefined && seq > at;
  }

  // Whether a connection has yet to ask for what it missed: in the main room
  // ("") since it opened, in one inside since it was last let in. The list is
  // on the socket, so it outlasts this object's memory; a socket from before
  // there was one has none, and counts as having asked.
  owesSync(ws, key) {
    const { synced } = ws.deserializeAttachment();
    return Array.isArray(synced) && !synced.includes(key);
  }

  noteSynced(ws, key) {
    const waits = this.unasked.get(ws);
    clearTimeout(waits?.get(key));
    waits?.delete(key);
    if (!this.owesSync(ws, key)) return;
    const a = ws.deserializeAttachment();
    // Rooms archived since are left out: a socket holds only so much.
    ws.serializeAttachment({ ...a, synced: [...a.synced.filter((k) => k === "" || this.innerRoom(k) !== null), key] });
  }

  // Every client asks on opening, and for each room inside once it is in it.
  // Should one not, it is sent everything from the start: where it had got to
  // isn't known here, and a client that has some of it skips that.
  waitForSync(ws, rid) {
    const key = rid ?? "";
    const waits = this.unasked.get(ws) ?? new Map();
    this.unasked.set(ws, waits);
    if (waits.has(key)) return;
    const timer = setTimeout(() => {
      waits.delete(key);
      if (this.maySync(ws, rid) && this.owesSync(ws, key)) this.startSync(ws, rid, 0);
    }, SYNC_WAIT_MS);
    timer.unref?.();
    waits.set(key, timer);
  }

  lastSeq(rid = null) {
    return (rid === null ? this.sql.exec(`SELECT COALESCE(MAX(seq), 0) AS n FROM messages`) : this.sql.exec(`SELECT COALESCE(MAX(seq), 0) AS n FROM room_messages WHERE rid = ?`, rid)).one().n;
  }

  // Out of a room inside: back in it, each of their connections has to catch
  // up first.
  forgetSynced(rid, skeleton) {
    for (const ws of this.live()) {
      const a = ws.deserializeAttachment();
      if (nameSkeleton(a.name) === skeleton && a.synced?.includes(rid)) ws.serializeAttachment({ ...a, synced: a.synced.filter((k) => k !== rid) });
    }
  }

  // ---- The boards (board.js) ----

  // To every connection that asked for it. `id`: the request that did it.
  sendBoard(frame, id) {
    const wire = JSON.stringify({ ...frame, ...(id && { id }), ended: endedCounts(this.sql) });
    this.sendAll(wire, (s) => s.deserializeAttachment().board === true);
  }

  async boardFrame(ws, frame) {
    const a = ws.deserializeAttachment();
    const refuse = (error, more = {}) => ws.send(JSON.stringify({ type: "error", error, ...(frame.id && { id: frame.id }), ...more }));
    if (this.meta("kind") === "share" || a.apart) return refuse("a shared session has no Board", { code: "no_board" });
    if (!(await allowed(this.env.LIMIT_SENDS, `${a.room ?? "room"}:${nameSkeleton(a.name)}`))) return refuse("changing the boards too fast; wait a minute and try again", { code: "too_fast" });
    if (this.shutOut(ws)) return;
    // Nothing waits from here on, so what is read is what is changed.
    if (frame.type === "board") {
      ws.serializeAttachment({ ...ws.deserializeAttachment(), board: true });
      for (const part of boardFrames(this.sql)) this.sendTo(ws, JSON.stringify(part));
      return;
    }
    const by = { name: a.name, creator: this.isCreator(a.secretHash) };
    const got = {
      board_put: () => putRecord(this.sql, frame, by, (name) => this.isMemberNamed(name)),
      board_remove: () => removeRecord(this.sql, frame, by),
      board_name: () => nameBoard(this.sql, frame, by),
      board_drop: () => dropBoard(this.sql, frame, by),
    }[frame.type]();
    if (got.refused) return refuse(got.refused.error, got.refused);
    const { record, gone, board, dropped } = got;
    this.sendBoard(record ? { type: "board_change", record } : gone ? { type: "board_gone", record: gone } : board ? { type: "board_named", board } : { type: "board_dropped", board: dropped }, frame.id);
  }

  isMemberNamed(name) {
    return this.memberRow(nameSkeleton(name)) !== null;
  }

  // After someone is out of the coffeehouse: theirs are open again.
  freeBoard() {
    for (const record of freeRecords(this.sql, (name) => this.isMemberNamed(name))) this.sendBoard({ type: "board_change", record });
  }

  // To the connections that asked for rooms and follow this one, but for those
  // whose sync has still to come to it.
  sendRoom(rid, wire, seq) {
    for (const ws of this.live()) {
      const a = ws.deserializeAttachment();
      if (a.rooms !== true || !this.follows(rid, nameSkeleton(a.name)) || this.leftToSync(ws, rid, seq)) continue;
      this.sendTo(ws, wire);
    }
  }

  // A room frame (create, join, leave), or a send, sync or read that names
  // a room. Returns once it has answered.
  async innerFrame(ws, frame) {
    const { name, login, room: house, counted, install, secretHash } = ws.deserializeAttachment();
    const skeleton = nameSkeleton(name);
    const refuse = (error) => ws.send(JSON.stringify({ type: "error", error }));
    const notice = (text) => ws.send(JSON.stringify({ type: "notice", text }));

    // The list again, for a member about to offer to start a room that may
    // already be there.
    if (frame.type === "rooms") return ws.send(JSON.stringify(this.roomsFrame(skeleton, secretHash)));

    if (frame.type === "room_create") {
      // A private room's key is one the rest of the coffeehouse never holds:
      // its starter's client made it and wrapped it for its own device, whose
      // public key it published on connecting (see room-keys.js).
      if (frame.visibility === "private" && !hasKey(this.sql, secretHash)) return refuse("this device has no key for private rooms yet; update Coffeehouse and reconnect");
      if (this.sql.exec(`SELECT 1 FROM rooms WHERE rid = ?`, frame.rid).toArray().length) return refuse("that room id is taken; make a new one");
      const live = this.sql.exec(`SELECT COUNT(*) AS n FROM rooms WHERE archived_at IS NULL`).one().n;
      if (live >= MAX_INNER_ROOMS) return refuse(`this coffeehouse has ${MAX_INNER_ROOMS} rooms; that is the most it holds`);
      const now = Date.now();
      const mine = this.sql.exec(`SELECT COUNT(*) AS n FROM rooms WHERE created_by = ? AND created_at > ?`, skeleton, now - 24 * 60 * 60 * 1000).one().n;
      if (mine >= MAX_ROOMS_PER_SEAT_PER_DAY) return refuse(`you started ${MAX_ROOMS_PER_SEAT_PER_DAY} rooms in the last day; that is the most one member can`);
      // Checked before the room is stored, so a refusal leaves nothing.
      if (frame.visibility === "private") {
        const own = this.sql.exec(`SELECT kid FROM member_keys WHERE secret_hash = ?`, secretHash).one().kid;
        if (!frame.keys.some((k) => k.kid === own)) return refuse("a private room's key must be wrapped for this device");
      }
      this.sql.exec(
        `INSERT INTO rooms (rid, meta, visibility, created_by, created_by_name, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
        frame.rid,
        frame.meta,
        frame.visibility,
        skeleton,
        name,
        now,
      );
      this.sql.exec(`INSERT INTO room_members (rid, name, display, added_by, at) VALUES (?, ?, ?, ?, ?)`, frame.rid, skeleton, name, skeleton, now);
      if (frame.visibility === "private") storeWrapped(this.sql, { rid: frame.rid, epoch: 0, skeleton, keys: frame.keys, by: skeleton, now });
      const where = { room: frame.rid, roomVisibility: frame.visibility, pluginVersion: frame.pluginVersion };
      this.installEvent({ install, counted, room: house }, "room_created", where);
      this.installEvent({ install, counted, room: house }, "room_joined", where, { rid: frame.rid, name: skeleton });
      this.broadcastRooms();
      return notice("Room started.");
    }

    const rid = frame.room;
    const inner = this.innerRoom(rid);
    if (!inner) return refuse("no such room in this coffeehouse");
    const following = this.follows(rid, skeleton);

    if (frame.type === "room_join") {
      if (inner.visibility === "private" && !following) return refuse("that room is private: someone in it has to add you");
      if (!following) {
        this.sql.exec(`INSERT INTO room_members (rid, name, display, added_by, at) VALUES (?, ?, ?, ?, ?)`, rid, skeleton, name, skeleton, Date.now());
        this.installEvent({ install, counted, room: house }, "room_joined", { room: rid, roomVisibility: inner.visibility, pluginVersion: frame.pluginVersion }, { rid, name: skeleton });
        this.broadcastRooms();
      }
      return notice("Joined the room.");
    }

    // Someone in a room adds another member of the coffeehouse to it. A
    // private room's key comes wrapped for each of their devices; adding
    // someone already in it hands the key to a device of theirs that lacks it.
    if (frame.type === "room_add") {
      if (!following) return refuse("only someone in that room can add people to it; join it first");
      const target = nameSkeleton(frame.name);
      const row = this.memberRow(target);
      if (!row) return refuse(`nobody called ${frame.name} is in this coffeehouse; send them an invite`);
      const display = this.displayOf(target, frame.name);
      const already = this.follows(rid, target);
      const now = Date.now();
      if (inner.visibility === "private") {
        if (!frame.keys) return refuse("adding someone to a private room needs its key, wrapped for them; update Coffeehouse");
        const stored = storeWrapped(this.sql, { rid, epoch: inner.epoch, skeleton: target, keys: frame.keys, by: skeleton, now });
        if (stored === 0) return refuse(`${display} can't hold a private room's key yet: they need to update Coffeehouse, then be added again`);
      }
      if (already) {
        if (inner.visibility === "private") this.broadcastRooms();
        return notice(inner.visibility === "private" ? `${display} is already in the room; their devices have its key now.` : `${display} is already in the room.`);
      }
      this.sql.exec(`INSERT INTO room_members (rid, name, display, added_by, at) VALUES (?, ?, ?, ?, ?)`, rid, target, display, skeleton, now);
      this.broadcastRooms();
      return notice(`Added ${display} to the room.`);
    }

    // Archive: the room's creator, or the coffeehouse's creator or owner.
    // Hidden from every list and closed to sends; its messages and its name
    // stay (archived_at is set, nothing is deleted).
    if (frame.type === "room_archive") {
      const { githubId } = ws.deserializeAttachment();
      const row = this.sql.exec(`SELECT created_by FROM rooms WHERE rid = ?`, rid).one();
      const allowed = row.created_by === skeleton || this.isCreator(secretHash) || (githubId != null && this.isOwner(githubId, login));
      if (!allowed) return refuse("only whoever started that room, or the coffeehouse's creator or owner, can archive it");
      this.sql.exec(`UPDATE rooms SET archived_at = ? WHERE rid = ?`, Date.now(), rid);
      this.broadcastRooms();
      return notice("Room archived.");
    }

    if (frame.type === "room_leave") {
      if (following) {
        this.sql.exec(`DELETE FROM room_members WHERE rid = ? AND name = ?`, rid, skeleton);
        // Back in only when someone adds them again, with the key then.
        if (inner.visibility === "private") dropFromRoom(this.sql, rid, skeleton);
        this.forgetSynced(rid, skeleton);
        this.broadcastRooms();
      }
      return notice("Left the room.");
    }

    if (!following) return refuse("join that room first");

    if (frame.type === "sync") {
      this.startSync(ws, rid, frame.since);
      return;
    }

    if (frame.type === "read") {
      const seq = Math.min(frame.seq, this.lastSeq(rid));
      const prev = this.sql.exec(`SELECT seq FROM room_reads WHERE rid = ? AND name = ?`, rid, name).toArray();
      if (prev.length && prev[0].seq >= seq) return;
      this.sql.exec(`INSERT OR REPLACE INTO room_reads (rid, name, seq) VALUES (?, ?, ?)`, rid, name, seq);
      this.sendRoom(rid, JSON.stringify({ type: "read", room: rid, name, seq }));
      return;
    }

    // frame.type === "send"
    const dup = this.sql.exec(`SELECT rid, seq, sender, sender_login, ts, cid, payload FROM room_messages WHERE cid = ?`, frame.id).toArray();
    if (dup.length > 0) {
      if (!this.leftToSync(ws, rid, dup[0].seq)) this.sendTo(ws, JSON.stringify(toWire(dup[0])));
      return;
    }
    // A refused send names the message, so the client answers that send
    // and not whatever owner action it has waiting (older clients ignore it).
    const refuseSend = (error) => ws.send(JSON.stringify({ type: "error", error, id: frame.id }));
    if (!(await allowed(this.env.LIMIT_SENDS, `${house ?? "room"}:${skeleton}`))) return refuseSend("sending too fast; wait a minute and send again");
    if (this.shutOut(ws)) return;
    const stats = this.sql.exec(`SELECT COUNT(*) AS n, COALESCE(MAX(seq), 0) AS last FROM room_messages WHERE rid = ?`, rid).one();
    if (stats.n >= MAX_MESSAGES_PER_ROOM) return refuseSend("room is full; start a new room");
    const row = this.sql
      .exec(
        `INSERT INTO room_messages (rid, seq, sender, sender_login, ts, cid, payload, epoch) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING rid, seq, sender, sender_login, ts, cid, payload`,
        rid,
        stats.last + 1,
        name,
        login ?? null,
        Date.now(),
        frame.id,
        frame.payload,
        inner.epoch,
      )
      .one();
    this.sendRoom(rid, JSON.stringify(toWire(row)), row.seq);
    // Counted against the coffeehouse and the seat, as a main-room message
    // is: the seat counts never say which room. The install's message_sent
    // does, by the room's hash (see metrics.js).
    if (house && counted !== false) void record(this.metrics.seatActive(house, skeleton, { messages: 1 }));
    if (frame.event === "message_sent") {
      this.installEvent({ install, counted, room: house }, "message_sent", { sentBy: frame.sentBy, agent: install?.agent, room: rid, roomVisibility: inner.visibility, pluginVersion: frame.pluginVersion }, { rid, name: skeleton, messages: stats.last });
    }
  }

  meta(key) {
    const row = this.sql.exec(`SELECT value FROM meta WHERE key = ?`, key).toArray();
    return row.length ? row[0].value : null;
  }

  visibility() {
    return effectiveVisibility(this.meta("visibility") ?? undefined, policyOf(this.env));
  }

  // A P0 event the relay sees for itself, for a connection's install: in
  // this coffeehouse, at the relay's time (a message's is the time the room
  // shows for it), in the connection's time zone. None for a client that
  // opted out, or one from before install ids.
  // An event in a room (inRoom: { rid, name, messages? }, rid null for main)
  // also says who was in it and how many messages it had before (messages,
  // when the caller knows it, else read): see room-counts.js. Read here, at
  // once and locally, then worked out with the write, which nothing waits for.
  // Every event says which code made it: the local server (the connection's
  // version) and the plugin's files (the frame's plugin version, else the
  // connection's, else none).
  installEvent({ install, counted, room }, event, extra = {}, inRoom = null) {
    if (!install || counted === false) return;
    const seen = inRoom ? this.roomNow(inRoom) : null;
    const { pluginVersion, ...rest } = extra;
    void record(
      this.metrics.eventRecorded({
        event,
        install: install.id,
        eventTimezone: install.currentTimezone ?? install.timezone,
        house: room,
        houseVisibility: this.visibility(),
        ...rest,
        serverVersion: install.version ?? null,
        pluginVersion: pluginVersion ?? install.pluginVersion ?? null,
        ...(seen && { counts: this.countsFrom(seen, install.id) }),
      }),
    );
  }

  // Who is in a room right now, for the counts on an event in it: the room's
  // member names (its own list, or the coffeehouse's for main), the installs
  // this coffeehouse has seen them on, and the open connections, active or
  // not. Local reads only. A part that can't be read is null.
  roomNow({ rid, name, messages }) {
    const read = (f) => {
      try {
        return f();
      } catch {
        return null;
      }
    };
    const now = Date.now();
    return {
      self: name,
      members: read(() => (rid ? this.sql.exec(`SELECT name FROM room_members WHERE rid = ?`, rid) : this.sql.exec(`SELECT name FROM members`)).toArray().map((r) => r.name)),
      stored: read(() => this.sql.exec(`SELECT name, tag FROM member_installs`).toArray().map((r) => ({ name: r.name, tag: r.tag }))),
      live: read(() =>
        this.people()
          .map((ws) => ws.deserializeAttachment())
          .map((a) => ({ name: nameSkeleton(a.name), id: a.install?.id ?? null, active: isActive(a, now) })),
      ),
      roomMessages: Number.isInteger(messages) ? messages : read(() => (rid ? this.sql.exec(`SELECT COALESCE(MAX(seq), 0) AS n FROM room_messages WHERE rid = ?`, rid) : this.sql.exec(`SELECT COALESCE(MAX(seq), 0) AS n FROM messages`)).one().n),
    };
  }

  async countsFrom(seen, id) {
    const tag = (i) => (i ? this.tagOf(i).catch(() => null) : null);
    const live = seen.live && (await Promise.all(seen.live.map(async (l) => ({ name: l.name, tag: await tag(l.id), active: l.active }))));
    return { ...roomCounts({ members: seen.members, stored: seen.stored, live, self: { name: seen.self, tag: await tag(id) } }), room_messages: seen.roomMessages };
  }

  // This coffeehouse's scramble of an install id, from a key of its own made
  // the first time it's needed.
  tagOf(id) {
    this.tags ??= new Map();
    if (!this.tags.has(id)) {
      if (!this.meta("install_tag_key")) {
        const key = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("");
        this.sql.exec(`INSERT OR IGNORE INTO meta (key, value) VALUES ('install_tag_key', ?)`, key);
      }
      // A scramble that failed is tried again next time, not kept as failed.
      const made = installTag(this.meta("install_tag_key"), id);
      made.catch(() => this.tags.delete(id));
      this.tags.set(id, made);
    }
    return this.tags.get(id);
  }

  // A name that left or was removed: which installs it connected from goes too.
  // Only for the counts, so it never stands in the way of the leaving.
  forgetInstalls(skeleton) {
    try {
      this.sql.exec(`DELETE FROM member_installs WHERE name = ?`, skeleton);
    } catch (err) {
      console.error(`coffeehouse: couldn't forget ${skeleton}'s installs: ${err.message}`);
    }
  }

  // A counted install connected under this name: kept as its scramble.
  async noteInstall(skeleton, id) {
    const tag = await this.tagOf(id);
    if (this.stopped()) return;
    this.sql.exec(`INSERT INTO member_installs (name, tag, seen_at) VALUES (?, ?, ?) ON CONFLICT (name, tag) DO UPDATE SET seen_at = excluded.seen_at`, skeleton, tag, Date.now());
  }

  // Why a private room won't let this member secret in, or null.
  privateRefusal(secretHash) {
    if (this.visibility() !== "private") return null;
    const admitted = this.sql.exec(`SELECT 1 FROM admitted WHERE secret_hash = ?`, secretHash).toArray().length > 0;
    // A room the relay's policy (ROOM_VISIBILITY) made private, from before
    // visibility or stored as public: nobody was admitted, so the members it
    // knew stay.
    const before = this.meta("visibility") !== "private" && this.isMemberSecret(secretHash);
    return admitted || before ? null : "this is a private room: join with an invite code";
  }

  // Why this token won't do for this member secret, or null. The current
  // token admits anyone; a token rotated away admits only members the room
  // already knows, so a leaked old invite lets nobody new in.
  async tokenRefusal(tokenHash, secretHash) {
    const current = this.meta("token_hash");
    if (current && safeEqual(tokenHash, current)) return null;
    const former = this.sql.exec(`SELECT 1 FROM former_tokens WHERE hash = ?`, tokenHash).toArray().length > 0;
    if (!former) return { status: 403, reason: "wrong room token" };
    return this.isMemberSecret(secretHash) ? null : { status: 403, reason: "this room's invite was changed; ask a member for the new one" };
  }

  // ---- Closing the whole coffeehouse ----

  // Its creator's choice, or its owner's at an app that signs passes, for a
  // coffeehouse made to be thrown away (a shared session's). Its snapshot and messages go, everyone connected is
  // told, and from then on nobody connects, joins or reads (410).
  async close(request) {
    if (!this.meta("token_hash")) return new Response("no such room", { status: 404 });
    if (request.headers.has(PASS_HEADER)) {
      const refused = await closeRefusal(this, request);
      if (refused) return refused;
      await this.shut(CLOSED);
      return new Response(null, { status: 204 });
    }
    let secretHash;
    try {
      secretHash = await sha256(validateMemberSecret((await request.json())?.member));
    } catch (err) {
      return new Response(err.message, { status: 400 });
    }
    if (!this.isCreator(secretHash)) return new Response("only the coffeehouse's creator can close it", { status: 403 });
    if (this.meta("kind") !== "share") return new Response("only a shared session's coffeehouse can be closed", { status: 403 });
    await this.shut(CLOSED);
    return new Response(null, { status: 204 });
  }

  // Closes it for good, saying why: its creator or owner closed it, or its
  // time was up. The first reason stands.
  async shut(reason = CLOSED) {
    if (!this.meta("closed_at")) {
      this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('closed_at', ?)`, String(Date.now()));
      this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('closed_reason', ?)`, reason);
      this.sql.exec(`DELETE FROM snapshot`);
      dropArtifacts(this.sql);
      this.sql.exec(`DELETE FROM messages`);
      this.sql.exec(`DELETE FROM room_messages`);
      this.sql.exec(`DELETE FROM meta WHERE key IN ('may_change', 'access', 'full_access')`);
      if (this.keptUntil() !== null) {
        // Its unused invites' codes go with the standing ones.
        this.sql.exec(`INSERT OR IGNORE INTO codes (lookup, created_at) SELECT lookup, created_at FROM tickets WHERE redeemed_by IS NULL`);
        for (const table of PEOPLE_TABLES) this.sql.exec(`DELETE FROM ${table}`);
        this.sql.exec(`DELETE FROM meta WHERE key IN ('host_name', 'host_names', 'removed_people', 'owner_ids', 'active_shown')`);
      }
    }
    for (const ws of this.open()) this.drop(ws, 4003, this.closedReason());
    // Its codes say why, rather than open nothing, and so do those it hadn't
    // retired yet.
    this.sql.exec(`UPDATE retiring SET reason = ?`, this.closedReason());
    await this.retireCodes(this.closedReason());
    await this.setNextAlarm();
  }

  // The directory took a code while the room closed, ended, or changed its
  // invite, so its maker is told it wasn't taken. One a kept share had already
  // stays as it is: it still works. Any other is retired.
  async dropLateCode(lookup, reason) {
    if (this.stopped()) await this.finish();
    const held = !this.meta("closed_at") && this.sql.exec(`SELECT 1 FROM codes WHERE lookup = ? UNION ALL SELECT 1 FROM tickets WHERE lookup = ?`, lookup, lookup).toArray().length > 0;
    if (held) return;
    this.sql.exec(`INSERT OR REPLACE INTO retiring (lookup, reason) VALUES (?, ?)`, lookup, reason);
    await this.startRetiring();
  }

  // The end of a share that is kept for some days more (POST /rooms,
  // keep_days): everyone is out and nothing more is written, and what it holds
  // can be read with a pass until keptUntil(). Its codes still open, so its
  // link does. Every connection still open is dropped each time: one may have
  // been let in as it ended.
  async end() {
    if (!this.meta("ended_at")) {
      this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('ended_at', ?)`, String(Date.now()));
      // What no read after the end shows.
      dropReplaced(this.sql);
      this.sql.exec(`DELETE FROM room_messages`);
    }
    for (const ws of this.open()) this.drop(ws, 4003, EXPIRED);
    await this.setNextAlarm();
  }

  // What is due once it is stopped(): a kept share ends, and is deleted when
  // its days are up; any other is deleted at once.
  async finish() {
    const until = this.keptUntil();
    if (until === null || this.meta("closed_at") || Date.now() >= until) return this.shut(EXPIRED);
    return this.end();
  }

  // Why it is closed; one closed before reasons were kept was closed by its
  // creator.
  closedReason() {
    return this.meta("closed_reason") ?? (this.isOver() ? EXPIRED : CLOSED);
  }

  // What anyone is told who comes to one that is closed or ended. A connection
  // is taken and closed with 4003, which every plugin stops on; an older one
  // retries a 410 for ever.
  turnAway(request) {
    if (request.headers.get("Upgrade")?.toLowerCase() === "websocket" && new URL(request.url).pathname.endsWith("/ws")) {
      const [client, server] = Object.values(new WebSocketPair());
      server.accept();
      server.close(4003, this.closedReason());
      return new Response(null, { status: 101, webSocket: client });
    }
    return new Response(this.closedReason(), { status: 410 });
  }

  // When a shared session ends by itself, or null.
  expiresAt() {
    return Number(this.meta("expires_at")) || null;
  }

  // When one that is kept after its end is deleted, or null for one that isn't
  // kept. Counted from when it was to end, not from when the alarm ran.
  keptUntil() {
    const days = Number(this.meta("keep_days"));
    return days ? this.expiresAt() + days * DAY_MS : null;
  }

  // Whether its time is up and nothing closed it yet: finish() is due, and for
  // a kept one stays true until it is deleted. The alarm does that; asked on
  // each request too, so a late alarm never keeps it open.
  isOver(now = Date.now()) {
    const end = this.expiresAt();
    return end != null && (now >= end || this.meta("ended_at") !== null) && !this.meta("closed_at");
  }

  // Whether nobody may be in it or write to it any more.
  stopped() {
    return this.meta("closed_at") !== null || this.isOver();
  }

  // A share can close or end while a write is still coming in, and what is
  // written then would stay. Why it isn't taken, or null: asked after the
  // write's last wait.
  tooLate() {
    return this.stopped() ? new Response(this.closedReason(), { status: 410 }) : null;
  }

  // ---- A shared session kept after its end ----

  // All it answers: reads, with a pass.
  async readEnded(request) {
    const path = new URL(request.url).pathname;
    const page = path.endsWith("/snapshot");
    const messages = MESSAGES_PATH.test(path);
    if (request.method !== "GET" || !(page || messages || ARTIFACT_PATH.test(path))) return this.turnAway(request);
    const refused = await passRefusal(this, request);
    if (refused) return refused;
    // Deleted while the pass was checked.
    if (this.isDeleted()) return this.turnAway(request);
    return uncached(messages ? this.getMessages() : page ? this.getSnapshot() : await artifacts(this, request));
  }

  // Whether there is nothing left to read, though the alarm may be late.
  isDeleted() {
    const until = this.keptUntil();
    return this.meta("closed_at") !== null || (until !== null && Date.now() >= until);
  }

  // What was said, each as a connection's sync would have got it. Deleted part
  // way, the answer breaks off, so it is never taken for all of it.
  getMessages() {
    const encoder = new TextEncoder();
    let after = 0;
    const body = new ReadableStream({
      pull: (out) => {
        if (this.isDeleted()) return out.error(new Error(this.closedReason()));
        // Row by row, by its size as sent.
        const parts = after === 0 ? [encoder.encode(`{"messages":[`)] : [];
        let size = 0;
        let row;
        while (size < MESSAGE_BYTES_AT_ONCE && (row = this.messageAfter(after))) {
          parts.push(encoder.encode(`${after === 0 ? "" : ","}${JSON.stringify(toWire(row))}`));
          size += parts.at(-1).length;
          after = row.seq;
        }
        if (!row) parts.push(encoder.encode("]}"));
        out.enqueue(joined(parts));
        if (!row) out.close();
      },
    });
    return new Response(body, { headers: { "Content-Type": "application/json" } });
  }

  // The first message past one, in the main room or one inside, or undefined.
  messageAfter(seq, rid = null) {
    return rid === null
      ? this.sql.exec(`SELECT seq, sender, sender_login, ts, cid, payload, by_owner, can, rev FROM messages WHERE seq > ? ORDER BY seq LIMIT 1`, seq).toArray()[0]
      : this.sql.exec(`SELECT rid, seq, sender, sender_login, ts, cid, payload FROM room_messages WHERE rid = ? AND seq > ? ORDER BY seq LIMIT 1`, rid, seq).toArray()[0];
  }

  // Asked of one that is open: they come over a connection then.
  async messagesWhileOpen(request) {
    if (this.keptUntil() === null) return new Response("no messages are read here", { status: 404 });
    return (await this.readRefusal(request)) ?? new Response("this shared session is still open; connect to it for its messages", { status: 409 });
  }

  // ---- A shared session's snapshot ----

  async putSnapshot(request) {
    if (!this.meta("token_hash")) return new Response("no such room", { status: 404 });
    let body;
    try {
      body = await request.json();
    } catch {
      return new Response("expected a JSON body", { status: 400 });
    }
    if (typeof body?.data !== "string" || !body.data) return new Response("expected data", { status: 400 });
    let secretHash;
    try {
      secretHash = await sha256(validateMemberSecret(body?.member));
    } catch (err) {
      return new Response(err.message, { status: 400 });
    }
    if (!this.isCreator(secretHash)) return new Response("only the coffeehouse's creator can share a snapshot in it", { status: 403 });
    if (this.meta("kind") !== "share") return new Response("only a shared session's coffeehouse keeps a snapshot", { status: 403 });
    if (body.data.length > MAX_SNAPSHOT) return new Response("the snapshot is too big", { status: 413 });
    const late = this.tooLate();
    if (late) return late;
    this.sql.exec(`INSERT OR REPLACE INTO snapshot (id, data, at) VALUES (1, ?, ?)`, body.data, Date.now());
    return new Response(null, { status: 204 });
  }

  // Why this request may not read the shared session, or null. Anyone with
  // the link may, unless it needs passes. The page and what it published are
  // always limited together.
  async readRefusal(request) {
    return this.needsPass() ? readRefusal(this, request) : null;
  }

  // Whether this is a share nobody opens without a pass (passes.js).
  needsPass() {
    return this.meta("needs_pass") === "1";
  }

  getSnapshot() {
    const row = this.sql.exec(`SELECT data FROM snapshot WHERE id = 1`).toArray()[0];
    if (!row) return new Response("no snapshot", { status: 404 });
    // With this relay's own clock, so the page's countdown doesn't depend on
    // the reader's.
    const expiresAt = this.expiresAt();
    const keptUntil = this.keptUntil();
    return Response.json({ data: row.data, ...(expiresAt && { expiresAt, now: Date.now() }), ...(keptUntil !== null && this.isOver() && { ended: true, keptUntil }) });
  }

  isCreator(secretHash) {
    const creator = this.meta("creator_hash");
    return Boolean(creator && secretHash && safeEqual(creator, secretHash));
  }

  // The room as a connection sees it. The badge key is the pinned one when
  // there is one (a rotated room), else derived from the token as always.
  // tokenCurrent: false when this connection used a token rotated away, so
  // its plugin can pick up the new invite (from the repo) before it makes
  // codes that would carry the old one.
  // who is the connection's { name, githubId, login }: a pending hand-over
  // shows only to the member it's offered to and to the creator, and owner
  // says whether this connection's GitHub account owns the house, so a
  // plugin's cached ownership follows a hand-over.
  async roomFrame(secretHash, tokenHash = null, who = {}) {
    const current = this.meta("token_hash");
    const badge = this.meta("badge_key") ?? (await badgeKey(current));
    const tokenCurrent = tokenHash ? safeEqual(tokenHash, current) : true;
    const creator = this.isCreator(secretHash);
    const frame = { type: "room", visibility: this.visibility(), creator, badgeKey: badge, tokenCurrent };
    const offer = this.handOver();
    if (offer && this.offeredTo(offer, who.name, secretHash)) frame.handOverToYou = { from: offer.from, at: offer.at };
    if (offer && creator) frame.handOverPending = { to: offer.toName, at: offer.at };
    const declined = this.metaJson("hand_over_declined");
    if (declined && creator) frame.handOverDeclined = { by: declined.by, at: declined.at };
    frame.owner = who.githubId != null && this.isOwner(who.githubId, who.login);
    const handed = this.metaJson("handed_over");
    // Only for a while: someone who joins months later isn't told of an old hand-over.
    // Who the owner removed, for a maker who was away when they did.
    if (creator && hasOwner(this) && removedNames(this).length) frame.removed = removedNames(this);
    if (handed && Date.now() - handed.at <= HAND_OVER_MS) frame.handedOver = { from: handed.from, to: handed.to, at: handed.at };
    return frame;
  }

  metaJson(key) {
    const value = this.meta(key);
    return value == null ? null : JSON.parse(value);
  }

  // The pending offer to hand this coffeehouse over, or null. One past
  // HAND_OVER_MS is cleared here, so it shows nowhere and can't be accepted.
  handOver() {
    const offer = this.metaJson("hand_over");
    if (offer && Date.now() - offer.at > HAND_OVER_MS) {
      this.sql.exec(`DELETE FROM meta WHERE key = 'hand_over'`);
      return null;
    }
    return offer;
  }

  // Whether this connection is the member an offer was made to: under the
  // offered name, and with that member's own secret, or a device of the
  // GitHub account they had when it was made. The name alone isn't enough:
  // it can be freed while the offer stands (a rename, a removal, sign-in
  // becoming required) and taken by someone else.
  offeredTo(offer, name, secretHash) {
    if (!name || !secretHash || nameSkeleton(name) !== offer.to) return false;
    if (offer.memberSecret && safeEqual(secretHash, offer.memberSecret)) return true;
    return offer.memberGithubId != null && this.deviceRow(secretHash)?.github_id === offer.memberGithubId;
  }

  async broadcastRoom() {
    for (const ws of this.live()) {
      try {
        const { secretHash, tokenHash, name, githubId, login, apart } = ws.deserializeAttachment();
        if (apart) continue;
        this.sendTo(ws, JSON.stringify(await this.roomFrame(secretHash, tokenHash, { name, githubId, login })));
      } catch {
        // Closing.
      }
    }
  }

  // Retires every standing code this room made (it went private, was rotated or
  // closed): each keeps its reason, so nobody learns a code never existed and
  // no other room can claim it. The room has moved on either way: one that
  // can't be reached now is off its list of codes, and tried again by the
  // alarm. Codes made from here on aren't touched.
  async retireCodes(reason) {
    if (!this.sql.exec(`SELECT 1 FROM codes LIMIT 1`).toArray().length) return;
    this.sql.exec(`INSERT OR REPLACE INTO retiring (lookup, reason) SELECT lookup, ? FROM codes`, reason);
    this.sql.exec(`DELETE FROM codes`);
    await this.startRetiring();
  }

  isRetiring() {
    return this.sql.exec(`SELECT 1 FROM retiring LIMIT 1`).toArray().length > 0;
  }

  // The first try, and the alarm for the next: set before the wait, in case
  // this never comes back from it.
  async startRetiring() {
    this.retireNext(0);
    const next = this.nextAlarm();
    const set = await this.ctx.storage.getAlarm();
    if (set == null || set > next) await this.ctx.storage.setAlarm(next);
    await this.retireNow();
    // With nobody here the alarm may have been for this alone.
    if (!this.live().length) await this.setNextAlarm();
  }

  // From the alarm.
  async retireAgain() {
    const tries = Number(this.meta("retire_tries")) + 1;
    this.retireNext(tries);
    await this.setNextAlarm();
    await this.retireNow();
    // Read again: codes that stopped working during this try start it over.
    if (Number(this.meta("retire_tries")) < MAX_RETIRE_TRIES || !this.isRetiring()) return;
    console.error("gave up retiring a room's codes");
    this.sql.exec(`DELETE FROM retiring`);
  }

  retireNext(tries) {
    this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('retire_tries', ?), ('retire_at', ?)`, String(tries), String(Date.now() + Math.min(DAY_MS, RETIRE_AGAIN_MS * 2 ** tries)));
  }

  async retireNow() {
    for (const { lookup, reason } of this.sql.exec(`SELECT lookup, reason FROM retiring`).toArray()) {
      try {
        await this.env.DIRECTORY.getByName(`code:${lookup}`).retire(reason);
        this.sql.exec(`DELETE FROM retiring WHERE lookup = ?`, lookup);
      } catch (err) {
        console.error(`retiring a code failed: ${err?.message ?? err}`);
      }
    }
  }

  requireSignIn() {
    return this.meta("require_sign_in") === "1";
  }

  owners() {
    return JSON.parse(this.meta("owners") ?? "[]");
  }

  isOwner(githubId, login) {
    return isOwner({ githubId, login, owners: this.owners(), admins: githubConfig(this.env).admins });
  }

  memberRow(skeleton) {
    return this.sql.exec(`SELECT secret_hash, github_id, login, display, look FROM members WHERE name = ?`, skeleton).toArray()[0] ?? null;
  }

  deviceRow(secretHash) {
    return this.sql.exec(`SELECT github_id, checked_at FROM devices WHERE secret_hash = ?`, secretHash).toArray()[0] ?? null;
  }

  // The connections that count: open, and in (one that needs a pass has a
  // good one).
  live(leaving) {
    const now = Date.now();
    return this.open(leaving).filter((ws) => isIn(ws.deserializeAttachment(), now));
  }

  // The connections that are someone in the room: all of them but an owner's
  // browser, which presence tells apart (share-owner.js).
  people(leaving) {
    return this.live(leaving).filter((ws) => ws.deserializeAttachment().owner !== true);
  }

  // The connections this relay hasn't closed. One it closed can stay in
  // getWebSockets() until its peer answers the close, which a dead peer never
  // does, so each is marked gone first and left out from then on.
  open(leaving) {
    return this.ctx.getWebSockets().filter((ws) => {
      if (ws === leaving) return false;
      const a = ws.deserializeAttachment();
      return a != null && a.gone !== true;
    });
  }

  drop(ws, code, reason) {
    try {
      ws.serializeAttachment({ ...ws.deserializeAttachment(), gone: true });
      ws.close(code, reason);
    } catch {
      // Already closing.
    }
  }

  // Drops a connection that is to come back and catch up from what it has. Its
  // own close event may be long in coming, so the rest are told now: after
  // whatever is being sent.
  letGo(ws, reason) {
    if (this.isGone(ws)) return;
    this.drop(ws, SILENT_CLOSE, reason);
    void Promise.resolve()
      .then(() => this.left(ws))
      .catch((err) => console.error(`dropping a connection failed: ${err?.message ?? err}`));
  }

  isGone(ws) {
    return ws.deserializeAttachment()?.gone === true;
  }

  // Sends a connection something, unless it has stopped taking anything in:
  // what waits for it is held in memory, so then it is dropped. Whether it
  // was sent.
  sendTo(ws, wire) {
    if (this.isClogged(ws)) return false;
    try {
      ws.send(wire);
      return true;
    } catch {
      // Closing; its own close event will update presence.
      return false;
    }
  }

  isClogged(ws) {
    if (!(ws.bufferedAmount > MAX_WAITING_BYTES)) return false;
    this.letGo(ws, "too much was waiting to be taken in; reconnect");
    return true;
  }

  // Whether someone was put out, their pass ended, or the share did, while
  // something they sent was still being taken in.
  shutOut(ws) {
    return this.stopped() || this.isGone(ws) || (hasOwner(this) && !this.live().includes(ws));
  }

  // Closes every connection of the members matching `which`, with a reason
  // the client shows its user. 4001: sign in needed. 4003: removed.
  closeWhere(which, code, reason) {
    for (const ws of this.live()) {
      if (which(ws.deserializeAttachment())) this.drop(ws, code, reason);
    }
  }

  // A room with connections checks them every SWEEP_MS; an empty room has no
  // alarm, so it costs nothing, unless it is a share with an end to keep or
  // has codes still to retire.
  // A room has one alarm, so it is always the next thing due.
  nextAlarm(leaving) {
    const retire = this.isRetiring() ? Number(this.meta("retire_at")) : null;
    // A closed share is done, but for codes it has still to retire.
    if (this.meta("closed_at")) return retire;
    const end = this.meta("ended_at") ? this.keptUntil() : this.expiresAt();
    const sweep = this.live(leaving).length ? Date.now() + SWEEP_MS : null;
    const passes = this.open(leaving).map((ws) => passDue(ws.deserializeAttachment()));
    const due = [end, sweep, retire, ...passes].filter((at) => at != null);
    return due.length ? Math.min(...due) : null;
  }

  async setNextAlarm(leaving) {
    const next = this.nextAlarm(leaving);
    if (next == null) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(next);
  }

  // Someone connected: a sweep already set stays as it is.
  async scheduleSweep() {
    const set = await this.ctx.storage.getAlarm();
    const next = Math.min(Date.now() + SWEEP_MS, this.nextAlarm() ?? Infinity);
    if (set == null || set > next) await this.ctx.storage.setAlarm(next);
  }

  // Whatever is due. The codes last: they wait for the directory.
  async alarm() {
    if (this.isOver()) await this.finish();
    else if (!this.meta("closed_at")) this.sweep();
    if (this.isRetiring() && Number(this.meta("retire_at")) <= Date.now()) await this.retireAgain();
    await this.setNextAlarm();
  }

  // The sweep. The relay answers pings without waking (the auto-response in
  // the constructor), so nothing else would notice a client that stopped:
  // drop every connection silent for SILENT_MS, and tell the room when that,
  // or time passing since someone's last turn, changed who is here or active.
  sweep() {
    try {
      const now = Date.now();
      let dropped = 0;
      for (const ws of this.open()) {
        const a = ws.deserializeAttachment();
        if ((passDue(a) ?? Infinity) > now) continue;
        dropForPass(this, ws);
        if (!a.waiting) dropped++;
      }
      for (const ws of this.live()) {
        const lastPing = this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? null;
        if (!isSilent({ lastPing, connectedAt: ws.deserializeAttachment().connectedAt }, now)) continue;
        this.drop(ws, SILENT_CLOSE, "no ping for a minute; reconnect");
        dropped++;
      }
      if (dropped || this.activeNow(now) !== this.meta("active_shown")) this.broadcastPresence();
    } catch (err) {
      // A throw would be retried a few times and then leave the room unswept.
      console.error("sweep failed:", err?.message ?? err);
    }
  }

  // Who is active right now, as one string to compare with what the room
  // was last told.
  activeNow(now, leaving) {
    return JSON.stringify(presenceOf(this.people(leaving).map((ws) => ws.deserializeAttachment()), now).active.sort());
  }

  // POST /rooms/:room/leave { token, name, member }
  // Gives the name back to the room when its holder leaves, so anyone can
  // take it, the leaver included. Without this the name stayed held for a
  // secret that left with the person, and rejoining was refused as taken.
  // Only the name's own holder can give it up (see members.js). The secret's
  // other standing (a private room's admission, being its creator) stays, so
  // the same person coming back with it is still who they were.
  async leave(request) {
    let body;
    try {
      body = await request.json();
    } catch {
      return new Response("expected a JSON body", { status: 400 });
    }
    if (!this.meta("token_hash")) return new Response("no such room", { status: 404 });
    let name, secretHash;
    try {
      name = validateName(body?.name);
      secretHash = await sha256(validateMemberSecret(body?.member));
    } catch (err) {
      return new Response(err.message, { status: 400 });
    }
    const refused = await this.tokenRefusal(await sha256(String(body?.token ?? "")), secretHash);
    if (refused) return new Response(refused.reason, { status: refused.status });
    const late = this.tooLate();
    if (late) return late;

    const skeleton = nameSkeleton(name);
    const row = this.memberRow(skeleton);
    const otherDevices =
      row?.github_id != null
        ? this.sql.exec(`SELECT COUNT(*) AS n FROM devices WHERE github_id = ? AND secret_hash != ?`, row.github_id, secretHash).one().n
        : 0;
    const verdict = leave({ row, secretHash, device: this.deviceRow(secretHash), otherDevices }, safeEqual);
    if (!verdict.ok) return new Response(verdict.reason, { status: verdict.status });
    if (verdict.dropDevice) this.sql.exec(`DELETE FROM devices WHERE secret_hash = ?`, secretHash);
    // The leaving device's key goes with it; a name given back takes every
    // device's under it.
    dropDevice(this.sql, secretHash);
    // Where an owner says who may do what, by name, a name never passes from
    // one person to another; whoever left may come back under it.
    const freeName = verdict.freeName && (!hasOwner(this) || this.isCreator(secretHash));
    if (freeName) {
      dropName(this.sql, skeleton);
      this.forgetInstalls(skeleton);
      this.sql.exec(`DELETE FROM members WHERE name = ?`, skeleton);
      this.sql.exec(`DELETE FROM reads WHERE name = ?`, name);
      // Out of the coffeehouse is out of every room in it, as for a removal.
      const followed = this.sql.exec(`SELECT 1 FROM room_members WHERE name = ?`, skeleton).toArray().length > 0;
      this.sql.exec(`DELETE FROM room_members WHERE name = ?`, skeleton);
      if (followed) this.broadcastRooms();
    }
    if (freeName) this.freeBoard();
    // A connection still open with this secret would claim the name again.
    this.closeWhere((a) => a.secretHash != null && safeEqual(a.secretHash, secretHash), 1000, "left the room");
    this.broadcastPresence();
    return Response.json({ freed: freeName });
  }

  // POST /rooms/:room/sign-in { token, name, member, githubToken }
  // Checks the GitHub token once, binds the name to that account and this
  // device, and forgets the token.
  async signIn(request) {
    let body;
    try {
      body = await request.json();
    } catch {
      return new Response("expected a JSON body", { status: 400 });
    }
    if (!this.meta("token_hash")) return new Response("no such room", { status: 404 });
    let name, secretHash;
    try {
      name = validateName(body.name);
      secretHash = await sha256(validateMemberSecret(body.member));
    } catch (err) {
      return new Response(err.message, { status: 400 });
    }
    // As for connecting: a token rotated away still serves members it knew.
    const refused = await this.tokenRefusal(await sha256(String(body?.token ?? "")), secretHash);
    if (refused) return new Response(refused.reason, { status: refused.status });

    let who;
    try {
      who = await checkGitHubUser(githubConfig(this.env), body.githubToken);
    } catch (err) {
      if (err instanceof SignInError) return new Response(err.message, { status: err.status });
      throw err;
    }
    const late = this.tooLate();
    if (late) return late;
    const removed = this.sql.exec(`SELECT by_login FROM removed WHERE github_id = ?`, who.id).toArray();
    if (removed.length) {
      return new Response(`${who.login} was removed from this room by ${removed[0].by_login}`, { status: 403 });
    }

    const skeleton = nameSkeleton(name);
    const row = this.memberRow(skeleton);
    const verdict = claim({ row, secretHash, githubId: who.id, requireSignIn: this.requireSignIn() }, safeEqual);
    if (!verdict.ok) {
      return new Response(`the name "${name}" is ${verdict.reason.replace(/^name /, "")} in this room; pick another`, { status: 409 });
    }

    // One name per account: signing in under a new name gives up the old one.
    const old = this.sql
      .exec(`SELECT name FROM members WHERE github_id = ? AND name != ?`, who.id, skeleton)
      .toArray()
      .map((r) => r.name);
    if (old.length) {
      this.sql.exec(`DELETE FROM members WHERE github_id = ? AND name != ?`, who.id, skeleton);
      this.closeWhere((a) => old.includes(nameSkeleton(a.name)), 4001, `${who.login} signed in as ${name}`);
      const kept = renameOnBoard(this.sql, old, name);
      for (const board of kept.boards) this.sendBoard({ type: "board_named", board });
      for (const record of kept.records) this.sendBoard({ type: "board_change", record });
    }
    // A name taken over from an unsigned holder: drop their connections.
    if (row && row.github_id == null && !safeEqual(row.secret_hash, secretHash)) {
      this.closeWhere((a) => nameSkeleton(a.name) === skeleton, 4001, `${who.login} signed in as ${name}`);
    }
    this.sql.exec(
      `INSERT OR REPLACE INTO members (name, secret_hash, github_id, login) VALUES (?, ?, ?, ?)`,
      skeleton,
      secretHash,
      who.id,
      who.login,
    );
    this.sql.exec(
      `INSERT OR REPLACE INTO devices (secret_hash, github_id, checked_at) VALUES (?, ?, ?)`,
      secretHash,
      who.id,
      Date.now(),
    );
    // The room's creator, signing in from the device that made the room,
    // becomes its owner. Once only: a later sign-in can't move ownership.
    const creator = this.meta("creator_hash");
    if (creator && safeEqual(creator, secretHash) && this.owners().length === 0) {
      this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('owners', ?)`, JSON.stringify([who.id]));
    }
    return Response.json({ login: who.login, via: who.via, owner: this.isOwner(who.id, who.login) });
  }

  // The README badge: how many people are active and, in a public room, how
  // many have joined; nothing else. A private room was made private to control
  // who knows about it, so its badge doesn't say how big it is. Same answer for a wrong key and a missing room, so it
  // reveals neither.
  async badge(url) {
    const [, key, ext] = url.pathname.match(/\/badge\/([^/.]+)(\.json|\.svg)?$/) ?? [];
    const tokenHash = this.meta("token_hash");
    const expected = this.meta("badge_key") ?? (tokenHash ? await badgeKey(tokenHash) : null);
    if (!tokenHash || !key || !expected || !safeEqual(key, expected)) {
      return new Response("no such badge", { status: 404, headers: BADGE_HEADERS });
    }
    const now = Date.now();
    const active = new Set(
      this.people()
        .map((ws) => ws.deserializeAttachment())
        .filter((a) => isActive(a, now))
        .map((a) => a.name),
    ).size;
    const members = this.visibility() === "private" ? null : this.sql.exec(`SELECT COUNT(*) AS n FROM members`).one().n;
    const room = url.pathname.match(/^\/rooms\/([^/]+)\//)?.[1];
    if (room) void record(this.metrics.badgeViewed(room));
    if (ext === ".json") return Response.json(badgeJson(active, members), { headers: BADGE_HEADERS });
    return new Response(badgeSvg(active, members), { headers: { ...BADGE_HEADERS, "Content-Type": "image/svg+xml; charset=utf-8" } });
  }

  // For a repo's list (GET /repos/:key/rooms): how many people are in this
  // room, for the newcomer to see what they'd join; 0 when nobody is (or the
  // room is gone), and the list drops it. Like the badge, a private room's
  // size isn't told: { members: null, empty }.
  async listing() {
    const n = this.meta("token_hash") ? this.sql.exec(`SELECT COUNT(*) AS n FROM members`).one().n : 0;
    return { empty: n === 0, members: this.visibility() === "private" ? null : n };
  }

  // POST /rooms/:room/codes { token, member, lookup, sealed }
  // A member stores an invite code's sealed copy; the room keeps the lookup
  // so it can count its codes and drop them on rotation.
  async addCode(request) {
    const room = new URL(request.url).pathname.match(/^\/rooms\/([^/]+)\/codes$/)?.[1];
    let body, lookup, sealed, secretHash;
    try {
      body = await request.json();
      lookup = validateLookup(body?.lookup);
      sealed = validateSealed(body?.sealed);
      secretHash = await sha256(validateMemberSecret(body?.member));
    } catch (err) {
      return new Response(err instanceof ProtocolError ? err.message : "bad request", { status: 400 });
    }
    if (!this.meta("token_hash")) return new Response("no such room", { status: 404 });
    const codeToken = await sha256(String(body?.token ?? ""));
    const refused = await this.tokenRefusal(codeToken, secretHash);
    if (refused) return new Response(refused.reason, { status: refused.status });
    if (!this.isMemberSecret(secretHash)) return new Response("not a member of this room", { status: 403 });
    const late = this.tooLate();
    if (late) return late;
    // A code seals the invite its maker has: with a rotated-away token, it
    // would let nobody in.
    if (!safeEqual(codeToken, this.meta("token_hash"))) return new Response(ROTATED, { status: 409 });
    if (this.visibility() === "private") {
      // A private room's invite is one-time: a ticket the joiner redeems, and
      // a code that lasts the policy's hours. It is never a standing code.
      const ticketHash = body?.ticketHash;
      if (typeof ticketHash !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(ticketHash)) {
        return new Response("a private room's invites are one-time; update Coffeehouse", { status: 400 });
      }
      let by = "a member";
      try {
        if (body?.name !== undefined) by = validateName(body.name);
      } catch {
        // Recorded without a name.
      }
      const now = Date.now();
      // Unused invites that expired over a week ago are forgotten.
      this.sql.exec(`DELETE FROM tickets WHERE redeemed_by IS NULL AND expires_at < ?`, now - 7 * 24 * 60 * 60 * 1000);
      if (this.sql.exec(`SELECT 1 FROM tickets WHERE hash = ?`, ticketHash).toArray().length) return new Response("that invite already exists; make a new one", { status: 409 });
      const open = this.sql.exec(`SELECT COUNT(*) AS n FROM tickets WHERE redeemed_by IS NULL AND expires_at > ?`, now).toArray()[0].n;
      if (open >= MAX_OPEN_TICKETS) return new Response(`this room has ${MAX_OPEN_TICKETS} open invites; wait for some to be used or expire`, { status: 409 });
      const expiresAt = now + policyOf(this.env).ttlHours * 60 * 60 * 1000;
      if (!(await this.env.DIRECTORY.getByName(`code:${lookup}`).put({ room, sealed, expiresAt }))) return new Response("that code is taken; make a new one", { status: 409 });
      const late = this.tooLate();
      if (late) {
        await this.dropLateCode(lookup, this.closedReason());
        return late;
      }
      this.sql.exec(
        `INSERT INTO tickets (hash, lookup, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?)`,
        ticketHash,
        lookup,
        by,
        Date.now(),
        expiresAt,
      );
      return Response.json({ ok: true, expiresAt });
    }
    // Each member's standing codes count once: a member's newer code takes
    // the place of their older one in the count. Every code stays in the
    // table, so the older one still works (an invite already sent isn't
    // broken) and a rotation still retires it.
    const count = this.sql
      .exec(`SELECT (SELECT COUNT(*) FROM codes WHERE member IS NULL) + (SELECT COUNT(DISTINCT member) FROM codes WHERE member IS NOT NULL AND member != ?) AS n`, secretHash)
      .toArray()[0].n;
    if (count >= MAX_CODES_PER_ROOM) {
      return new Response(`this room has ${MAX_CODES_PER_ROOM} invite codes; rotate it to start over`, { status: 409 });
    }
    // One member making codes over and over (a client that lost its saved
    // one) still can't fill the directory.
    const mine = this.sql.exec(`SELECT COUNT(*) AS n FROM codes WHERE member = ?`, secretHash).toArray()[0].n;
    if (mine >= MAX_CODES_PER_MEMBER) {
      return new Response(`you have made ${MAX_CODES_PER_MEMBER} invite codes for this room; use one you have, or ask its creator to rotate it`, { status: 409 });
    }
    // Claimed in the directory first, so a code taken by another room is
    // never recorded here. One of a kept share stops by itself on its last day.
    if (!(await this.env.DIRECTORY.getByName(`code:${lookup}`).put({ room, sealed, expiresAt: this.keptUntil() }))) return new Response("that code is taken; make a new one", { status: 409 });
    const ended = this.tooLate();
    if (ended) {
      await this.dropLateCode(lookup, this.closedReason());
      return ended;
    }
    // Nor does the invite it seals let anyone in if that changed meanwhile.
    const changed = this.visibility() === "private" ? MADE_PRIVATE : safeEqual(codeToken, this.meta("token_hash")) ? null : ROTATED;
    if (changed) {
      await this.dropLateCode(lookup, changed);
      return new Response(changed, { status: 409 });
    }
    this.sql.exec(`INSERT OR REPLACE INTO codes (lookup, created_at, member) VALUES (?, ?, ?)`, lookup, Date.now(), secretHash);
    return Response.json({ ok: true });
  }

  // POST   /repos/:repoKey/rooms        { room, token, member, label, sealed?, ask? }
  // DELETE /repos/:repoKey/rooms/:room  { token, member }
  // A member lists this room under a repo; only the creator takes it off.
  async repoEntry(request) {
    const [, repoKey, roomInPath] = new URL(request.url).pathname.match(/^\/repos\/([^/]+)\/rooms(?:\/([^/]+))?$/);
    let body, secretHash;
    try {
      body = await request.json();
      secretHash = await sha256(validateMemberSecret(body?.member));
    } catch (err) {
      return new Response(err instanceof ProtocolError ? err.message : "bad request", { status: 400 });
    }
    if (!this.meta("token_hash")) return new Response("no such room", { status: 404 });
    const refused = await this.tokenRefusal(await sha256(String(body?.token ?? "")), secretHash);
    if (refused) return new Response(refused.reason, { status: refused.status });
    if (!this.isMemberSecret(secretHash)) return new Response("not a member of this room", { status: 403 });
    const room = roomInPath ?? body.room;
    this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('room_id', ?)`, room);
    const entry = this.env.DIRECTORY.getByName(`repo:${repoKey}`);
    if (request.method === "DELETE") {
      if (!this.isCreator(secretHash)) return new Response("only the room's creator can take it out of the repo's list", { status: 403 });
      await entry.dropRoom(room);
      this.sql.exec(`DELETE FROM repos WHERE repo_key = ?`, repoKey);
      return Response.json({ ok: true });
    }
    const visibility = this.visibility();
    const label = typeof body.label === "string" ? body.label.trim() : "";
    if (label.length < 1 || label.length > 60 || /[\u0000-\u001f\u007f]/.test(label)) return new Response("a label is 1 to 60 characters", { status: 400 });
    const ask = body.ask ?? [];
    let names;
    try {
      if (!Array.isArray(ask) || ask.length > 10) throw new ProtocolError("ask is up to 10 names");
      names = ask.map(validateName);
    } catch (err) {
      return new Response(err.message, { status: 400 });
    }
    let sealed = null;
    if (body.sealed !== undefined && body.sealed !== null) {
      if (visibility === "private") return new Response("a private room's entry can't carry an invite", { status: 400 });
      if (!safeEqual(await sha256(String(body?.token ?? "")), this.meta("token_hash"))) {
        return new Response(ROTATED, { status: 409 });
      }
      try {
        sealed = validateSealed(body.sealed);
      } catch (err) {
        return new Response(err.message, { status: 400 });
      }
    }
    if (!(await entry.setRoom({ room, visibility, label, sealed, ask: names }))) {
      return new Response(`this repo already lists ${MAX_REPO_ROOMS} rooms`, { status: 409 });
    }
    this.sql.exec(`INSERT OR IGNORE INTO repos (repo_key) VALUES (?)`, repoKey);
    return Response.json({ ok: true });
  }

  // Every repo entry of this room keeps no invite from now on.
  async clearRepoInvites() {
    const room = this.meta("room_id");
    if (!room) return;
    for (const { repo_key } of this.sql.exec(`SELECT repo_key FROM repos`).toArray()) {
      await this.env.DIRECTORY.getByName(`repo:${repo_key}`).clearInvite(room, this.visibility());
    }
  }

  // POST /rooms/:room/redeem { ticket, member, name }
  // A private room's one-time invite admits the member secret that redeems
  // it. The same secret may redeem it again (a join retried under another
  // name); anyone else is refused.
  async redeem(request) {
    let body, secretHash, name;
    try {
      body = await request.json();
      secretHash = await sha256(validateMemberSecret(body?.member));
      name = validateName(body?.name);
    } catch (err) {
      return new Response(err instanceof ProtocolError ? err.message : "bad request", { status: 400 });
    }
    if (typeof body?.ticket !== "string" || body.ticket.length < 32 || body.ticket.length > 128) {
      return new Response("not an invite to this room", { status: 403 });
    }
    const ticketHash = await sha256(body.ticket);
    const late = this.tooLate();
    if (late) return late;
    const row = this.sql.exec(`SELECT * FROM tickets WHERE hash = ?`, ticketHash).toArray()[0];
    if (!row) return new Response("not an invite to this room", { status: 403 });
    if (row.redeemed_by && !safeEqual(row.redeemed_by, secretHash)) {
      return new Response("this invite was already used; ask for a new one", { status: 410 });
    }
    if (!row.redeemed_by && Date.now() > row.expires_at) {
      const hours = Math.round((row.expires_at - row.created_at) / (60 * 60 * 1000));
      return new Response(`this invite expired (they last ${hours} hours); ask for a new one`, { status: 410 });
    }
    if (!row.redeemed_by) {
      this.sql.exec(`UPDATE tickets SET redeemed_by = ?, redeemed_name = ?, redeemed_at = ? WHERE hash = ?`, secretHash, name, Date.now(), row.hash);
      await this.env.DIRECTORY.getByName(`code:${row.lookup}`).retire("this invite was already used; ask for a new one");
      const ended = this.tooLate();
      if (ended) return ended;
    }
    this.sql.exec(`INSERT OR IGNORE INTO admitted (secret_hash, via, at) VALUES (?, 'invite', ?)`, secretHash, Date.now());
    return Response.json({ ok: true });
  }

  // Whether a member secret holds a name in this room, or signed in from
  // a device of one that does.
  isMemberSecret(secretHash) {
    if (this.sql.exec(`SELECT 1 FROM members WHERE secret_hash = ?`, secretHash).toArray().length) return true;
    return this.sql.exec(`SELECT 1 FROM devices WHERE secret_hash = ?`, secretHash).toArray().length > 0;
  }

  async init(tokenHash, creatorHash = null, visibility = null, kind = null, expiresAt = null, needsPass = false, ownerKey = null, keepDays = null) {
    const existing = this.sql.exec(`SELECT value FROM meta WHERE key = 'token_hash'`).toArray();
    if (existing.length > 0) throw new Error("room already exists");
    this.sql.exec(`INSERT INTO meta (key, value) VALUES ('token_hash', ?)`, tokenHash);
    if (creatorHash) this.sql.exec(`INSERT INTO meta (key, value) VALUES ('creator_hash', ?)`, creatorHash);
    if (visibility) this.sql.exec(`INSERT INTO meta (key, value) VALUES ('visibility', ?)`, visibility);
    if (kind === "share") this.sql.exec(`INSERT INTO meta (key, value) VALUES ('kind', 'share')`);
    if (needsPass) this.sql.exec(`INSERT INTO meta (key, value) VALUES ('needs_pass', '1')`);
    if (ownerKey) this.sql.exec(`INSERT INTO meta (key, value) VALUES ('owner_key', ?)`, ownerKey);
    if (keepDays) this.sql.exec(`INSERT INTO meta (key, value) VALUES ('keep_days', ?)`, String(keepDays));
    if (expiresAt) {
      this.sql.exec(`INSERT INTO meta (key, value) VALUES ('expires_at', ?)`, String(expiresAt));
      await this.setNextAlarm();
    }
    // A private room's creator is its first admitted member.
    if (visibility === "private" && creatorHash) this.sql.exec(`INSERT INTO admitted (secret_hash, via, at) VALUES (?, 'creator', ?)`, creatorHash, Date.now());
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === "POST" && url.pathname.endsWith("/close")) return this.close(request);
    if (this.isOver()) await this.finish();
    // A closed coffeehouse lets nobody in and keeps nothing to read. One kept
    // after its end lets nobody in either.
    if (this.meta("closed_at")) return this.turnAway(request);
    if (this.isOver()) return this.readEnded(request);
    if (MESSAGES_PATH.test(url.pathname)) return this.messagesWhileOpen(request);
    if (hasOwner(this)) {
      const stopped = await guard(this, request);
      if (stopped) return stopped;
    }
    if (request.method === "POST" && url.pathname.endsWith("/sign-in")) return this.signIn(request);
    if (request.method === "POST" && url.pathname.endsWith("/leave")) return this.leave(request);
    if (request.method === "POST" && url.pathname.endsWith("/codes")) return this.addCode(request);
    if (request.method === "POST" && url.pathname.endsWith("/redeem")) return this.redeem(request);
    if (url.pathname.startsWith("/repos/")) return this.repoEntry(request);
    if (request.method === "GET" && url.pathname.includes("/badge/")) return this.badge(url);
    // Whoever may read a shared session's page may read what it published,
    // and nobody else.
    if (request.method === "GET" && (url.pathname.endsWith("/snapshot") || ARTIFACT_PATH.test(url.pathname))) {
      const refused = await this.readRefusal(request);
      if (refused) return refused;
      if (this.needsPass()) return uncached(url.pathname.endsWith("/snapshot") ? this.getSnapshot() : await artifacts(this, request));
    }
    if (url.pathname.endsWith("/snapshot")) return request.method === "POST" ? this.putSnapshot(request) : this.getSnapshot();
    if (ARTIFACT_PATH.test(url.pathname)) return artifacts(this, request);
    const stored = this.sql.exec(`SELECT value FROM meta WHERE key = 'token_hash'`).toArray();
    if (stored.length === 0) return new Response("no such room", { status: 404 });

    const credentials = credentialsFrom(request);
    const tokenHash = await sha256(credentials.token);
    // A token that was never this room's is refused before anything else.
    if ((await this.tokenRefusal(tokenHash, null))?.reason === "wrong room token") {
      return new Response("wrong room token", { status: 403 });
    }

    let name, secretHash;
    try {
      name = validateName(credentials.name);
      secretHash = await sha256(validateMemberSecret(credentials.member));
    } catch (err) {
      return new Response(err.message, { status: 400 });
    }
    const refused = await this.tokenRefusal(tokenHash, secretHash);
    if (refused) return new Response(refused.reason, { status: refused.status });

    const closed = this.privateRefusal(secretHash);
    if (closed) return new Response(closed, { status: 403 });

    // Visitors of a share that can have an owner never get its maker's name.
    if (hasOwner(this) && !this.isCreator(secretHash)) {
      const why = nameRefusal(this, name);
      if (why === "early") return new Response("whoever shared this session hasn't connected yet; try again soon", { status: 403 });
      if (why) return new Response(`the name "${name}" is taken in this room (or looks too much like one that is); pick another`, { status: 409 });
    }

    // A name belongs to the first member secret that used it, or, once
    // signed in, to a GitHub account and the devices it signed in from.
    // Compared by skeleton so lookalikes ("Will" vs "WiIl") count as
    // the same name.
    const skeleton = nameSkeleton(name);
    const row = this.memberRow(skeleton);
    const verdict = admit(
      { requireSignIn: this.requireSignIn(), row, secretHash, device: this.deviceRow(secretHash) },
      safeEqual,
    );
    if (!verdict.ok) {
      const reason =
        verdict.status === 409
          ? `the name "${name}" is taken in this room (or looks too much like one that is); pick another`
          : verdict.reason;
      return new Response(reason, { status: verdict.status });
    }
    if (this.stopped()) return this.turnAway(request);
    this.keepName(name, secretHash, row);
    // Every name whoever made a share that can have an owner has used in it
    // stays theirs (share-owner.js).
    if (hasOwner(this) && this.isCreator(secretHash)) noteHost(this, name);
    const login = verdict.signedIn ? row.login : null;
    const githubId = verdict.signedIn ? row.github_id : null;

    // The same member may hold several connections at once (two Claude
    // sessions in one folder, or a reconnect before the old socket is gone).
    // They all stay; presence lists the name once.

    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    await this.welcome(server, { ...this.askedFor(request), name, login, githubId, secretHash, tokenHash, claim: verdict.claim });
    return new Response(null, { status: 101, webSocket: client });
  }

  // A name someone was found to hold (row), or claims now (no row).
  keepName(name, secretHash, row) {
    const skeleton = nameSkeleton(name);
    if (!row) this.sql.exec(`INSERT INTO members (name, secret_hash) VALUES (?, ?)`, skeleton, secretHash);
    // The name as this member types it, for when someone else adds them to
    // a room by a name typed another way ("priya" for "Priya").
    if (row?.display !== name) this.sql.exec(`UPDATE members SET display = ? WHERE name = ?`, name, skeleton);
  }

  // What a connection's address asks for, apart from who it is.
  askedFor(request) {
    const url = new URL(request.url);
    // The room id rides on the socket so sent messages can be counted
    // against it; the Durable Object isn't told its own name.
    const room = url.pathname.match(/^\/rooms\/([^/]+)\/ws$/)?.[1] ?? null;
    // A client can ask to be left out of the usage counts (count=0): its seat
    // is then never recorded, connecting or sending.
    const counted = url.searchParams.get("count") !== "0";
    // The install it says it is, counted alongside the seat: every agent and
    // name in one Coffeehouse folder is one install. Its install_init is
    // stored once; the agent and version it connects with are its
    // plugin_installed and plugin_updated; each approved send is a
    // message_sent. Never kept for a client that opted out, or one from
    // before install ids.
    const install = counted ? installFrom(url.searchParams) : null;
    // A client that knows about the rooms inside a coffeehouse asks for
    // them (rooms=1). One that doesn't gets exactly what it always got.
    const inner = url.searchParams.get("rooms") === "1";
    return { room, counted, inner, ...(install && { install }) };
  }

  // Lets a connection in, under a name that is kept for it; claim: since now.
  // passEnds: when its pass does, in a share that needs them; rev, can: what
  // that pass says (access.js).
  async welcome(server, { name, login = null, githubId = null, secretHash, tokenHash, claim, room, counted, inner, install, passEnds, rev, can }) {
    const skeleton = nameSkeleton(name);
    // connectedAt: for the sweep, until the first ping. activeAt: when this
    // session last had a turn; none yet, so a new connection starts idle.
    // synced: the rooms it has asked to be caught up in (owesSync).
    server.serializeAttachment({ name, login, githubId, room, counted, ...(install && { install }), connectedAt: Date.now(), activeAt: 0, synced: [], secretHash, tokenHash, ...(inner && { rooms: true }), ...(passEnds && { passEnds, rev, can }) });
    server.send(JSON.stringify(await this.roomFrame(secretHash, tokenHash, { name, githubId, login })));
    if (inner) server.send(JSON.stringify(this.roomsFrame(skeleton, secretHash)));
    if (hasOwner(this)) tellAccess(this, [server]);
    if (room && counted) void record(this.metrics.seatActive(room, skeleton));
    if (install) void record(this.noteInstall(skeleton, install.id));
    if (install) {
      // How the install arrived, decided once, by its first connection (its
      // install_init is stored once): under a name new to this coffeehouse,
      // or under one already in it, so its person was here before it. Its
      // plugin events are worked out once that is stored, so they read the
      // decision whichever connection made it.
      // One install's connections here are recorded in the order they came,
      // so its first decides even when a second (another session, a quick
      // reconnect) arrives before the first is written.
      const arrivedAs = claim ? "new" : "member";
      this.installWrites ??= new Map();
      const before = this.installWrites.get(install.id) ?? Promise.resolve();
      const written = before
        .then(() => this.metrics.eventRecorded({ event: "install_init", install: install.id, eventTimestamp: install.installedOn, eventTimezone: install.timezone, arrivedAs, serverVersion: install.version ?? null, pluginVersion: install.pluginVersion ?? null }))
        .then(() => this.metrics.installSeen({ install: install.id, agent: install.agent ?? null, version: install.version ?? null, pluginVersion: install.pluginVersion ?? null, eventTimezone: install.currentTimezone ?? install.timezone }));
      const settled = record(written);
      this.installWrites.set(install.id, settled);
      void settled.finally(() => {
        if (this.installWrites.get(install.id) === settled) this.installWrites.delete(install.id);
      });
    }
    // A new name in this coffeehouse: the install joined its main room. The
    // first from the device that made the coffeehouse also started it. A
    // coffeehouse is made only here, so a relay move can't look like one.
    if (claim) {
      const creator = this.meta("creator_hash");
      if (creator && safeEqual(creator, secretHash)) this.installEvent({ install, counted, room }, "house_created");
      this.installEvent({ install, counted, room }, "room_joined", { roomVisibility: this.visibility() }, { rid: null, name: skeleton });
    }
    await this.scheduleSweep();
    this.broadcastPresence();
  }

  async webSocketMessage(ws, raw) {
    if (this.stopped()) return this.finish();
    // A dropped connection is finished, and one with too much waiting for it
    // soon is.
    if (this.isGone(ws) || this.isClogged(ws)) return;
    if (passDue(ws.deserializeAttachment()) != null && !(await passFrame(this, ws, raw))) return;
    if (this.stopped()) return this.finish();
    if (hasOwner(this) && (await ownerFrames(this, ws, raw))) return;
    if (this.stopped()) return this.finish();
    const { name, login, githubId, room, counted, install, owner } = ws.deserializeAttachment();
    let frame;
    try {
      frame = parseClientFrame(raw);
    } catch (err) {
      if (!(err instanceof ProtocolError)) throw err;
      ws.send(JSON.stringify({ type: "error", error: err.message }));
      return;
    }

    // A share that can have an owner stays with whoever made it: that owner's
    // passes would go on to manage someone else's session.
    if ((frame.type === "hand_over" || frame.type === "require_sign_in") && hasOwner(this)) {
      ws.send(JSON.stringify({ type: "error", error: "a share that takes passes can't be handed over or moved to GitHub sign-in" }));
      return;
    }

    // Anything about a room inside this coffeehouse. A connection that never
    // asked for rooms is answered as a relay from before them would.
    if (frame.type === "rooms" || frame.type === "room_create" || frame.type === "room_join" || frame.type === "room_leave" || frame.room !== undefined) {
      if (ws.deserializeAttachment().rooms !== true) {
        ws.send(JSON.stringify({ type: "error", error: "this connection didn't ask for rooms; update the Coffeehouse plugin" }));
        return;
      }
      return this.innerFrame(ws, frame);
    }

    if (BOARD_FRAMES.includes(frame.type)) return this.boardFrame(ws, frame);

    if (frame.type === "sync") {
      this.startSync(ws, null, frame.since);
      return;
    }

    if (frame.type === "read") {
      // The name is the connection's own, never the client's say. A mark only
      // moves forward, and never past the last stored message.
      const seq = Math.min(frame.seq, this.lastSeq());
      const prev = this.sql.exec(`SELECT seq FROM reads WHERE name = ?`, name).toArray();
      if (prev.length && prev[0].seq >= seq) return;
      this.sql.exec(`INSERT OR REPLACE INTO reads (name, seq) VALUES (?, ?)`, name, seq);
      const wire = JSON.stringify({ type: "read", name, seq });
      this.sendAll(wire, (s) => !this.leftToSync(s, null));
      return;
    }

    // This device's public key, sealed by the client (room-keys.js). Kept
    // without a word back: a notice would answer whatever else the client
    // is waiting on.
    if (frame.type === "key") {
      const a = ws.deserializeAttachment();
      publishKey(this.sql, { secretHash: a.secretHash, skeleton: nameSkeleton(name), kid: frame.kid, pub: frame.pub, now: Date.now() });
      return;
    }

    // A member's public keys, for wrapping a private room's key for them,
    // and whether that name is a member at all (none to wrap for either way).
    if (frame.type === "keys") {
      const skeleton = nameSkeleton(frame.name);
      ws.send(JSON.stringify({ type: "keys", name: frame.name, keys: keysOf(this.sql, skeleton), member: this.memberRow(skeleton) !== null }));
      return;
    }

    // One of the guide's events, for the usage counts: recorded against this
    // connection's install, never for someone who opted out. Silent.
    if (frame.type === "event") {
      this.installEvent({ install, counted, room }, frame.event, { detail: frame.detail, pluginVersion: frame.pluginVersion });
      return;
    }

    // The character this member picked, sealed by the client: kept on their
    // member row and shown in presence. Silent, like "key".
    if (frame.type === "look") {
      const skeleton = nameSkeleton(name);
      if ((this.memberRow(skeleton)?.look ?? null) === frame.look) return;
      this.sql.exec(`UPDATE members SET look = ? WHERE name = ?`, frame.look, skeleton);
      this.broadcastPresence();
      return;
    }

    if (frame.type === "active") {
      // This session had a turn. The room is told only when that changes who
      // is active; the sweep tells it when someone goes idle.
      const a = ws.deserializeAttachment();
      const now = Date.now();
      ws.serializeAttachment({ ...a, activeAt: turnTime(a.activeAt, frame.ago, now) });
      if (this.activeNow(now) !== this.meta("active_shown")) this.broadcastPresence();
      return;
    }

    if (frame.type === "make_private") {
      const { secretHash } = ws.deserializeAttachment();
      if (!this.isCreator(secretHash)) {
        ws.send(JSON.stringify({ type: "error", error: "only the room's creator can make it private" }));
        return;
      }
      if (this.visibility() === "private") {
        ws.send(JSON.stringify({ type: "notice", text: "This room is already private." }));
        return;
      }
      this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('visibility', 'private')`);
      const now = Date.now();
      for (const table of ["members", "devices"]) {
        for (const { secret_hash } of this.sql.exec(`SELECT secret_hash FROM ${table}`).toArray()) {
          this.sql.exec(`INSERT OR IGNORE INTO admitted (secret_hash, via, at) VALUES (?, 'before private', ?)`, secret_hash, now);
        }
      }
      await this.retireCodes(MADE_PRIVATE);
      await this.clearRepoInvites();
      for (const peer of this.live()) {
        if (peer.deserializeAttachment().apart) continue;
        this.sendTo(peer, JSON.stringify({ type: "notice", text: `${name} made this room private. Everyone in it stays in; each new invite works once.` }));
      }
      await this.broadcastRoom();
      return;
    }

    if (frame.type === "rotate") {
      const { secretHash } = ws.deserializeAttachment();
      if (!this.isCreator(secretHash)) {
        ws.send(JSON.stringify({ type: "error", error: "only the room's creator can rotate its invite" }));
        return;
      }
      if (this.visibility() === "private") {
        ws.send(JSON.stringify({ type: "error", error: "a private room has no standing invite to rotate" }));
        return;
      }
      const current = this.meta("token_hash");
      // The README badge's URL is derived from the token: pin it first, so
      // published badges keep working.
      if (!this.meta("badge_key")) this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('badge_key', ?)`, await badgeKey(current));
      this.sql.exec(`INSERT OR IGNORE INTO former_tokens (hash, until) VALUES (?, ?)`, current, Date.now());
      this.sql.exec(`UPDATE meta SET value = ? WHERE key = 'token_hash'`, frame.tokenHash);
      await this.retireCodes(ROTATED);
      try {
        await this.clearRepoInvites();
      } catch (err) {
        console.error(`clearing repo invites failed: ${err?.message ?? err}`);
      }
      for (const peer of this.live()) {
        if (peer.deserializeAttachment().apart) continue;
        this.sendTo(peer, JSON.stringify({ type: "notice", text: `${name} changed this room's invite` }));
      }
      await this.broadcastRoom();
      return;
    }

    if (frame.type === "hand_over") {
      await this.handOverFrame(ws, frame);
      return;
    }

    if (frame.type === "invites") {
      const rows = this.sql.exec(`SELECT created_by, expires_at, redeemed_name, redeemed_at FROM tickets ORDER BY created_at DESC LIMIT 100`).toArray();
      const invites = rows.map((r) => ({ createdBy: r.created_by, expiresAt: r.expires_at, usedBy: r.redeemed_name ?? null, usedAt: r.redeemed_at ?? null }));
      ws.send(JSON.stringify({ type: "invites", invites }));
      return;
    }

    if (frame.type === "require_sign_in") {
      if (githubId == null) {
        ws.send(JSON.stringify({ type: "error", error: "sign in with GitHub first (the verify command); then you can require it" }));
        return;
      }
      if (!this.isOwner(githubId, login)) {
        ws.send(JSON.stringify({ type: "error", error: "only the room's owner (its creator) or a relay admin can require sign-in" }));
        return;
      }
      if (this.requireSignIn()) {
        ws.send(JSON.stringify({ type: "notice", text: "This room already requires GitHub sign-in." }));
        return;
      }
      this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('require_sign_in', '1')`);
      this.closeWhere((a) => a.githubId == null, 4001, "this room now requires GitHub sign-in; sign in with the verify command");
      ws.send(JSON.stringify({ type: "notice", text: `This room now requires GitHub sign-in. Members who haven't signed in are disconnected until they do.` }));
      this.broadcastPresence();
      return;
    }

    if (frame.type === "remove") {
      if (!this.requireSignIn()) {
        ws.send(JSON.stringify({ type: "error", error: "removing someone only holds in a room that requires GitHub sign-in; require it first" }));
        return;
      }
      if (!this.isOwner(githubId, login)) {
        ws.send(JSON.stringify({ type: "error", error: "only the room's owner (its creator) or a relay admin can remove members" }));
        return;
      }
      const skeleton = nameSkeleton(frame.name);
      const target = this.memberRow(skeleton);
      if (!target) {
        ws.send(JSON.stringify({ type: "error", error: `nobody named "${frame.name}" in this room` }));
        return;
      }
      if (target.github_id === githubId) {
        ws.send(JSON.stringify({ type: "error", error: "you can't remove yourself" }));
        return;
      }
      if (this.isOwner(target.github_id, target.login)) {
        ws.send(JSON.stringify({ type: "error", error: `${frame.name} is an owner of this room and can't be removed` }));
        return;
      }
      if (target.github_id != null) {
        this.sql.exec(
          `INSERT OR REPLACE INTO removed (github_id, login, by_login, ts) VALUES (?, ?, ?, ?)`,
          target.github_id,
          target.login,
          login,
          Date.now(),
        );
        this.sql.exec(`DELETE FROM devices WHERE github_id = ?`, target.github_id);
        this.sql.exec(`DELETE FROM members WHERE github_id = ?`, target.github_id);
      }
      dropName(this.sql, skeleton);
      this.forgetInstalls(skeleton);
      this.sql.exec(`DELETE FROM members WHERE name = ?`, skeleton);
      // Out of the coffeehouse is out of every room in it.
      const followed = this.sql.exec(`SELECT 1 FROM room_members WHERE name = ?`, skeleton).toArray().length > 0;
      this.sql.exec(`DELETE FROM room_members WHERE name = ?`, skeleton);
      if (followed) this.broadcastRooms();
      this.closeWhere(
        (a) => nameSkeleton(a.name) === skeleton || (target.github_id != null && a.githubId === target.github_id),
        4003,
        `removed from this room by ${login}`,
      );
      const who = target.login ? `${frame.name} (GitHub ${target.login})` : frame.name;
      ws.send(JSON.stringify({ type: "notice", text: `Removed ${who}. They can't connect or sign in to this room again.` }));
      this.freeBoard();
      this.broadcastPresence();
      return;
    }

    // frame.type === "send"
    const dup = this.sql.exec(`SELECT seq, sender, sender_login, ts, cid, payload, by_owner, can, rev FROM messages WHERE cid = ?`, frame.id).toArray();
    if (dup.length > 0) {
      // A resend after a reconnect: echo the stored copy so the sender learns its seq.
      if (!this.leftToSync(ws, null, dup[0].seq)) this.sendTo(ws, JSON.stringify(toWire(dup[0])));
      return;
    }
    // One seat sending faster than a person approves messages is a client
    // gone wrong, or abuse. The message is refused, not dropped silently, and
    // the refusal names it (id), so the client tells the person that send
    // didn't go. Older clients ignore the id.
    if (!(await allowed(this.env.LIMIT_SENDS, `${room ?? "room"}:${nameSkeleton(name)}`))) {
      ws.send(JSON.stringify({ type: "error", error: "sending too fast; wait a minute and send again", id: frame.id }));
      return;
    }
    if (this.shutOut(ws)) return;
    const count = this.sql.exec(`SELECT COUNT(*) AS n FROM messages`).one().n;
    if (count >= MAX_MESSAGES_PER_ROOM) {
      ws.send(JSON.stringify({ type: "error", error: "room is full; start a new room", id: frame.id }));
      return;
    }
    // Read now, not when the frame came: the pass may have been renewed since.
    const { can = null, rev = null } = owner === true ? {} : ws.deserializeAttachment();
    const row = this.sql
      .exec(
        `INSERT INTO messages (sender, sender_login, ts, cid, payload, by_owner, can, rev) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING seq, sender, sender_login, ts, cid, payload, by_owner, can, rev`,
        name,
        login ?? null,
        Date.now(),
        frame.id,
        frame.payload,
        owner === true ? 1 : null,
        can,
        rev,
      )
      .one();
    const wire = JSON.stringify(toWire(row));
    this.sendAll(wire, (s) => !this.leftToSync(s, null, row.seq));
    // A seat that opted out is never counted. Sockets from before the counts
    // carry no room; they're counted once they reconnect.
    if (room && counted !== false) void record(this.metrics.seatActive(room, nameSkeleton(name), { messages: 1 }));
    if (frame.event === "message_sent") {
      this.installEvent({ install, counted, room }, "message_sent", { sentBy: frame.sentBy, agent: install?.agent, roomVisibility: this.visibility(), pluginVersion: frame.pluginVersion }, { rid: null, name: nameSkeleton(name), messages: row.seq - 1 });
    }
  }

  async webSocketClose(ws) {
    try {
      ws.close();
    } catch {
      // Already closed, by the sweep or an owner.
    }
    await this.left(ws);
  }

  async webSocketError(ws) {
    await this.left(ws);
  }

  async left(ws) {
    // One that never got in was never there.
    if (!ws.deserializeAttachment()?.waiting) this.broadcastPresence(ws);
    if (!this.live(ws).length) await this.setNextAlarm(ws);
  }

  // The creator offers the house to one member, and it moves only when that
  // member accepts from their own connection (see offeredTo). Each answer goes to the
  // sender alone; what everyone sees is a handed_over frame and fresh room
  // frames, never a notice, which a plugin would take as the answer to its
  // own pending owner action.
  async handOverFrame(ws, frame) {
    const { name, secretHash } = ws.deserializeAttachment();
    const refuse = (error) => ws.send(JSON.stringify({ type: "error", error }));
    const tell = (text) => ws.send(JSON.stringify({ type: "notice", text }));
    const setMeta = (key, value) => this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)`, key, JSON.stringify(value));
    const clear = (key) => this.sql.exec(`DELETE FROM meta WHERE key = ?`, key);

    if (frame.action === "offer" || frame.action === "cancel") {
      if (!this.isCreator(secretHash)) return refuse("only the coffeehouse's creator can hand it over");
      if (frame.action === "cancel") {
        if (!this.handOver()) return refuse("there's no offer to cancel");
        clear("hand_over");
        tell("Offer cancelled.");
        return this.broadcastRoom();
      }
      const to = nameSkeleton(frame.name);
      const member = this.memberRow(to);
      if (!member) return refuse(`nobody named "${frame.name}" in this coffeehouse`);
      if (to === nameSkeleton(name)) return refuse("you already have it");
      // The creator at the time rides along, so an offer outlives no change
      // of creator: accept checks it still holds. So does the member's
      // identity, so the offer follows them and not whoever has the name.
      setMeta("hand_over", {
        to,
        toName: frame.name,
        from: name,
        at: Date.now(),
        creator: this.meta("creator_hash"),
        memberSecret: member.secret_hash,
        memberGithubId: member.github_id ?? null,
      });
      clear("hand_over_declined");
      tell(`Offered this coffeehouse to ${frame.name}. It's theirs once they accept; you can cancel until then.`);
      return this.broadcastRoom();
    }

    // accept or decline: only from the offered member's own connection, and
    // every refusal reads the same, so it tells nobody else about the offer.
    const offer = this.handOver();
    const none = "there's no offer for you, or it expired";
    if (!offer || !this.offeredTo(offer, name, secretHash)) return refuse(none);
    if (frame.action === "decline") {
      clear("hand_over");
      setMeta("hand_over_declined", { by: offer.toName, at: Date.now() });
      tell("Declined.");
      return this.broadcastRoom();
    }
    const creator = this.meta("creator_hash");
    if (!creator || !offer.creator || !safeEqual(creator, offer.creator)) {
      clear("hand_over");
      return refuse(none);
    }
    // The accepting device becomes creator, as the device that starts a house
    // is. Ownership follows the member's GitHub account when they have one;
    // with none, the existing rule makes the creator's first sign-in owner.
    const githubId = this.memberRow(offer.to)?.github_id ?? null;
    const at = Date.now();
    this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('creator_hash', ?)`, secretHash);
    setMeta("owners", githubId != null ? [githubId] : []);
    clear("hand_over");
    clear("hand_over_declined");
    setMeta("handed_over", { from: offer.from, to: offer.toName, at });
    this.sendAll(JSON.stringify({ type: "handed_over", from: offer.from, to: offer.toName, at }));
    tell("This coffeehouse is yours now.");
    return this.broadcastRoom();
  }

  // What is said, to everyone here to hear it: not to an owner's browser that
  // came only to manage the share. to: which connections, when not all.
  sendAll(wire, to = () => true) {
    for (const s of this.live()) {
      if (!s.deserializeAttachment().apart && to(s)) this.sendTo(s, wire);
    }
  }

  broadcastPresence(leaving) {
    const sockets = this.live(leaving);
    const { members, signedIn, active } = presenceOf(this.people(leaving).map((s) => s.deserializeAttachment()), Date.now());
    // What the room was last told about who is active, so the sweep can
    // tell when time alone has changed it. Written only when it changes.
    const shown = JSON.stringify([...active].sort());
    if (shown !== this.meta("active_shown")) this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('active_shown', ?)`, shown);
    // Each listed member's sealed look, when they picked one. Left out when
    // nobody did, so the frame is what it always was.
    const looks = {};
    for (const m of members) {
      const look = this.memberRow(nameSkeleton(m))?.look;
      if (look) looks[m] = look;
    }
    const wire = JSON.stringify({ type: "presence", members, signedIn, requireSignIn: this.requireSignIn(), active, ...(Object.keys(looks).length && { looks }), ...ownerHere(this, sockets.map((s) => s.deserializeAttachment())), ...mayChange(this), ...fullAccess(this) });
    for (const s of sockets) this.sendTo(s, wire);
  }
}

// Counting must never hold up or break the room: a failed write is logged
// (visible in `wrangler tail`) and the message still goes through.
function record(promise) {
  return promise.catch((err) => console.error("metrics write failed:", err?.message ?? err));
}

function joined(parts) {
  const all = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
}

// What a pass opened isn't kept by the browser, to be read without one later.
function uncached(response) {
  response.headers.set("Cache-Control", "no-store");
  return response;
}

function toWire(row) {
  // `room` only on a message from a room inside the coffeehouse: a main-room
  // message is the frame it always was.
  const wire = { type: "msg", ...(row.rid && { room: row.rid }), seq: row.seq, from: row.sender, ts: row.ts, id: row.cid, payload: row.payload };
  // The sender's GitHub login when they were signed in: the relay vouches
  // for it, the ciphertext can't.
  if (row.sender_login) wire.login = row.sender_login;
  // From the owner's browser, which goes by the maker's name.
  if (row.by_owner) wire.owner = true;
  // What the pass it was sent with says, never the sender (access.js).
  if (row.can) wire.can = row.can;
  if (row.rev) wire.rev = row.rev;
  return wire;
}
