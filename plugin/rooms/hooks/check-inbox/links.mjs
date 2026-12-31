// The shared sessions a Claude Code session is linked to (session-links.mjs):
// one it shared, where it answers visitors, and ones it visits, whose replies
// it shows. Unlike a folder's coffeehouse, these belong to the session, in
// whatever folder it is.

import path from "node:path";
import { CLOSED_LINE, allowVisitor, noteWait, askingVisitors, drives, liveShare, endedWhy, forVisitor, isAutomaticLine, overLimit } from "../../server/src/live-share.mjs";
import { nobodyThere } from "../../server/src/attended.mjs";
import { cleanLabel } from "../../server/src/invite.mjs";
import { looksSecret, modeOf, passedOn } from "../../server/src/mode.mjs";
import { sharedWith } from "../../server/src/shared-todo-files.mjs";
import { newsInWords } from "../../server/src/shared-todos.mjs";
import { claimWaiting, linkTurnMode, linkTurnToldAt, linksFor, moveVisits, noteLinkTurn, replacedBy, startLinkTurn, takeEnded, touchLinks, triedOut, visitsToTell } from "../../server/src/session-links.mjs";
import { claimMemberWake, homeDir, isPlainName, memberWakeFired, releaseMemberWake, settings, shares, wakeClaimRoom, yourHouses } from "../../server/src/store.mjs";
import { allowVisit, openVisits, pickVisit, shareOf, visits } from "../../server/src/visits.mjs";
import { LINK_NO_RULES, driveLine, driveRules, linkLine, linkRules, talkLine, talkRules } from "../../server/src/wake.mjs";
import { args, claudePid, emit, input, link } from "./setup.mjs";

// One linked room: what is kept of the share or the visit, and its store.
// Null when it is gone.
export function linked(home, { room, role }) {
  const record = role === "host" ? liveShare(home, room) : visits(home).find((v) => v.room === room);
  const house = record && !record.ended && yourHouses(home).find((h) => h.store.room()?.room === room);
  if (!house) return null;
  return { room, role, house: house.name, store: house.store, record, host: role === "host" ? record.name : record.host, topic: record.topic, expiresAt: record.endsAt ?? record.expiresAt ?? null };
}

// What the pane lists apart from the person's coffeehouses: the sessions they
// shared and the ones they visit, still open. Null when there are none.
export function sharedSessions(home) {
  const [mine, theirs] = [shares(home), visits(home)];
  if (!mine.length && !theirs.length) return null;
  const houses = yourHouses(home);
  const list = (records, tell) =>
    records.flatMap((r) => {
      const h = houses.find((x) => x.store.room()?.room === r.room);
      if (!h || r.ended || endedWhy({ expiresAt: r.endsAt ?? r.expiresAt }, { open: h.store.state().connected === true })) return [];
      return [{ house: cleanLabel(h.name), topic: cleanLabel(r.topic), expiresAt: r.endsAt ?? r.expiresAt ?? null, ...tell(r, h.store) }];
    });
  return {
    shared: list(mine, (r, store) => ({ open: openQuestions(r, store), link: r.link, asking: askingVisitors(r, store) })),
    visiting: list(theirs, (r, store) => ({ host: r.host, hostOpen: hostOpen(store, r.host), link: r.link ?? null })),
  };
}

// The questions waiting in a share: a message from a visitor the host let
// drive is a turn, not one.
function openQuestions(share, store) {
  const open = new Set(store.pending().toAnswer);
  return store.messages().filter((m) => open.has(m.seq) && !drives(share, m)).length;
}

// Whether the session a visit is to can answer now, as far as can be told
// from here: whoever shared it is online, and the last thing they sent isn't
// that it is closed.
function hostOpen(store, host) {
  const s = store.state();
  if (s.connected !== true || !s.members?.includes(host)) return false;
  return store.messages().findLast((m) => m.from === host && !m.status)?.body !== CLOSED_LINE(host);
}

// The questions waiting for this session's answer, oldest first. A message
// from a visitor the host let drive is a turn, not a question: once its turn
// was started it waits for nothing.
function waitingFor(home, { store, record }) {
  const open = new Set(store.pending().toAnswer);
  const ran = (m) => drives(record, m) && memberWakeFired(home, wakeClaimRoom(store), m.seq, m.ts);
  return store.messages().filter((m) => open.has(m.seq) && !passedOn(store, m.seq) && !ran(m));
}

// The message this session should have a turn for, or null.
function toWake(home, l, sid) {
  const { store, record } = l;
  if (endedWhy({ expiresAt: record.endsAt ?? record.expiresAt }, { open: store.state().connected === true })) return null;
  const fired = (m) => memberWakeFired(home, wakeClaimRoom(store), m.seq, m.ts);
  const fresh = (m) => m && !fired(m);
  if (l.role === "host") {
    // Each question gets its turn, the one that waited longest first: a
    // later one's never takes an earlier one's place.
    if (overLimit(record)) return null;
    return waitingFor(home, l).find((m) => !fired(m) || (!drives(record, m) && triedOut(home, sid, l.room, m.seq) === "again")) ?? null;
  }
  const forMe = forVisitor(store, l.host);
  const newest = store.unread().findLast((m) => forMe(m) && !isAutomaticLine(m.body, l.host));
  return fresh(newest) ? newest : null;
}

// The question no turn here could answer, which is the person's now.
function stuckOn(home, l, sid) {
  const m = l.role === "host" && waitingFor(home, l).find((x) => !drives(l.record, x) && triedOut(home, sid, l.room, x.seq) === "stuck");
  return m ? { seq: m.seq, from: nameOf(m) } : null;
}

const nameOf = (m) => (isPlainName(m.from) ? m.from : "a visitor");

// What others did to the todos this visit shares, the newest last.
const NEWS_KEPT = 30;
function todoNews({ store, host }) {
  const me = store.room()?.name;
  const news = me ? newsInWords(sharedWith(store.dir, { host, me, people: [] }).news, me) : [];
  return news.length ? { todoNews: news.slice(-NEWS_KEPT) } : {};
}

function onLinks() {
  const home = homeDir();
  const sid = args[1];
  const pid = claudePid ? Number(claudePid) : null;
  const quiet = nobodyThere(home, sid);
  moveVisits(home, sid, pid);
  touchLinks(home, sid, { pid });
  // `links SESSION SINCE`: since when the person has been at this session.
  const isNew = new Set(quiet ? [] : claimWaiting(home, sid, { pid, since: Number(args[2]) || 0 }));
  const links = linksFor(home, sid)
    .map((link) => linked(home, link))
    .filter(Boolean)
    .map((l) => {
      const m = quiet ? null : toWake(home, l, sid);
      const stuck = stuckOn(home, l, sid);
      return { room: l.room, house: l.house, role: l.role, host: l.host, topic: l.topic, expiresAt: l.expiresAt, ...(isNew.has(l.room) && { isNew: true }), wake: m?.seq ?? 0, ...(m && { from: nameOf(m) }), ...(l.role === "host" && drives(l.record, m) && { drive: true }), ...(l.role === "host" && { asking: askingVisitors(l.record, l.store).filter((a) => a.canDrive).map((a) => a.name) }), ...(stuck && { stuck }), ...(l.role === "visitor" && todoNews(l)), wakeRulesAt: linkTurnToldAt(home, sid, l.room), ...(linkTurnMode(home, sid, l.room) && { driveMode: linkTurnMode(home, sid, l.room) }) };
    });
  const replaced = replacedBy(home, sid, pid).flatMap(({ room }) => shares(home).filter((s) => s.room === room && s.live === true).map((s) => ({ room, topic: s.topic })));
  emit({ links, replaced, ended: takeEnded(home, sid) });
}

// What Trail asks someone who joined a shared session to say once they have
// read it, for whoever shared it (src/join.ts, server/src/tools/visit.mjs).
const GOT_CONTEXT = /^\W*(?:(?:ok|okay|yes|yep|great|done|cool|thanks)\W+)?i(?:['’]ve| have)?(?: now)? (?:got|have) the context(?=\W*$|\s*[.,;:!)\n—–]|\s+-\s|\s+(?:now|and|so|but|then|thanks)\b)/i;

// With a prompt of the person's: a shared session they joined outside this
// conversation (the installer, another session, before /clear), told once,
// and what "I got the context" is for whenever they say it. Said here, as the
// session it is typed in is often not the one that was told so. The installer
// is Claude Code's, so its visit waits for one of its sessions (claims).
export function visitNote({ claims }) {
  const home = homeDir();
  const sid = input.session_id;
  const rooms = claims ? visitsToTell(home, sid, { pid: claudePid ? Number(claudePid) : null }) : [];
  const open = openVisits(home);
  const here = linksFor(home, sid).filter((l) => l.role === "visitor").map((l) => l.room);
  const got = GOT_CONTEXT.test(String(input.prompt ?? "")) ? (open.findLast((v) => here.includes(v.room)) ?? open.at(-1)) : null;
  // Nothing goes to one that ended: the words are for this session then.
  const send = got && !got.ended ? got : null;
  const q = JSON.stringify;
  const lines = open
    .filter((v) => rooms.includes(v.room) && v !== send)
    .map((v) => `trail: Your user joined ${v.host}'s shared session ${q(v.topic)}, outside this conversation. What was done there is in read_shared_session (share: ${q(shareOf(home, v))}): read it when they want to know of it or go on from it, and tell them in a few lines where it stands.${v.ended ? " It ended, so nothing can be sent there." : ` Ask them to say "I got the context" once they have it. That is for ${v.host}: when they say it, send exactly "I got the context" with message_session (same share).`}`);
  if (send) lines.push(`trail: "I got the context" is for ${send.host}, whose shared session your user joined. Send ${send.host} exactly "I got the context" with message_session (share: ${q(shareOf(home, send))}), and tell your user in one line that it went. If you haven't read that session in this conversation, read it too, with read_shared_session (same share), so that you can go on from it.`);
  return lines.join(" ");
}

// `visit-check JSON`: a message about to go to a shared session this person
// visits ({ message, share }): which one, and what they have said about
// sending there. visit is null when it can't be told, and why says so.
function onVisitCheck() {
  const { message, share } = JSON.parse(args[1]);
  const { visit, why } = pickVisit(homeDir(), share, { pid: claudePid ? Number(claudePid) : null });
  emit({
    mode: modeOf(settings(homeDir())),
    allow: visit?.allow === true,
    secret: looksSecret(message),
    visit: visit ? { room: visit.room, host: visit.host, topic: visit.topic } : null,
    ...(why && { why }),
  });
}

// `visit-allow ROOM`: their "Always allow for this shared session".
const onVisitAllow = () => emit({ ok: allowVisit(homeDir(), args[1]) });

// `share-allow HOUSE NAME drive|talk`: the person's Allow or Talk only, from
// the pane in any of their sessions, for a visitor in a share of theirs.
function onShareAllow() {
  const home = homeDir();
  const share = shares(home).find((s) => s.live === true && typeof s.folder === "string" && path.basename(s.folder) === args[1]);
  const l = share && linked(home, { room: share.room, role: "host" });
  emit({ ok: Boolean(l) && allowVisitor(home, l.store, l.room, args[2], args[3]) });
}

// `share-wait STEP` with --link: a visitor's turn waits for the host to allow
// a step, which the share is told (share-stream.mjs).
const onShareWait = () => emit({ ok: link?.role === "host" && noteWait(homeDir(), link.room, args[1]) });

// The events this module answers, for check-inbox.mjs to look up.
export const events = { links: onLinks, "visit-check": onVisitCheck, "visit-allow": onVisitAllow, "share-allow": onShareAllow, "share-wait": onShareWait };

// `wake N` with --link: this session takes the message, and is given the
// turn's line and its rules.
export function claimLinkWake(l, sid, seq) {
  const home = homeDir();
  const m = nobodyThere(home, sid) ? null : toWake(home, l, sid);
  if (m?.seq === seq && triedOut(home, sid, l.room, seq) === "again") releaseMemberWake(home, wakeClaimRoom(l.store), seq);
  if (!m || m.seq !== seq || !claimMemberWake(home, wakeClaimRoom(l.store), seq, Date.now(), m.ts)) return emit({ claimed: false });
  // A visitor the host let drive: their words are the turn's prompt, and it
  // is never tried again (its turn ran, whatever came of it).
  if (l.role === "host" && drives(l.record, m)) {
    const rules = driveRules({ host: l.host, from: m.from });
    noteLinkTurn(home, sid, l.room, rules, null);
    return emit({ claimed: true, drive: true, line: driveLine({ from: m.from, text: m.body, topic: l.topic, host: l.host }), rules });
  }
  // A visitor who may only talk: their question is the turn's prompt too,
  // and the turn's words go to them as the answer (share-stream.mjs). A
  // share from before the stream has nothing to send them, so it answers as
  // before, with the send tool.
  if (l.role === "host" && isPlainName(m.from) && l.record?.stream) {
    const rules = talkRules({ host: l.host, from: m.from, topic: l.topic });
    noteLinkTurn(home, sid, l.room, rules, seq);
    return emit({ claimed: true, talk: true, line: talkLine({ from: m.from, text: m.body, topic: l.topic, host: l.host }), rules });
  }
  const about = { role: l.role, topic: l.topic, house: l.house, host: l.host, seq, from: nameOf(m) };
  const rules = linkRules(about);
  noteLinkTurn(home, sid, l.room, rules, l.role === "host" ? seq : null);
  emit({ claimed: true, line: linkLine(about), rules });
}

// The prompt of such a turn: its rules, and nothing else. What teammates
// wrote meanwhile is for the person's own turns, not for one that answers a
// stranger.
export function linkPrompt() {
  const rules = startLinkTurn(homeDir(), input.session_id, Date.now(), input.permission_mode) ?? LINK_NO_RULES;
  emit({ hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: rules } });
}
