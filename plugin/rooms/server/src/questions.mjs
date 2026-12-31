// What each of the person's sessions in the Claude desktop app last asked
// them, so a todo that says "Claude needs you" can say for what. Claude ends
// a turn there by filling the app's next-step box (its wrap_up tool): one
// question to the person, when something waits on them, and a line or two of
// where things stand. That is kept here, by the session's chat, until the
// person writes in that session or its next box says otherwise.
//
// A turn that isn't theirs leaves it as it was: one Coffeehouse started for a
// teammate's message, a message from another session, a task that finished.
// What such a turn said last is not what the session needs them for.
//
// Only what the person's own Claude said to them, kept on this computer, for
// the pane alone: it reaches no prompt and nobody else.

import fs from "node:fs";
import path from "node:path";
import { withHomeLock } from "./store.mjs";
import { isShortWake } from "./wake.mjs";

const FILE = "session-questions.json";
const LOCK = "session-questions.lock";
export const QUESTION_MS = 3 * 24 * 60 * 60 * 1000;
const MAX = 100;
const CHAT = /^local_[A-Za-z0-9-]{1,64}$/;
export const WRAP_UP = "mcp__ccd_turn__wrap_up";
// How a prompt that isn't the person's begins, as the app and Claude Code
// write them.
const NOT_THEIRS = /^\s*(?:Another Claude session sent a message:|<(?:cross-session-message|task-notification|side-sessions-event|ci-monitor-event)\b)/;

// The app's own notes can lead a prompt, the person's too.
const words = (prompt) => String(prompt ?? "").replace(/^(?:\s*<system-reminder>[\s\S]*?<\/system-reminder>)+/, "");

function line(text, max) {
  const plain = typeof text === "string" ? text.replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").replace(/\s+/g, " ").trim() : "";
  return plain.length > max ? `${plain.slice(0, max - 1)}…` : plain;
}

function readAll(home) {
  try {
    const all = JSON.parse(fs.readFileSync(path.join(home, FILE), "utf8"));
    return all && typeof all === "object" && !Array.isArray(all) ? all : {};
  } catch {
    return {};
  }
}

// `change`: what the chat's entry becomes, from what it is; null takes it off.
function keep(home, chat, change, now) {
  withHomeLock(home, LOCK, () => {
    const all = readAll(home);
    const next = change(all[chat] ?? null);
    if (next) all[chat] = { ...next, at: next.at ?? now };
    else delete all[chat];
    const fresh = Object.entries(all)
      .filter(([id, v]) => CHAT.test(id) && Number.isFinite(v?.at) && now - v.at < QUESTION_MS)
      .sort((a, b) => b[1].at - a[1].at)
      .slice(0, MAX);
    const file = path.join(home, FILE);
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(fresh)), { mode: 0o600 });
    fs.renameSync(tmp, file);
  });
}

// A prompt in the session. The person's own answers whatever it asked.
export function promptedIn(home, chat, prompt, now = Date.now()) {
  if (!CHAT.test(String(chat ?? ""))) return;
  const was = readAll(home)[chat] ?? null;
  if (isShortWake(prompt)) return keep(home, chat, (e) => ({ ...(e ?? {}), woken: true }), now);
  if (NOT_THEIRS.test(words(prompt))) {
    if (was?.woken) keep(home, chat, (e) => (e?.ask ? { ...e, woken: undefined } : null), now);
    return;
  }
  if (was) keep(home, chat, () => null, now);
}

// The session filled the app's box: its question, or none.
export function boxFilled(home, chat, box, now = Date.now()) {
  if (!CHAT.test(String(chat ?? ""))) return;
  const was = readAll(home)[chat] ?? null;
  if (was?.woken) return;
  const ask = line(box?.ask, 200);
  if (!ask && !was) return;
  const about = line(box?.recap, 400);
  keep(home, chat, () => (ask ? { ask, ...(about ? { about } : {}), ...(box?.blocked === true ? { blocked: true } : {}), at: now } : null), now);
}

// Every chat's question still open, by chat; and the chats whose last turn
// was Coffeehouse's, with nothing asked of the person before it.
export function sessionQuestions(home, now = Date.now()) {
  return Object.entries(readAll(home))
    .filter(([id, v]) => CHAT.test(id) && Number.isFinite(v?.at) && now - v.at < QUESTION_MS && (v.ask || v.woken))
    .map(([chat, v]) => ({ chat, ...(v.ask ? { ask: line(v.ask, 200) } : {}), ...(v.ask && v.about ? { about: line(v.about, 400) } : {}), ...(v.ask && v.blocked === true ? { blocked: true } : {}), ...(v.woken ? { woken: true } : {}), at: v.at }));
}
