// The person's Claude Code sessions that were open before Trail was set up.
// A session with Trail's plugin says itself what it asks and does
// (plugin/hooks/inbox.ts), but one opened before has no plugin, so a new
// person's Home would leave out the very sessions that wait on them. What
// Claude Code keeps on this computer says it instead:
//
// - <claude>/sessions/<pid>.json: each session that is open, with its folder,
//   its name and whether it is busy. No documented interface: where it is
//   missing or looks otherwise, these sessions are left out and nothing fails.
// - <claude>/projects/<folder>/<session>.jsonl: its conversation, of which
//   only the end is read, for the question it stopped on.
//
// Only for someone set up this way: <trail home>/first-look.json says when,
// and a session that began after that has the plugin. One that got the plugin
// later has a mark in <trail home>/inbox/.on, and speaks for itself.
//
// No model reads any of it, and nothing leaves the computer.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { askedAtEnd } from "./asked-at-end.mjs";

const FIRST_LOOK = "first-look.json";
const SESSION = /^[A-Za-z0-9_-]{1,128}$/;
const CHAT = /^local_[\w-]{1,64}$/;
// How much of a conversation's end says how it stands.
const TAIL_BYTES = 256 * 1024;
const MOST = 20;

const json = (file) => {
  try {
    const got = JSON.parse(fs.readFileSync(file, "utf8"));
    return got && typeof got === "object" ? got : null;
  } catch {
    return null;
  }
};
const list = (dir) => {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
};
const oneLine = (text, max) => {
  const plain = typeof text === "string" ? text.replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").replace(/\s+/g, " ").trim() : "";
  return plain.length > max ? `${plain.slice(0, max - 1)}…` : plain;
};

// Notes that this person was set up, and when. The first time stands.
export function noteSetup(trailHome, now = Date.now()) {
  fs.mkdirSync(trailHome, { recursive: true, mode: 0o700 });
  try {
    fs.writeFileSync(path.join(trailHome, FIRST_LOOK), JSON.stringify({ at: now }), { flag: "wx", mode: 0o600 });
  } catch (err) {
    if (err.code !== "EEXIST") throw err;
  }
}

// Whether this person was set up this way: for anyone else none of this is read.
export const wasSetUp = (trailHome) => Number.isFinite(json(path.join(trailHome, FIRST_LOOK))?.at);

const runs = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === "EPERM";
  }
};

// When each of these processes started, as ps says it in UTC; null where it
// can't say (Windows).
function startsOf(pids) {
  if (process.platform === "win32" || !pids.length) return null;
  try {
    const out = execFileSync("ps", ["-o", "pid=,lstart=", "-p", pids.join(",")], { encoding: "utf8", timeout: 2000, windowsHide: true, stdio: ["ignore", "pipe", "ignore"], env: { ...process.env, LC_ALL: "C", TZ: "UTC" } });
    return new Map(out.split("\n").flatMap((l) => {
      const m = /^\s*(\d+)\s+(.+?)\s*$/.exec(l);
      return m ? [[Number(m[1]), Date.parse(`${m[2]} UTC`)]] : [];
    }));
  } catch {
    return null;
  }
}

// The sessions that are open, by their id. A file can outlive its session,
// and its number can be another process's by then: the start tells them apart.
export function liveSessions(claudeDir) {
  const found = [];
  for (const name of list(path.join(claudeDir, "sessions"))) {
    if (!/^\d+\.json$/.test(name)) continue;
    const s = json(path.join(claudeDir, "sessions", name));
    if (!s || !Number.isInteger(s.pid) || s.pid <= 0 || !SESSION.test(s.sessionId ?? "") || typeof s.cwd !== "string" || !Number.isFinite(s.startedAt)) continue;
    // A script's run is nobody's to come back to.
    if (/^sdk/.test(s.entrypoint ?? "")) continue;
    if (runs(s.pid)) found.push(s);
  }
  const starts = startsOf([...new Set(found.map((s) => s.pid))]);
  const live = new Map();
  for (const s of found) {
    const [said, is] = [Date.parse(`${s.procStart} UTC`), starts?.get(s.pid)];
    if (Number.isFinite(said) && Number.isFinite(is) && Math.abs(said - is) > 2000) continue;
    live.set(s.sessionId, {
      pid: s.pid,
      cwd: s.cwd,
      status: String(s.status ?? ""),
      startedAt: s.startedAt,
      updatedAt: Number.isFinite(s.updatedAt) ? s.updatedAt : s.startedAt,
      ...(oneLine(s.name, 80) && { name: oneLine(s.name, 80) }),
      ...(CHAT.test(s.hostSessionId ?? "") && { hostSessionId: s.hostSessionId }),
    });
  }
  return live;
}

function lastLines(file) {
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const { size } = fs.fstatSync(fd);
    const buf = Buffer.alloc(Math.min(size, TAIL_BYTES));
    const got = fs.readSync(fd, buf, 0, buf.length, size - buf.length);
    return buf.toString("utf8", 0, got).split("\n").slice(size > buf.length ? 1 : 0);
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

// How a conversation stands at its end: it asked the person something, it
// stopped before its work was done, or it was done. Null when that can't be
// told.
export function endOf(file) {
  for (const l of (lastLines(file) ?? []).reverse()) {
    let e;
    try {
      e = JSON.parse(l);
    } catch {
      continue;
    }
    // A helper's own lines aren't the session's.
    if (!e || typeof e !== "object" || e.isSidechain || e.isMeta || (e.type !== "user" && e.type !== "assistant")) continue;
    const content = e.message?.content;
    const parts = typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? content : [];
    const words = parts.map((p) => (p?.type === "text" && typeof p.text === "string" ? p.text : "")).join("\n").trim();
    const at = Date.parse(e.timestamp) || 0;
    if (e.type === "user") {
      if (parts.some((p) => p?.type === "tool_result")) return { how: "stopped", at };
      // A command, or a note Claude Code puts in the person's place.
      if (!words || words.startsWith("<")) continue;
      return { how: "stopped", at };
    }
    if (e.isApiErrorMessage) return { how: "stopped", at };
    const call = parts.findLast((p) => p?.type === "tool_use");
    if (call) {
      const q = call.name === "AskUserQuestion" ? call.input?.questions?.[0] : null;
      const ask = oneLine(q?.question, 300);
      if (!ask) return { how: "stopped", at };
      const options = (Array.isArray(q.options) ? q.options : []).map((o) => oneLine(o?.label, 80)).filter(Boolean).slice(0, 6);
      return { how: "asked", at, ask, ...(options.length && { options }) };
    }
    if (!words) continue;
    const asked = askedAtEnd(words);
    return asked ? { how: "asked", at, ...asked } : { how: "done", at };
  }
  return null;
}

function conversationOf(projects, folders, session) {
  for (const f of folders) {
    const file = path.join(projects, f, `${session}.jsonl`);
    if (fs.existsSync(file)) return file;
  }
  return null;
}

// Marks of sessions that are gone.
function clearMarks(dir, live) {
  for (const name of list(dir)) if (!live.has(name)) fs.rmSync(path.join(dir, name), { force: true });
}

export function openSessions({ claudeDir, trailHome, now = Date.now() }) {
  const setup = json(path.join(trailHome, FIRST_LOOK))?.at;
  if (!Number.isFinite(setup)) return [];
  const on = path.join(trailHome, "inbox", ".on");
  const live = liveSessions(claudeDir);
  clearMarks(on, live);
  const projects = path.join(claudeDir, "projects");
  const folders = live.size ? list(projects) : [];
  return [...live]
    .filter(([id, s]) => s.startedAt < setup && !fs.existsSync(path.join(on, id)))
    .sort(([, a], [, b]) => b.updatedAt - a.updatedAt)
    .slice(0, MOST)
    .flatMap(([session, s]) => {
      const one = { session, folder: s.cwd, ...(s.name && { title: s.name }), ...(s.hostSessionId && { chat: s.hostSessionId }) };
      if (s.status === "busy") return [{ ...one, at: s.updatedAt, state: "running" }];
      const file = conversationOf(projects, folders, session);
      const end = file && endOf(file);
      if (s.status !== "waiting" && (!end || end.how === "done")) return [];
      const { how, at, ...asked } = end ?? { how: "stopped", at: 0 };
      return [{ ...one, ...asked, at: at || Math.min(s.updatedAt, now), state: s.status === "waiting" ? "waiting" : how }];
    });
}
