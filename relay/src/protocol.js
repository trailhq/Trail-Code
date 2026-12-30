// Wire protocol between Coffeehouse clients and the relay.
//
// The relay never sees message contents: `payload` is ciphertext made by the
// clients with a key the relay never receives. The relay only checks shapes,
// sizes and the room token, stores frames in order, and fans them out.
//
// Client -> relay frames:
//   { type: "send", id, payload }   id: client message id (for de-dup), payload: ciphertext string
//   { type: "sync", since }         ask for every stored message with seq > since
//     Sent on opening, and for each room inside once in it: until then nothing
//     said there is passed on, for a client keeps only the newest seq it has.
//     One that never asks gets what was said meanwhile a little later.
//   { type: "read", seq }           I have read every message up to seq
//   send, sync and read take an optional `room`: the id of a room inside
//   this coffeehouse (see "Rooms inside a coffeehouse" below). Without it
//   they are about the main room, as they always were.
//   { type: "room_create", rid, meta, visibility? }
//                                   start a room inside this coffeehouse; meta
//                                   is ciphertext (its name), like a payload
//   { type: "room_join", room }     follow a room: its messages reach me
//   { type: "room_leave", room }    stop following it
//   { type: "room_archive", room }  the room's creator, or the coffeehouse's
//                                   creator or owner: hide it from every list;
//                                   its name stays taken (listed in `archived`)
//   { type: "rooms" }               ask for the rooms list again
//   { type: "active", ago? }        this session just had a turn (ago: or that
//                                   many ms ago, after a reconnect); sent at
//                                   most once a minute
//   { type: "require_sign_in" }     owner only: from now on, only GitHub-signed-in
//                                   members may connect
//   { type: "remove", name }        owner only: drop a member and their account
//   { type: "make_private" }        creator only: from now on only members
//                                   admitted with a one-time invite may join;
//                                   everyone in the room stays in
//   { type: "invites" }             ask for a private room's invites
//   { type: "rotate", tokenHash }   creator only, public rooms: a new room
//                                   token (its hash); members carry on, the
//                                   old token and codes admit nobody new
//   { type: "room_add", room, name, keys? }
//                                   someone in a room adds another member of
//                                   the coffeehouse to it; a private room's
//                                   key comes wrapped for each of their
//                                   devices: keys: [{ kid, box }]
//   { type: "key", kid, pub }       this device's public key, sealed with the
//                                   coffeehouse key and bound to the name; kid
//                                   names it. Sent on connect, kept per device
//   { type: "keys", name }          ask for a member's public keys
//   { type: "look", look }          the character this member picked, sealed
//                                   with the coffeehouse key; null clears it
//   The four above go only to a relay whose `rooms` frame lists them in
//   `features` ("add", "private", "look"): an older relay answers them with
//   an error.
//   { type: "event", event, detail? }
//                                   one of the guide's events (GUIDE_EVENTS),
//                                   for the usage counts: the relay records it
//                                   against the connection's install. Sent only
//                                   to a relay listing "events", and never by
//                                   someone who opted out of the counts
//   { type: "board" }               ask for the coffeehouse's boards (board.js),
//                                   and to be told of each change from now
//   { type: "board_put", id, record, version, state, board?, assignee?, payload?, reason? }
//                                   add a record (version 0) or change the one
//                                   with that id, as it was at that version.
//                                   state: open, assigned (to assignee), done
//                                   or closed; board: the one it goes on, left
//                                   out where it stays (a new one: the first);
//                                   payload: its words, sealed, left out where
//                                   they stay; reason: why it was closed, sealed
//   { type: "board_remove", id, record, version }
//                                   take one off
//   { type: "board_name", id, board, version, payload }
//                                   make a board (version 0) or name one again;
//                                   payload: its name, sealed
//   { type: "board_drop", id, board, version }
//                                   take a board off: what is on it goes to the
//                                   first one, "general", which stays
//   The board frames go only to a relay listing "board".
//   { type: "pass", pass, token? }  only in a share that needs passes: the
//                                   first message, or a renewal (passes.js)
//   { type: "owner", id, action, name? }
//                                   only with an owner's pass: something asked
//                                   of whoever made the share, who answers with
//                                   { type: "owner_answer", id, ok, reason? }
//                                   (share-owner.js)
//   { type: "may_change", names }   from whoever made such a share: who may
//                                   make changes now, for presence to show
//   { type: "full_access", state }  from whoever made such a share: whether full
//                                   access is on there, for presence to show
//                                   (access.js)
//
// Relay -> client frames:
//   { type: "msg", seq, from, ts, id, payload, login? }
//                                   login: the sender's GitHub account, when
//                                   they were signed in
//   { type: "presence", members, signedIn, requireSignIn, active? }
//                                   names of everyone connected right now;
//                                   signedIn maps a name to its GitHub login;
//                                   active: the members with a turn in the
//                                   last 10 minutes (the rest are idle). A
//                                   relay from before activity leaves it out,
//                                   and a client sends "active" frames only
//                                   to a relay whose presence carries it
//   { type: "read", name, seq }     name has read every message up to seq
//                                   (after each sync, one per member who has)
//   { type: "error", error, id? }   id: the send it refuses, when it is about one
//   { type: "notice", text }        the outcome of require_sign_in or remove
//   { type: "room", visibility, creator, badgeKey, tokenCurrent }
//                                   on connect and after a change: whether the
//                                   room is public or private, whether this
//                                   connection is its creator, its badge key,
//                                   and whether this connection's token is the
//                                   current one (false after a rotation)
//   { type: "invites", invites: [{ createdBy, expiresAt, usedBy, usedAt }] }
//                                   a private room's invites, by name
//   { type: "pass", expiresAt, now }
//                                   a pass was taken, and when it ends
//   { type: "board", first, last, records, boards?, ended? }
//                                   the boards, in parts: every unfinished
//                                   record and the newest that ended; boards,
//                                   on the first: all but "general"; ended, on
//                                   the last: { board: { done, closed } }, how
//                                   many of each
//   { type: "board_change", id?, record, ended }, { type: "board_gone", id, record, ended }
//                                   one changed or was taken off; id: the
//                                   request that did it. A refused one is an
//                                   error with that id, a code, and the record
//                                   (or the board) as it stands when that is why
//   { type: "board_named", id?, board, ended }, { type: "board_dropped", id, board, ended }
//                                   a board was made or named again, or taken
//                                   off: what was on it is on "general" now
//   { type: "owner", id, action, name, at }, { type: "owner_result", ... },
//   { type: "owner_answer", ... }   what a share's owner asks (share-owner.js).
//                                   In a share that can have one, presence also
//                                   carries owner: { name, web }, mayChange: [names]
//                                   once the maker has said, and a msg from
//                                   their browser owner: true. Where passes say
//                                   what people may do, a msg also carries the
//                                   sender's can and rev, and presence
//                                   fullAccess once the maker has said
//   { type: "access", rev, can?, people: [{ name, can?, until }] }
//                                   to whoever made such a share alone: who is
//                                   in under the current settings (access.js)
//   { type: "keys", name, keys: [{ kid, pub }], member }
//                                   the answer to "keys": that member's
//                                   devices' sealed public keys (none when
//                                   they have none), and whether the name is
//                                   a member of this coffeehouse
//   presence also carries `looks`: { name: sealed look } for the members
//   listed who picked one; left out when none did.
//
// Rooms inside a coffeehouse. What the relay calls a room (one Durable
// Object, one token, one key, one set of members) is the coffeehouse; its
// message stream is the main room. A connection that asks for them
// (`?rooms=1` on the socket) also gets the rooms inside it:
//   { type: "rooms", rooms: [{ id, meta, visibility, joined, members,
//                              lastSeq, lastTs, epoch, createdBy, key? }],
//     features }
//                                   on connect and whenever the list or who
//                                   follows what changes. features: what this
//                                   relay takes beyond rooms ("add",
//                                   "private", "look"). key: on a private
//                                   room, its key wrapped for this device,
//                                   when someone wrapped it for this device
//   { type: "msg", room, seq, ... } a message in a room this member follows;
//                                   seq counts per room
//   { type: "read", room, name, seq }
// A connection that didn't ask gets none of these, and every frame it does
// get is what it always got.

export const MAX_PAYLOAD_CHARS = 64 * 1024;
export const MAX_NAME_CHARS = 32;
// ASCII letters, digits, space, dot, apostrophe, hyphen, underscore. Names
// reach the reading Claude's context, and ASCII-only rules out lookalikes
// from other scripts (a Cyrillic "а" in place of a Latin "a").
const NAME = /^[A-Za-z0-9 .'_-]{1,32}$/;

// The key a name is owned under. Two names with the same skeleton, such as
// "Sam", "sam", "5am" and "SAm", count as the same name.
export function nameSkeleton(name) {
  return name
    .toLowerCase()
    .replace(/[ .'_-]/g, "")
    .replace(/rn/g, "m")
    .replace(/vv/g, "w")
    .replace(/[1i|]/g, "l")
    .replace(/0/g, "o")
    .replace(/5/g, "s");
}
export const MAX_ID_CHARS = 64;
// A plugin version, as the relay's counts take one (metrics.js).
const PLUGIN_VERSION = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,31}$/;
export const MAX_MESSAGES_PER_ROOM = 10_000;
// Rooms inside one coffeehouse, how long a room's sealed meta may be, and
// how many rooms one member may start in a day. The meta seals a name of 32
// characters at most and a version (about 150 characters once sealed and
// encoded); 1024 leaves room for a field or two more, not for a payload.
export const MAX_INNER_ROOMS = 50;
export const MAX_ROOM_META_CHARS = 1024;
export const MAX_ROOMS_PER_SEAT_PER_DAY = 5;
const INNER_ROOM_ID = /^[a-z0-9]{8,32}$/;

// What this relay takes beyond rooms, listed in the `rooms` frame so a
// client sends these frames only to a relay that knows them.
export const FEATURES = ["add", "private", "look", "events", "board"];

// The guide's events (How to use in the room pane), and the detail each
// takes: one of a few words. guide_open's is how it was opened (the ? in
// the pane's top row); guide_nudge_click's is which Try it.
export const GUIDE_EVENTS = Object.freeze({
  guide_open: Object.freeze(["button"]),
  guide_nudge_click: Object.freeze(["hello", "onboarding", "reviews", "incident", "help", "general"]),
});
// A sealed public key or look: a 32-byte key or a few small numbers, plus a
// name, once sealed and encoded is well under this. A wrapped room key (an
// ephemeral public key, an IV, the key and its tag) is about 125 characters.
export const MAX_SEALED_CHARS = 512;
export const MAX_BOX_CHARS = 256;
// A Board record's title, note and link (1,200 characters, up to four bytes
// each), sealed and encoded.
export const MAX_RECORD_CHARS = 8 * 1024;
const RECORD_ID = /^[A-Za-z0-9_-]{1,40}$/;
// One member's devices that one frame may carry a wrapped key for, and how
// many people one room_add may hold (the plugin sends one at a time).
export const MAX_KEYS_PER_FRAME = 16;
const B64URL = /^[A-Za-z0-9_-]+$/;
const KID = /^[A-Za-z0-9_-]{16,43}$/;

function sealedString(value, what, max = MAX_SEALED_CHARS) {
  if (typeof value !== "string" || value.length === 0 || value.length > max || !B64URL.test(value)) {
    throw new ProtocolError(`${what} is 1 to ${max} base64url characters`);
  }
  return value;
}

export function validateKid(kid) {
  if (typeof kid !== "string" || !KID.test(kid)) throw new ProtocolError("a key id is 16 to 43 base64url characters");
  return kid;
}

// A private room's key, wrapped for one or more devices: [{ kid, box }].
function wrappedKeys(keys) {
  if (!Array.isArray(keys) || keys.length === 0 || keys.length > MAX_KEYS_PER_FRAME) {
    throw new ProtocolError(`keys is a list of 1 to ${MAX_KEYS_PER_FRAME} wrapped keys`);
  }
  const seen = new Set();
  return keys.map((k) => {
    if (k === null || typeof k !== "object") throw new ProtocolError("each wrapped key is { kid, box }");
    const kid = validateKid(k.kid);
    if (seen.has(kid)) throw new ProtocolError("a key id appears twice");
    seen.add(kid);
    return { kid, box: sealedString(k.box, "a wrapped key", MAX_BOX_CHARS) };
  });
}

export function validateInnerRoomId(id) {
  if (typeof id !== "string" || !INNER_ROOM_ID.test(id)) throw new ProtocolError("a room id is 8 to 32 lowercase letters and digits");
  return id;
}

// The optional `room` on send, sync and read: absent means the main room.
const innerRoom = (frame) => (frame.room === undefined || frame.room === null ? {} : { room: validateInnerRoomId(frame.room) });

export class ProtocolError extends Error {}

export const BOARD_FRAMES = ["board", "board_put", "board_remove", "board_name", "board_drop"];
const BOARD_STATES = ["open", "assigned", "done", "closed"];
function boardFrame(frame) {
  if (frame.room !== undefined && frame.room !== null) throw new ProtocolError("a room has no boards of its own yet: they are the whole team room's");
  if (frame.type === "board") return { type: "board" };
  if (typeof frame.id !== "string" || frame.id.length === 0 || frame.id.length > MAX_ID_CHARS) throw new ProtocolError(`${frame.type} needs a string id of 1 to ${MAX_ID_CHARS} characters`);
  if (!Number.isInteger(frame.version) || frame.version < 0) throw new ProtocolError(`${frame.type} needs the version it was made from`);
  const { type, id, record, version, state, board } = frame;
  if (board !== undefined && (typeof board !== "string" || !RECORD_ID.test(board))) throw new ProtocolError("a board's id is 1 to 40 letters, digits, - or _");
  if (type === "board_name" || type === "board_drop") {
    if (board === undefined || board === "general") throw new ProtocolError("the first board keeps its name and stays");
    return { type, id, board, version, ...(type === "board_name" && { payload: sealedString(frame.payload, "a board's name", MAX_SEALED_CHARS) }) };
  }
  if (typeof record !== "string" || !RECORD_ID.test(record)) throw new ProtocolError("a record's id is 1 to 40 letters, digits, - or _");
  if (type === "board_remove") return { type, id, record, version };
  if (!BOARD_STATES.includes(state)) throw new ProtocolError("a record is open, assigned, done or closed");
  const assignee = frame.assignee === undefined || frame.assignee === null ? null : validateName(frame.assignee);
  if (state === "assigned" && assignee === null) throw new ProtocolError("an assigned record needs who it is for");
  if (state === "open" && assignee !== null) throw new ProtocolError("an open record is nobody's");
  if (version === 0 && frame.payload === undefined) throw new ProtocolError("a new record needs its words");
  if (frame.reason !== undefined && state !== "closed") throw new ProtocolError("only a closed record says why");
  return {
    type,
    id,
    record,
    version,
    state,
    assignee,
    ...(board !== undefined && { board }),
    ...(frame.payload !== undefined && { payload: sealedString(frame.payload, "a record's words", MAX_RECORD_CHARS) }),
    ...(frame.reason !== undefined && { reason: sealedString(frame.reason, "why it was closed", MAX_RECORD_CHARS) }),
  };
}

export function parseClientFrame(raw) {
  if (typeof raw !== "string") throw new ProtocolError("frames must be text");
  let frame;
  try {
    frame = JSON.parse(raw);
  } catch {
    throw new ProtocolError("frame is not valid JSON");
  }
  if (frame === null || typeof frame !== "object") throw new ProtocolError("frame must be an object");
  // The plugin's own version, on a frame that can make an event: a reload can
  // move it on while the connection stays. Dropped when it isn't a version.
  const plugin = typeof frame.plugin_version === "string" && PLUGIN_VERSION.test(frame.plugin_version) ? { pluginVersion: frame.plugin_version } : {};

  if (frame.type === "send") {
    if (typeof frame.payload !== "string" || frame.payload.length === 0) {
      throw new ProtocolError("send needs a non-empty string payload");
    }
    if (frame.payload.length > MAX_PAYLOAD_CHARS) {
      throw new ProtocolError(`payload is over ${MAX_PAYLOAD_CHARS} characters`);
    }
    if (typeof frame.id !== "string" || frame.id.length === 0 || frame.id.length > MAX_ID_CHARS) {
      throw new ProtocolError("send needs a string id of 1 to 64 characters");
    }
    // Which usage event the send is (message_sent, or one the relay doesn't
    // store, such as reaction_sent), and who sent it: the person, or
    // Coffeehouse itself. The payload is sealed, so only the sender can say.
    // When and where it happened are the relay's own (see index.js).
    return {
      type: "send",
      id: frame.id,
      payload: frame.payload,
      ...innerRoom(frame),
      ...(typeof frame.event === "string" && /^[a-z_]{1,32}$/.test(frame.event) && { event: frame.event }),
      ...((frame.sent_by === "person" || frame.sent_by === "automatic") && { sentBy: frame.sent_by }),
      ...plugin,
    };
  }

  if (frame.type === "sync") {
    if (!Number.isInteger(frame.since) || frame.since < 0) {
      throw new ProtocolError("sync needs a non-negative integer since");
    }
    return { type: "sync", since: frame.since, ...innerRoom(frame) };
  }

  if (frame.type === "read") {
    if (!Number.isInteger(frame.seq) || frame.seq < 0) {
      throw new ProtocolError("read needs a non-negative integer seq");
    }
    return { type: "read", seq: frame.seq, ...innerRoom(frame) };
  }

  if (frame.type === "active") {
    if (frame.ago !== undefined && (!Number.isInteger(frame.ago) || frame.ago < 0)) {
      throw new ProtocolError("active takes a non-negative integer ago, in milliseconds");
    }
    return { type: "active", ago: frame.ago ?? 0 };
  }

  if (BOARD_FRAMES.includes(frame.type)) return boardFrame(frame);

  if (frame.type === "require_sign_in") return { type: "require_sign_in" };

  if (frame.type === "make_private") return { type: "make_private" };

  if (frame.type === "invites") return { type: "invites" };

  if (frame.type === "rotate") {
    if (typeof frame.tokenHash !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(frame.tokenHash)) {
      throw new ProtocolError("rotate needs a tokenHash of 43 base64url characters");
    }
    return { type: "rotate", tokenHash: frame.tokenHash };
  }

  if (frame.type === "hand_over") {
    if (frame.action === "offer") return { type: "hand_over", action: "offer", name: validateName(frame.name) };
    if (frame.action === "cancel" || frame.action === "accept" || frame.action === "decline") {
      return { type: "hand_over", action: frame.action };
    }
    throw new ProtocolError("hand_over needs an action: offer, cancel, accept or decline");
  }

  if (frame.type === "remove") return { type: "remove", name: validateName(frame.name) };

  if (frame.type === "room_create") {
    if (typeof frame.meta !== "string" || frame.meta.length === 0 || frame.meta.length > MAX_ROOM_META_CHARS) {
      throw new ProtocolError(`room_create needs a meta string of 1 to ${MAX_ROOM_META_CHARS} characters`);
    }
    const visibility = frame.visibility ?? "public";
    if (visibility !== "public" && visibility !== "private") throw new ProtocolError("a room is public or private");
    // A private room comes with its key, wrapped for its starter's device.
    if (visibility === "private" && frame.keys === undefined) throw new ProtocolError("a private room needs its key, wrapped for you; update Coffeehouse");
    return {
      type: "room_create",
      rid: validateInnerRoomId(frame.rid),
      meta: frame.meta,
      visibility,
      ...(visibility === "private" && { keys: wrappedKeys(frame.keys) }),
      ...plugin,
    };
  }

  if (frame.type === "room_add") {
    return {
      type: "room_add",
      room: validateInnerRoomId(frame.room),
      name: validateName(frame.name),
      ...(frame.keys !== undefined && frame.keys !== null && { keys: wrappedKeys(frame.keys) }),
    };
  }

  if (frame.type === "key") return { type: "key", kid: validateKid(frame.kid), pub: sealedString(frame.pub, "a sealed public key") };

  if (frame.type === "keys") return { type: "keys", name: validateName(frame.name) };

  if (frame.type === "look") {
    return { type: "look", look: frame.look === null ? null : sealedString(frame.look, "a sealed look") };
  }

  if (frame.type === "event") {
    const details = Object.hasOwn(GUIDE_EVENTS, frame.event) ? GUIDE_EVENTS[frame.event] : undefined;
    if (details === undefined) throw new ProtocolError(`event must be one of ${Object.keys(GUIDE_EVENTS).join(", ")}`);
    if (details === null) {
      if (frame.detail !== undefined && frame.detail !== null) throw new ProtocolError(`the ${frame.event} event takes no detail`);
      return { type: "event", event: frame.event, detail: null, ...plugin };
    }
    if (!details.includes(frame.detail)) throw new ProtocolError(`the ${frame.event} event needs a detail: ${details.join(", ")}`);
    return { type: "event", event: frame.event, detail: frame.detail, ...plugin };
  }

  if (frame.type === "rooms") return { type: "rooms" };
  if (frame.type === "room_join") return { type: frame.type, room: validateInnerRoomId(frame.room), ...plugin };
  if (frame.type === "room_leave" || frame.type === "room_archive") return { type: frame.type, room: validateInnerRoomId(frame.room) };

  throw new ProtocolError(`unknown frame type ${JSON.stringify(frame.type)}`);
}

export function validateName(name) {
  if (typeof name !== "string") throw new ProtocolError("name is required");
  const trimmed = name.trim();
  if (!NAME.test(trimmed)) {
    throw new ProtocolError(`name must be 1 to ${MAX_NAME_CHARS} plain letters (A to Z), digits, spaces or . ' _ -`);
  }
  return trimmed;
}

// Each member's client makes a random secret and keeps it. The relay binds a
// name to the first secret it sees, so nobody else in the room can use or
// take over that name.
const MEMBER_SECRET = /^[A-Za-z0-9_-]{32,128}$/;

export function validateMemberSecret(secret) {
  if (typeof secret !== "string" || !MEMBER_SECRET.test(secret)) {
    throw new ProtocolError("member secret missing or malformed; update the Coffeehouse plugin (it was called unpair)");
  }
  return secret;
}

const ROOM_ID = /^[a-z0-9]{16,64}$/;

export function validateRoomId(id) {
  if (typeof id !== "string" || !ROOM_ID.test(id)) throw new ProtocolError("bad room id");
  return id;
}

export function randomToken(bytes = 32) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return base64url(buf);
}

export function randomRoomId() {
  const buf = new Uint8Array(12);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sha256(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return base64url(new Uint8Array(digest));
}

// Compare two strings without leaking where they differ through timing.
export function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function base64url(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
