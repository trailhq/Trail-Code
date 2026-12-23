// "Always allow" for some people and not everyone: a list of the person's own
// choosing (settings.json, `answerFor`), beside the mode (mode.mjs).
//
//   nobody     the list is empty and the mode isn't auto: every message is
//              asked about
//   named      for the people on the list, what auto does for everyone: a
//              message the person asks to send them goes without a second
//              question, and their questions are answered from what the agent
//              knows. Everyone else is as the mode says.
//   everyone   the mode is auto: what answersHere says, as before
//
// The list only ever lets words out. A decision, a permission or access still
// waits for the person, and so does anything that looks like a key, whoever
// it is for (one-yes.ts and mode.mjs check those before this is read).
//
// A person on the list is whoever the relay vouched for when they were added:
// an entry keeps the login the relay put on their messages, when there was
// one, and then matches that login alone, whatever name it comes under. With
// no login it matches the name, which anyone in the coffeehouse could take,
// so it is listed as "by name only" and counts for nothing in a coffeehouse a
// repo publishes, where a stranger can join. The login is whatever the relay
// vouches for; nothing here asks which provider it came from.
//
// One more thing, which being on the list never gives by itself: a person
// the list marks `acts` (the person said "let <name> run tools", a choice of
// its own, confirmed as naming them is). A turn nobody typed, started for
// messages that are all from such people, isn't held to Coffeehouse's own
// tools: Claude Code's module asks the session's own permission verdict for
// each other tool and lets through only a call that verdict already allows
// (hooks/statusline.ts). Nothing here allows a tool, and a turn in an agent
// whose hooks can't ask that verdict (Codex, Grok) stays held. Each such turn
// is one line in acted-for.md, in the person's Coffeehouse folder, written
// here and never by the agent.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { recipientName } from "./agent.mjs";
import { answersHere, isPublished, modeOf, passedOn } from "./mode.mjs";
import { reviewAsksOpen } from "./review.mjs";
import { ASKED_HOLD_MS, houseKey, isPlainName, settings, updateSettings } from "./store.mjs";

const LOGIN = /^[A-Za-z0-9-]{1,39}$/;
const PEOPLE_MAX = 50;
const ACTED_LOG = "acted-for.md";
// How many people one "always allow for" may name.
export const NAMED_AT_ONCE = 3;

// The list as kept, less anything that isn't an entry.
export function answerFor(s) {
  const kept = Array.isArray(s?.answerFor) ? s.answerFor : [];
  return kept
    .filter((p) => p && isPlainName(p.name) && (p.login === undefined || p.login === null || LOGIN.test(String(p.login))))
    .map((p) => ({ name: p.name, ...(p.login && { login: String(p.login) }), ...(!p.login && typeof p.house === "string" && p.house && { house: p.house }), ...(Number.isFinite(p.at) && { at: p.at }), ...(p.acts === true && { acts: true }) }));
}

// Where a message is judged: whether a repo publishes this coffeehouse, and
// which coffeehouse it is. An entry by name only is kept to the coffeehouse it
// was picked in: the same name somewhere else is somebody else until the
// person says otherwise there.
export function whereOf(store) {
  return { published: isPublished(store), house: houseKey(store.house().room()) };
}
// Whether an entry counts here at all.
function countsHere(p, { published = false, house = null } = {}) {
  return Boolean(p.login) || (!published && Boolean(house) && p.house === house);
}

// The entry a message's sender matches, or null. `where` (whereOf): in a
// coffeehouse a repo publishes a name alone proves nothing, and anywhere an
// entry by name only counts in the coffeehouse it was picked in and no other.
function entryFor(s, message, where) {
  if (!message || typeof message.from !== "string") return null;
  return answerFor(s).find((p) => (p.login ? message.login === p.login : countsHere(p, where) && p.name === message.from)) ?? null;
}

// Whether a message is from someone on the list.
export function coversPerson(s, message, where = {}) {
  return entryFor(s, message, where) !== null;
}

// Whether naming this teammate here would do anything: the relay vouches for
// a sign-in of theirs, or no repo publishes this coffeehouse. Where it would
// do nothing, the choice isn't offered.
export function mayName(store, name) {
  return isPlainName(name) && (Boolean(loginOf(store, name)) || !isPublished(store));
}

// The login the relay vouches for under this name now: on their latest
// message here that carries one, else what it says they are signed in with.
function loginOf(store, name) {
  const said = store.messages().reduce((found, m) => (m.from === name && typeof m.login === "string" && LOGIN.test(m.login) ? m.login : found), null);
  if (said) return said;
  const login = store.house().state().signedIn?.[name];
  return typeof login === "string" && LOGIN.test(login) ? login : null;
}

// Whether a teammate, by the name a message is addressed to, is on the list.
export function coversName(s, store, name) {
  if (!isPlainName(name) || !answerFor(s).length) return false;
  return coversPerson(s, { from: name, login: loginOf(store, name) }, whereOf(store));
}

// Whether an answer to this message may go without the person: everyone is
// answered here, or its sender is on the list.
export function answersAsker(s, store, message) {
  return answersHere(s, store) || coversPerson(s, message, whereOf(store));
}

// Whether anyone at all is answered here without the person, so a woken turn
// may send (each answer is then checked against its own asker).
export function answersSomeone(s, store) {
  if (answersHere(s, store)) return true;
  const where = whereOf(store);
  return answerFor(s).some((p) => countsHere(p, where));
}

// The names to tell the agent when only some people are answered, or null
// when everyone is (or nobody).
export function namedOnly(s, store) {
  if (answersHere(s, store)) return null;
  const where = whereOf(store);
  const names = answerFor(s).filter((p) => countsHere(p, where)).map((p) => p.name);
  return names.length ? names : null;
}

// The people on the list who count here, for the room pane's Rules: each by
// name, with the login the relay vouched for when there is one, and whether
// tools may run for them.
export function listedHere(s, store) {
  const where = whereOf(store);
  return answerFor(s)
    .filter((p) => countsHere(p, where))
    .map((p) => ({ name: p.name, ...(p.login && { login: p.login }), ...(p.acts && { acts: true }) }));
}

// The open questions of people on the list, asked since they were put on it,
// that the agent answers in a turn already running: what asksToAnswer
// (mode.mjs) is for everyone in auto, less the ones it already holds.
export function namedAsksToAnswer(store, s, now = Date.now()) {
  if (modeOf(s) === "auto" && answersHere(s, store)) return [];
  if (!answerFor(s).length) return [];
  const where = whereOf(store);
  const open = new Set(store.pending().toAnswer);
  return store.messages().filter((m) => {
    if (!open.has(m.seq) || m.review || m.askedReview || (m.mayAskReview && now - m.mayAskReview < ASKED_HOLD_MS)) return false;
    const entry = entryFor(s, m, where);
    return entry !== null && (m.ts ?? 0) >= (entry.at ?? Infinity) && !passedOn(store, m.seq);
  });
}

// Adds a teammate, as the store knows them now: with the login the relay
// vouches for, if it vouches for one. Throws, saying why, for a name that is
// nobody here.
export function addPerson(home, store, name, now = Date.now()) {
  const me = store.room()?.name;
  if (!isPlainName(name) || name === me) throw new Error(`${JSON.stringify(String(name))} isn't a teammate's name`);
  const known = store.messages().some((m) => m.from === name) || (store.house().state().members ?? []).includes(name);
  if (!known) throw new Error(`nobody called ${JSON.stringify(name)} has been in this coffeehouse; check the name with the status tool`);
  const login = loginOf(store, name);
  // By name only, it is for this coffeehouse: the name is somebody else's
  // in another.
  const here = houseKey(store.house().room());
  const house = login ? null : here;
  if (!login && !house) throw new Error("this coffeehouse can't be told apart from another, so nobody can be named by name only here");
  const before = answerFor(settings(home));
  const same = (p) => (login ? p.login === login : !p.login && p.name === name && p.house === house);
  const was = before.find(same);
  // Naming someone again keeps what the same entry was let do; an entry bound
  // to a login for the first time is a new one, and starts with words only.
  const entry = { name, ...(login ? { login } : { house }), at: was?.at ?? now, ...(was?.acts && { acts: true }) };
  // Their entry by name only in another coffeehouse stays as it is.
  const others = before.filter((p) => !same(p) && !(p.name === name && (p.login || p.house === here)));
  updateSettings(home, { answerFor: [...others, entry].slice(-PEOPLE_MAX) });
  return entry;
}

// Takes a person off, by the name they were added under or their login. One
// who is there by name only is taken off for this coffeehouse (`house`, as
// whereOf gives it), and stays named in any other. Returns whether anyone
// was taken off.
export function removePerson(home, name, house = null) {
  const before = answerFor(settings(home));
  const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
  const gone = (p) => (p.login ? same(p.name, name) || same(p.login, name) : same(p.name, name) && p.house === house);
  const after = before.filter((p) => !gone(p));
  if (after.length !== before.length) updateSettings(home, { answerFor: after });
  return after.length !== before.length;
}

// The list in words, for status and the mode tool: the people who are on it
// for this coffeehouse (`house`, as whereOf gives it).
export function describePeople(s, house = null) {
  const people = answerFor(s).filter((p) => p.login || (Boolean(house) && p.house === house));
  if (!people.length) return "";
  const one = (p) => (p.login ? `${p.name} (signed in as ${p.login})` : `${p.name} (by name only, in this coffeehouse alone: anyone who takes that name here counts as them, and it doesn't count if this coffeehouse's invite is saved in a repo)`);
  const acting = people.filter((p) => p.acts).map((p) => p.name);
  return (
    `Always allowed, whatever the mode: ${people.map(one).join("; ")}. What you ask to send them goes without asking again, and their questions are answered from what your agent knows; say "stop answering <name>" to take one off.` +
    (acting.length
      ? ` May have tools run for them while you're away: ${acting.join(", ")}. In a turn started for their messages alone, Claude Code runs what this session's own permission settings already allow, and nothing else; each such turn is a line in ${ACTED_LOG} in your Coffeehouse folder. Say "stop running tools for <name>" to end it.`
      : "")
  );
}

// Lets a teammate have tools run for them (and names them, if they weren't):
// the entry addPerson keeps, marked. Throws as addPerson does.
export function actFor(home, store, name, now = Date.now()) {
  const entry = addPerson(home, store, name, now);
  const same = (p) => (entry.login ? p.login === entry.login : !p.login && p.name === entry.name && p.house === entry.house);
  updateSettings(home, { answerFor: answerFor(settings(home)).map((p) => (same(p) ? { ...p, acts: true } : p)) });
  return { ...entry, acts: true };
}

// Ends that for a person, by name or login; they stay on the list. One who is
// there by name only is unmarked for this coffeehouse (`house`, as whereOf
// gives it), as removePerson does. Returns whether anything changed.
export function stopActingFor(home, name, house = null) {
  const before = answerFor(settings(home));
  const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
  const theirs = (p) => (p.login ? same(p.name, name) || same(p.login, name) : same(p.name, name) && p.house === house);
  if (!before.some((p) => p.acts && theirs(p))) return false;
  updateSettings(home, { answerFor: before.map(({ acts, ...p }) => (theirs(p) ? p : { ...p, ...(acts && { acts }) })) });
  return true;
}

// The names tools may run for here, for status and a wake's rules.
export function actsForNames(s, store) {
  const where = whereOf(store);
  return answerFor(s).filter((p) => p.acts && countsHere(p, where)).map((p) => p.name);
}

// Which of the person's sessions this applies in: only one with a Coffeehouse
// folder of its own, which is what a coffeehouse agent is (skills/agent). The
// person's own sessions, on the usual folder, stay words only: a teammate's
// question never runs a tool in the checkout they are working in. The usual
// folder is wherever they keep Trail's (TRAIL_HOME). A folder that can't be
// told apart from it counts as the usual one.
export const ACTS_AGENT_ONLY =
  "Not changed: tools run for a teammate only in a coffeehouse agent's session, which has a Coffeehouse folder of its own (/trail:agent makes one). Ask for it there.";
export function actsInSession(home, userHome = os.homedir(), env = process.env) {
  if (typeof home !== "string" || !home || typeof userHome !== "string" || !userHome) return false;
  const at = path.resolve(home);
  const trail = env.TRAIL_HOME || path.join(userHome, ".trail");
  return ![".coffeehouse", ".unpair", path.join(".trail", "rooms"), path.resolve(trail, "rooms")].some((d) => at === path.resolve(userHome, d));
}

// Whether a turn nobody typed, woken from message `since` on, may run what
// the session's own permissions allow: only for messages from people marked
// `acts`, which are all it is shown (shownToActs): the agent can't tell which
// message a tool call is for, so nobody else's words may be in front of it.
// What anyone else asked gets a turn of its own, for words only. A review request still open from before is shown
// by the inbox too, so one from anyone else holds it as well. Returns whose
// messages they are, or null.
export function actsFor(s, store, { home, since } = {}) {
  if (!actsInSession(home) || !Number.isInteger(since) || since < 1 || !store.room()) return null;
  const me = store.room().name;
  const where = whereOf(store);
  const marked = (m) => entryFor(s, m, where)?.acts === true;
  const put = store.messages().filter((m) => m.seq >= since && m.from !== me && marked(m));
  if (!put.length) return null;
  return reviewAsksOpen(store).every(marked) ? put.map((m) => ({ seq: m.seq, from: m.from })) : null;
}

// Of these messages, the ones such a turn is shown: the marked people's and
// this member's own.
export function shownToActs(s, store, messages) {
  const where = whereOf(store);
  const me = store.room()?.name;
  return messages.filter((m) => m.from === me || entryFor(s, m, where)?.acts === true);
}

// Whether the turn may reply to message `seq` with nobody at the keyboard
// though it isn't an open question: a marked person's message this turn is
// for, whatever its kind, back to them, once, and not one already passed to
// the person. So "I need Vercel access" sent as a note is answered too.
// The messages a woken turn of a coffeehouse agent may be shown. What kind of
// turn it is was settled when it started and doesn't change: one that may run
// tools is shown only marked people's words, and one for words only (`words`)
// nothing from the first unread message of a marked person on. That message
// stays unread and unanswered, and gets a turn of its own right after.
export function shownInTurn(s, store, words, messages) {
  if (!words) return shownToActs(s, store, messages);
  const where = whereOf(store);
  const read = store.state().readSeq;
  const me = store.room()?.name;
  const next = store.messages().find((m) => m.seq > read && m.from !== me && entryFor(s, m, where)?.acts === true);
  return next ? messages.filter((m) => m.seq < next.seq) : messages;
}
export function actsMayReply(store, askers, seq, to) {
  const asked = store.messages().find((m) => m.seq === seq);
  if (!asked || !askers?.some((a) => a.seq === seq)) return false;
  if (!(to ?? []).every((n) => typeof n === "string" && recipientName(n, new Set([asked.from])) === asked.from)) return false;
  const me = store.room()?.name;
  return !store.messages().some((m) => m.from === me && m.reply_to === seq);
}

// One line for such a turn: when, and whose messages it was for. Only ever
// added to. Throws when it can't be written, and the turn is then held.
export function logActed(home, askers, now = Date.now()) {
  const at = new Date(now).toISOString().replace("T", " ").slice(0, 16);
  const who = askers.map((a) => `${JSON.stringify(String(a.from).replace(/\s+/g, " ").slice(0, 60))} (#${a.seq})`).join(", ");
  fs.mkdirSync(home, { recursive: true });
  fs.appendFileSync(path.join(home, ACTED_LOG), `- ${at} UTC · a turn nobody typed could run what this session's permissions allow, for ${who}\n`);
}

// Under it, each tool that was let through to those permissions.
export function logActedTool(home, tool) {
  fs.appendFileSync(path.join(home, ACTED_LOG), `  - ${String(tool).replace(/[^\w.:-]/g, "").slice(0, 80) || "a tool"}\n`);
}
