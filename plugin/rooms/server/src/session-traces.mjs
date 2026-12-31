// Which session of the person's sent each of their messages, so an answer that
// comes back says what conversation asked, and the pane can open it.
//
// By the room and the message's number there: the session, its chat in the
// Claude desktop app where it has one, and its folder. Kept on this computer,
// for the pane alone: nothing of it is sent, and it reaches no prompt.

import fs from "node:fs";
import path from "node:path";
import { withHomeLock } from "./store.mjs";

const FILE = "session-traces.json";
const LOCK = "session-traces.lock";
export const TRACE_MS = 30 * 24 * 60 * 60 * 1000;
const MAX = 500;
const SESSION = /^[A-Za-z0-9-]{1,64}$/;
const CHAT = /^local_[A-Za-z0-9-]{1,64}$/;

const keyOf = (house, room, seq) => `${house}|${room}|${seq}`;

function readAll(home) {
  try {
    const all = JSON.parse(fs.readFileSync(path.join(home, FILE), "utf8"));
    return all && typeof all === "object" && !Array.isArray(all) ? all : {};
  } catch {
    return {};
  }
}
const isFresh = (v, now) => SESSION.test(String(v?.session ?? "")) && typeof v.folder === "string" && Number.isFinite(v.at) && now - v.at < TRACE_MS;

// Message `seq` in `room` of the team room `house` went out from this session.
export function noteTrace(home, { house, room, seq, session, chat, folder }, now = Date.now()) {
  if (!house || !room || !Number.isInteger(seq) || seq <= 0 || !SESSION.test(String(session ?? "")) || !folder) return;
  withHomeLock(home, LOCK, () => {
    const all = { ...readAll(home), [keyOf(house, room, seq)]: { session, ...(CHAT.test(String(chat ?? "")) ? { chat } : {}), folder: String(folder), at: now } };
    const kept = Object.entries(all).filter(([, v]) => isFresh(v, now)).sort((a, b) => b[1].at - a[1].at).slice(0, MAX);
    const file = path.join(home, FILE);
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(kept)), { mode: 0o600 });
    fs.renameSync(tmp, file);
  });
}

// The messages of the person's in one room whose session is known.
export function tracesIn(home, house, room, now = Date.now()) {
  const start = `${house}|${room}|`;
  return Object.entries(readAll(home)).flatMap(([key, v]) => {
    const seq = key.startsWith(start) ? Number(key.slice(start.length)) : NaN;
    if (!Number.isInteger(seq) || !isFresh(v, now)) return [];
    return [{ seq, session: v.session, folder: v.folder, ...(CHAT.test(String(v.chat ?? "")) ? { chat: v.chat } : {}) }];
  });
}
