// A shared session as its page draws it: the copy the page holds, then what
// the room has that the copy doesn't, in time order. The same rules as the
// page's own (Trail's site, /s), so that a session reads the same in Claude
// Code as there.
//
// Pure.

import { isPlainName } from "./store.mjs";

// Said by the session, under the host's name, and not what they wrote in a
// browser, which the relay marks.
const fromSession = (m, host) => m.from === host && !m.owner;
const STATES = ["waiting", "running", "done", "declined", "held", "stopped"];
const CUT_ANSWER = "\n… (the rest is on the page)";
const isRecord = (x) => Boolean(x) && typeof x === "object";

// Whose name the session's own messages carry, by the page it is read from.
export const hostOf = (snapshot) => (isPlainName(snapshot?.by) ? snapshot.by : "Someone");

// What was opened, if it is a page at all, else null. What became of a message
// is only the room's to say.
export function checkSnapshot(s) {
  if (!isRecord(s) || (s.title != null && typeof s.title !== "string") || !Array.isArray(s.entries)) return null;
  const ok = s.entries.every((e) => {
    if (!isRecord(e)) return false;
    if (e.kind === "user") return typeof e.text === "string" && (e.by === undefined || typeof e.by === "string");
    if (e.kind === "assistant" || e.kind === "wait") return typeof e.text === "string";
    if (e.kind === "gap") return typeof e.turns === "number";
    return e.kind === "tool" && typeof e.tool === "string" && isRecord(e.input) && (e.result === undefined || typeof e.result === "string");
  });
  if (!ok) return null;
  for (const e of s.entries) if (e.kind === "user") delete e.status;
  return s;
}

// What the session said became of each message, by its number: { state, plan }.
// The last word counts.
export function statuses(messages, host) {
  const got = new Map();
  for (const m of messages) {
    if (m.kind !== "status" || m.reply_to === null || !fromSession(m, host)) continue;
    try {
      const { state, plan } = JSON.parse(m.body);
      if (STATES.includes(state)) got.set(m.reply_to, { state, ...(typeof plan === "string" && plan.trim() && { plan }) });
    } catch {
      // Not one this can read.
    }
  }
  return got;
}

// What the session did, as it sent it, its pieces joined.
function workOf(messages, host) {
  const work = [];
  // The step it waits for the host to allow, until something comes after it:
  // by the time on what came, which can have been done before the wait.
  let wait = null;
  const waited = () => {
    if (wait) work.splice(work.indexOf(wait.entry), 1);
    wait = null;
  };
  let open = null;
  for (const m of messages) {
    if (m.kind !== "work" || !fromSession(m, host)) continue;
    let body;
    try {
      body = JSON.parse(m.body);
    } catch {
      continue;
    }
    if (!isRecord(body)) continue;
    for (const e of Array.isArray(body.entries) ? body.entries : []) {
      if (!isRecord(e)) continue;
      const { cont, more, ...rest } = e;
      if (rest.kind === "user") delete rest.status;
      if (cont === true && open && open.kind === rest.kind && "text" in open && typeof rest.text === "string") {
        open.text += rest.text;
        if (more !== true) open = null;
        continue;
      }
      const entry = { at: null, ...rest, ...(!rest.at && { at: new Date(m.ts).toISOString() }) };
      if (entry.kind === "wait" || (rest.at && wait && Date.parse(rest.at) > wait.ts)) waited();
      work.push(entry);
      if (entry.kind === "wait") wait = { entry, ts: m.ts };
      open = more === true && "text" in entry ? entry : null;
    }
    if (body.end === true) waited();
  }
  return work;
}

// messages: { seq, from, ts, kind, body, reply_to, owner? }, by number.
export function timeline(snapshot, messages, host) {
  // The copy's streamed count counts the session's entries, not waits.
  let skip = snapshot.streamed ?? 0;
  const fresh = workOf(messages, host).filter((e) => {
    if (skip <= 0) return true;
    if (e.kind !== "wait") skip--;
    return false;
  });
  const said = [...snapshot.entries, ...fresh];
  const trimmed = (e) => String(e.text ?? "").trim();
  const has = (kind, text, by) => said.some((e) => e.kind === kind && trimmed(e) === text.trim() && (by === undefined || (e.by ?? host) === by));
  // What a turn said, whole: its words are also sent, joined, as the answer to
  // whoever it was for.
  const turnsSaid = new Set();
  let run = [];
  for (const e of [...said, { kind: "user", text: "" }]) {
    if (e.kind === "assistant") run.push(trimmed(e));
    else if (e.kind === "user") {
      if (run.length) turnsSaid.add(run.join("\n\n"));
      run = [];
    }
  }
  const became = statuses(messages, host);
  const statusOf = (m) => (became.has(m.seq) ? { status: became.get(m.seq) } : {});
  // Its first message is the invitation, which the page already is.
  const firstHost = messages.find((m) => fromSession(m, host) && m.kind !== "work" && m.kind !== "status")?.seq;
  const talk = [];
  for (const m of messages) {
    if (m.kind === "work" || m.kind === "status" || m.seq === firstHost || !m.body.trim()) continue;
    const at = new Date(m.ts).toISOString();
    if (fromSession(m, host)) {
      // An answer too long for one message is its start.
      const start = m.body.endsWith(CUT_ANSWER) ? m.body.slice(0, -CUT_ANSWER.length).trim() : null;
      const saidWhole = start !== null && [...turnsSaid].some((t) => t.startsWith(start));
      if (!has("assistant", m.body) && !turnsSaid.has(m.body.trim()) && !saidWhole) talk.push({ e: { kind: "assistant", text: m.body, at }, m });
    } else if (!has("user", m.body, m.from)) talk.push({ e: { kind: "user", text: m.body, by: m.from, at, ...statusOf(m) }, m });
  }
  // In time order; an entry with no time keeps its place after the one before.
  let last = -Infinity;
  const did = said.map((e, place) => {
    const t = e.at ? Date.parse(e.at) : NaN;
    last = Number.isNaN(t) ? last : Math.max(last, t);
    return { e, t: last, place, then: 0 };
  });
  // Where each turn starts, and the number of the message that began it.
  const used = new Set();
  const starts = said.flatMap((e, i) => {
    if (e.kind !== "user") return i ? [] : [{ i, seq: Infinity }];
    const began = messages.find((m) => m.kind !== "work" && m.kind !== "status" && m.from === (e.by ?? host) && !fromSession(m, host) && !used.has(m.seq) && m.body.trim() === trimmed(e));
    if (began) used.add(began.seq);
    if (began && became.has(began.seq)) did[i].e = { ...e, ...statusOf(began) };
    return [{ i, seq: began?.seq ?? Infinity }];
  });
  // What someone writes while a turn goes on goes below that turn, not in the
  // middle of it, and a reply goes under what it replies to.
  const placed = new Map();
  talk.forEach(({ e, m }, n) => {
    const asked = m.reply_to === null ? undefined : placed.get(m.reply_to);
    if (e.kind === "assistant" && asked) return void placed.set(m.seq, { ...asked, e, then: asked.then + 0.5 });
    const x = { e, t: m.ts, place: said.length, then: n + 1 };
    if (e.kind === "user") {
      const turn = starts.findLastIndex((s) => did[s.i].t <= m.ts || s.seq < m.seq);
      const end = turn < 0 ? -1 : (starts[turn + 1]?.i ?? said.length) - 1;
      if (end >= 0 && did[end].t >= m.ts) Object.assign(x, { t: did[end].t, place: end + 0.5 });
    }
    placed.set(m.seq, x);
  });
  return [...did, ...placed.values()].sort((a, b) => a.t - b.t || a.place - b.place || a.then - b.then).map((x) => x.e);
}
