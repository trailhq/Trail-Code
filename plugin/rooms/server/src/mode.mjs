// How a person's messages go out: auto or manual, one setting for all their
// coffeehouses (settings.json, `mode`), changed with /trail:mode.
//
//   auto    what they ask for is sent without a second question, and
//           teammates' questions are answered from what their agent knows
//   manual  every message is a draft first, and one yes sends it, except to
//           the people always allowed (people.mjs)
//   unset   they haven't chosen: the first send asks (Always allow, Allow
//           once, Don't send). Nobody is put in auto without choosing it.
//
// `autoAnswer`, the switch before this one, is still read: someone who turned
// it on and hasn't chosen a mode keeps exactly that (questions answered while
// a session sits idle, everything else asked about). Choosing a mode writes
// it too, so an older plugin on the same computer does the nearest thing, and
// one that turns it off takes auto off here.

import { publishedRoomId } from "./rooms.mjs";
import { ASKED_HOLD_MS, settings, updateSettings } from "./store.mjs";

export const MODES = ["auto", "manual"];
// settings.answerIn when questions are answered in every coffeehouse.
const ALL = "*";

export function modeOf(s) {
  if (s?.mode === "auto") return s.autoAnswer === false ? "manual" : "auto";
  return s?.mode === "manual" ? "manual" : null;
}

export function setMode(home, mode, now = Date.now()) {
  if (!MODES.includes(mode)) throw new Error(`coffeehouse: mode is auto or manual, got ${mode}`);
  const before = settings(home);
  // Someone whose questions were already answered everywhere chose that for
  // every coffeehouse; choosing auto doesn't take any of it away.
  const everywhere = mode === "auto" && before.mode === undefined && before.autoAnswer === true;
  updateSettings(home, { mode, modeAt: modeOf(before) === mode ? before.modeAt ?? now : now, autoAnswer: mode === "auto", ...(everywhere && { answerIn: ALL }) });
}

// Whether a repo publishes this coffeehouse: its invite is saved in the repo
// this folder is in (.coffeehouse.json, see REPO_ROOM_FILES), there for anyone
// who can open the repo, so the person asking may be a stranger. Nothing else
// counts. In particular, one made with /start isn't published: the relay
// offers it to people starting Coffeehouse in a clone of the same repo, but no
// invite is in the repo, and in a folder that is no repo there is nobody to
// offer it to. A private one, or a private room inside it, never is.
export function isPublished(store) {
  const house = store.house();
  const room = house.room();
  if (!room || house.state().visibility === "private") return false;
  if (store.rid && house.rooms().list.some((r) => r.id === store.rid && r.visibility === "private")) return false;
  return publishedRoomId(store.projectDir) === room.room;
}

// Whether the agent may answer teammates here without the person. In auto it
// may, except in a published coffeehouse, until they say it may there too
// (settings.answerIn, by the coffeehouse's id). Someone who only turned on
// the old switch keeps what it did, everywhere. A shared session is apart
// from all of that: in one the person shared live, their yes to its preview
// is the yes (live-share.mjs); in one they visit, nobody answers for them.
export function answersHere(s, store) {
  const kind = store.sharedKind?.();
  if (kind) return kind === "live";
  if (modeOf(s) !== "auto") return s?.autoAnswer === true;
  if (!isPublished(store)) return true;
  return s.answerIn === ALL || (Array.isArray(s.answerIn) && s.answerIn.includes(store.house().room()?.room));
}

// Turns that on or off for one published coffeehouse.
export function setAnswerHere(home, roomId, on) {
  const now = settings(home).answerIn;
  if (now === ALL && on) return;
  const others = (Array.isArray(now) ? now : []).filter((id) => id !== roomId);
  updateSettings(home, { answerIn: on ? [...others, roomId] : others });
}

// Questions the agent answers in a turn already running, or that were read
// and left: open ones put to the person, since they chose auto (an old
// question isn't answered because they just switched), less requests to
// review (a review has a turn of its own), one asked for in words included,
// and those passed on to them.
export function asksToAnswer(store, s, now = Date.now()) {
  if (modeOf(s) !== "auto" || !answersHere(s, store)) return [];
  const since = Number.isFinite(s.modeAt) ? s.modeAt : Infinity;
  const open = new Set(store.pending().toAnswer);
  return store.messages().filter((m) => open.has(m.seq) && !m.review && !m.askedReview && !(m.mayAskReview && now - m.mayAskReview < ASKED_HOLD_MS) && (m.ts ?? 0) >= since && !passedOn(store, m.seq));
}

// The person's agent already told the asker that this one is with the person:
// from then on only they answer it.
export function passedOn(store, seq) {
  const me = store.room()?.name;
  return store.messages().some((m) => m.from === me && m.reply_to === seq && m.passed === true);
}

// The newest question from one of these people that was passed to the person
// and still waits for their answer, or null: until they give it, nothing that
// reads like one goes to whoever asked (one-yes.ts). `to` empty: anyone's.
export function decisionWaiting(store, to) {
  const open = new Set(store.pending().toAnswer);
  return store.messages().findLast((m) => open.has(m.seq) && (!to.length || to.includes(m.from)) && passedOn(store, m.seq)) ?? null;
}

// Words that grant, refuse or decide something. Only ever used to hold a
// message back, so a word too many costs the person one question.
const DECIDES = /\b(?:grant(?:ed|ing|s)?|approv\w*|authori[sz]\w*|permission|permit(?:ted)?|access|allow(?:ed|s)?|go ahead|you (?:can|may)|deny|denied|declin\w*|refus\w*|reject\w*)\b|^\s*(?:yes|yep|yeah|no|nope|sure|ok|okay)\b/i;
export const decides = (text) => DECIDES.test(String(text ?? ""));

// --- "Send it when it's ready" ---
//
// A yes given ahead, for one message: to these people, about this one thing.
// It lets that message go in a later turn nobody typed (a background task
// finishing). Crossed off before the message is sent, so it can't go twice;
// put back if the send is refused. Dropped after a week, kept with the
// coffeehouse.
const OKAYS_LOCK = "send-later.lock";
const OKAYS_FILE = "send-later.json";
const OKAY_MS = 7 * 24 * 60 * 60 * 1000;
const OKAYS_MAX = 50;

export function okays(house, now = Date.now()) {
  const all = house.readJson(OKAYS_FILE, []);
  return (Array.isArray(all) ? all : []).filter((o) => Array.isArray(o?.to) && o.to.length && typeof o.about === "string" && now - o.at < OKAY_MS && now >= o.at);
}

export function addOkay(house, { to, about }, now = Date.now()) {
  const same = (o) => o.about.toLowerCase() === about.toLowerCase() && [...o.to].sort().join() === [...to].sort().join();
  house.withLock(OKAYS_LOCK, () => house.writeJson(OKAYS_FILE, [...okays(house, now).filter((o) => !same(o)), { to, about, at: now }].slice(-OKAYS_MAX)));
}

// Crosses one off and returns it, or null when it was used already. Under the
// lock, so of two sessions only one gets it. Throws when it can't be written:
// the message then doesn't go.
export function takeOkay(house, at) {
  return house.withLock(OKAYS_LOCK, () => {
    const all = okays(house);
    const taken = all.find((o) => o.at === at) ?? null;
    if (taken) house.writeJson(OKAYS_FILE, all.filter((o) => o !== taken));
    return taken;
  });
}

// Puts one back whose send was refused, with the time it was given.
export function returnOkay(house, okay) {
  if (!Array.isArray(okay?.to) || typeof okay.about !== "string" || !Number.isFinite(okay.at)) return;
  house.withLock(OKAYS_LOCK, () => house.writeJson(OKAYS_FILE, [...okays(house).filter((o) => o.at !== okay.at), { to: okay.to, about: okay.about, at: okay.at }].slice(-OKAYS_MAX)));
}

// The numbers a subject or a message names as a pull request or an issue.
const numbersIn = (text) => new Set([...String(text).matchAll(/(?:#|\bPR\s*#?|\bpull request\s*#?|\/(?:pull|issues|merge_requests)\/)(\d{1,7})\b/gi)].map((m) => m[1]));
const SMALL = new Set(["the", "and", "for", "with", "about", "when", "ready", "this", "that", "pull", "request", "review"]);
const wordsIn = (text) => String(text).toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];

// Whether a message is about `about`: the same pull request when it names
// one, else every telling word of it. A subject with neither matches nothing.
export function isAbout(about, { body, review }) {
  const text = `${body ?? ""} ${review?.pr ?? ""}`;
  const wanted = numbersIn(about);
  if (wanted.size) return [...wanted].every((n) => numbersIn(text).has(n));
  const said = new Set(wordsIn(text));
  const telling = wordsIn(about).filter((w) => !SMALL.has(w));
  return telling.length > 0 && telling.every((w) => said.has(w));
}

export function okayFor(house, { to, body, review }, now = Date.now()) {
  if (!to?.length) return null;
  return okays(house, now).find((o) => to.every((n) => o.to.includes(n)) && isAbout(o.about, { body, review })) ?? null;
}

// --- What never goes out on its own ---

// Words that look like a credential: a key or token in a shape its issuer
// uses, a private key, a link with a password in it, or a line of an .env
// file. It only ever holds a message back for the person to look at. The same
// list as in hooks/one-yes.ts; a test keeps them equal.
export const SECRETS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(?:sk|pk|rk)[-_](?:live|test|ant|proj|or)?[-_A-Za-z0-9]{20,}/,
  /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{16,})/,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/,
  /\bAIza[A-Za-z0-9_-]{30,}/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/,
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]{3,}@/i,
  /\b[A-Z][A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS?)\s*[=:]\s*["']?[^\s"'<$]{8,}/,
  /\b(?:password|passwd|api[ _-]?key|secret|token)\s*(?:is|=|:)\s*["'`]?(?=[^\s"'`]*\d)[^\s"'`]{8,}/i,
];
export function looksSecret(text) {
  return SECRETS.some((re) => re.test(String(text ?? "")));
}

// --- What went out without a question, for the pane ---

const SENT_FILE = "sent-for-you.json";
const SENT_MS = 24 * 60 * 60 * 1000;

export function noteSentForYou(store, seq, now = Date.now()) {
  if (!Number.isInteger(seq) || seq < 1) return;
  const kept = store.readJson(SENT_FILE, []).filter((s) => s.seq !== seq && now - s.at < SENT_MS);
  store.writeJson(SENT_FILE, [...kept, { seq, at: now }].slice(-50));
}

// Clear on one in the pane, or Clear all: `older` takes every one sent up to
// it too, the ones past what the pane lists included, and leaves one that
// went out after the pane last looked. Only this list: the message stays in
// the room, and nobody is told.
export function clearSentForYou(store, seq, { older = false } = {}) {
  if (!Number.isInteger(seq) || seq < 1) return false;
  const all = store.readJson(SENT_FILE, []);
  const kept = all.filter((s) => (older ? s.seq > seq : s.seq !== seq));
  if (kept.length !== all.length) store.writeJson(SENT_FILE, kept);
  return true;
}

// The messages themselves, newest first.
export function sentForYou(store, now = Date.now()) {
  const at = new Map(store.readJson(SENT_FILE, []).filter((s) => now - s.at < SENT_MS).map((s) => [s.seq, s.at]));
  const me = store.room()?.name;
  return at.size ? store.messages().filter((m) => at.has(m.seq) && m.from === me).reverse() : [];
}
