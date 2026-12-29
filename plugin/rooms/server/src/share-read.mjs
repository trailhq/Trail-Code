// A shared session as the visitor's own agent reads it: the page its link
// opens (share.mjs), in words. Read from the relay each time it is asked for,
// so it is as the session is now, and no copy or key of it is kept here.

import { createHash } from "node:crypto";
import { openSnapshot } from "./share.mjs";
import { bodyOf } from "./shared-open.mjs";

// Claude Code cuts a command's output at 30,000 characters, and `trail join`
// prints this: it stays under.
export const READ_MAX_CHARS = 24_000;
const LINE_MAX = 300;

const flat = (text) => String(text ?? "").replace(/\s+/g, " ").trim();
const short = (text) => (text.length > LINE_MAX ? `${text.slice(0, LINE_MAX)}…` : text);

// What someone wrote, below its first line, is set in: no line of it starts
// where a speaker, or a line of the answer's own, does.
const inset = (text) => String(text ?? "").trim().replace(/\r\n?|[\n\v\f\x85\u2028\u2029]/g, "\n  ");
export const spoken = (who, text) => `${flat(who)}: ${inset(text)}`;
export const quoted = (text) => `  ${inset(text)}`;

function stepLine({ tool, input = {}, refused, error, artifact }) {
  const what = flat(input.command ?? input.file_path ?? input.notebook_path ?? input.pattern ?? input.query ?? input.url ?? input.description);
  const how = refused ? " (not allowed, so it didn't run)" : error ? " (failed)" : "";
  return `- ${short(`${flat(tool).split("__").pop()}${what ? `: ${what}` : ""}`)}${how}${artifact?.title ? `, published "${short(flat(artifact.title))}"` : ""}`;
}

// What the session said became of a message (share-timeline.mjs), after it.
function statusWords({ state, plan } = {}, host) {
  if (state === "waiting") return ` [waits for ${host}'s yes${plan ? `, to: ${short(flat(plan))}` : ""}]`;
  if (state === "running") return " [being done]";
  if (state === "declined") return ` [${host} said no to this]`;
  if (state === "held") return " [not run: whoever sent it can't open the session now]";
  return state === "stopped" ? " [stopped: whoever sent it lost access]" : "";
}

// An entry in words: { label, line, plain }. label: who says it, as its line
// starts, or null. plain: without what became of it, which changes.
function entryLine(e, host) {
  if (e.kind === "tool" || e.kind === "wait") {
    const line = e.kind === "tool" ? stepLine(e) : `(${flat(e.text)})`;
    return { label: null, line, plain: line };
  }
  const who = short(flat(e.kind === "assistant" ? `${host}'s Claude` : typeof e.by === "string" ? e.by : host));
  const plain = spoken(who, e.text);
  return { label: `${who}: `, line: e.kind === "user" ? `${plain}${statusWords(e.status, host)}` : plain, plain };
}

const BEFORE = /^(\d{1,7})(?::(\d{1,9}))?-([0-9a-f]{8})$/;
export const isBefore = (before) => BEFORE.test(before);
const mark = (text) => createHash("sha256").update(text).digest("hex").slice(0, 8);

// Where to cut a turn so that at most `room` characters of it are given, and
// how the rest starts: with whose words they are, inside a message.
function cutTurn(turn, words, room) {
  const continued = (label) => `${label.slice(0, -2)} (continued): …`;
  const longest = Math.max(1, ...turn.map((e) => (e.label ? continued(e.label).length : 1)));
  let from = Math.max(1, words.length - Math.max(1, room - longest));
  if (/[\udc00-\udfff]/.test(words[from])) from++;
  let start = 0;
  for (const e of turn) {
    const end = start + e.line.length;
    if (from <= end) {
      if (!e.label || from <= start) break;
      return { from: Math.min(Math.max(from, start + e.label.length), words.length - 1), lead: continued(e.label) };
    }
    start = end + 1;
  }
  return { from, lead: "…" };
}

// The newest whole turns that fit, oldest first. before: what an earlier
// answer gave as `earlier`: a turn's number, for what came before it, or
// "turn:characters" for the start of one too long to give at once, then a mark
// of the text just before that place. A session goes on, and its page leaves
// out old turns, so the place is where that text is now. Gives { moved: true }
// when it is nowhere, or in more places than one, else { text, missing, first,
// last, total, earlier }: how many turns came before the first shown, the
// numbers of those shown, and the before that gives the next part back, null
// at the start of what there is. cut: how many of the earliest the page itself
// was shared without.
export function sessionInWords(entries, host, max = READ_MAX_CHARS, before = null) {
  const turns = [];
  let cut = 0;
  for (const e of Array.isArray(entries) ? entries : []) {
    if (e?.kind === "gap") {
      cut += Number(e.turns) || 0;
      continue;
    }
    if (!["user", "assistant", "tool", "wait"].includes(e?.kind)) continue;
    if (e.kind === "user" || !turns.length) turns.push([]);
    turns.at(-1).push(entryLine(e, host));
  }
  const words = turns.map((t) => t.map((e) => e.line).join("\n"));
  // The mark of the place before turn i, by the turn before it and how turn i
  // starts, or of the place after so many characters of turn i.
  const markBefore = (i) => mark(`${turns[i - 1].map((e) => e.plain).join("\n")}\0${turns[i][0].plain}`);
  const markIn = (i, upTo) => mark(words[i].slice(0, upTo));
  const [, turn, chars, marked] = BEFORE.exec(before ?? "") ?? [];
  const upTo = chars === undefined ? null : Number(chars);
  // The place in words where it stops, and how much of that turn is still due.
  let i = words.length;
  let part = null;
  if (turn !== undefined) {
    const isIt = (k) => (upTo === null ? k > 0 && k < words.length && markBefore(k) === marked : k >= 0 && k < words.length && words[k].length > upTo && markIn(k, upTo) === marked);
    const there = Number(turn) - cut - 1;
    const found = isIt(there) ? [there] : words.flatMap((_, k) => (isIt(k) ? [k] : []));
    if (found.length !== 1) return { moved: true };
    i = found[0];
    if (upTo !== null) part = words[i].slice(0, upTo);
  }
  const last = cut + i + (part === null ? 0 : 1);
  const kept = [];
  let left = max;
  let earlier = null;
  while (part !== null || i > 0) {
    const whole = part === null ? words[--i] : `${part}…`;
    part = null;
    const gap = kept.length ? 2 : 0;
    if (kept.length && whole.length + gap > left) {
      i++;
      break;
    }
    if (whole.length > left) {
      // One turn too long for all of it: its end, where it got to.
      const { from, lead } = cutTurn(turns[i], whole, left);
      kept.unshift(`${lead}${whole.slice(from)}`);
      earlier = `${cut + i + 1}:${from}-${markIn(i, from)}`;
      break;
    }
    kept.unshift(whole);
    left -= whole.length + gap;
  }
  if (!earlier && i > 0) earlier = `${cut + i + 1}-${markBefore(i)}`;
  return { text: kept.join("\n\n"), missing: cut + i, first: cut + i + 1, last, total: cut + words.length, cut, earlier };
}

// Throws, in words for the person, when it can't be read.
export async function readShared({ relayUrl, room, snapshotKey }, fetchImpl = fetch) {
  let res;
  try {
    res = await fetchImpl(new URL(`/rooms/${room}/snapshot`, relayUrl), { signal: AbortSignal.timeout(20_000) });
  } catch {
    throw new Error("the relay didn't answer; try again in a moment");
  }
  if (res.status === 401) throw new Error("only the people it was shared with can read it: your user opens its page, signs in, and copies the prompt there");
  if (res.status === 404 || res.status === 410) throw new Error("it was closed, or its time is up");
  if (!res.ok) throw new Error(`the relay answered ${res.status}`);
  const { data } = await bodyOf(res);
  try {
    return await openSnapshot(data, snapshotKey);
  } catch {
    throw new Error("its link doesn't open it");
  }
}
