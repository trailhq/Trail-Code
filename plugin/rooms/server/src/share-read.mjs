// A shared session as the visitor's own agent reads it: the page its link
// opens (share.mjs), in words. Read from the relay each time it is asked for,
// so it is as the session is now, and no copy or key of it is kept here.

import { openSnapshot } from "./share.mjs";
import { bodyOf } from "./shared-open.mjs";

// Claude Code cuts a command's output at 30,000 characters, and `trail join`
// prints this: it stays under.
export const READ_MAX_CHARS = 24_000;
const LINE_MAX = 300;

const flat = (text) => String(text ?? "").replace(/\s+/g, " ").trim();
const short = (text) => (text.length > LINE_MAX ? `${text.slice(0, LINE_MAX)}…` : text);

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

function entryLine(e, host) {
  if (e.kind === "tool") return stepLine(e);
  if (e.kind === "wait") return `(${flat(e.text)})`;
  const said = String(e.text ?? "").trim();
  return e.kind === "user" ? `${typeof e.by === "string" ? e.by : host}: ${said}${statusWords(e.status, host)}` : `${host}'s Claude: ${said}`;
}

const BEFORE = /^(\d{1,7})(?::(\d{1,9}))?$/;
export const isBefore = (before) => BEFORE.test(before);

// The newest whole turns that fit, oldest first. before: a turn's number, for
// what came before it, or "turn:characters" for the start of one too long to
// give at once. Gives { text, missing, first, last, total, earlier }: how many
// turns came before the first shown, the numbers of those shown, and the
// before that gives the next part back, null at the start of what there is.
// cut: how many of the earliest the page itself was shared without.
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
  const words = turns.map((t) => t.join("\n"));
  const [, turn, upTo] = BEFORE.exec(before ?? "") ?? [];
  // The place in words where it stops, and how much of that turn is still due.
  let i = turn === undefined ? words.length : Math.max(0, Math.min(Number(turn) - cut - 1, words.length));
  let part = upTo !== undefined && i < words.length ? words[i].slice(0, Number(upTo)) : null;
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
      let from = whole.length - left;
      if (/[\udc00-\udfff]/.test(whole[from])) from++;
      kept.unshift(`…${whole.slice(from)}`);
      earlier = `${cut + i + 1}:${from}`;
      break;
    }
    kept.unshift(whole);
    left -= whole.length + gap;
  }
  if (!earlier && i > 0) earlier = String(cut + i + 1);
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
