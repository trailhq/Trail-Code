// Keeps one WebSocket open to the relay for the room this project is in.
// Reconnects with backoff, catches up with a sync on every (re)connect, and
// resends anything still unconfirmed. The relay de-duplicates by message id.

import { takeGuideEvents } from "./guide-events.mjs";
import { currentTimezone, installAgent, installParams } from "./install.mjs";
import { randomBytes, randomUUID } from "node:crypto";
import { WebSocket as WsWebSocket } from "ws";

// The bundled `ws` client, not Node's global WebSocket (22 and later only):
// it runs on Node 18, and its error for a refused upgrade carries the HTTP
// status, which tells "name taken" apart from a network failure.
const WebSocketImpl = WsWebSocket;
import { BoardLink } from "./board-link.mjs";
import { decrypt, encrypt, isKeyPair, keyId, newKey, newKeyPair, unwrapKey, wrapKey } from "./crypto.mjs";
import { nameSkeleton, plainLook } from "./badge.mjs";
import { signInToRelay } from "./github.mjs";
import { KINDS, STATUS, WORK, REACT, REACTIONS, isPlainName, isRoomId, isRoomName, isAlive, isVersion, leftMembership, membershipElsewhere, settings } from "./store.mjs";
import { plainClient } from "./agent.mjs";
import { mightAskReview } from "./asked-review.mjs";
import { plainReview } from "./review.mjs";
import { restoreFormerToken } from "./rooms.mjs";
import { RELAY_FALLBACK } from "./relays.mjs";
import { wsOptions } from "./proxy.mjs";

// One name and a time from a hand-over frame, or null when either is not
// what a relay would send.
const handOverField = (v, key) => (isPlainName(v?.[key]) && Number.isFinite(v?.at) ? { [key]: v[key], at: v.at } : null);
const handedOverField = (v) => (isPlainName(v?.from) && isPlainName(v?.to) && Number.isFinite(v?.at) ? { from: v.from, to: v.to, at: v.at } : null);

// A request to the relay, at a path on its address.
const relayFetch = (relayUrl, path, init, fetchImpl = fetch) => fetchImpl(new URL(path, relayUrl), init);

const MAX_BACKOFF_MS = 30_000;
// A pass is replaced this far into its life, and a failed try made again after
// this long.
const RENEW_AT = 0.8;
const RENEW_AGAIN_MS = 15_000;
// A connection can die without closing (a laptop asleep, a network change):
// the socket still looks open and sends go nowhere. Ping the relay this often
// (it answers "pong" itself), and drop a connection that hasn't answered in
// DEAD_AFTER, so the reconnect resends whatever is queued. The relay does the
// same from its side: it closes a connection that hasn't pinged for a minute,
// so a session that stopped doesn't stay in the room.
const HEARTBEAT_MS = 20_000;
const DEAD_AFTER = 2;

// `creator`: the SHA-256 of the creator's member secret (base64url, as the
// relay hashes it). Their first GitHub sign-in from this device makes them
// the room's owner.
// `visibility`: "public" or "private", as the person chose; a relay from
// before private rooms ignores it.
// `hours`: how long a shared session's room stays open; the answer then says
// when it ends (expiresAt). Only for a relay whose /config has shareHours.
// The relay is Coffeehouse's, and says so in what it answers: a person reads
// those words as Trail's.
export const relayWords = (text) =>
  String(text)
    .replace(/(?<![\w.@/-])coffeehouse(s?)(?![\w.-]*\.json|[\w-])/g, "room$1")
    .replace(/(?<![\w-])Coffeehouse(?![\w-])/g, "Trail");
export const relaySaid = async (res) => relayWords(await res.text());

export async function createRoom(relayUrl, creator, visibility = null, fetchImpl = fetch, kind = null, { hours } = {}) {
  const res = await relayFetch(
    relayUrl,
    "/rooms",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...(creator && { creator }), ...(visibility && { visibility }), ...(kind && { kind }), ...(hours && { hours }) }),
    },
    fetchImpl,
  );
  if (!res.ok) throw new Error(`relay at ${relayUrl} refused to create a room: ${res.status} ${await relaySaid(res)}`);
  return res.json();
}

// Which kinds of room a relay keeps (its GET /config's rooms). A relay from
// before private rooms says nothing, and keeps only public ones.
export async function relayRooms(relayUrl, fetchImpl = fetch) {
  let res;
  try {
    res = await relayFetch(relayUrl, "/config", undefined, fetchImpl);
  } catch {
    throw new Error(`couldn't reach ${relayUrl}`);
  }
  if (!res.ok) return { visibilities: ["public"] };
  const rooms = (await res.json().catch(() => null))?.rooms;
  return Array.isArray(rooms?.visibilities) ? rooms : { visibilities: ["public"] };
}

// Lists a room under a repo, as one of its members. "off" when the relay
// keeps no repo directory, "unsupported" when it's older than one.
export async function registerRepoRoom(room, repoKey, { label, sealed = null, ask = null }, fetchImpl = fetch) {
  const body = { room: room.room, token: room.token, member: room.member, label, ...(sealed && { sealed }), ...(ask && { ask }) };
  const res = await relayFetch(room.relayUrl, `/repos/${repoKey}/rooms`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }, fetchImpl);
  if (res.ok) return "ok";
  const why = await relaySaid(res);
  if (res.status === 404) return /no repo directory/.test(why) ? "off" : "unsupported";
  throw new Error(why || `the relay answered ${res.status}`);
}

// Takes this room off a repo's list on the relay, as its creator. "ok", or
// "unsupported" / "off" as above; throws with the relay's words otherwise.
export async function unregisterRepoRoom(room, repoKey, fetchImpl = fetch) {
  const res = await relayFetch(
    room.relayUrl,
    `/repos/${repoKey}/rooms/${room.room}`,
    { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: room.token, member: room.member }) },
    fetchImpl,
  );
  if (res.ok) return "ok";
  const why = await relaySaid(res);
  if (res.status === 404) return /no repo directory/.test(why) ? "off" : "unsupported";
  throw new Error(why || `the relay answered ${res.status}`);
}

// A repo's rooms on a relay: [{ room, visibility, label, ask, sealed? }],
// or "off" / "unsupported" as above.
export async function listRepoRooms(relayUrl, repoKey, fetchImpl = fetch) {
  const res = await relayFetch(relayUrl, `/repos/${repoKey}/rooms`, { method: "GET" }, fetchImpl);
  if (res.status === 404) return /no repo directory/.test(await res.text()) ? "off" : "unsupported";
  if (!res.ok) throw new Error((await relaySaid(res)) || `the relay answered ${res.status}`);
  const body = await res.json();
  return Array.isArray(body?.rooms) ? body.rooms : [];
}

// Redeems a private room's one-time ticket, so the relay admits this
// member secret. Throws with the relay's own words when it refuses.
export async function redeemTicket(invite, { ticket, member, name }, fetchImpl = fetch) {
  const res = await relayFetch(
    invite.relayUrl,
    `/rooms/${invite.room}/redeem`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ticket, member, name }) },
    fetchImpl,
  );
  if (!res.ok) throw new Error((await relaySaid(res)) || `the relay answered ${res.status}`);
}

// Stores an invite code's sealed copy on the room's relay, as a member.
// "unsupported" when the relay is older than codes (it has no such route),
// "unreachable" when no relay answers at the room's address.
// A private room's code also carries the hash of its one-time ticket, and
// the name of who made it, for the room's record of invites.
export async function uploadCode(room, { lookup, sealed, ticketHash = null }, fetchImpl = fetch) {
  const body = { token: room.token, member: room.member, lookup, sealed, ...(ticketHash && { ticketHash, name: room.name }) };
  const res = await relayFetch(
    room.relayUrl,
    `/rooms/${room.room}/codes`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
    fetchImpl,
  );
  if (res.ok) return "ok";
  const why = await relaySaid(res);
  if (res.status === 404 && !/no such room/.test(why)) return RELAY_FALLBACK.test(why) ? "unsupported" : "unreachable";
  throw new Error(why || `the relay answered ${res.status}`);
}

// Gives this member's name back to the room on leaving, so anyone can take it,
// this person included. Sent only to the room's own relay, with the room's
// own token and this member's secret. Resolves with { freed }, or
// "unsupported" when the relay is older than leaving (it has no such route)
// and "unreachable" when no relay answers at the room's address.
export async function leaveRoom(room, fetchImpl = fetch) {
  const res = await relayFetch(
    room.relayUrl,
    `/rooms/${room.room}/leave`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: room.token, name: room.name, member: room.member }) },
    fetchImpl,
  );
  if (res.ok) return res.json();
  const why = await relaySaid(res);
  if (res.status === 404 && !/no such room/.test(why)) return RELAY_FALLBACK.test(why) ? "unsupported" : "unreachable";
  throw new Error(why || `the relay answered ${res.status}`);
}

// ---- A shared session (share.mjs) ----

// Whether a relay keeps shared sessions: an older one answers the snapshot's
// address with its fallback. Asked before anything is made there, so nothing
// is left behind on a relay that can't keep the snapshot.
// A room id no relay accepts: a newer relay answers 400 without making a
// room for it, an older one 404s the path it doesn't know.
const PROBE_ROOM = "probe-not-a-room";
export async function shareSupported(relayUrl, fetchImpl = fetch) {
  let res;
  try {
    res = await relayFetch(relayUrl, `/rooms/${PROBE_ROOM}/snapshot`, { method: "GET" }, fetchImpl);
  } catch {
    throw new Error(`couldn't reach ${relayUrl}`);
  }
  return !(res.status === 404 && RELAY_FALLBACK.test(await res.text()));
}

// Puts the sealed snapshot in the coffeehouse made for it, as its creator.
// "ok", "unsupported" (an older relay), "too big" or "closed"; throws on
// any other refusal.
export async function uploadSnapshot(room, data, fetchImpl = fetch) {
  const res = await relayFetch(
    room.relayUrl,
    `/rooms/${room.room}/snapshot`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ member: room.member, data }) },
    fetchImpl,
  );
  if (res.ok) return "ok";
  const why = await relaySaid(res);
  if (res.status === 404 && RELAY_FALLBACK.test(why)) return "unsupported";
  if (res.status === 413) return "too big";
  if (res.status === 410) return "closed";
  throw new Error(why || `the relay answered ${res.status}`);
}

// What a shared session published (artifact-send.mjs), as its creator: one
// sealed piece of a file, and the sealed list with the files it keeps.
export const putPiece = async (room, file, n, bytes, fetchImpl = fetch) =>
  artifactSaid(
    await relayFetch(
      room.relayUrl,
      `/rooms/${room.room}/artifacts/pieces/${file}/${n}`,
      { method: "POST", headers: { "Content-Type": "application/octet-stream", "X-Coffeehouse-Member-Secret": room.member }, body: bytes },
      fetchImpl,
    ),
  );
export const putArtifacts = async (room, { data, keep }, fetchImpl = fetch) =>
  artifactSaid(
    await relayFetch(
      room.relayUrl,
      `/rooms/${room.room}/artifacts`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ member: room.member, data, keep }) },
      fetchImpl,
    ),
  );

// "ok", "unsupported" (an older relay), "full" or "closed"; throws on any
// other refusal.
async function artifactSaid(res) {
  if (res.ok) return "ok";
  const why = await relaySaid(res);
  if (res.status === 404 && RELAY_FALLBACK.test(why)) return "unsupported";
  if (res.status === 413 && why === "the share is full") return "full";
  if (res.status === 410) return "closed";
  throw new Error(why || `the relay answered ${res.status}`);
}

// Closes the whole coffeehouse, as its creator: its snapshot and messages go
// and nobody gets in again. "ok" (closed already counts), or "unsupported".
export async function closeHouse(room, fetchImpl = fetch) {
  const res = await relayFetch(
    room.relayUrl,
    `/rooms/${room.room}/close`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ member: room.member }) },
    fetchImpl,
  );
  if (res.ok || res.status === 410) return "ok";
  const why = await relaySaid(res);
  if (res.status === 404 && RELAY_FALLBACK.test(why)) return "unsupported";
  throw new Error(why || `the relay answered ${res.status}`);
}

// An invite code's sealed copy, by its lookup; null when the relay has none.
export async function fetchCode(relayUrl, lookup, fetchImpl = fetch) {
  let res;
  try {
    res = await relayFetch(relayUrl, `/codes/${lookup}`, { method: "GET" }, fetchImpl);
  } catch {
    throw Object.assign(new Error(`couldn't reach ${relayUrl}`), { transient: true });
  }
  if (res.status === 404) return null;
  // 410: used up, or the room's invite changed; the relay says which. Too
  // many lookups (429) or a relay error (5xx) may pass: transient.
  if (!res.ok) throw Object.assign(new Error((await relaySaid(res)).slice(0, 200) || `the relay answered ${res.status}`), { fromRelay: true, transient: res.status === 429 || res.status >= 500 });
  const body = await res.json();
  return typeof body?.sealed === "string" ? body.sealed : null;
}

// What a room inside a coffeehouse seals its messages and its name under:
// the coffeehouse's key, bound to the room, so a message can't be replayed
// from one room into another, or a name moved from one room to another.
export const roomContext = (house, rid) => `${house}/${rid}`;
export const roomMetaContext = (house, rid) => `coffeehouse-room-meta/${house}/${rid}`;
// A device's public key and a member's look are sealed with the coffeehouse
// key, bound to the member's name (by its skeleton, as the relay keys
// names), so the relay can't move one member's to another.
export const memberKeyContext = (house, name) => `coffeehouse-member-key/${house}/${nameSkeleton(name)}`;
export const lookContext = (house, name) => `coffeehouse-look/${house}/${nameSkeleton(name)}`;
// What a private room's key is wrapped under for one device (see crypto.mjs).
export const roomKeyInfo = (house, rid, epoch, kid) => `coffeehouse-room-key/${house}/${rid}/${epoch}/${kid}`;

export class RelayConnection {
  // githubToken: async () => the token to renew a sign-in with, or null.
  // Defaults to the one kept in this room's file.
  // client: () => the MCP client this server runs in ({ name, version }), sealed
  // into each message so the room can tell a Codex member from a Claude one.
  // commands: whether that client has the /trail:… slash commands.
  // install: { id, installedAt, timezone }, this install's id for this relay,
  // when it was made and where (see install.mjs), or null to send none.
  // timezone: () => the machine's time zone now, said on each connection.
  // askedReview: async (store, message) => { pr, kind } | null, whether a
  // stored message asks, in words, for a review (asked-review.mjs); null for
  // a connection that leaves that to others.
  // passes: for a shared session its page's code opened (shared-open.mjs),
  // where the connection gets in: { next }, which gives what opens it now and
  // a pass, or throws, with `gone` when this person can't open it any more.
  // The room then has no token, key or member secret on disk.
  // onLive: (connection) => void, called on connecting, once the relay has
  // listed the rooms, and with each ping: what this person's servers each
  // try while connected (a review's line in the room, review-announce.mjs).
  constructor({ store, room, log = () => {}, heartbeatMs = HEARTBEAT_MS, version = null, githubToken = null, client = () => null, commands = false, noCount = false, install = null, timezone = currentTimezone, guest = false, askedReview = null, pluginVersion = () => null, onLive = null, passes = null }) {
    this.askedReview = askedReview;
    this.onLive = onLive;
    this.passes = passes;
    this.admitted = false; // the relay took this connection's first pass
    this.can = null; // what the pass lets this person ask for
    this.endsAt = null;
    this.renewal = null;
    this.deciding = new Set(); // the messages askedReview is looking at now
    this.client = client;
    this.commands = commands;
    this.githubToken = githubToken ?? (async () => this.store.room()?.github?.token ?? null);
    this.version = version; // this plugin's version, sealed into each message
    // The version of the plugin's files the session's hooks run from, read
    // fresh: a reload can move it on while this server stays.
    this.pluginVersion = pluginVersion;
    this.noCount = noCount === true; // the person opted out of the relay's usage counts
    // A connection to this coffeehouse from a session in another folder (see
    // otherHouses in store.mjs): it shares the coffeehouse folder's state
    // with the sessions there (see mayOwnState).
    this.guest = guest === true;
    this.install = install;
    this.timezone = timezone;
    this.heartbeatMs = heartbeatMs;
    this.members = null; // who was online in this connection's last presence frame
    this.active = null; // who of them was active, or null if the relay doesn't say
    // Whether this relay tells active from idle (its presence frames carry
    // `active`). Only then is it sent "active" frames: an older relay would
    // answer each with an error.
    this.tracksActivity = false;
    this.reportedTurn = 0; // the turn last reported on this connection
    this.heartbeat = null;
    this.lastPong = 0;
    this.store = store;
    this.room = room; // { relayUrl, room, token, key, name }
    this.log = log;
    this.ws = null;
    this.pending = new Map(); // id -> { frame, written, resolve, reject }: sends waiting for the relay's answer
    this.backoff = 1000;
    this.closed = false;
    this.lastError = null;
    // Set when the relay refuses this member for good (its name belongs to
    // another member secret): retrying can't help, so the connection stops.
    this.refused = null;
    this.nameTaken = false;
    // Set when the room requires GitHub sign-in and this device can't renew
    // it by itself (no token kept, or GitHub no longer accepts it). Like
    // `refused`, it stops reconnecting until the user signs in.
    this.needsSignIn = null;
    this.authFailed = false;
    this.renewing = null;
    this.waiters = []; // pending owner actions, answered by the next notice or error
    // Several of this member's processes can share one project's state (a
    // plugin reload, a second session). Only the one holding the connection
    // may write presence, so a process that is replaced or exiting can't
    // overwrite the live one's state with "offline".
    this.instance = randomUUID();
    // Where this relay reads the room's credentials: "headers", or "url" for a
    // relay from before (see readsHeaders). Unknown until its /config is read.
    this.credentialsIn = null;
    // Whether this relay keeps rooms inside a coffeehouse: known once it
    // sends a `rooms` frame on this connection. Until then nothing about a
    // room is sent, since a relay from before would take a send that names
    // a room for one to the main room.
    this.roomsSupported = false;
    this.synced = new Set(); // the rooms caught up with on this connection
    // What this relay takes beyond rooms, as its `rooms` frame lists it:
    // "add" (room_add), "private" (keys, private rooms), "look". Empty until
    // it says, and for a relay from before them, which would answer those
    // frames with an error.
    this.features = new Set();
    // Private rooms' keys, unwrapped with this device's key pair: rid -> key.
    this.roomKeys = new Map();
    this.keysWaiters = new Map(); // name skeleton -> [resolve], answers to "keys"
    this.board = new BoardLink(this); // the house's boards (board-link.mjs)
    this.checkingLeft = false; // noteLeft is asking the relay
    this.checkLeftAgain = false; // and presence changed meanwhile
    this.sentKey = false; // this device's public key went out on this connection
    this.sentLook = undefined; // the look last sent on this connection, as JSON
  }

  ownsState() {
    return this.store.state().owner === this.instance;
  }

  // Whether this connection may take the shared state (who is online) for
  // itself. A guest leaves it to a live process in the coffeehouse's own
  // folder: had it taken it, the guest's exit would record the room as empty
  // while that process is still connected, until its next pong put it back.
  mayOwnState() {
    if (!this.guest) return true;
    const s = this.store.state();
    if (s.owner === this.instance) return true;
    return !(s.connected && Number.isInteger(s.ownerPid) && isAlive(s.ownerPid));
  }

  // Whether this process's own connection is up. The state file's
  // `connected` is shared by every session in the folder and says only that
  // one of them was; this session's sends go out on its own connection.
  get open() {
    return this.ws?.readyState === 1 /* OPEN */ && (!this.passes || this.admitted);
  }

  // Whether this relay reads the room's credentials from headers, as its GET
  // /config says. A relay from before doesn't say so (a 200 without it), or
  // has no /config (a 404), and gets them in the URL as it always has. In the
  // URL they end up in the relay's request logs, so any other answer (a 502
  // from a proxy, a 429) isn't taken for a relay from before: it throws, and
  // the next try asks again. A refused connection forgets the answer (see
  // onerror), so a relay rolled back to before headers is asked again too.
  async readsHeaders() {
    if (this.credentialsIn) return this.credentialsIn === "headers";
    const res = await fetch(new URL("/config", this.room.relayUrl), { signal: AbortSignal.timeout(10_000) });
    if (!res.ok && res.status !== 404) throw new Error(`the relay's /config answered HTTP ${res.status}`);
    let says = null;
    try {
      says = res.ok ? (await res.json())?.credentials : null;
    } catch {
      // A 200 that isn't JSON says nothing about headers: a relay from before.
    }
    this.credentialsIn = says === "headers" ? "headers" : "url";
    return this.credentialsIn === "headers";
  }

  // The room's credentials as headers, named so Cloudflare's logs show the
  // secret ones as REDACTED (see the relay's credentials.js).
  credentialHeaders() {
    return { "X-Coffeehouse-Token": this.room.token, "X-Coffeehouse-Name": this.room.name, "X-Coffeehouse-Member-Secret": this.room.member };
  }

  url() {
    const u = new URL(`/rooms/${this.room.room}/ws`, this.room.relayUrl);
    u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
    if (!this.passes && this.credentialsIn !== "headers") {
      u.searchParams.set("token", this.room.token);
      u.searchParams.set("name", this.room.name);
      u.searchParams.set("member", this.room.member);
    }
    // A relay may count usage (how many seats are active, never content).
    // Someone who has opted out says so on every connection, and a relay
    // that counts leaves them out. Relays from before this ignore it.
    if (this.noCount) u.searchParams.set("count", "0");
    // Which install this is, so the relay can count people rather than names:
    // when and where it was made (its install_init), the time zone it is in
    // now (someone who moved is on their new calendar), and the agent and
    // plugin version (its plugin_installed and plugin_updated), from which
    // the relay works out the install's events. Never sent by someone who
    // opted out. Relays from before this ignore them.
    else if (this.install) {
      const told = installParams(this.install, { agent: installAgent(this.client()), version: this.version, pluginVersion: this.currentPluginVersion(), timezone: this.timezone() });
      for (const [key, value] of Object.entries(told)) u.searchParams.set(key, value);
    }
    // Ask for the rooms inside this coffeehouse. A relay from before them
    // ignores it.
    u.searchParams.set("rooms", "1");
    return u.toString();
  }

  // Whether the folder is still in the room this connection is for. Another
  // process sharing the folder (a second session there) may have left it, or
  // left and started another room: then this connection is over, and never
  // writes the room it was for into the folder.
  // Found on 2026-12-13: leaving closes every connection under the leaver's
  // member secret, a second session's included. That session reconnected to
  // the old room, asked for its history from the folder's now empty state,
  // and wrote all of it into the new room started there a moment later.
  stillHere() {
    let saved = null;
    try {
      saved = this.store.room();
    } catch {
      saved = null;
    }
    if (saved?.room === this.room.room) return true;
    if (!this.closed) this.log(`trail: this folder is no longer in room ${this.room.room}; closing its connection`);
    this.close();
    return false;
  }

  // Runs a write to the folder from a socket's event, where a throw would end
  // the whole server. The folder can be deleted between the check that it is
  // still in this room and the write (another session leaving): then this
  // connection is over. Whether the write went through.
  // Found on 2026-12-14: the leave-start e2e lost a server now and then.
  quietly(write) {
    try {
      write();
      return true;
    } catch (err) {
      this.log(`trail: couldn't write to this folder's room: ${err.message}`);
      this.stillHere();
      return false;
    }
  }

  connect() {
    if (this.closed || !this.stillHere()) return;
    if (this.passes) return void this.connectWithPass();
    if (!this.credentialsIn) {
      this.readsHeaders().then(
        () => this.connect(),
        () => {
          this.lastError = `can't connect to the relay at ${this.room.relayUrl} (the network may be down)`;
          setTimeout(() => this.connect(), this.backoff);
          this.backoff = Math.min(this.backoff * 2, MAX_BACKOFF_MS);
        },
      );
      return;
    }
    this.openSocket(this.credentialsIn === "headers" ? { headers: this.credentialHeaders() } : undefined);
  }

  // `pass`: shown before anything else goes, and nothing goes until the relay
  // took it.
  openSocket(options, pass = null) {
    const url = this.url();
    const ws = new WebSocketImpl(url, wsOptions(url, options));
    this.ws = ws;
    this.admitted = false;

    ws.onopen = () => {
      if (!this.stillHere()) return;
      if (pass === null) return this.begin(ws);
      ws.send(JSON.stringify({ type: "pass", pass, token: this.room.token }));
      this.watch(ws);
    };

    ws.onmessage = (event) => {
      const raw = String(event.data);
      if (raw === "pong") {
        this.lastPong = Date.now();
        this.reassert();
        return;
      }
      // One frame at a time, in the order they came: the relay sends the new
      // list of rooms before the notice that answers a join, and a room's
      // messages only after the list that says I follow it.
      this.handling = (this.handling ?? Promise.resolve()).then(() => this.handle(raw)).catch((err) => this.log(`trail: dropped a frame: ${err.message}`));
    };

    ws.onerror = (event) => {
      const status = /Unexpected server response: (\d+)/.exec(event?.message ?? "")?.[1];
      if (status === "401") {
        // The room requires sign-in and this device's is missing or a day old.
        this.authFailed = true;
        this.lastError = "this room requires GitHub sign-in";
        return;
      }
      if (status === "403" && this.room.formerToken && restoreFormerToken(this.store)) {
        // A token taken from the repo that the relay refused: carry on
        // with the one it replaced.
        this.room = this.store.room();
        this.lastError = "the repo's invite for this room was refused, so the saved one is used";
        return;
      }
      // 410: the coffeehouse was closed by its creator (a shared session's).
      if (status === "410") {
        this.refused = "this room was closed";
        this.lastError = this.refused;
        return;
      }
      if (status === "409") {
        this.refused = `the name "${this.room.name}" is already taken in this room by another member (or looks too much like one that is)`;
        // Told apart from a removal, so joining can offer other names.
        this.nameTaken = true;
        this.lastError = this.refused;
        return;
      }
      // Refused for another reason: ask /config again before the next try,
      // in case the relay changed where it reads the credentials (a rollback).
      if (status) this.credentialsIn = null;
      this.lastError = status
        ? `the relay at ${this.room.relayUrl} refused the connection (HTTP ${status})`
        : `can't connect to the relay at ${this.room.relayUrl} (the network may be down)`;
    };

    ws.onclose = (event) => {
      if (this.ws !== ws && this.passes) return;
      if (this.ws === ws) this.stopWatching();
      this.admitted = false;
      clearTimeout(this.renewal);
      clearTimeout(this.passEnd);
      if (!this.stillHere()) return;
      // A write that fails closes this connection only if the folder left the
      // room (see quietly); otherwise it reconnects as for any close.
      this.quietly(() => this.ownsState() && this.store.updateState({ connected: false, members: [], presenceKnown: false }));
      // This member left the room (from another session in this folder, or
      // another folder with the same membership): don't take the name back.
      if (event?.code === 1000 && event?.reason === "left the room") this.refused = "you left this room";
      // 4003: the room's owner removed this member. 4001: the room now
      // requires sign-in (or this account signed in under another name).
      if (event?.code === 4003) this.refused = event.reason || "removed from this room by its owner";
      // Someone else goes by this name there. A pass that ended (4401), or one
      // from before whoever shared it connected (4425), is asked for again.
      if (this.passes && event?.code === 4409) {
        this.nameTaken = true;
        this.refused = `someone else goes by "${this.room.name}" in this shared session`;
      }
      if (this.passes && event?.code === 4401) this.lastError = "the relay asked for a new pass";
      if (this.passes && event?.code === 4425) this.lastError = "whoever shared it isn't connected yet";
      if (event?.code === 4001) {
        this.authFailed = true;
        this.lastError = event.reason || "this room requires GitHub sign-in";
      }
      if (this.closed || this.refused || this.needsSignIn) return;
      if (this.authFailed) {
        this.authFailed = false;
        this.renewSignIn();
        return;
      }
      setTimeout(() => this.connect(), this.backoff);
      this.backoff = Math.min(this.backoff * 2, MAX_BACKOFF_MS);
    };
  }

  // In: catches up, and sends what waited.
  begin(ws) {
    this.backoff = 1000;
    this.lastError = null;
    // Who is online is unknown until this connection's first presence frame.
    this.members = null;
    this.active = null;
    this.tracksActivity = false;
    this.reportedTurn = 0;
    this.roomsSupported = false;
    this.synced = new Set();
    this.features = new Set();
    this.board.reset();
    this.sentKey = false;
    this.sentLook = undefined;
    if (!this.quietly(() => this.mayOwnState() && this.store.updateState({ connected: true, presenceKnown: false, owner: this.instance, ownerPid: process.pid }))) return;
    ws.send(JSON.stringify({ type: "sync", since: this.store.state().lastSeq }));
    // A message for a room waits for the relay's `rooms` frame (see there).
    this.flushWaiting();
    // Re-send my read mark: it may have been made while offline. The relay
    // keeps the highest, so repeating it is harmless.
    const { receiptSeq } = this.store.state();
    if (receiptSeq) ws.send(JSON.stringify({ type: "read", seq: receiptSeq }));
    this.watch(ws);
    this.decideAllAsked();
    this.live();
  }

  // Asks for what opens the shared session, then connects with a pass and no
  // other credential: neither its token nor the pass is in the address.
  async connectWithPass() {
    let opened;
    try {
      opened = await this.passes.next();
    } catch (err) {
      if (this.closed) return;
      this.lastError = err.message;
      if (err.gone) return void (this.refused = err.message);
      setTimeout(() => this.connect(), this.backoff);
      this.backoff = Math.min(this.backoff * 2, MAX_BACKOFF_MS);
      return;
    }
    if (this.closed || !this.stillHere()) return;
    this.tookOpened(opened);
    // The owner goes by the name the session was shared under, which the relay says.
    if (!opened.owner) this.goBy(opened.name);
    this.openSocket(undefined, opened.pass);
  }

  goBy(name) {
    if (name === this.room.name) return;
    this.room = { ...this.room, name };
    this.quietly(() => this.store.saveRoom({ ...this.store.room(), name }));
  }

  // What opens the room stays in memory.
  tookOpened({ parts, can, endsAt }) {
    this.room = { ...this.room, token: parts.token, key: parts.key };
    this.can = can;
    this.endsAt = endsAt;
  }

  // The relay took a pass. It says who that is, and until when it is good.
  passTaken(frame) {
    const ws = this.ws;
    if (isPlainName(frame.name)) this.goBy(frame.name);
    const left = Number.isFinite(frame.expiresAt) && Number.isFinite(frame.now) ? frame.expiresAt - frame.now : 0;
    clearTimeout(this.renewal);
    clearTimeout(this.passEnd);
    // Not renewed by then, it lets them in no longer, whatever the relay does:
    // closed, it asks Trail again and connects once that says yes.
    this.passEnd = setTimeout(() => this.ws === ws && ws.close(), Math.max(left, 1000));
    this.passEnd.unref?.();
    this.renewIn(ws, Math.max(left * RENEW_AT, 1000));
    if (this.admitted) return;
    this.admitted = true;
    this.begin(ws);
  }

  renewIn(ws, ms) {
    this.renewal = setTimeout(async () => {
      if (this.closed || this.ws !== ws || !this.open) return;
      try {
        const opened = await this.passes.next();
        if (this.closed || this.ws !== ws || !this.open) return;
        this.tookOpened(opened);
        ws.send(JSON.stringify({ type: "pass", pass: opened.pass }));
      } catch (err) {
        if (this.closed || this.ws !== ws) return;
        // The pass they have is good a little longer: Trail may just be away.
        if (!err.gone) return this.renewIn(ws, RENEW_AGAIN_MS);
        this.refused = this.lastError = err.message;
        ws.close();
      }
    }, ms);
    this.renewal.unref?.();
  }

  async handle(raw) {
    if (this.closed || !this.stillHere()) return;
    const frame = JSON.parse(raw);
    if (frame.type === "pass" && this.passes) return this.passTaken(frame);
    if (frame.type === "presence") {
      // A presence frame comes from a live connection, so it's the truth:
      // whichever process gets one takes over the shared state. When the
      // owning process exits, the relay's next presence frame reaches the
      // others and one of them takes over.
      const members = Array.isArray(frame.members) ? frame.members.filter(isPlainName) : [];
      this.members = members;
      // Who had a turn in the last ten minutes, as the relay says; the rest
      // are idle. Absent from a relay that doesn't track it.
      const active = Array.isArray(frame.active) ? frame.active.filter((n) => isPlainName(n) && members.includes(n)) : null;
      this.active = active;
      this.tracksActivity = active !== null;
      // Which names GitHub vouches for, as the relay says. Only for display:
      // a sender is still who the sealed message says.
      const signedIn = Object.fromEntries(
        Object.entries(frame.signedIn ?? {}).filter(([n, login]) => isPlainName(n) && /^[A-Za-z0-9-]{1,39}$/.test(String(login))),
      );
      const looks = await this.readLooks(frame.looks, members);
      if (this.mayOwnState()) this.store.updateState({ members, active, presenceKnown: true, signedIn, requireSignIn: frame.requireSignIn === true, connected: true, owner: this.instance, ownerPid: process.pid, looks });
      this.reportTurn();
      // Not awaited: the relay's answers come through here too.
      this.noteLeft().catch((err) => this.log(`Couldn't see who left the room: ${err.message}`));
      return;
    }
    if (await this.board.took(frame)) return;
    if (frame.type === "error") {
      frame.error = relayWords(frame.error);
      this.lastError = frame.error;
      this.log(`Trail relay error: ${frame.error}`);
      // A relay that names the send it refused answers that send. One from
      // before that names none, so its error goes to the owner action
      // waiting, as it always did, and the send times out with lastError.
      const refused = frame.id ? this.pending.get(frame.id) : null;
      if (refused) refused.reject(String(frame.error));
      else this.waiters.shift()?.reject(new Error(frame.error));
      return;
    }
    if (frame.type === "room") {
      // A late frame from a connection already replaced says nothing about
      // the one that is live.
      if (this.closed || !this.ownsState()) return;
      // The relay took a token adopted from the repo: forget the old one.
      if (frame.tokenCurrent !== false && this.store.room()?.formerToken) {
        const { formerToken, ...rest } = this.store.room();
        this.store.saveRoom(rest);
      }
      // A rotation whose answer never came: this connection's token no
      // longer current means the relay took the new one; still current
      // means it never did.
      let tokenCurrent = frame.tokenCurrent !== false;
      if (this.store.room()?.pendingToken) {
        const { pendingToken, code, ...rest } = this.store.room();
        this.store.saveRoom(tokenCurrent ? { ...rest, ...(code && { code }) } : { ...rest, token: pendingToken });
        tokenCurrent = true;
      }
      // Once the coffeehouse has been handed over, a creator flag or GitHub
      // ownership we saved earlier is no longer true: the relay's word wins.
      // A relay from before says neither, and leaves the saved room alone.
      const saved = this.store.room();
      if (saved) {
        let next = saved;
        if (frame.creator === false && saved.creator === true) {
          const { creator, ...rest } = next;
          next = rest;
        }
        if (typeof frame.owner === "boolean" && saved.github && saved.github.owner !== frame.owner) {
          next = { ...next, github: { ...saved.github, owner: frame.owner } };
        }
        if (next !== saved) this.store.saveRoom(next);
      }
      // Whether the room is public or private, whether this member made it,
      // and its badge key: the relay's word, never a setting of ours.
      this.store.updateState({
        visibility: frame.visibility === "private" ? "private" : "public",
        creator: frame.creator === true,
        // A hand-over only ever shows up as plain names and times: anything
        // else is dropped rather than shown.
        handOverToYou: handOverField(frame.handOverToYou, "from"),
        handOverPending: handOverField(frame.handOverPending, "to"),
        handOverDeclined: handOverField(frame.handOverDeclined, "by"),
        handedOver: handedOverField(frame.handedOver),
        badgeKey: typeof frame.badgeKey === "string" && /^[A-Za-z0-9_-]{22}$/.test(frame.badgeKey) ? frame.badgeKey : null,
        // false after the creator rotated the invite away from our token
        // (an older relay leaves it out: treat that as current).
        tokenCurrent,
      });
      return;
    }
    if (frame.type === "handed_over") {
      // Told to everyone the moment a hand-over is accepted. Nobody is
      // waiting on this one, so it must not answer a waiter.
      if (this.closed || !this.ownsState()) return;
      const handedOver = handedOverField(frame);
      if (handedOver) this.store.updateState({ handedOver });
      return;
    }
    if (frame.type === "invites") {
      const invites = (Array.isArray(frame.invites) ? frame.invites : []).map((i) => ({
        createdBy: isPlainName(i?.createdBy) ? i.createdBy : "a member",
        expiresAt: Number.isFinite(i?.expiresAt) ? i.expiresAt : null,
        usedBy: isPlainName(i?.usedBy) ? i.usedBy : null,
        usedAt: Number.isFinite(i?.usedAt) ? i.usedAt : null,
      }));
      this.waiters.shift()?.resolve(invites);
      return;
    }
    if (frame.type === "notice") {
      this.log(`trail: ${frame.text}`);
      this.waiters.shift()?.resolve(relayWords(frame.text));
      return;
    }
    if (frame.type === "rooms") {
      if (this.closed) return;
      await this.gotRooms(frame);
      return;
    }
    if (frame.type === "keys") {
      if (!isPlainName(frame.name)) return;
      const keys = Array.isArray(frame.keys) ? frame.keys.filter((k) => typeof k?.kid === "string" && typeof k?.pub === "string").slice(0, 16) : [];
      // member: false only when the relay says so; a relay that leaves it
      // out is taken at its keys alone.
      const answer = { keys, member: frame.member !== false };
      for (const done of this.keysWaiters.get(nameSkeleton(frame.name))?.splice(0) ?? []) done(answer);
      return;
    }
    // A frame about a room inside the coffeehouse goes to that room's
    // store. One for a room I don't follow, or with a bad id, is dropped.
    // A private room's messages are sealed with its own key.
    let store = this.store;
    let context = this.room.room;
    let key = this.room.key;
    if (frame.room !== undefined) {
      const listed = isRoomId(frame.room) ? this.store.rooms().list.find((r) => r.id === frame.room && r.joined) : null;
      if (!listed) return;
      store = this.store.inner(frame.room);
      context = roomContext(this.room.room, frame.room);
      if (listed.visibility === "private") key = this.roomKeys.get(frame.room) ?? null;
    }
    if (frame.type === "read") {
      // How far a member has read, as the relay vouches (it takes the name
      // from the member's own connection). Marks only move forward.
      if (!isPlainName(frame.name) || !Number.isInteger(frame.seq) || frame.seq < 0) return;
      // My own name: I read it in another folder or on another computer, so it
      // is read here too. Before the check below, as versions up to 0.1.77 kept
      // this mark and never used it.
      const mine = frame.name === this.room.name;
      store.updateState((s) => {
        const change = {};
        if (mine && frame.seq > s.readSeq) change.readSeq = frame.seq;
        if (mine && frame.seq > (s.receiptSeq ?? 0)) change.receiptSeq = frame.seq;
        if (frame.seq > (s.reads[frame.name] ?? 0)) change.reads = { ...s.reads, [frame.name]: frame.seq };
        return Object.keys(change).length ? change : null;
      });
      return;
    }
    if (frame.type !== "msg") return;

    // Trust only what's sealed inside the ciphertext. The relay's `from` and
    // `id` must match it, or the message is dropped.
    let body;
    try {
      if (!key) throw new Error("no key for this room on this device");
      body = await decrypt(key, frame.payload, context);
    } catch {
      this.log(`trail: message #${frame.seq} from ${frame.from} doesn't decrypt with this room's key`);
      store.noteUnreadable({ seq: frame.seq, from: isPlainName(frame.from) ? frame.from : "a teammate", ts: frame.ts });
      return;
    }
    if (body.from !== frame.from || body.id !== frame.id || !isPlainName(body.from)) {
      this.log(`trail: dropped message #${frame.seq}: its sealed sender or id doesn't match the relay's`);
      return;
    }
    // A reaction is kept only as done, seen or none, on a message by number
    // that came before it: one naming a later number could close a question
    // not yet asked.
    const reaction = body.kind === REACT && Number.isInteger(body.reply_to) && body.reply_to > 0 && body.reply_to < frame.seq && REACTIONS.includes(body.body);
    // Written by whoever shared a session, in a browser: not by the session.
    const owner = frame.owner === true;
    // What became of a message asked there, as the session says it: read with
    // the session (share-read.mjs), and no message of its own.
    if (this.passes && body.kind === STATUS) {
      if (typeof body.body === "string") store.appendStatus({ seq: frame.seq, from: body.from, ts: frame.ts, body: body.body, reply_to: Number.isInteger(body.reply_to) ? body.reply_to : null, owner });
      return;
    }
    // What a shared session did, as it did it: kept apart from messages, and
    // only from its coffeehouse (a share's or a visit's).
    if (body.kind === WORK) {
      if (typeof body.body === "string") store.appendWork({ seq: frame.seq, from: body.from, ts: frame.ts, body: body.body, owner });
      this.pending.get(frame.id)?.resolve(frame.seq);
      return;
    }
    if (!KINDS.includes(body.kind) && !reaction) {
      this.log(`trail: skipped message #${frame.seq}: a kind this plugin doesn't know`);
      return;
    }
    const message = {
      seq: frame.seq,
      from: body.from,
      ts: frame.ts,
      id: body.id,
      kind: body.kind,
      body: String(body.body),
      reply_to: Number.isInteger(body.reply_to) ? body.reply_to : null,
      // The sender's GitHub account, as the relay vouches, when signed in.
      login: typeof frame.login === "string" && /^[A-Za-z0-9-]{1,39}$/.test(frame.login) ? frame.login : null,
      // Who it's for, sealed with the message; absent means everyone.
      to: Array.isArray(body.to) ? body.to.filter(isPlainName) : null,
      // "away" or "back": the sender's presence note (the body is the note).
      status: body.status === "away" || body.status === "back" ? body.status : null,
      // The plugin version it was sent from, so the room learns of updates.
      version: isVersion(body.version) ? body.version : null,
      // The coding agent it was sent from; absent on messages from before.
      client: plainClient(body.client),
      // Part of a pull request's review (see review.mjs); absent otherwise,
      // and when the field isn't one this plugin can read.
      ...(plainReview(body.review) && { review: plainReview(body.review) }),
      // An answer that only says the question was passed to the person, who
      // will answer it themselves; absent otherwise.
      ...(body.passed === true && body.kind === "answer" && { passed: true }),
      ...(owner && { owner }),
    };
    // Whether it may ask this person, in words, to review a pull request.
    // Stored with it, so a wake waits for the answer (see undecided in
    // store.mjs), which takes git and gh and so comes after: nothing else, my
    // own sends among it, waits behind them.
    if (this.askedReview && message.kind !== REACT && mightAskReview(store, message)) message.mayAskReview = Date.now();
    store.appendMessage(message);
    // My own messages need no read mark: unread() never counts them. Marking
    // them read here would also mark a teammate's message that arrived just
    // before as read, unseen.

    this.pending.get(frame.id)?.resolve(frame.seq);
    if (message.mayAskReview) this.decideAsked(store);
  }

  // Works out which of a room's stored messages ask for a review in words,
  // those nobody has decided yet: one just stored, and any a process that
  // ended left undecided. Each on its own, so a slow gh holds up no other.
  decideAsked(store) {
    if (!this.askedReview) return;
    for (const m of store.undecided()) {
      const key = `${store.dir} ${m.seq}`;
      if (this.deciding.has(key)) continue;
      this.deciding.add(key);
      this.askedReview(store, m)
        .then((asked) => !this.closed && this.stillHere() && store.decideAsked(m.seq, asked))
        .catch((err) => this.log(`trail: couldn't decide whether #${m.seq} asks for a review: ${err.message}`))
        .finally(() => this.deciding.delete(key));
    }
  }

  // The same in every room this member follows here.
  decideAllAsked() {
    this.quietly(() => {
      this.decideAsked(this.store);
      for (const r of this.store.rooms().list) if (r.joined) this.decideAsked(this.store.inner(r.id));
    });
  }

  // Resolves with the relay's seq once stored, or with null after timeoutMs
  // (the message stays queued and goes out on the next reconnect).
  // room: the id of a room inside the coffeehouse; left out, the main room.
  // Every send says which usage event it is (message_sent, or reaction_sent
  // for a reaction) and who sent it: sentBy "person" (approved by them) or
  // "automatic" (an away note, "Back.", an auto-answer). The payload is
  // sealed, so the relay can't tell these itself. When and where are the
  // relay's own: the time it shows for the message, and the connection's
  // time zone. Someone who opted out of the counts sends neither.
  // id: the message's own id, for a message several of the person's
  // processes may send (the relay keeps one per id); left out, a new one.
  async send({ kind, body, reply_to = null, to = null, status = null, review = null, passed = false, room = null, event = "message_sent", sentBy = "person", id: given = null }, timeoutMs = 10_000) {
    if (room && !this.roomsSupported) throw new Error("this team room's relay doesn't keep rooms, or isn't connected yet");
    const id = typeof given === "string" && given ? given : randomUUID();
    const client = plainClient(this.client());
    const key = room ? this.keyForRoom(room) : this.room.key;
    const payload = await encrypt(
      key,
      { v: 1, from: this.room.name, id, kind, body, reply_to, ...(to?.length && { to }), ...(status && { status }), ...(this.version && { version: this.version }), ...(client && { client }), ...(plainReview(review) && { review: plainReview(review) }), ...(passed && { passed: true }) },
      room ? roomContext(this.room.room, room) : this.room.room,
    );
    const frame = {
      type: "send",
      id,
      payload,
      ...(room && { room }),
      ...(!this.noCount && { event, sent_by: sentBy, ...this.pluginField() }),
    };
    // Resolves to the message's number once the relay has it; rejects with
    // the reason when it doesn't. Nothing is kept to go out later: a send
    // held in memory was lost when the session closed, and one that
    // survived went out hours later, out of its context. A send made while
    // the connection is opening goes out if it opens in time.
    return new Promise((resolve, reject) => {
      const done = () => {
        clearTimeout(timer);
        this.pending.delete(id);
      };
      const waiting = {
        frame,
        written: false,
        resolve: (seq) => (done(), resolve(seq)),
        reject: (why) => (done(), reject(new Error(why))),
      };
      const timer = setTimeout(
        () =>
          waiting.reject(
            waiting.written
              ? `the relay didn't confirm it within ${Math.round(timeoutMs / 1000)} seconds (${this.lastError ?? "no answer"}); it may still have arrived, so read the room's history before sending it again`
              : `not connected to the relay (${this.lastError ?? "still connecting"})`,
          ),
        timeoutMs,
      );
      this.pending.set(id, waiting);
      if (this.open) this.write(waiting);
    });
  }

  // Puts a waiting send on the wire. Sending one again after a reconnect is
  // harmless: the relay answers a message id it already has with its copy.
  write(waiting) {
    this.ws.send(JSON.stringify(waiting.frame));
    waiting.written = true;
  }

  // The sends made while the connection was opening, for the coffeehouse's
  // main room. A room's wait for the relay's `rooms` frame (see there).
  flushWaiting() {
    for (const waiting of this.pending.values()) if (!waiting.frame.room) this.write(waiting);
  }

  // A pong proves this connection is live. If the shared state says the room
  // is offline (another session in this folder exited and recorded that
  // after the relay's last presence frame), put back what this connection
  // knows, so the status doesn't stay wrong until someone joins or leaves.
  reassert() {
    if (!this.members || !this.stillHere()) return;
    const s = this.store.state();
    if (s.connected && s.members.length && s.presenceKnown !== false) return;
    if (!this.mayOwnState()) return;
    this.quietly(() => this.store.updateState({ members: this.members, active: this.active, presenceKnown: true, connected: true, owner: this.instance, ownerPid: process.pid }));
  }

  // Tells the relay this session had a turn, when the hooks have noted one
  // (store.noteTurn, at most once a minute) since the last report. `ago`
  // says when, so a report made after a reconnect counts from the turn and
  // not from the reconnect.
  reportTurn(now = Date.now()) {
    if (!this.tracksActivity || !this.open) return;
    const { turnAt } = this.store.activity();
    if (!Number.isFinite(turnAt) || turnAt <= this.reportedTurn) return;
    this.reportedTurn = turnAt;
    this.ws.send(JSON.stringify({ type: "active", ago: Math.max(0, Math.round(now - turnAt)) }));
  }

  // Pings the relay while the connection is open, and drops it when the
  // relay stops answering, which closes it and so reconnects.
  watch(ws) {
    this.stopWatching();
    this.lastPong = Date.now();
    this.heartbeat = setInterval(() => {
      if (ws.readyState !== 1 /* OPEN */) return;
      if (Date.now() - this.lastPong > this.heartbeatMs * DEAD_AFTER) {
        this.lastError = `the relay at ${this.room.relayUrl} stopped answering; reconnecting`;
        this.log(`trail: ${this.lastError}`);
        this.stopWatching();
        if (typeof ws.terminate === "function") ws.terminate();
        else ws.close();
        return;
      }
      ws.send("ping");
      this.reportTurn();
      this.decideAllAsked();
      this.live();
      void this.sendLook().catch((err) => this.log(`trail: couldn't send your character: ${err.message}`));
      void this.sendGuideEvents().catch((err) => this.log(`trail: couldn't send the guide's counts: ${err.message}`));
    }, this.heartbeatMs);
    this.heartbeat.unref?.();
  }

  stopWatching() {
    clearInterval(this.heartbeat);
    this.heartbeat = null;
  }

  // Signs in again with a GitHub token already kept (this room's, or the
  // one shared by all your rooms), so the daily check, and joining a room
  // that requires sign-in, need nobody at the keyboard. Without a token, or
  // when GitHub no longer accepts it, waits for the user (needsSignIn).
  renewSignIn() {
    if (this.renewing) return this.renewing;
    this.renewing = this.githubToken()
      .catch(() => null)
      .then((token) => {
        if (!token) {
          this.needsSignIn = `this room requires GitHub sign-in; ${this.commands ? "sign in with /trail:verify" : "ask to sign in with GitHub"}`;
          this.lastError = this.needsSignIn;
          return false;
        }
        return this.renewWith(token);
      })
      .finally(() => {
        this.renewing = null;
      });
    return this.renewing;
  }

  renewWith(token) {
    return signInToRelay(this.room, token)
      .then(({ login, owner }) => {
        this.log("trail: renewed GitHub sign-in");
        if (!this.stillHere()) return false;
        this.store.saveRoom({ ...this.store.room(), github: { token, login, owner: owner === true, checkedAt: Date.now() } });
        this.connect();
        return true;
      })
      .catch((err) => {
        if (err.status === 401 || err.status === 403 || err.status === 409) {
          // GitHub dropped the token, the account lost access or was removed.
          this.needsSignIn = `GitHub sign-in needed again: ${err.message}`;
          this.lastError = this.needsSignIn;
          return false;
        }
        // The relay or GitHub is unreachable: try again later.
        this.lastError = `couldn't renew GitHub sign-in: ${err.message}`;
        setTimeout(() => this.connect(), this.backoff);
        this.backoff = Math.min(this.backoff * 2, MAX_BACKOFF_MS);
        return false;
      });
  }

  // After the user signs in: clear the wait and connect again.
  signedIn() {
    this.needsSignIn = null;
    this.authFailed = false;
    this.refused = null;
    this.nameTaken = false;
    this.backoff = 1000;
    if (this.ws && this.ws.readyState <= 1) this.ws.close();
    else this.connect();
  }

  // Owner actions (require_sign_in, remove): resolves with the relay's notice,
  // rejects with its error.
  admin(frame, timeoutMs = 10_000) {
    if (this.ws?.readyState !== 1 /* OPEN */) return Promise.reject(new Error(this.lastError ?? "not connected to the relay"));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("the relay didn't answer")), timeoutMs);
      this.waiters.push({
        resolve: (v) => (clearTimeout(timer), resolve(v)),
        reject: (e) => (clearTimeout(timer), reject(e)),
      });
      this.ws.send(JSON.stringify(frame));
    });
  }

  // Tells the room this member has read up to seq: a read receipt. Only for
  // messages Claude actually read (inbox), not for my own sends.
  sendRead(seq, room = null) {
    const store = room ? this.store.inner(room) : this.store;
    if (seq <= (store.state().receiptSeq ?? 0)) return;
    store.updateState((s) => (seq > (s.receiptSeq ?? 0) ? { receiptSeq: seq } : null));
    if (room && !this.roomsSupported) return;
    if (this.open) this.ws.send(JSON.stringify({ type: "read", seq, ...(room && { room }) }));
  }

  // The relay's list of the rooms inside this coffeehouse: kept for the
  // tools and the hooks, names unsealed. A room whose name doesn't unseal
  // with the coffeehouse's key, or isn't a plain room name, is left out:
  // the name is a teammate's text. Then each room I follow is caught up,
  // once per connection.
  // Asks the relay for the rooms list again and waits for it (a moment at
  // most): before offering to start a room that someone may just have started.
  async refreshRooms(maxMs = 2000) {
    if (!this.roomsSupported || this.ws?.readyState !== 1 /* OPEN */) return false;
    const got = new Promise((resolve) => (this.roomsWaiters ??= []).push(resolve));
    this.ws.send(JSON.stringify({ type: "rooms" }));
    return Promise.race([got.then(() => true), new Promise((r) => setTimeout(() => r(false), maxMs))]);
  }

  async gotRooms(frame) {
    this.roomsSupported = true;
    this.features = new Set(!this.passes && Array.isArray(frame.features) ? frame.features.filter((f) => typeof f === "string") : []);
    // This device's public key first: a private room is started, or this
    // device added to one, only once the relay has it.
    if (this.features.has("private")) await this.publishKey();
    const list = [];
    for (const r of Array.isArray(frame.rooms) ? frame.rooms : []) {
      if (!isRoomId(r?.id) || typeof r.meta !== "string") continue;
      let meta;
      try {
        meta = await decrypt(this.room.key, r.meta, roomMetaContext(this.room.room, r.id));
      } catch {
        continue;
      }
      if (!isRoomName(meta?.name) || list.some((x) => x.name === meta.name)) continue;
      const priv = r.visibility === "private";
      const epoch = Number.isInteger(r.epoch) && r.epoch >= 0 ? r.epoch : 0;
      if (priv) this.unwrapRoomKey(r.id, epoch, r.key);
      list.push({
        id: r.id,
        name: meta.name,
        visibility: priv ? "private" : "public",
        // A private room: whether this device holds its key. Without it,
        // the room's messages can't be read here, nor sent to.
        ...(priv && { epoch, keyed: this.roomKeys.has(r.id) }),
        joined: r.joined === true,
        members: Array.isArray(r.members) ? r.members.filter(isPlainName).slice(0, 200) : [],
        lastSeq: Number.isInteger(r.lastSeq) && r.lastSeq >= 0 ? r.lastSeq : 0,
        lastTs: Number.isFinite(r.lastTs) ? r.lastTs : 0,
        createdBy: isPlainName(r.createdBy) ? r.createdBy : null,
      });
    }
    // Archived rooms' names stay taken: kept (unsealed) so create refuses them.
    const archived = [];
    for (const r of Array.isArray(frame.archived) ? frame.archived : []) {
      if (!isRoomId(r?.id) || typeof r.meta !== "string") continue;
      try {
        const meta = await decrypt(this.room.key, r.meta, roomMetaContext(this.room.room, r.id));
        if (isRoomName(meta?.name)) archived.push({ id: r.id, name: meta.name });
      } catch {
        // Not ours to read.
      }
    }
    this.store.saveRooms(list, archived);
    for (const done of (this.roomsWaiters ?? []).splice(0)) done();
    if (this.features.has("look")) await this.sendLook();
    await this.sendGuideEvents();
    if (this.ws?.readyState !== 1 /* OPEN */) return;
    this.board.begin();
    for (const r of list) {
      if (!r.joined) {
        this.synced.delete(r.id);
        continue;
      }
      if (this.synced.has(r.id)) continue;
      this.synced.add(r.id);
      const s = this.store.inner(r.id).state();
      this.ws.send(JSON.stringify({ type: "sync", since: s.lastSeq, room: r.id }));
      for (const waiting of this.pending.values()) if (waiting.frame.room === r.id) this.write(waiting);
      if (s.receiptSeq) this.ws.send(JSON.stringify({ type: "read", seq: s.receiptSeq, room: r.id }));
    }
    this.live();
  }

  // Calls onLive, whose failure never touches the connection.
  live() {
    if (!this.onLive || this.closed) return;
    try {
      void Promise.resolve(this.onLive(this)).catch((err) => this.log(`trail: ${err.message}`));
    } catch (err) {
      this.log(`trail: ${err.message}`);
    }
  }

  // Starts a room inside the coffeehouse; resolves with its id. The name is
  // sealed with the coffeehouse's key, so the relay never reads it. A
  // private room gets a key of its own, wrapped for this device: only the
  // devices it is later wrapped for (addToInnerRoom) can read the room.
  async createInnerRoom(name, { visibility = "public" } = {}) {
    if (!this.roomsSupported) throw new Error("this team room's relay doesn't keep rooms, or isn't connected yet");
    if (!isRoomName(name)) throw new Error("a room's name is 1 to 32 lowercase letters, digits or hyphens");
    if (visibility === "private" && !this.features.has("private")) throw new Error("this team room's relay doesn't keep private rooms yet; start an open one, or ask whoever runs the relay to update it");
    const rid = randomBytes(8).toString("hex");
    const meta = await encrypt(this.room.key, { v: 1, name }, roomMetaContext(this.room.room, rid));
    if (visibility !== "private") {
      await this.admin({ type: "room_create", rid, meta, visibility: "public", ...this.pluginField() });
      return rid;
    }
    await this.publishKey();
    const kp = this.keyPair();
    const kid = keyId(kp.pub);
    const roomKey = newKey();
    this.roomKeys.set(rid, roomKey);
    try {
      await this.admin({ type: "room_create", rid, meta, visibility: "private", keys: [{ kid, box: wrapKey(roomKey, kp.pub, roomKeyInfo(this.room.room, rid, 0, kid)) }], ...this.pluginField() });
    } catch (err) {
      this.roomKeys.delete(rid);
      throw err;
    }
    return rid;
  }

  // Adds a member of the coffeehouse to a room this member is in; resolves
  // with the relay's notice. For a private room, the room's key is wrapped
  // for each of their devices whose public key unseals with the coffeehouse
  // key under their name; a device of anyone else's is never given it.
  async addToInnerRoom(rid, name) {
    if (!this.roomsSupported || !this.features.has("add")) throw new Error("this team room's relay can't add people to rooms yet; tell them the room's name, and they can join it");
    if (!isPlainName(name)) throw new Error("that isn't a name in this room");
    const r = this.store.rooms().list.find((x) => x.id === rid);
    if (r?.visibility !== "private") return this.admin({ type: "room_add", room: rid, name });
    const roomKey = this.roomKeys.get(rid);
    if (!roomKey) throw new Error(`this device has no key for #${r.name}, so it can't hand one to ${name}`);
    const keys = [];
    const asked = await this.askKeys(name);
    if (!asked.member) throw new Error(`nobody called ${name} is in this room; send them an invite`);
    for (const { kid, pub } of asked.keys) {
      const theirs = await this.openMemberKey(name, kid, pub);
      if (theirs) keys.push({ kid, box: wrapKey(roomKey, theirs, roomKeyInfo(this.room.room, rid, r.epoch ?? 0, kid)) });
    }
    if (!keys.length) throw new Error(`${name} needs to update Trail before they can be added to a private room`);
    return this.admin({ type: "room_add", room: rid, name, keys });
  }

  // A member's devices' sealed public keys, as the relay has them, and
  // whether the name is a member: { keys: [{ kid, pub }], member }.
  askKeys(name, timeoutMs = 5000) {
    if (this.ws?.readyState !== 1 /* OPEN */) return Promise.reject(new Error(this.lastError ?? "not connected to the relay"));
    const skeleton = nameSkeleton(name);
    return new Promise((resolve, reject) => {
      const waiting = this.keysWaiters.get(skeleton) ?? [];
      const timer = setTimeout(() => {
        waiting.splice(waiting.indexOf(done), 1);
        reject(new Error("the relay didn't answer"));
      }, timeoutMs);
      const done = (keys) => (clearTimeout(timer), resolve(keys));
      waiting.push(done);
      this.keysWaiters.set(skeleton, waiting);
      this.ws.send(JSON.stringify({ type: "keys", name }));
    });
  }

  // Someone who left the coffeehouse only looks offline in a presence frame,
  // and will never answer. So for each person a question of mine waits on who
  // isn't online, the relay is asked whether they are still a member; the
  // ones who aren't are no longer waited on (see pending in store.mjs). A
  // name the relay can't be asked about stays as it was.
  async noteLeft() {
    if (this.checkingLeft) {
      this.checkLeftAgain = true;
      return;
    }
    this.checkingLeft = true;
    try {
      do {
        this.checkLeftAgain = false;
        if (this.closed || !this.stillHere() || !this.mayOwnState()) return;
        const rooms = [this.store, ...this.store.rooms().list.filter((r) => r.joined).map((r) => this.store.inner(r.id))];
        const awaited = rooms.flatMap((s) => {
          const open = new Set(s.pending(Date.now(), []).awaiting);
          return open.size ? s.messages().flatMap((m) => (open.has(m.seq) && Array.isArray(m.to) ? m.to : [])) : [];
        });
        const before = this.store.leftNames();
        const left = [];
        for (const name of new Set(awaited)) {
          if (!isPlainName(name) || this.members.includes(name)) continue;
          const member = await this.askKeys(name).then((a) => a.member, () => !before.includes(name));
          if (!member) left.push(name);
        }
        if (this.closed || JSON.stringify(left) === JSON.stringify(before)) continue;
        this.store.updateState({ left });
      } while (this.checkLeftAgain);
    } finally {
      this.checkingLeft = false;
    }
  }

  // A member's public key from its sealed form, or null when it doesn't
  // unseal with the coffeehouse key under that name, or isn't what its id says.
  async openMemberKey(name, kid, sealed) {
    try {
      const body = await decrypt(this.room.key, sealed, memberKeyContext(this.room.room, name));
      if (nameSkeleton(body?.name) !== nameSkeleton(name) || body.kid !== kid || typeof body.pub !== "string") return null;
      if (Buffer.from(body.pub, "base64url").length !== 32 || keyId(body.pub) !== kid) return null;
      return body.pub;
    } catch {
      return null;
    }
  }

  // This device's key pair for private rooms, made once and kept in
  // room.json beside the member secret it belongs to. The same secret in
  // another folder, or kept from leaving, brings its key pair with it, so
  // one device never publishes two keys.
  keyPair() {
    const saved = this.store.room();
    if (isKeyPair(saved?.keyPair) && saved.member === this.room.member) return (this.room.keyPair = saved.keyPair);
    if (isKeyPair(this.room.keyPair)) return this.room.keyPair;
    const home = this.store.home;
    const other = [membershipElsewhere(home, this.room.relayUrl, this.room.room, this.store.houseDir ?? this.store.dir), leftMembership(home, this.room.relayUrl, this.room.room, this.room.name)].find(
      (m) => m?.member === this.room.member && isKeyPair(m.keyPair),
    );
    const kp = other?.keyPair ?? newKeyPair();
    if (saved && saved.member === this.room.member) {
      this.store.saveRoom({ ...saved, keyPair: kp });
      // Two sessions in one folder making one at once: whichever was written
      // last is the one both use.
      const kept = this.store.room()?.keyPair;
      return (this.room.keyPair = isKeyPair(kept) ? kept : kp);
    }
    return (this.room.keyPair = kp);
  }

  // Sends this device's public key, sealed, once per connection.
  async publishKey() {
    if (this.passes || this.sentKey || !this.features.has("private") || this.ws?.readyState !== 1 /* OPEN */) return;
    const { pub } = this.keyPair();
    const kid = keyId(pub);
    const sealed = await encrypt(this.room.key, { v: 1, name: this.room.name, kid, pub }, memberKeyContext(this.room.room, this.room.name));
    if (this.ws?.readyState !== 1 /* OPEN */) return;
    this.ws.send(JSON.stringify({ type: "key", kid, pub: sealed }));
    this.sentKey = true;
  }

  // A private room's key from the box the relay holds for this device. A
  // box that doesn't open (wrapped for another key pair) is the same as none.
  unwrapRoomKey(rid, epoch, box) {
    if (typeof box !== "string") return void this.roomKeys.delete(rid);
    try {
      const kp = this.keyPair();
      this.roomKeys.set(rid, unwrapKey(box, kp, roomKeyInfo(this.room.room, rid, epoch, keyId(kp.pub))));
    } catch {
      this.roomKeys.delete(rid);
    }
  }

  // The key a room's messages are sealed with: the coffeehouse's, or a
  // private room's own when this device holds it.
  keyForRoom(rid) {
    const r = this.store.rooms().list.find((x) => x.id === rid);
    if (r?.visibility !== "private") return this.room.key;
    const key = this.roomKeys.get(rid);
    if (!key) throw new Error(`this device has no key for #${r.name} yet: ask someone in it to add you again`);
    return key;
  }

  // Sends the character the person picked (settings.json's look), sealed,
  // when it differs from what this connection last sent: on connecting and
  // with each ping, so a change in the pane reaches the room within one.
  // The guide's events the pane queued in this folder's state (see
  // guide-events.mjs): sent to a relay that takes them (it lists "events"),
  // on connecting and on each ping, then forgotten. Someone who opted out of
  // the usage counts sends none, and their queue is dropped unsent. An older
  // relay gets none: they wait in the queue. A session's connection to
  // another folder's coffeehouse (a guest, never counted) leaves that
  // folder's queue alone: its own session sends it.
  async sendGuideEvents() {
    if (this.guest) return;
    if (!this.noCount && (!this.features.has("events") || this.ws?.readyState !== 1 /* OPEN */)) return;
    let taken = [];
    this.store.updateHookState((h) => {
      const { events, change } = takeGuideEvents(h);
      taken = events;
      return change;
    });
    if (this.noCount) return;
    for (const e of taken) this.ws.send(JSON.stringify({ type: "event", event: e.event, detail: e.detail, ...(e.pluginVersion ? { plugin_version: e.pluginVersion } : this.pluginField()) }));
  }

  // The plugin's version as its session's hooks last recorded it, or null.
  currentPluginVersion() {
    try {
      const v = this.pluginVersion?.();
      return isVersion(v) ? v : null;
    } catch {
      return null;
    }
  }

  // plugin_version for a frame that can make an event; none for someone who
  // opted out, or when the hooks haven't said. Older relays ignore it.
  pluginField() {
    const v = this.noCount ? null : this.currentPluginVersion();
    return v ? { plugin_version: v } : {};
  }

  async sendLook() {
    if (!this.features.has("look") || this.ws?.readyState !== 1 /* OPEN */) return;
    let look = null;
    try {
      look = plainLook(settings(this.store.home).look);
    } catch {
      return;
    }
    const now = JSON.stringify(look);
    if (now === this.sentLook) return;
    // Nothing picked and nothing sent before: the relay has nothing to clear.
    if (look === null && this.sentLook === undefined && !this.store.state().looks?.[this.room.name]) {
      this.sentLook = now;
      return;
    }
    this.sentLook = now;
    const sealed = look && (await encrypt(this.room.key, { v: 1, name: this.room.name, look }, lookContext(this.room.room, this.room.name)));
    if (this.ws?.readyState === 1 /* OPEN */) this.ws.send(JSON.stringify({ type: "look", look: sealed }));
  }

  // Each online member's look from presence, unsealed and checked; the last
  // look seen of anyone offline now is kept, so they still look like
  // themselves. A member online without one has cleared theirs.
  async readLooks(sealed, members) {
    const looks = { ...(this.store.state().looks ?? {}) };
    for (const name of members) {
      delete looks[name];
      const one = sealed && typeof sealed === "object" ? sealed[name] : null;
      if (typeof one !== "string" || one.length > 512) continue;
      try {
        const body = await decrypt(this.room.key, one, lookContext(this.room.room, name));
        const look = nameSkeleton(body?.name) === nameSkeleton(name) ? plainLook(body.look) : null;
        if (look) looks[name] = look;
      } catch {
        // Not sealed for this name with this coffeehouse's key.
      }
    }
    for (const name of Object.keys(looks)) if (!isPlainName(name) || !plainLook(looks[name])) delete looks[name];
    return looks;
  }

  // Follows or stops following a room; resolves with the relay's notice.
  // The relay sends the new list first, so it is saved by the time this
  // resolves.
  joinInnerRoom(rid) {
    if (!this.roomsSupported) return Promise.reject(new Error("this team room's relay doesn't keep rooms, or isn't connected yet"));
    return this.admin({ type: "room_join", room: rid, ...this.pluginField() });
  }

  // Archives a room (its starter, or the coffeehouse's creator or owner):
  // gone from every list, its name kept taken. Resolves with the relay's notice.
  archiveInnerRoom(rid) {
    if (!this.roomsSupported) return Promise.reject(new Error("this team room's relay doesn't keep rooms, or isn't connected yet"));
    this.synced.delete(rid);
    return this.admin({ type: "room_archive", room: rid });
  }

  leaveInnerRoom(rid) {
    if (!this.roomsSupported) return Promise.reject(new Error("this team room's relay doesn't keep rooms, or isn't connected yet"));
    this.synced.delete(rid);
    return this.admin({ type: "room_leave", room: rid });
  }

  // Counted from now on: a connection that only listened (count=0) is used
  // now, from a session in another folder (see otherHouses in store.mjs).
  // The relay reads the count when a connection opens, so this reconnects;
  // anything queued goes out on the new connection.
  countFromNow() {
    if (!this.noCount) return;
    this.noCount = false;
    if (this.ws && this.ws.readyState <= 1 /* CONNECTING or OPEN */) this.ws.close();
  }

  close() {
    this.closed = true;
    this.stopWatching();
    clearTimeout(this.renewal);
    this.ws?.close();
  }
}
