// The person's own sessions that wait on them: a Claude Code session that
// asked for a permission or put a question to them (its Notification hook),
// and hasn't moved on since. One list for the whole computer, in the home
// folder, so the room pane in any session can list every session that waits
// (Decisions, "Your agents"), whichever coffeehouse or folder it is in.
//
// What is kept is what Claude Code's own notification says ("Claude needs
// your permission to use Bash"), the session's folder and, in the desktop
// app, the id that opens its chat: never anything from a teammate. Nothing is
// answered from here. Claude Code asks in that session alone, so the pane
// says where to answer it and opens the chat where it can; the tool it asked
// for running, the session's next prompt or its end of turn takes it off the
// list.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isAlive, withHomeLock } from "./store.mjs";

const FILE = "waiting-sessions.json";
const LOCK = "waiting-sessions.lock";
// A session that waits longer than this is taken for gone (closed while it
// waited, which no hook says).
export const WAITING_MS = 12 * 60 * 60 * 1000;
const MAX = 20;
const SESSION = /^[A-Za-z0-9_-]{1,128}$/;
const HOST = /^local_[A-Za-z0-9-]{1,64}$/;
const PID = /^\d{1,10}$/;

// What a notification asks of the person: a permission, a question (a
// choice, an elicitation), or nothing to decide (idle, signed in). An older
// Claude Code sends no type: only its permission message counts then.
export function waitingKind(type, message) {
  const t = String(type ?? "");
  if (/permission/i.test(t)) return "permission";
  if (/elicitation|question/i.test(t)) return "question";
  if (t) return null;
  return /\bneeds your permission\b/i.test(String(message ?? "")) ? "permission" : null;
}

// One line, plain, at most 160 characters.
function line(text) {
  const plain = String(text ?? "")
    .replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return plain.length > 160 ? `${plain.slice(0, 159)}…` : plain;
}

function readAll(home) {
  try {
    const all = JSON.parse(fs.readFileSync(path.join(home, FILE), "utf8"));
    return all && typeof all === "object" && !Array.isArray(all) ? all : {};
  } catch {
    return {};
  }
}

function writeAll(home, all) {
  const file = path.join(home, FILE);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(all, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

// A session asked the person something: kept, by session, until it moves on.
// `folder`: the session's folder; `chat`: the desktop app's id for its chat;
// `pid`: its Claude Code process, so a session closed while it waited goes.
export function noteWaiting(home, { session, kind, message, folder, chat, pid }, now = Date.now()) {
  if (!SESSION.test(String(session ?? "")) || !["permission", "question"].includes(kind)) return false;
  withHomeLock(home, LOCK, () => {
    const all = readAll(home);
    all[session] = {
      kind,
      message: line(message) || (kind === "permission" ? "Claude needs your permission" : "Claude has a question for you"),
      ...(typeof folder === "string" && path.isAbsolute(folder) ? { folder } : {}),
      ...(HOST.test(String(chat ?? "")) ? { chat } : {}),
      ...(PID.test(String(pid ?? "")) ? { pid: Number(pid) } : {}),
      at: now,
    };
    const newest = Object.entries(all)
      .filter(([, v]) => v && Number.isFinite(v.at) && now - v.at < WAITING_MS)
      .sort((a, b) => b[1].at - a[1].at)
      .slice(0, MAX);
    writeAll(home, Object.fromEntries(newest));
  });
  return true;
}

// Whether the tool that just ran can be the one a session waits on. Claude
// Code's permission message names its tool ("... permission to use Bash"),
// and a call that ran beside the prompt (a parallel call, a subagent's) is
// usually another tool: that one leaves the session waiting. A question, or
// a message that names no tool (an older Claude Code), can't say, so any tool
// counts, as before. An MCP tool may be named in full or by its last part.
function awaited(entry, tool) {
  const said = String(entry?.message ?? "");
  const name = String(tool ?? "");
  if (!name || entry?.kind !== "permission" || !/\bto use\s+\S/i.test(said)) return true;
  const named = (n) => n !== "" && new RegExp(`(^|[^A-Za-z0-9_])${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^A-Za-z0-9_])`, "i").test(said);
  return named(name) || (name.startsWith("mcp__") && named(name.split("__").pop()));
}

// The session moved on (a tool ran, a prompt, its turn ended, it started
// again): off the list. Read first, so a session that waits on nothing takes
// no lock. `tool`: the tool that just ran, when that is what happened; one
// the session's permission message doesn't name ran beside the prompt, and
// the session still waits (see awaited).
//
// What this can't tell: a second call of the same tool, running beside the
// prompt, still takes the session off the list when it ends. And a session
// stays listed after its prompt is gone, until its turn ends or the person
// types, when no tool of that name runs next: the person said no, or the
// message names the tool some other way than the call does.
export function clearWaiting(home, session, { tool } = {}) {
  if (!SESSION.test(String(session ?? ""))) return false;
  const moved = (all) => Object.hasOwn(all, session) && (tool === undefined || awaited(all[session], tool));
  if (!moved(readAll(home))) return false;
  let cleared = false;
  withHomeLock(home, LOCK, () => {
    const all = readAll(home);
    if (!moved(all)) return;
    delete all[session];
    writeAll(home, all);
    cleared = true;
  });
  return cleared;
}

// Every session waiting now, the longest first: its id, what it asks, its
// folder (and that folder with ~ for home, as the pane shows it), its chat
// and when it asked. A session whose process is gone is left out.
export function waitingSessions(home, now = Date.now(), alive = isAlive, userHome = os.homedir()) {
  return Object.entries(readAll(home))
    .filter(([id, v]) => SESSION.test(id) && v && ["permission", "question"].includes(v.kind) && Number.isFinite(v.at) && now - v.at < WAITING_MS && now >= v.at - 60_000)
    .filter(([, v]) => !Number.isInteger(v.pid) || alive(v.pid))
    .sort((a, b) => a[1].at - b[1].at)
    .map(([session, v]) => {
      const folder = typeof v.folder === "string" ? v.folder : null;
      const shown = folder && userHome && (folder === userHome || folder.startsWith(`${userHome}${path.sep}`)) ? `~${folder.slice(userHome.length)}` : folder;
      return {
        session,
        kind: v.kind,
        message: line(v.message),
        ...(folder ? { folder: line(path.basename(folder)), path: line(shown) } : {}),
        ...(HOST.test(String(v.chat ?? "")) ? { chat: v.chat } : {}),
        at: v.at,
      };
    });
}
