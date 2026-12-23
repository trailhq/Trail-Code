// A shared session's work (share-stream.mjs) as the people in it read it, in
// the pane: rows of the conversation, each named by who said or did it (the
// host by name, a visitor by theirs, the session as "<host>'s Claude"), and
// the reply to a visitor's own turn, for message_session. A visitor's own
// words are shown once, as the message they sent. An entry sent in pieces
// (cont: true after the first, share-stream.mjs) is one row, joined.
//
// Pure.

import { published, stepName } from "./session-story.mjs";

const MAX_OUTPUT_LINES = 12;
const indent = (text) => text.split("\n").map((l) => `  ${l}`).join("\n");

// A title inside bold: what markdown would read in it, taken out.
const plainTitle = (t) => t.replace(/[\\`*_[\]<>]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "Untitled";

function parse(w) {
  try {
    const body = JSON.parse(w.body);
    return body && typeof body === "object" ? body : null;
  } catch {
    return null;
  }
}

function stepsBody(steps) {
  const lines = [`Worked through ${steps.length} step${steps.length === 1 ? "" : "s"}`, ""];
  for (const s of steps) {
    lines.push(`- ${stepName(s)}`);
    const command = typeof s.input?.command === "string" ? s.input.command : null;
    const out = typeof s.result === "string" ? s.result.split("\n") : [];
    const shown = out.slice(0, MAX_OUTPUT_LINES);
    if (out.length > MAX_OUTPUT_LINES) shown.push(`… +${out.length - MAX_OUTPUT_LINES} lines`);
    if (command || shown.length) lines.push("", indent(["```", ...(command ? [`$ ${command}`] : []), ...shown, "```"].join("\n")));
  }
  return lines.join("\n");
}

// [{ seq, from, kind: "work", at, body }], in order. Each row's seq falls
// within its work message's place in the room, so it sorts among messages.
export function workRows(work, { me }) {
  const rows = [];
  // The row the last text went to, and whether a piece may join it.
  let open = null;
  for (const w of work) {
    const body = parse(w);
    if (!body) continue;
    const claude = `${w.from}'s Claude`;
    const out = [];
    let steps = [];
    const fold = () => {
      if (steps.length) {
        out.push({ from: claude, body: stepsBody(steps) });
        open = null;
      }
      steps = [];
    };
    for (const e of Array.isArray(body.entries) ? body.entries : []) {
      const made = e?.kind === "tool" ? published(e) : null;
      if (made) {
        fold();
        out.push({ from: claude, body: `${made.v > 1 ? "updated" : "published"} **${plainTitle(made.title)}**` });
        continue;
      }
      if (e?.kind === "tool") {
        steps.push(e);
        continue;
      }
      fold();
      // A piece of the entry before: onto its row, or dropped with it.
      if (e?.cont === true && typeof e.text === "string" && open?.kind === e.kind) {
        if (open.row) open.row.body += e.text;
        if (e.more !== true) open = null;
        continue;
      }
      const piece = e?.more === true ? (row) => (open = { kind: e.kind, row }) : () => (open = null);
      if (e?.kind === "user" && typeof e.text === "string") {
        const row = e.by !== me ? { from: typeof e.by === "string" && e.by ? e.by : w.from, body: e.text } : null;
        if (row) out.push(row);
        piece(row);
      } else if (e?.kind === "assistant" && typeof e.text === "string") {
        const row = { from: claude, body: e.text };
        out.push(row);
        piece(row);
      } else if (e?.kind === "wait" && typeof e.text === "string") {
        out.push({ from: claude, body: `_${e.text}_` });
        open = null;
      }
    }
    fold();
    if (body.stop === "full") out.push({ from: claude, body: "_This shared session's room is nearly full, so what it does isn't shown here any more. The page still has it._" });
    // The row itself, so a piece in a later message still joins it.
    out.forEach((r, i) => rows.push(Object.assign(r, { seq: w.seq + (i + 1) / (out.length + 1), kind: "work", at: w.ts })));
  }
  return rows;
}

// What the session said last in the turn `me` started with a message sent as
// `after`, once that turn ended; null before.
export function turnReply(work, { after, me }) {
  let started = false;
  let last = null;
  for (const w of work) {
    if (w.seq <= after) continue;
    const body = parse(w);
    if (!body) continue;
    for (const e of Array.isArray(body.entries) ? body.entries : []) {
      if (!started) {
        if (e?.kind === "user" && e.by === me) started = true;
        continue;
      }
      if (e?.kind === "user") {
        if (e.cont === true) continue;
        return last;
      }
      if (e?.kind === "assistant" && typeof e.text === "string") last = e.cont === true && last !== null ? last + e.text : e.text;
    }
    if (started && body.end === true) return last;
  }
  return null;
}
