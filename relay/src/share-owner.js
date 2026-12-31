// The owner of a shared session, at a browser. Whoever made a share manages
// it from their own computer, with their member secret. An app that signs
// people in can let them do it from a web page too: it signs a pass that says
// its holder is the share's owner (passes.js, owner: true).
//
// Which shares take one: a share that needs passes, and an open share whose
// maker said so when making it, by naming the key its owner's passes are
// signed with (POST /rooms, ownerKey: "<key id>"). A share that named a key
// takes an owner's pass from that key alone.
//
// Who they are here: whoever made the share, so their browser goes by the
// maker's name, whatever their pass says. It isn't listed among the members,
// where that name means the maker's own session is connected; presence says
// it apart, owner: { name, web }. What they write carries owner: true. The
// relay puts both there itself, from the pass, and nobody else ever gets a
// name the maker has used.
//
// What they may ask, as frames of their own:
//   { type: "owner", id, action, name? }    from the owner's browser
//   { type: "owner", id, action, name, at } to whoever made the share alone
//   { type: "owner_result", id, ok, reason?, error? }
//                                           whether the relay passed it on
//   { type: "owner_answer", id, ok, reason? }
//                                           what the maker made of it, from
//                                           the maker, to the owner's browsers
//   { type: "may_change", names }           from the maker: who may make changes
//                                           now, all of them each time. Told to
//                                           everyone as presence's mayChange,
//                                           and grants nothing
// An `owner` frame is made here and only for a connection holding an owner's
// pass. Everything a visitor sends reaches others as `msg`, whatever is in it.
// The relay carries out remove, readmit and close itself. What letting someone
// make changes means, and whether a browser may ask it at all, is up to the
// maker's computer.

import { noteOut, setFullAccess, toMaker } from "./access.js";
import { allowed } from "./limits.js";
import { nameSkeleton, validateName } from "./protocol.js";

const ASKS = new Set(["allow_changes", "talk_only", "remove", "readmit", "close"]);
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const REASON = /^[a-z_]{1,32}$/;
// How many asks passed on are remembered, so one sent again isn't passed on
// again: an old yes would undo a newer no.
const KEPT_IDS = 500;

const REFUSALS = {
  malformed: "that isn't something an owner can ask, or it lacks an id or a name",
  nobody: "nobody of that name has been in this share",
  removed: "they were removed; let them back in first",
  not_removed: "they weren't removed",
  open: "anyone with the link can come back to an open share; close it instead",
  away: "whoever made this share isn't connected, so nothing was changed",
  repeated: "that was already passed on",
  too_fast: "asking too fast; wait a minute and ask again",
};

export const REMOVED = "you were removed from this shared session";

// Whether this share can have an owner at a browser.
export const hasOwner = (room) => room.needsPass() || room.meta("owner_key") !== null;

// Whether an owner's pass signed with this key is good in this share.
export function ownerKeyOk(room, kid) {
  const named = room.meta("owner_key");
  return named === null ? room.needsPass() : kid === named;
}

// ---- Names ----

// The names whoever made the share has used in it, as skeletons. None before
// they first connect.
export const hostNames = (room) => room.metaJson("host_names") ?? [];

const keep = (room, key, value) => room.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)`, key, JSON.stringify(value));

// The maker connected under this name: it stays theirs, and their browser
// goes by it from now on.
export function noteHost(room, name) {
  keep(room, "host_names", [...new Set([...hostNames(room), nameSkeleton(name)])]);
  keep(room, "host_name", name);
  for (const ws of room.live()) {
    const a = ws.deserializeAttachment();
    if (a.owner) ws.serializeAttachment({ ...a, name });
  }
}

// Why someone who isn't the maker can't have this name yet, or ever, or null.
export function nameRefusal(room, name) {
  const hosts = hostNames(room);
  if (!hosts.length) return "early";
  return hosts.includes(nameSkeleton(name)) ? "taken" : null;
}

// ---- The owner's browser ----

// Lets it in. Without the room's token it hears who is here and the answers
// to what it asks, and nothing that is said.
export async function welcomeOwner(room, ws, { asked, who, tokenHash }) {
  const name = room.metaJson("host_name");
  ws.serializeAttachment({ name, login: null, githubId: null, room: asked.room, counted: false, connectedAt: Date.now(), activeAt: 0, synced: [], secretHash: who.person, tokenHash, passEnds: who.endsAt, rev: who.rev, owner: true, ...(tokenHash === null && { apart: true }) });
  if (tokenHash !== null) ws.send(JSON.stringify(await room.roomFrame(who.person, tokenHash)));
  await room.scheduleSweep();
  room.broadcastPresence();
}

// What presence says of the owner, in a share that can have one.
export function ownerHere(room, attachments) {
  if (!hasOwner(room)) return {};
  const name = room.metaJson("host_name");
  return name === null ? {} : { owner: { name, web: attachments.some((a) => a.owner === true) } };
}

// ---- People removed ----

const removedPeople = (room) => room.metaJson("removed_people") ?? {};

export const isRemoved = (room, person) => Object.hasOwn(removedPeople(room), person);

export const removedNames = (room) => Object.values(removedPeople(room));

// ---- Who may make changes now ----

// What the maker last said, for pages to show. Nothing here goes by it.
const MAX_MAY_CHANGE = 200;

function setMayChange(room, ws, names) {
  let skeletons;
  try {
    if (!Array.isArray(names) || names.length > MAX_MAY_CHANGE) throw new Error("not a list");
    skeletons = [...new Set(names.map((name) => nameSkeleton(validateName(name))))];
  } catch {
    return say(ws, { type: "error", error: `may_change needs names, a list of up to ${MAX_MAY_CHANGE} names` });
  }
  keep(room, "may_change", skeletons.filter((skeleton) => {
    const row = hostNames(room).includes(skeleton) ? null : room.memberRow(skeleton);
    return row && !isRemoved(room, row.secret_hash);
  }));
  room.broadcastPresence();
}

const dropMayChange = (room, person) => {
  const listed = room.metaJson("may_change");
  if (listed) keep(room, "may_change", listed.filter((skeleton) => room.memberRow(skeleton)?.secret_hash !== person));
};

// For presence: nothing until the maker has said.
export function mayChange(room) {
  const listed = hasOwner(room) ? room.metaJson("may_change") : null;
  return listed ? { mayChange: listed.map((skeleton) => room.memberRow(skeleton)?.display ?? skeleton).sort() } : {};
}

// ---- What the owner asks ----

const say = (ws, frame) => {
  try {
    ws.send(JSON.stringify(frame));
  } catch {
    // Closing.
  }
};

// A frame about the owner's asks, or from the owner's browser. Whether it was
// dealt with here; the room goes on with the rest.
export async function ownerFrames(room, ws, raw) {
  let frame = null;
  try {
    frame = JSON.parse(raw);
  } catch {
    // The room answers that.
  }
  const a = ws.deserializeAttachment();
  if (frame?.type === "owner_answer") {
    if (!room.isCreator(a.secretHash)) say(ws, { type: "error", error: "only whoever made this share can answer its owner" });
    else answer(room, ws, frame);
    return true;
  }
  if (frame?.type === "may_change") {
    if (!room.isCreator(a.secretHash)) say(ws, { type: "error", error: "only whoever made this share can say who may make changes" });
    else setMayChange(room, ws, frame.names);
    return true;
  }
  if (frame?.type === "full_access") {
    if (!room.isCreator(a.secretHash)) say(ws, { type: "error", error: "only whoever made this share can say whether full access is on" });
    else if (!setFullAccess(room, frame.state)) say(ws, { type: "error", error: "full_access needs a state: allowed, waiting or refused" });
    return true;
  }
  if (frame?.type === "owner") {
    if (a.owner !== true) say(ws, { type: "error", error: "only this share's owner can ask that, with an owner's pass" });
    else await ask(room, ws, frame);
    return true;
  }
  if (a.owner !== true || frame === null) return false;
  // Their browser reads and writes in the main room. The rest is for the
  // maker's own connection, whose name it goes by.
  const may = !a.apart && (frame.type === "sync" || frame.type === "send") && frame.room == null;
  if (!may) say(ws, { type: "error", error: a.apart ? "this connection came without the room's token, so it can only manage the share" : "an owner's browser can't do that" });
  return !may;
}

function answer(room, ws, frame) {
  if (typeof frame.id !== "string" || !ID.test(frame.id) || typeof frame.ok !== "boolean") {
    return say(ws, { type: "error", error: "owner_answer needs an id and ok, true or false" });
  }
  const reason = typeof frame.reason === "string" && REASON.test(frame.reason) ? { reason: frame.reason } : {};
  for (const peer of room.live()) {
    if (peer.deserializeAttachment().owner) say(peer, { type: "owner_answer", id: frame.id, ok: frame.ok, ...reason });
  }
}

async function ask(room, ws, { id, action, name: typed }) {
  const known = typeof id === "string" && ID.test(id);
  const refuse = (reason) => say(ws, { type: "owner_result", id: known ? id : null, ok: false, reason, error: REFUSALS[reason] });
  let name = null;
  try {
    if (action !== "close") name = validateName(typed);
  } catch {
    return refuse("malformed");
  }
  if (!known || !ASKS.has(action)) return refuse("malformed");
  const done = () => say(ws, { type: "owner_result", id, ok: true });

  if (action === "close") {
    tellMaker(room, { id, action });
    done();
    return room.shut();
  }
  if (!(await allowed(room.env.LIMIT_SENDS, `owner:${ws.deserializeAttachment().room}`))) return refuse("too_fast");
  // Waiting for that, their connection may have ended. Nothing waits from here on.
  if (room.shutOut(ws)) return;

  const skeleton = nameSkeleton(name);
  const row = hostNames(room).includes(skeleton) ? null : room.memberRow(skeleton);
  if (!row) return refuse("nobody");
  const ids = room.metaJson("owner_ids") ?? [];
  if (ids.includes(id)) return refuse("repeated");
  const person = row.secret_hash;
  const shown = row.display ?? name;
  const out = isRemoved(room, person);

  if (action === "remove" || action === "readmit") {
    if (!room.needsPass()) return refuse("open");
    if (action === "readmit" && !out) return refuse("not_removed");
    const people = removedPeople(room);
    if (action === "remove") people[person] = shown;
    else delete people[person];
    keep(room, "removed_people", people);
    if (action === "remove") {
      dropMayChange(room, person);
      noteOut(room, person);
    }
  } else if (out && action === "allow_changes") {
    return refuse("removed");
  }
  const told = tellMaker(room, { id, action, name: shown });
  // Never kept for the maker to find later: by then it may not be so.
  if (!told && (action === "allow_changes" || action === "talk_only")) return refuse("away");
  keep(room, "owner_ids", [...ids, id].slice(-KEPT_IDS));
  if (action === "remove") {
    room.closeWhere((a) => a.secretHash === person, 4003, REMOVED);
    room.broadcastPresence();
  }
  done();
}

// Sends it to the maker's own connections. Whether any was there.
const tellMaker = (room, asked) => toMaker(room, { type: "owner", ...asked, at: Date.now() });
