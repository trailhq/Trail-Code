// A shared session as the visitor's own agent reads it: the page its link
// opens (share.mjs), in words. Read from the relay each time it is asked for,
// so it is as the session is now, and no copy or key of it is kept here.

import { openSnapshot } from "./share.mjs";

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

// The newest whole turns that fit, oldest first, and how many were left out.
export function sessionInWords(entries, host, max = READ_MAX_CHARS) {
  const turns = [];
  let missing = 0;
  for (const e of Array.isArray(entries) ? entries : []) {
    if (e?.kind === "gap") {
      missing += Number(e.turns) || 0;
      continue;
    }
    if (e?.kind !== "user" && e?.kind !== "assistant" && e?.kind !== "tool") continue;
    if (e.kind === "user" || !turns.length) turns.push([]);
    turns.at(-1).push(e.kind === "tool" ? stepLine(e) : `${e.kind === "user" ? (typeof e.by === "string" ? e.by : host) : `${host}'s Claude`}: ${String(e.text ?? "").trim()}`);
  }
  const kept = [];
  let left = max;
  for (const turn of turns.map((t) => t.join("\n")).reverse()) {
    if (kept.length && turn.length > left) break;
    // One turn too long for all of it: its end, where it got to.
    kept.unshift(turn.length > left ? `…${turn.slice(-left)}` : turn);
    left -= turn.length;
    if (left <= 0) break;
  }
  return { text: kept.join("\n\n"), missing: missing + turns.length - kept.length };
}

// Throws, in words for the person, when it can't be read.
export async function readShared({ relayUrl, room, snapshotKey }, fetchImpl = fetch) {
  let res;
  try {
    res = await fetchImpl(new URL(`/rooms/${room}/snapshot`, relayUrl), { signal: AbortSignal.timeout(20_000) });
  } catch {
    throw new Error("the relay didn't answer; try again in a moment");
  }
  if (res.status === 401) throw new Error("only the people it was shared with can read it, and only on its page for now");
  if (res.status === 404 || res.status === 410) throw new Error("it was closed, or its time is up");
  if (!res.ok) throw new Error(`the relay answered ${res.status}`);
  const { data } = await res.json();
  try {
    return await openSnapshot(data, snapshotKey);
  } catch {
    throw new Error("its link doesn't open it");
  }
}
