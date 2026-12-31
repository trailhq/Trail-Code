// What ties a shared session's coffeehouse to a Claude Code session, instead
// of to a project folder: the session that shared it (role "host"), which
// answers there, and each session a visitor joined it from ("visitor").
//
// <home>/session-links.json:
//   links: [{ sid, room, role, pid, seenAt, turn }]. A visit joined outside
//     this conversation has untold until its agent hears of it, and unshown
//     until its module does, where the agent heard first. turn is the last turn
//     started for it: { rules, at, toldAt, running }, and tried the
//     questions turns were started for: { seq: { n, at } }. sid is the Claude Code
//     session's id, which a resumed session keeps; seenAt is when its module
//     last asked, so "is that session open" is a question of time.
//   waiting: [{ room, pid, at }], visits joined where no session id is known:
//     by a session's server (pid, its Claude Code process), or by the
//     installer (no pid), whose visit goes to the first session the person
//     starts or types in after that.
//   ended: [{ sid, room, role, host, topic, why, at, told }], what a session
//     that was linked to it is told once it is over. Kept for a while after
//     (told), so that a message to it can be answered with why it can't go.

import fs from "node:fs";
import path from "node:path";
import { withHomeLock } from "./store.mjs";

const FILE = "session-links.json";
const LOCK = "session-links.lock";
// A session asks every few seconds while it runs; past this it is closed.
const OPEN_MS = 60_000;
// How often a session's last-seen time is written while nothing changes.
const TOUCH_MS = 15_000;
// How long the installer's visit waits for a session.
const WAIT_MS = 30 * 60_000;
// A cleared session's process asks again within seconds. Much later, the
// same process id is another session's.
const REPLACED_MS = 10 * 60_000;
// How long a closed session can still hear that a share it was in is over.
const ENDED_MS = 7 * 24 * 60 * 60_000;

function read(home) {
  let all = null;
  try {
    all = JSON.parse(fs.readFileSync(path.join(home, FILE), "utf8"));
  } catch {
    // None yet, or damaged: no links.
  }
  const list = (v, ok) => (Array.isArray(v) ? v.filter((e) => e && typeof e.room === "string" && ok(e)) : []);
  return {
    links: list(all?.links, (l) => typeof l.sid === "string" && l.sid && (l.role === "host" || l.role === "visitor") && Number.isFinite(l.seenAt)),
    waiting: list(all?.waiting, (w) => Number.isFinite(w.at)),
    ended: list(all?.ended, (e) => typeof e.sid === "string" && Number.isFinite(e.at)),
  };
}

// fn changes what it is given, under the lock; nothing is written when it
// returns false.
function update(home, fn) {
  return withHomeLock(home, LOCK, () => {
    const all = read(home);
    const said = fn(all);
    if (said === false) return said;
    const file = path.join(home, FILE);
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(all, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, file);
    return said;
  });
}

const put = (all, link) => {
  all.links = [...all.links.filter((l) => !(l.sid === link.sid && l.room === link.room)), link];
};

// Whether anything here is for any session: asked on every read of the room,
// so that the rest is asked only where a session shared or joined something.
export function anyLinks(home) {
  const { links, waiting, ended } = read(home);
  return links.length + waiting.length + ended.filter((e) => !e.told).length > 0;
}

export function linkSession(home, sid, { room, role, pid = null }, now = Date.now()) {
  if (!sid) throw new Error("a link needs a session");
  update(home, (all) => put(all, { sid, room, role, pid, seenAt: now }));
}

export function linksFor(home, sid) {
  if (!sid) return [];
  return read(home)
    .links.filter((l) => l.sid === sid)
    .map(({ room, role, seenAt }) => ({ room, role, seenAt }));
}

// --- The turns started for a link ---

const TURN_MS = 10 * 60_000;

// A turn is about to start in this session for this room, with these rules.
export function noteLinkTurn(home, sid, room, rules, seq = null, now = Date.now()) {
  update(home, (all) => {
    for (const l of all.links) {
      if (l.sid !== sid || l.room !== room) continue;
      l.turn = { rules, at: now, toldAt: 0, running: false };
      if (seq !== null) l.tried = { ...l.tried, [seq]: { n: (l.tried?.[seq]?.n ?? 0) + 1, at: now } };
    }
  });
}

// How long after a turn was started for a question still open another is: a
// turn can fail, be stopped or be refused its answer. Past the last, the
// question is the person's.
const AGAIN_MS = [60_000, 10 * 60_000];

// Whether a question whose turn came to nothing gets another now ("again"),
// has had them all ("stuck"), or neither (null).
export function triedOut(home, sid, room, seq, now = Date.now()) {
  const l = read(home).links.find((x) => x.sid === sid && x.room === room);
  const tried = l?.tried?.[seq];
  if (!tried || (l.turn?.running === true && now - l.turn.at < TURN_MS)) return null;
  const wait = AGAIN_MS[tried.n - 1];
  if (wait !== undefined) return now - tried.at >= wait ? "again" : null;
  return now - tried.at >= AGAIN_MS[0] ? "stuck" : null;
}

// Whether a question in a share has had every try, whichever session's.
export function isStuck(home, room, seq, now = Date.now()) {
  return read(home).links.some((l) => l.role === "host" && l.room === room && triedOut(home, l.sid, room, seq, now) === "stuck");
}

// Whether a turn was noted for this session and hasn't started yet.
export function linkTurnDue(home, sid, now = Date.now()) {
  return Boolean(sid) && read(home).links.some((l) => l.sid === sid && l.turn && l.turn.running !== true && now - l.turn.at < TURN_MS);
}

// The permission mode a running link turn's prompt hook was told, or null.
export function linkTurnMode(home, sid, room) {
  const turn = read(home).links.find((l) => l.sid === sid && l.room === room)?.turn;
  return turn?.running === true && typeof turn.mode === "string" ? turn.mode : null;
}

// Its prompt is here: its rules, told now, or null when none are kept.
// `mode`: the permission mode Claude Code says the session is in.
export function startLinkTurn(home, sid, now = Date.now(), mode = null) {
  let rules = null;
  if (!sid || !read(home).links.some((l) => l.sid === sid && l.turn)) return null;
  update(home, (all) => {
    const mine = all.links.filter((l) => l.sid === sid && l.turn && now - l.turn.at < TURN_MS).sort((a, b) => b.turn.at - a.turn.at)[0];
    if (!mine) return false;
    rules = mine.turn.rules;
    Object.assign(mine.turn, { toldAt: now, running: true, mode: typeof mode === "string" ? mode : null });
  });
  return rules;
}

// Whether this session's turn is one started for a link, until it ends or
// the person types.
export function inLinkTurn(home, sid) {
  return Boolean(sid) && read(home).links.some((l) => l.sid === sid && l.turn?.running === true);
}

export function endLinkTurn(home, sid) {
  if (!inLinkTurn(home, sid)) return;
  update(home, (all) => {
    for (const l of all.links) if (l.sid === sid && l.turn) l.turn.running = false;
  });
}

export function linkTurnToldAt(home, sid, room) {
  return read(home).links.find((l) => l.sid === sid && l.room === room)?.turn?.toldAt ?? 0;
}

// This session is here, in this process.
export function touchLinks(home, sid, { pid = null } = {}, now = Date.now()) {
  const stale = (l) => l.sid === sid && (l.pid !== pid || now - l.seenAt >= TOUCH_MS);
  if (!sid || !read(home).links.some(stale)) return;
  update(home, (all) => {
    for (const l of all.links) if (l.sid === sid) Object.assign(l, { pid, seenAt: now });
  });
}

// Whether the session that shared this room is open on this computer.
export function sessionOpen(home, room, now = Date.now()) {
  return read(home).links.some((l) => l.room === room && l.role === "host" && now - l.seenAt < OPEN_MS);
}

// The shares of a session this one took the place of (/clear starts a new
// session in the same process): the new one lacks what that one knew, so it
// doesn't answer for it.
export function replacedBy(home, sid, pid, now = Date.now()) {
  if (!pid) return [];
  const { links } = read(home);
  return links.filter((l) => l.role === "host" && l.pid === pid && l.sid !== sid && now - l.seenAt < REPLACED_MS).map(({ room }) => ({ room }));
}

// The visits of a session this one took the place of (/clear), moved here:
// what comes back is for the person, whichever conversation asked.
export function moveVisits(home, sid, pid, now = Date.now()) {
  const left = (l) => l.role === "visitor" && l.pid === pid && l.sid !== sid && now - l.seenAt < REPLACED_MS;
  if (!sid || !pid || !read(home).links.some(left)) return;
  update(home, (all) => {
    const rooms = all.links.filter(left).map((l) => l.room);
    all.links = all.links.filter((l) => !left(l));
    for (const room of rooms) put(all, { sid, room, role: "visitor", pid, seenAt: now, untold: true });
  });
}

export function dropLinks(home, room) {
  const has = ({ links, waiting }) => [...links, ...waiting].some((e) => e.room === room);
  if (!has(read(home))) return;
  update(home, (all) => {
    all.links = all.links.filter((l) => l.room !== room);
    all.waiting = all.waiting.filter((w) => w.room !== room);
  });
}

// Says to every session linked to a room that it is over: before dropLinks.
export function noteEnded(home, room, { host, topic, why, until }, now = Date.now()) {
  if (!read(home).links.some((l) => l.room === room)) return;
  update(home, (all) => {
    const told = all.links.filter((l) => l.room === room).map((l) => ({ sid: l.sid, room, role: l.role, host, topic, why, ...(until && { until }), at: now }));
    all.ended = [...all.ended.filter((e) => now - e.at < ENDED_MS && e.room !== room), ...told];
  });
}

// What this session was in that is over now, told once.
export function takeEnded(home, sid) {
  const untold = (e) => e.sid === sid && !e.told;
  if (!sid || !read(home).ended.some(untold)) return [];
  let mine = [];
  update(home, (all) => {
    mine = all.ended.filter(untold);
    for (const e of mine) e.told = true;
  });
  return mine.map(({ role, host, topic, why, until }) => ({ role, host, topic, why, ...(until && { until }) }));
}

// The visit that ended last, for a message sent after it; null when none did
// lately.
export function lastEndedVisit(home, now = Date.now()) {
  const over = read(home).ended.filter((e) => e.role === "visitor" && now - e.at < ENDED_MS);
  return over.sort((a, b) => b.at - a.at)[0] ?? null;
}

// Whether this process's session is the one a visit's replies go to.
export function visitsFrom(home, room, pid) {
  return read(home).links.some((l) => l.room === room && l.role === "visitor" && l.pid === pid);
}

// The visits of the session in this process, those it joined just now included.
export function visitsIn(home, pid) {
  if (!pid) return [];
  const { links, waiting } = read(home);
  return [...links.filter((l) => l.role === "visitor"), ...waiting].filter((e) => e.pid === pid).map((e) => e.room);
}

export function leaveWaiting(home, { room, pid = null }, now = Date.now()) {
  update(home, (all) => {
    all.waiting = [...all.waiting.filter((w) => now - w.at < WAIT_MS && !(w.room === room && w.pid === pid)), { room, pid, at: now }];
  });
}

// The visits waiting for this session, linked to it from here on. Each goes
// to one session, once, and a visit's replies go to one session: the last
// that joined it or wrote there. since: when the person started this session
// or last typed in it; the installer's visit isn't for one open before it.
export function claimWaiting(home, sid, { pid = null, since = Infinity } = {}, now = Date.now()) {
  const installers = (w) => w.pid === null || w.pid === undefined;
  const mine = (w) => now - w.at < WAIT_MS && (installers(w) ? since >= w.at : w.pid === pid);
  const unshown = (l) => l.sid === sid && l.unshown === true;
  const before = read(home);
  if (!sid || !(before.waiting.some(mine) || before.links.some(unshown))) return [];
  let claimed = [];
  update(home, (all) => {
    const taken = all.waiting.filter(mine);
    const elsewhere = new Set(taken.filter(installers).map((w) => w.room));
    claimed = [...new Set([...taken.map((w) => w.room), ...all.links.filter(unshown).map((l) => l.room)])];
    for (const l of all.links) if (unshown(l)) delete l.unshown;
    all.waiting = all.waiting.filter((w) => !mine(w));
    const rooms = new Set(taken.map((w) => w.room));
    all.links = all.links.filter((l) => !(l.role === "visitor" && rooms.has(l.room)));
    for (const room of rooms) put(all, { sid, room, role: "visitor", pid, seenAt: now, ...(elsewhere.has(room) && { untold: true }) });
  });
  return claimed;
}

// The visits this session's agent hasn't heard of, told once, at a prompt the
// person sends: the hook can be before the module, which still shows them.
export function visitsToTell(home, sid, { pid = null } = {}, now = Date.now()) {
  if (!sid) return [];
  moveVisits(home, sid, pid, now);
  const claimed = claimWaiting(home, sid, { pid, since: now }, now);
  const untold = (l) => l.sid === sid && l.untold === true;
  if (!claimed.length && !read(home).links.some(untold)) return [];
  let rooms = [];
  update(home, (all) => {
    rooms = all.links.filter(untold).map((l) => l.room);
    for (const l of all.links) {
      if (untold(l)) delete l.untold;
      if (l.sid === sid && claimed.includes(l.room)) l.unshown = true;
    }
  });
  return rooms;
}
