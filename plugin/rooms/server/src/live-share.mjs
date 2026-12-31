// A live shared session: the Claude Code session that shared it answers the
// visitors, without asking its person each time, until the share is closed or
// its time is up. The yes to the share's preview is the yes for those
// answers, and for nothing else.
//
// Shares made before this (no `live` in shares.json) keep being answered by a
// fresh session given only the page (share-answer.mjs): that is what their
// person said yes to. A live share keeps its page under another name than
// theirs, so an older plugin running on the same computer finds no page to
// answer from and leaves its questions alone.

import fs from "node:fs";
import path from "node:path";
import { passedOn } from "./mode.mjs";
import { blank } from "./snapshot.mjs";
import { dropLinks, noteEnded, sessionOpen } from "./session-links.mjs";
import { SNAPSHOT_FILE } from "./share-answer.mjs";
import { removeEmails } from "./share.mjs";
import { dropShare, isPlainName, isVersion, newerVersion, shares, updateShare } from "./store.mjs";
import { dropVisit, endVisit, removeOwnFolder, visits } from "./visits.mjs";

const HOUR_MS = 60 * 60_000;
export const DEFAULT_HOURS = 3;
export const MAX_HOURS = 24;
const ANSWERS_AN_HOUR = 30;
export const PAGE_FILE = "page.json";
// What the relay says to a connection it ends (relay/src/index.js).
const ENDED = { "this shared session expired": "expired", "this room was closed": "closed", "this coffeehouse was closed": "closed" };

// Trail lets this person in no more. It doesn't say why.
export const NO_ACCESS = "your user can't open this shared session any more: whoever shared it stopped sharing it or took them off, or its 30 days are over";
// Whether these are the relay's words for a shared session that is over.
export const isOverLine = (why) => Object.hasOwn(ENDED, why);
// Whether they are its words for one that was closed: nothing opens it again.
export const isClosedLine = (why) => ENDED[why] === "closed";
// Why nothing went, in words the person knows: what they joined is a shared
// session, and never was a room or a coffeehouse to them.
export const overWords = (why) => (ENDED[why] === "closed" ? "this shared session was closed" : why);

export function savePage(folder, snapshot) {
  fs.writeFileSync(path.join(folder, PAGE_FILE), JSON.stringify(snapshot), { mode: 0o600 });
}

// This person's live share whose coffeehouse is this room, or null.
export function liveShare(home, room) {
  return shares(home).find((s) => s.room === room && s.live === true) ?? null;
}

// What visitors are told by itself, in the sharer's name, when nobody can
// answer them now: neither answers their question, which stays open.
export const CLOSED_LINE = (name) => `${name}'s session is closed right now. Your question waits until it's open again.`;
export const LIMIT_LINE = "This shared session has answered as much as it can this hour. Your question waits.";
export const isAutomaticLine = (body, name) => body === CLOSED_LINE(name) || body === LIMIT_LINE;

// Which messages in a visit's room are for the visitor: what whoever shared it
// says to them, or in answer to one of theirs.
export function forVisitor(store, host) {
  const me = store.room().name;
  const mine = new Set(store.messages().filter((m) => m.from === me).map((m) => m.seq));
  // What the host wrote in a browser isn't the session's word.
  return (m) => m.from === host && !m.owner && !m.status && (m.to?.length ? m.to.includes(me) : mine.has(m.reply_to));
}

const lately = (share, now) => (Array.isArray(share?.answered) ? share.answered : []).filter((at) => now - at < HOUR_MS);

export function overLimit(share, now = Date.now()) {
  return lately(share, now).length >= ANSWERS_AN_HOUR;
}

export function noteAnswered(home, room, now = Date.now()) {
  updateShare(home, room, (s) => ({ ...s, answered: [...lately(s, now), now] }));
}

// The lines to send now, marked as told under the lock, so that of two
// servers here only one sends them: [{ to, body }]. With the session closed,
// one for each visitor whose question nobody was told about; over the limit,
// one an hour to whoever waits.
export function linesDue(home, room, store, now = Date.now()) {
  const share = liveShare(home, room);
  if (!share) return [];
  const open = new Set(store.pending().toAnswer);
  const waiting = store.messages().filter((m) => open.has(m.seq) && isPlainName(m.from) && !passedOn(store, m.seq));
  const from = (list) => [...new Set(list.map((m) => m.from))];
  const due = (s) => {
    if (!sessionOpen(home, room, now)) {
      const fresh = waiting.filter((m) => !s.told?.includes(m.seq));
      return { lines: from(fresh).map((name) => ({ to: [name], body: CLOSED_LINE(s.name) })), mark: { told: waiting.map((m) => m.seq) } };
    }
    if (!waiting.length || !overLimit(s, now) || now - (s.limitToldAt ?? 0) < HOUR_MS) return { lines: [] };
    return { lines: [{ to: from(waiting), body: LIMIT_LINE }], mark: { limitToldAt: now } };
  };
  if (!due(share).lines.length) return [];
  let lines = [];
  updateShare(home, room, (s) => {
    const found = due(s);
    lines = found.lines;
    return lines.length ? { ...s, ...found.mark } : s;
  });
  return lines;
}

// One of those lines couldn't be sent: due again for whoever it was for.
export function lineUnsent(home, room, store, { to, body }) {
  if (body === LIMIT_LINE) return updateShare(home, room, (s) => ({ ...s, limitToldAt: 0 }));
  const theirs = new Set(store.messages().filter((m) => to.includes(m.from)).map((m) => m.seq));
  updateShare(home, room, (s) => ({ ...s, told: (s.told ?? []).filter((seq) => !theirs.has(seq)) }));
}

// What goes out in a live share: an answer nobody read first loses the email
// addresses its page doesn't show; the person's own words go as they are.
export function outgoing(store, body, sentBy) {
  return sentBy === "automatic" && store.sharedKind() === "live" ? withoutEmails(body, store.projectDir) : body;
}

// An answer nobody read before it went, without the email addresses its
// share's page doesn't show: Claude Code tells every session its account's.
export function withoutEmails(body, folder) {
  let shown = "";
  for (const file of [PAGE_FILE, SNAPSHOT_FILE]) {
    try {
      shown += fs.readFileSync(path.join(folder, file), "utf8");
    } catch {
      // Not this one; with no page at all, every address goes.
    }
  }
  return removeEmails(body, shown);
}

export function timeLeft(ms) {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "under a minute";
  const [d, h, m] = [Math.floor(minutes / 1440), Math.floor((minutes % 1440) / 60), minutes % 60];
  if (d) return h ? `${d}d ${h}h` : `${d}d`;
  if (h) return m ? `${h}h ${m}m` : `${h}h`;
  return `${m}m`;
}

// Why a share or a visit is over, or null. The relay's word decides: its
// clock, not this computer's, ends a share. This computer's decides only
// while nothing is connected, as after a sleep or off the network.
export function endedWhy({ expiresAt }, { open = false, refused = null } = {}, now = Date.now()) {
  if (refused && ENDED[refused]) return ENDED[refused];
  return !open && Number.isFinite(expiresAt) && now >= expiresAt ? "expired" : null;
}

// Removes what is over from this computer: the share or visit, its folder
// and its links to sessions, each of which is told why (takeEnded). state
// gives how a room's connection stands: { open, refused }. Returns the rooms
// dropped.
export function dropEnded(home, now = Date.now(), state = () => ({})) {
  const dropped = [];
  for (const s of shares(home).filter((x) => x.live === true)) {
    const why = endedWhy(s, state(s.room) ?? {}, now);
    if (!why) continue;
    noteEnded(home, s.room, { host: s.name, topic: s.topic, why });
    dropShare(home, s.room);
    dropLinks(home, s.room);
    removeOwnFolder(home, s.folder);
    dropped.push(s.room);
  }
  for (const v of visits(home)) {
    const at = state(v.room) ?? {};
    // One its page's code opened can be read for a while after its end.
    const live = v.trail && !v.ended ? endedWhy({ expiresAt: v.endsAt }, at, now) : null;
    if (live === "expired" && !(now >= v.expiresAt)) {
      noteEnded(home, v.room, { host: v.host, topic: v.topic, why: "kept", until: v.expiresAt });
      endVisit(home, v.room);
      continue;
    }
    const why = v.trail ? (at.refused === NO_ACCESS ? "out" : (live ?? (now >= v.expiresAt ? "expired" : null))) : endedWhy(v, at, now);
    if (!why) continue;
    noteEnded(home, v.room, { host: v.host, topic: v.topic, why });
    dropVisit(home, v.room);
    dropped.push(v.room);
  }
  return dropped;
}

// --- Visitors the host lets drive the session ---
//
// A visitor the host allowed in this share (Allow in the pane) drives the
// session that shared it: their message is a turn of its own, with that
// session's own permission settings (hooks/statusline.ts, a drive turn).
// Talk only keeps them to answers, as before. Kept in the share's record
// (visitors: { name: "drive" | "talk" }), for this share only, and gone
// with it.

// The plugin a visitor needs to see what their turn does (share-stream.mjs):
// one older drops it, so it is never let drive.
export const DRIVE_SINCE = "0.1.78";
const WAYS = ["drive", "talk"];

export function visitorWay(share, name) {
  const way = share?.visitors?.[name];
  return WAYS.includes(way) ? way : null;
}

// Whether this message is a visitor's the host lets drive.
export const drives = (share, m) => Boolean(m) && visitorWay(share, m.from) === "drive";

// The shared page sends as this client (unpair-website, room-client.ts): it
// shows what the session does by itself, so it can drive whatever version.
export const WEB_CLIENT = "coffeehouse-web";
const fromPage = (m) => m?.client?.name === WEB_CLIENT;
const canDrive = (version, web = false) => web || (isVersion(version) && !newerVersion(DRIVE_SINCE, version));

// The visitors who wrote in this share and that the host hasn't decided on,
// first to write first: { name, canDrive }, from the newest version each
// sent from.
export function askingVisitors(share, store) {
  const latest = new Map();
  for (const m of store.messages()) {
    if (m.from === share.name || m.status || !isPlainName(m.from)) continue;
    const before = latest.get(m.from);
    latest.set(m.from, { version: before && !m.version ? before.version : m.version ?? null, web: Boolean(before?.web) || fromPage(m) });
  }
  return [...latest].filter(([name]) => visitorWay(share, name) === null).map(([name, { version, web }]) => ({ name, canDrive: canDrive(version, web) }));
}

// The host's Allow or Talk only for one visitor who wrote in the share.
// False when it can't be: not a live share, nobody of that name wrote there,
// an unknown way, or drive for a plugin too old to see it.
export function allowVisitor(home, store, room, name, how) {
  const share = liveShare(home, room);
  if (!share || !WAYS.includes(how) || !isPlainName(name)) return false;
  const wrote = store.messages().filter((m) => m.from === name && !m.status);
  if (!wrote.length) return false;
  if (how === "drive" && !canDrive(wrote.findLast((m) => m.version)?.version, wrote.some(fromPage))) return false;
  updateShare(home, room, (s) => ({ ...s, visitors: { ...(s.visitors ?? {}), [name]: how } }));
  return true;
}

// A visitor's turn waiting for the host to allow a step: what the share is
// told. Only the tool's name when the rest looks like it holds a key.
export function noteWait(home, room, step) {
  const share = liveShare(home, room);
  if (!share || typeof step !== "string" || !step.trim()) return false;
  const short = step.trim().slice(0, 200);
  const b = blank(short);
  const said = b.secrets || b.invites ? short.split(":")[0] : short;
  updateShare(home, room, (s) => ({ ...s, wait: { text: `Waiting for ${share.name} to allow: ${said}`, at: Date.now() } }));
  return true;
}
