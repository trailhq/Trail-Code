// What the person's Claude thinks of a pull request, for the pane: the review
// it wrote, as its verdict and findings in plain lines. Read from the review
// itself (the run's result file), never asked of a model again. A finding is
// cut only between sentences, so none stops halfway.
//
// Only Node built-ins.

import { readResult } from "./review-post.mjs";
import { runAnswering } from "./review-runs.mjs";

const MAX_POINTS = 12;
const POINT = 420;
const FINE = /\b((looked at|checked) and fine|works?|(is|are|looks?) (fine|right|good)|no (problems|findings|issues|blockers)|nothing (wrong|to fix))\b/i;
const UNCHECKED = /\b(not (checked|run|tested|verified)|did(n.t| not) (check|run|test|verify)|unchecked)\b/i;

// Until none is left: taking one out can join the two sides into another.
function untagged(s) {
  for (;;) {
    const next = s.replace(/<[^>\s][^>]*>/g, "");
    if (next === s) return s;
    s = next;
  }
}
const plain = (s) =>
  untagged(String(s ?? "").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1"))
    .replace(/\*\*|__|`/g, "")
    .replace(/(^|[\s("“])\*(\S(?:[^*]*\S)?)\*(?=$|[\s.,;:!?)"”])/g, "$1$2")
    .replace(/[\u0000-\u001f\u007f\u2028\u2029\s]+/g, " ")
    .trim();

// Whole sentences, up to `max`; the first is always whole.
export function sentences(text, max = POINT) {
  const all = plain(text).split(/(?<=[.!?]["”')]?)\s+(?=["“'(]?[A-Z0-9/.])/);
  let out = all[0] ?? "";
  for (const s of all.slice(1)) {
    if (out.length + s.length + 1 > max) break;
    out += ` ${s}`;
  }
  return out;
}

// { points: [{ text, under? }], more, unchecked? } of a review's markdown.
// `under`: the heading it was listed under. With no list in it, its
// paragraphs are the points.
export function findingsOf(body) {
  const items = [];
  const paragraphs = [];
  const unchecked = [];
  let under = null;
  let open = null;
  let fenced = false;
  const kind = () => (under && UNCHECKED.test(under) ? "unchecked" : under && FINE.test(under) ? "fine" : "finding");
  for (const raw of String(body ?? "").split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(raw)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    const text = raw.trim();
    if (!text || /^([-*_]\s*){3,}$/.test(text)) {
      open = null;
      continue;
    }
    const item = /^\s*(?:[-*+]|\d{1,2}[.)])\s+(.*)$/.exec(raw);
    if (item) {
      open = { text: item[1], under, kind: kind() };
      items.push(open);
      continue;
    }
    const heading = /^#{1,6}\s+(.*?)\s*#*$/.exec(text) ?? /^\*\*([^*]+)\*\*[.:]?$/.exec(text);
    if (heading) {
      under = plain(heading[1]).replace(/[.:]$/, "");
      open = null;
      continue;
    }
    // A line that goes on from the one above.
    if (open) {
      open.text += ` ${text}`;
      continue;
    }
    // "**Not checked:** the text", its label and its words in one paragraph.
    const labelled = /^\*\*([^*]+?)[.:]?\*\*[.:]?\s+(.*)$/.exec(text);
    const label = labelled ? plain(labelled[1]) : null;
    open = { text: labelled && UNCHECKED.test(label) ? labelled[2] : text, under: null, kind: label && /^verdict$/i.test(label) ? "verdict" : label && UNCHECKED.test(label) ? "unchecked" : label && FINE.test(label) ? "fine" : "finding" };
    paragraphs.push(open);
  }
  for (const x of [...paragraphs, ...items]) if (x.kind === "unchecked") unchecked.push(sentences(x.text));
  const found = (items.length ? items : paragraphs).filter((x) => x.kind === "finding" && plain(x.text));
  return {
    points: found.slice(0, MAX_POINTS).map((x) => ({ text: sentences(x.text), ...(x.under && { under: sentences(x.under, 100) }) })),
    more: Math.max(0, found.length - MAX_POINTS),
    ...(unchecked.length && { unchecked: unchecked.slice(0, 6).join(" ") }),
  };
}

const CHAT = /^local_[A-Za-z0-9-]{1,64}$/;

// What the pane shows of a review run:
//   { state, verdict?, points?, more?, unchecked?, comments?, url?, why?, chat? }
// state: `writing`; `ready`, written and waiting for the person's yes;
// `posting`; `posted`; `held`, it may hold a key; `moved`, the pull request
// has new commits; `stuck`, its session in tmux waits on the person; `failed`.
// `at`: since when. `comments`: how many are on lines of the code.
export function takeOf(run) {
  if (!run) return null;
  const state = { drafted: "ready", posting: "posting", posted: "posted", held: "held", outdated: "moved", stuck: "stuck", "needs-trust": "stuck", failed: run.kept ? "ready" : "failed" }[run.state] ?? "writing";
  const read = ["writing", "stuck", "failed"].includes(state) ? { ok: false } : readResult(run.resultFile);
  const verdict = plain(run.verdict ?? (read.ok ? read.result.verdict : "")).slice(0, 200);
  const trust = run.state === "needs-trust" && "Claude Code asks whether to trust its folder, in its tmux session";
  return {
    state,
    ...(Number.isFinite(run.stateAt ?? run.startedAt) && { at: run.stateAt ?? run.startedAt }),
    ...(verdict && { verdict }),
    ...(read.ok && { ...findingsOf(read.result.body), ...(read.result.comments.length && { comments: read.result.comments.length }) }),
    ...(run.posted?.url && { url: run.posted.url }),
    ...((run.why || trust) && state !== "posted" && { why: plain(run.why || trust).slice(0, 300) }),
    ...(CHAT.test(run.chat ?? "") && { chat: run.chat }),
  };
}

// The same for request `seq` of this room, or null with no review of it.
export const takeFor = (store, seq) => takeOf(runAnswering(store, seq));
