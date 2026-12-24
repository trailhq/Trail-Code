// Small helpers many of check-inbox.mjs's areas use: names, marks, and a
// teammate's text made safe to show.

import { badgeOf } from "../../server/src/badge.mjs";
import { asksHere, runsByRequest, runsToStart } from "../../server/src/review-runs.mjs";
import { reviewOf } from "../../server/src/review.mjs";
import { homeDir, isPlainName, settings } from "../../server/src/store.mjs";
import { claudePid, house, MINE, room, session, store } from "./setup.mjs";

// How many waiting questions the band can open, and how much of each.
export const MAX_QUESTIONS = 5;
const MAX_QUESTION_CHARS = 2000;
// A reply to me stays listed until I mark it read in the room pane, however
// old: a teammate who answers overnight is still there in the morning. Only
// the newest MAX_QUESTIONS are listed.

// Which room each session's agent was last told it is in, in the
// coffeehouse's hook state (the current room is the folder's, so the record
// is the coffeehouse's too), by session (Codex) or Claude Code process.
export function sessionKey() {
  return session ?? claudePid ?? "any";
}
export function noteRoomTold() {
  if (!room) return;
  const name = store.roomName();
  house.updateHookState((h) => (h.roomTold?.[sessionKey()] === name ? null : { roomTold: { ...(h.roomTold ?? {}), [sessionKey()]: name } }));
}
// The room's name when it changed since the agent was last told; null when
// it didn't, or on the first look (which only records it).
export function roomChanged() {
  const name = store.roomName();
  const told = house.hookState().roomTold?.[sessionKey()];
  noteRoomTold();
  return told !== undefined && told !== name ? name : null;
}

// Names come from teammates; show only plain ones, quoted.
export const q = (name) => (isPlainName(name) ? `"${name}"` : '"(unnamed)"');

// A teammate's text as plain lines: its own line breaks kept (a numbered list
// stays a list), blank lines dropped, no other control characters.
export function readable(body) {
  const text = String(body ?? "")
    .split(/\r?\n/)
    .map((line) => line.replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
  return text.length > MAX_QUESTION_CHARS ? `${text.slice(0, MAX_QUESTION_CHARS - 1)}…` : text;
}

// A message without its opening "From Name:": the band names who wrote it.
export function unsigned(body) {
  return String(body ?? "").replace(/^From \p{Lu}[^\s:,]*(?: \p{Lu}[^\s:,]*){0,2}[:,.]\s*/u, "");
}

// Without the review requests a review session of their own has: they ask
// nothing of this session. Nor one it is about to take (a session looks every
// few seconds), so a turn that runs as it arrives isn't told of it first.
export function notInBackground(list) {
  const TAKEN_WITHIN_MS = 30 * 1000;
  if (!list.some((m) => reviewOf(m, room.name))) return list;
  const ran = runsByRequest(store);
  const soon = new Set(runsToStart(store) ? asksHere(store).filter((m) => !ran.has(m.seq) && Date.now() - (m.ts ?? 0) < TAKEN_WITHIN_MS).map((m) => m.seq) : []);
  return list.filter((m) => !soon.has(m.seq) && !ran.has(m.seq));
}

// The replies Claude drafted for questions still open, by question: its own
// words, for the person to send with one press.
export function suggestedOpen(open, st = store) {
  const kept = st.hookState().suggested ?? {};
  return new Map(open.filter((seq) => typeof kept[seq]?.body === "string").map((seq) => [seq, kept[seq].body]));
}

// What Claude offered with those questions, for the person to settle them:
// what each is about, and the answers that fit it (hooks/background.ts).
export function offeredOpen(open, st = store) {
  const kept = st.hookState().offered ?? {};
  return new Map(open.filter((seq) => kept[seq]).map((seq) => [seq, kept[seq]]));
}

// One person's badge, the same on every row the pane draws: their colour
// from the account the relay vouches for (presence now, else their latest
// signed message; your own sign-in for you), else from their name. So a
// person who signed in part-way is one colour on their seat and on all
// their messages, old ones too.
export function personBadge(name) {
  const cache = (personBadge.cache ??= new Map());
  if (!cache.has(name)) {
    let login = name === room.name ? (room.github?.login ?? null) : (store.state().signedIn?.[name] ?? null);
    if (!login) for (const m of store.messages()) if (m.from === name && m.login) login = m.login;
    // Their character: my own as I picked it, a teammate's as the relay
    // last showed it (sealed, checked by the server).
    let look = null;
    try {
      look = name === room.name ? settings(homeDir()).look : (house.state().looks?.[name] ?? null);
    } catch {
      // An unreadable settings file draws the default.
    }
    cache.set(name, badgeOf(name, login, look));
  }
  return cache.get(name);
}

// A teammate's message whole, for the pane to draw as markdown: its blank
// lines and fences kept (unlike readable()), no control characters but tab
// and newline, and its opening "From Name:" dropped, since the pane names who
// wrote it. Only past the relay's own cap is it cut.
export function whole(body) {
  const WHOLE_CHARS = 8000;
  const text = String(body ?? "")
    .replace(/\r\n?/g, "\n")
    // Terminal colour and link escapes, whole, so pasted CLI output reads clean.
    .replace(/\u001b\[[0-?]*[ -\/]*[@-~]/g, "")
    .replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g, "")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]+/g, " ")
    .replace(/^From \p{Lu}[^\s:,]*(?: \p{Lu}[^\s:,]*){0,2}[:,.]\s*/u, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text.length > WHOLE_CHARS ? `${text.slice(0, WHOLE_CHARS - 1)}…` : text;
}

export function ago(ms) {
  const minutes = Math.round(ms / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)}h ago`;
  return `${Math.round(minutes / (60 * 24))}d ago`;
}
