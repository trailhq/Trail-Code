// Which coffeehouse and room a tool call is about: this folder's, a room
// inside it, or another coffeehouse of the person's on this computer; and
// the connections to those other coffeehouses, which also answer visitors
// in a shared session's coffeehouse.

import { roomsSentence } from "./rooms-line.mjs";
import { askedReviewFor } from "./asked-review.mjs";
import { announceRuns } from "./review-announce.mjs";
import { plainClient } from "./agent.mjs";
import { sendArtifacts } from "./artifact-send.mjs";
import { RelayConnection, putArtifacts, putPiece, relayRooms, uploadSnapshot } from "./relay-client.mjs";
import { MAIN_ROOM, findHouse, houseKey, otherHouses, roomNameFrom, settings, shares } from "./store.mjs";
import { rememberHouseName } from "./house-name.mjs";
import { answerShare } from "./share-answer.mjs";
import { dropEnded, lineUnsent, linesDue } from "./live-share.mjs";
import { streamShare } from "./share-stream.mjs";
import { askedReviews, log, home, VERSION, FEATURES, START_OR_JOIN, store, connection, currentPluginVersion, countsOff, installFor, server } from "./context.mjs";
import { tokenFor } from "./signin.mjs";
import { passesFor } from "./shared-open.mjs";
import { visits } from "./visits.mjs";

// --- Your other coffeehouses (see otherHouses in store.mjs) ---
//
// A session reaches every coffeehouse its person is in on this computer, not
// only its folder's: by name, with the tools' `house`. Each is reached on its
// own relay with its own room file, and nothing of one goes to another's
// relay (principle 5). One server on the computer listens to each of them
// (claimListener), so the hooks of every session can say when something
// there is for the person; it connects uncounted (count=0), since listening
// isn't using. A session that reads or sends there is counted, as one in its
// folder would be. Nothing there wakes a session: only the folder's own room
// does, so sessions in many folders don't race to answer the same message.
export const others = new Map(); // key -> { key, name, folder, store, conn, counted }

// Coffeehouses whose name this server has worked out (see rememberHouseName),
// so git is asked once each, here and never in the hooks' polls.
const named = new Set();

export function tendOtherHouses() {
  const wanted = otherHouses(home, store.room() ? store : null);
  // Its own coffeehouse too: no other session may be there to name it.
  const own = store.room() ? [{ key: houseKey(store.room()), folder: store.projectDir, store }] : [];
  for (const h of [...own, ...wanted]) {
    if (named.has(h.key)) continue;
    named.add(h.key);
    try {
      rememberHouseName(h.store);
    } catch (err) {
      log(`trail: couldn't name the room in ${h.folder}: ${err.message}`);
    }
  }
  const keys = new Set(wanted.map((h) => h.key));
  for (const key of [...others.keys()]) if (!keys.has(key)) dropHouse(key);
  for (const h of wanted) {
    const open = others.get(h.key);
    if (open) Object.assign(open, { name: h.name, folder: h.folder });
    let listening = false;
    try {
      listening = h.store.claimListener();
    } catch (err) {
      log(`trail: couldn't claim listening to ${h.name}: ${err.message}`);
    }
    // One this session used stays open, listening or not.
    if (open?.counted) continue;
    if (listening && !open) openHouse(h, false);
    else if (!listening && open) dropHouse(h.key);
  }
}

function openHouse(h, counted) {
  const room = h.store.room();
  // A coffeehouse joined before member secrets has none: a session in its
  // own folder makes one, and connecting without one would be refused.
  // One opened with its page's code has none either: it gets in with passes,
  // and not at all once the shared session ended.
  const visit = room?.passes === true ? visits(home).find((v) => v.room === room.room && v.trail && !v.ended) : null;
  if (!room?.member && !visit) return null;
  const conn = new RelayConnection({
    store: h.store,
    room,
    log,
    version: VERSION,
    pluginVersion: currentPluginVersion,
    // A sign-in for this coffeehouse's own relay only (see tokenFor).
    githubToken: () => tokenFor(h.store.room() ?? room),
    client: () => plainClient(server.server.getClientVersion()),
    commands: FEATURES.commands,
    noCount: !counted || countsOff(),
    // It shares the coffeehouse folder's state with any session there.
    guest: true,
    // This relay's own install id, sent only once the connection counts.
    install: installFor(room.relayUrl),
    // This connection may be the first to store a message its folder's own
    // sessions then read, so it decides this as theirs would. Not in a shared
    // session's, theirs or one they visit: a stranger's words there never
    // have the person's gh asked anything.
    askedReview: h.kind ? null : (s, m) => askedReviewFor(s, m, { cache: askedReviews, log }),
    // A review posted on GitHub gets its line in the room from whichever of
    // the person's servers is connected there (review-announce.mjs).
    onLive: (c) => announceRuns(c),
    ...(visit && { passes: passesFor(visit.trail, visit) }),
  });
  conn.connect();
  const open = { key: h.key, name: h.name, folder: h.folder, store: h.store, conn, counted };
  others.set(h.key, open);
  return open;
}

export function dropHouse(key) {
  const open = others.get(key);
  if (!open) return;
  others.delete(key);
  try {
    if (open.conn.ownsState()) open.store.updateState({ connected: false, members: [] });
  } catch {
    // Presence is never worth failing over.
  }
  open.conn.close();
  open.store.releaseListener();
}

// The coffeehouse a tool call names, other than this folder's: its
// connection, opened for this session (or the listener's, counted from now).
// Throws with what the person can do when there is none.
export function useHouse(h) {
  let open = others.get(h.key);
  if (!open) open = openHouse(h, true);
  else if (!open.counted) {
    open.counted = true;
    if (!countsOff()) open.conn.countFromNow();
  }
  if (!open && h.store.room()?.passes === true) throw new Error("That shared session ended: it can only be read now, with read_shared_session.");
  if (!open) throw new Error(`The room "${h.name}" was joined by an older Trail. Open a session in ${h.folder} once, then try again.`);
  return open;
}

// Waits a moment for another coffeehouse's connection to be in (and its
// rooms listed, for a room inside it), so a send isn't only queued.
export async function houseReady(open, rid = null, maxMs = 6000) {
  const deadline = Date.now() + maxMs;
  while (Date.now() < deadline) {
    const c = open.conn;
    if (c.refused || c.needsSignIn || (c.open && (!rid || c.roomsSupported))) return;
    await new Promise((r) => setTimeout(r, 100));
  }
}

// The coffeehouse a tool call is about: { house, conn, other }. house is its
// main room's store, conn its connection; other is null for this folder's
// coffeehouse, else the open coffeehouse it names. Left out: this folder's.
export function houseTarget(named) {
  if (named === undefined || named === null || String(named).trim() === "") {
    requireRoom();
    return { house: store, conn: connection, other: null };
  }
  const mine = store.room() ? houseKey(store.room()) : null;
  const all = otherHouses(home, null);
  const found = findHouse(all, named);
  if (!found.house) {
    const off = !all.length && settings(home).otherHouses === false;
    throw new Error(off ? 'Your other rooms are turned off ("otherHouses": false in Trail\'s settings.json).' : `${found.why[0].toUpperCase()}${found.why.slice(1)}.`);
  }
  if (found.house.key === mine) {
    requireRoom();
    return { house: store, conn: connection, other: null };
  }
  const open = useHouse(found.house);
  return { house: open.store, conn: open.conn, other: open };
}

// " in the coffeehouse "assign"", for an answer about another coffeehouse.
export const inHouseWords = (target) => (target.other ? ` in the room "${target.other.name}"` : "");

// What is for the person in their other coffeehouses, in a line for a tool's
// answer; empty when nothing is.
export function otherHousesLine() {
  let news;
  try {
    news = otherHouses(home, store.room() ? store : null)
      .filter((h) => !h.kind)
      .map((h) => ({ name: h.name, ...h.store.news() }))
      .filter((n) => n.forMe || n.ask);
  } catch {
    return "";
  }
  if (!news.length) return "";
  const said = news.map((n) => (n.ask ? `${n.ask.from} asked you in "${n.name}"${n.ask.room !== MAIN_ROOM ? ` (room "${n.ask.room}")` : ""}` : `${n.forMe} for you in "${n.name}"`));
  return `\n\nIn your other rooms: ${said.join(", ")}. Read one with the inbox tool and its name as house.`;
}

export function requireRoom() {
  const room = store.room();
  if (!room || !connection) throw new Error(`This project isn't in a room. ${START_OR_JOIN}`);
  return room;
}

// The store of the room a tool call is about: the one this folder is in, or
// the one named ("main" for the coffeehouse's first room). Only rooms this
// member follows can be named. house: another coffeehouse of yours (see
// houseTarget), whose room left out is its main room.
export function roomStore(named, house = store) {
  const here = house === store;
  if (named === undefined || named === null || named === "") return here ? store.current() : house;
  const name = roomNameFrom(named);
  if (name === MAIN_ROOM) return house;
  const found = name && house.rooms().list.find((r) => r.name === name);
  if (!found) throw new Error(`There's no room called ${JSON.stringify(String(named).slice(0, 40))} in ${here ? "this room" : "that room"}. ${roomsLine(house)}${here ? houseNamed(named) : ""}`);
  if (!found.joined) throw new Error(`You aren't in the room "${found.name}" yet. Join it with the room tool (action "open", name "${found.name}"${here ? "" : ", and the same house"}) first.`);
  return house.inner(found.id);
}

// A room name that is no room here but is one of your other coffeehouses:
// said, so the agent names it as the house instead.
function houseNamed(typed) {
  try {
    const { house } = findHouse(otherHouses(home, store.room() ? store : null), typed);
    return house ? ` You have another room called "${house.name}": to send or read there, name it as house, not room.` : "";
  } catch {
    return "";
  }
}

// The rooms of a coffeehouse in a sentence or two, for a tool's answer:
// the one you're in, then what has something new, then the others you're
// in, then the rest, most recently active first. Past ROOMS_LISTED of them
// the answer counts the rest, so fifty rooms don't fill it. Another
// coffeehouse of yours is shown from its main room.
export function roomsLine(house = store) {
  const here = house === store;
  return roomsSentence({ list: house.rooms().list, here: here ? store.currentRoom() : null, news: new Map((here ? store.current() : house).elsewhere().map((e) => [e.name, e.unread])) });
}

export const inRoomWords = (view) => (view.rid ? ` in room "${view.roomName()}"` : "");

// One short line on what waits in a room just entered.
export function hereLine(view) {
  const unread = view.unread().length;
  if (!view.messages().length) return " Nothing said here yet.";
  return unread ? ` ${unread} unread: read them with the inbox tool.` : "";
}

// Waits until a room just joined has caught up with the relay's history.
export async function roomSettled(rid, maxMs = 4000) {
  const deadline = Date.now() + maxMs;
  for (;;) {
    const target = store.rooms().list.find((r) => r.id === rid)?.lastSeq ?? 0;
    if (store.inner(rid).state().lastSeq >= target || Date.now() > deadline) return;
    await new Promise((r) => setTimeout(r, 100));
  }
}

// Shares and visits that closed or expired are forgotten, as their relay says
// it to this server or to the one listening there.
export function dropOver() {
  const standing = (room) => {
    const mine = [...others.values()].find((o) => o.store.room()?.room === room);
    // One that connects with passes hears from Trail whether it is still live,
    // so this computer's clock doesn't end it between two connections.
    if (mine) return { open: mine.conn.open || (Boolean(mine.conn.passes) && !mine.conn.refused), refused: mine.conn.refused };
    const h = otherHouses(home, null).find((x) => x.store.room()?.room === room);
    return { open: h?.store.state().connected === true };
  };
  const over = new Set(dropEnded(home, Date.now(), standing));
  for (const v of visits(home)) if (v.ended) over.add(v.room);
  if (over.size) for (const [key, o] of [...others]) if (over.has(o.conn.room.room)) dropHouse(key);
}

// Visitors in the coffeehouse of a session the person shared before shares
// were live are answered by a fresh session given only the page
// (share-answer.mjs), from the one server that listens to that coffeehouse.
// One answer at a time per share. A live share's are answered by the session
// that shared it; here its visitors are only told when that can't be now
// (live-share.mjs).
const answering = new Set();
// One look at a time per share at what its session did (share-stream.mjs).
const streaming = new Set();
// And one at sending what it published: a video on its way never holds up the
// work, nor the work it.
const sendingArtifacts = new Set();
export function answerShares() {
  for (const share of shares(home)) {
    if (answering.has(share.room)) continue;
    const open = [...others.values()].find((o) => o.store.room()?.room === share.room);
    if (!open?.conn.open) continue;
    if (share.live === true) {
      // A tell that answers nothing: the question stays open.
      for (const line of linesDue(home, share.room, open.store)) {
        open.conn.send({ kind: "tell", ...line, sentBy: "automatic" }).catch((err) => {
          lineUnsent(home, share.room, open.store, line);
          log(`trail: couldn't say the shared session "${share.topic}" can't answer now: ${err.message}`);
        });
      }
      if (share.stream && !streaming.has(share.room)) {
        streaming.add(share.room);
        const room = open.store.room();
        streamShare({ home, share, store: open.store, send: (m) => open.conn.send(m), upload: (data) => uploadSnapshot(room, data), log })
          .catch((err) => log(`trail: couldn't show what the shared session "${share.topic}" did: ${err.message}`))
          .finally(() => streaming.delete(share.room));
      }
      if (share.stream && !sendingArtifacts.has(share.room)) {
        sendingArtifacts.add(share.room);
        const room = open.store.room();
        const api = { config: () => relayRooms(room.relayUrl), putPiece: (...piece) => putPiece(room, ...piece), putList: (list) => putArtifacts(room, list) };
        sendArtifacts({ share, api })
          .catch((err) => log(`trail: couldn't show what the shared session "${share.topic}" published: ${err.message}`))
          .finally(() => sendingArtifacts.delete(share.room));
      }
      continue;
    }
    answering.add(share.room);
    answerShare({ share, store: open.store, send: (m) => open.conn.send(m), log })
      .catch((err) => log(`trail: couldn't answer in the shared session "${share.topic}": ${err.message}`))
      .finally(() => answering.delete(share.room));
  }
}
