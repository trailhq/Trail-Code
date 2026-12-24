// A Claude Code session, made fit to share (see share.mjs): the snapshot a
// shared session's page shows. What the person and the agent said stays, and
// each step the agent took by what names it (its tool, the agent's own
// description of it, the file or skill it was about), with the command it ran
// or what it changed and the start of what came back (cutOutput): enough to
// follow, never pages of it. Images and binary output are left out, and an
// output the same as the step before it is kept once. Who said each thing:
// the host, or a visitor driving the session (wake.mjs, driveOf).
// What the session was handed out of sight goes: system reminders (memory,
// CLAUDE.md, hook output), skill bodies, the summary of turns from before a
// compaction, task notices and API errors, hook and system lines. Thinking
// and side chains (subagents) aren't shared. Text that looks like a secret
// becomes "[removed]". Nothing of the person's coffeehouses is shared:
// Coffeehouse's own steps (what rooms said, who is in them, their invites)
// and steps that read Coffeehouse's folder are left out, and an invite or a
// join code anywhere else becomes "[removed]". A step on a file outside the
// repo is flagged for the person to look at before anything is shared, not
// dropped: what the agent said about it stays on the page.
//
// Pure: it reads only the transcript text it is given.

import path from "node:path";
import { publishAnswer, publishCall, publishTitle } from "./artifact-publish.mjs";
import { SECRETS } from "./mode.mjs";
import { WAKE_MARK, driveOf, unwrapPluginPrompt } from "./wake.mjs";

// What a snapshot blanks out: a superset of SECRETS, which only has to
// notice a secret to hold a message back, where a page has to remove all of
// it. A pattern with a group named v removes only that group, so the name of
// a setting stays and only its value goes.
// A value set under a key-like name. Code that only names one
// (token = getToken(), password = user.password) is kept: see isCode.
const KEY_NAMED = /[\w.-]*(?:api[_-]?key|secret|token|password|passwd|auth|credentials?|access[_-]?key)[\w.-]*["']?\s*[:=]\s*(?<q>["']?)(?<v>[^\s"',}]{8,})/i;
const isCode = (m) => !m.groups?.q && (/\(/.test(m.groups.v) || /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+$/.test(m.groups.v));
const BLANK = [
  ...SECRETS.filter((re) => !/PRIVATE KEY/.test(re.source)),
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/,
  /\b(?:npm_|hf_)[A-Za-z0-9]{20,}/,
  /\bBearer\s+(?<v>[A-Za-z0-9._~+\/-]{16,}=*)/,
  KEY_NAMED,
];

// Invites and join codes (invite.mjs, codes.mjs): each lets someone into a
// coffeehouse, so none is shared, the person's other coffeehouses' least of all.
const INVITES = [/\bup\d+\.[A-Za-z0-9_-]{16,}/, /\b[0-9A-HJKMNP-TV-Z]{4}(?:-[0-9A-HJKMNP-TV-Z]{4}){3}\b/i];
// A step of Coffeehouse's own (its tools, by any plugin or server name, or a
// tool search that loads them), or one that reads its folder.
const COFFEEHOUSE_TOOL = /coffeehouse|plugin_trail_rooms__|plugin:trail:rooms/i;
const COFFEEHOUSE_FOLDER = /[/\\]\.(?:coffeehouse|unpair)\b|[/\\]\.trail[/\\]rooms\b|(?:COFFEEHOUSE|TRAIL_ROOMS|UNPAIR)_HOME/;
function coffeehouseStep(name, input) {
  if (COFFEEHOUSE_TOOL.test(name)) return true;
  const strings = JSON.stringify(input ?? {});
  return (name === "ToolSearch" && COFFEEHOUSE_TOOL.test(strings)) || COFFEEHOUSE_FOLDER.test(strings);
}

// What a file has that keeps it from being shown whole, or null: "a key" (a
// key, a password in a known shape) or "an invite". For what a session
// published (artifact-keep.mjs), which is shown as it is or not at all, so a
// value that only sits under a key-like name (KEY_NAMED), as in any form or
// script, doesn't count.
export function heldFor(text) {
  if (BLANK.some((re) => re !== KEY_NAMED && re.test(text))) return "a key";
  return INVITES.some((re) => re.test(text)) ? "an invite" : null;
}

const REMINDER = /<system-reminder>[\s\S]*?<\/system-reminder>/g;
// A command the person typed (/clear) and its output, as Claude Code records them.
const COMMAND = /^\s*<(?:command-name|command-message|local-command-[a-z-]+)>/;
// Claude Code telling the agent a background task moved, sent as the person's.
const NOTICE = /^\s*<task-notification>/;
// The inputs that name a step on the page (session-story.mjs, stepName).
const NAMES_STEP = ["description", "file_path", "notebook_path", "skill"];
// The inputs that say what a step did: what it ran, changed, wrote or looked
// for. Each is cut like an output.
const KEPT_INPUT = ["command", "old_string", "new_string", "content", "pattern", "url", "query"];
// How much of an output (or a long input) is kept.
const MAX_LINES = 40;
const MAX_CHARS = 4096;
// Output that is no text anyone reads: NULs or replacement characters.
const BINARY = /\u0000|\uFFFD{3,}/;
// The tool inputs that name a file the tool read or wrote.
const PATH_KEYS = ["file_path", "notebook_path", "path"];

// The start of an output: its first 40 lines and 4 KB, then how many lines
// were left out.
export { unwrapPluginPrompt };

export function cutOutput(text) {
  const all = String(text ?? "").replace(/\s+$/, "").split("\n");
  let kept = all.slice(0, MAX_LINES).join("\n");
  if (kept.length > MAX_CHARS) kept = kept.slice(0, MAX_CHARS);
  const shown = kept.split("\n").length;
  const cut = kept.length < all.slice(0, shown).join("\n").length;
  const left = all.length - shown;
  return `${kept}${cut ? "…" : ""}${left > 0 ? `\n… +${left} lines` : ""}`;
}

// Every secret and invite in a text made "[removed]": every pattern's
// matches, overlapping ones merged, so one key that two patterns see is one.
export function blank(text) {
  let t = String(text ?? "");
  const spans = [];
  let invites = 0;
  for (const re of [...BLANK, ...INVITES]) {
    const flags = [...new Set([...re.flags, "g", "d"])].join("");
    for (const m of t.matchAll(new RegExp(re.source, flags))) {
      if (re === KEY_NAMED && isCode(m)) continue;
      spans.push(m.indices.groups?.v ?? [m.index, m.index + m[0].length]);
      if (INVITES.includes(re)) invites++;
    }
  }
  spans.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const s of spans) {
    const last = merged.at(-1);
    if (last && s[0] < last[1]) last[1] = Math.max(last[1], s[1]);
    else merged.push([...s]);
  }
  for (const [from, to] of merged.reverse()) t = t.slice(0, from) + "[removed]" + t.slice(to);
  const inv = Math.min(invites, merged.length);
  return { text: t, invites: inv, secrets: merged.length - inv };
}

// `home`: the person's home folder, written ~ on the page; the repo's own
// files are named from its top. Neither shows who shared it, or where.
// `host`: the name the host's own words are under.
export function buildSnapshot(jsonlText, { repoDir, home = null, title = null, host = null } = {}) {
  const removed = { context: 0, secrets: 0, coffeehouse: 0 };
  const entries = [];
  // What had been removed when each entry came: firstEntries counts as the
  // preview did.
  const counts = [];
  const turnEnds = [];
  // In a turn Coffeehouse started (a wake): what it does is Coffeehouse's
  // own, and an answer it sends is in the room already, so none of it is
  // shown. The next words someone typed (or a visitor's turn) end it.
  let woken = false;
  const add = (entry) => {
    if (entry.kind === "user") woken = false;
    else if (woken) {
      removed.coffeehouse++;
      return null;
    }
    counts.push({ ...removed });
    return entries.push(entry) - 1;
  };
  // Each step's whole input, to flag files outside the repo from: it stays here.
  const inputs = new Map(); // its entry -> the input
  let aiTitle = null;

  const clean = (text) => {
    let t = String(text ?? "");
    const reminders = t.match(REMINDER)?.length ?? 0;
    removed.context += reminders;
    if (reminders) t = t.replace(REMINDER, "");
    const blanked = blank(t);
    removed.coffeehouse += blanked.invites;
    removed.secrets += blanked.secrets;
    return blanked.text.trim();
  };
  const nameOf = (input) => ({
    ...Object.fromEntries(NAMES_STEP.filter((k) => typeof input?.[k] === "string").map((k) => [k, clean(input[k])])),
    ...Object.fromEntries(KEPT_INPUT.filter((k) => typeof input?.[k] === "string").map((k) => [k, cutOutput(clean(input[k]))])),
  });
  // A step waiting for what came back, by its id.
  const waiting = new Map();
  let lastResult = null;
  // What the session published (artifact-publish.mjs): each artifact is a1,
  // a2 … by its first publish, the same whenever the transcript is read, and
  // each publish of it the next version. Its step carries that and a title;
  // its claude.ai id stays here, in `publishes`.
  const publishing = new Map(); // a call's id -> { entry, call, askedAt }
  const publishes = [];
  const artifacts = new Map(); // its claude.ai key -> { id, v }
  const wasPublished = (o, b) => {
    const asked = publishing.get(b.tool_use_id);
    if (!asked) return;
    publishing.delete(b.tool_use_id);
    const said = Array.isArray(b.content) ? b.content.map((c) => (c?.type === "text" ? c.text : "")).join("\n") : b.content;
    const answer = publishAnswer(said, b.is_error === true);
    if (!answer) return;
    const seen = artifacts.get(answer.key) ?? { id: `a${artifacts.size + 1}`, v: 0 };
    seen.v++;
    artifacts.set(answer.key, seen);
    const title = clean(publishTitle(asked.call, answer)).replace(/\s+/g, " ").slice(0, 120) || "Untitled";
    const { id, v } = seen;
    if (asked.entry !== null) entries[asked.entry].artifact = { id, v, title };
    publishes.push({ id, v, title, entry: asked.entry, key: answer.key, version: answer.version, call: asked.call, askedAt: asked.askedAt, at: Date.parse(o.timestamp) || 0 });
  };
  const outputOf = (content) => {
    if (typeof content === "string") return content;
    if (!Array.isArray(content)) return null;
    if (content.some((c) => c?.type !== "text")) return null;
    return content.map((c) => c.text ?? "").join("\n");
  };

  for (const line of String(jsonlText).split("\n")) {
    if (!line.trim()) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (o?.type === "ai-title" && typeof o.aiTitle === "string") {
      aiTitle = o.aiTitle;
      continue;
    }
    // Where each turn ended, as entries counted then (turn_duration, as
    // share-stream.mjs counts turns).
    if (o?.type === "system" && o.subtype === "turn_duration") turnEnds.push(entries.length);
    if (o?.type === "attachment" || o?.type === "system") {
      removed.context++;
      continue;
    }
    if (o?.type !== "user" && o?.type !== "assistant") continue;
    if (o.isSidechain) continue;
    if (o.isMeta || o.isCompactSummary || o.isApiErrorMessage) {
      removed.context++;
      continue;
    }
    const at = typeof o.timestamp === "string" ? o.timestamp : null;
    const content = o.message?.content;
    const blocks = typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? content : [];
    for (let b of blocks) {
      if (b?.type === "tool_result" && o.type === "user") {
        wasPublished(o, b);
        const entry = waiting.get(b.tool_use_id);
        waiting.delete(b.tool_use_id);
        if (!entry) continue;
        // What came back is kept for a command only: a file read, an edit's
        // note or a connector's answer is noise at best and private at worst.
        if (!entry.command) continue;
        const raw = outputOf(b.content);
        if (b.is_error === true) entry.error = true;
        if (raw === null || BINARY.test(raw)) continue;
        const text = cutOutput(clean(raw));
        if (!text) continue;
        if (text === lastResult) continue;
        lastResult = text;
        entry.result = text;
        continue;
      }
      if (b?.type === "text") {
        // Claude Code wraps a prompt a plugin submitted (a visitor's turn, a
        // wake) in words of its own: what was submitted is inside.
        if (o.type === "user") b = { ...b, text: unwrapPluginPrompt(String(b.text ?? "")) };
        // A command the person typed, a task notice, or Coffeehouse waking the session: not their words.
        if (o.type === "user" && (COMMAND.test(b.text ?? "") || NOTICE.test(b.text ?? "") || String(b.text ?? "").includes(WAKE_MARK))) {
          if (String(b.text ?? "").includes(WAKE_MARK)) woken = true;
          removed.context++;
          continue;
        }
        const drive = o.type === "user" ? driveOf(String(b.text ?? "")) : null;
        const text = clean(drive ? drive.text : b.text);
        if (text) add({ kind: o.type, text, at, ...(o.type === "user" && (drive || host) && { by: drive ? drive.by : host }), ...(drive?.talk && { talk: true }) });
      } else if (b?.type === "tool_use" && o.type === "assistant") {
        if (coffeehouseStep(String(b.name ?? ""), b.input)) {
          removed.coffeehouse++;
          continue;
        }
        const entry = { kind: "tool", tool: String(b.name ?? "tool"), input: nameOf(b.input), at };
        inputs.set(entry, b.input);
        if (typeof b.input?.command === "string" && b.input.command) Object.defineProperty(entry, "command", { value: true, enumerable: false });
        if (typeof b.id === "string") waiting.set(b.id, entry);
        const place = add(entry);
        const call = publishCall(b.name, b.input, typeof o.cwd === "string" ? o.cwd : undefined);
        if (call && typeof b.id === "string") publishing.set(b.id, { entry: place, call, askedAt: Date.parse(at) || 0 });
      }
    }
  }

  const outside = outsideOf(entries, inputs, repoDir, home);
  const local = localPaths(repoDir, home);
  const snapshot = {
    version: 1,
    title: title ?? aiTitle,
    entries: entries.map((e) => local(e)),
    removed,
    outside: outside.map((o) => ({ ...o, path: local(o.path) })),
  };
  Object.defineProperty(snapshot, "counts", { value: counts, enumerable: false });
  Object.defineProperty(snapshot, "publishes", { value: publishes, enumerable: false });
  Object.defineProperty(snapshot, "turnEnds", { value: turnEnds, enumerable: false });
  return snapshot;
}

// Paths as the page shows them: the repo's files from its top, the rest of
// the home folder as ~.
function localPaths(repoDir, home) {
  const swaps = [];
  if (repoDir) swaps.push([path.resolve(repoDir) + "/", ""], [path.resolve(repoDir), "."]);
  if (home) swaps.push([path.resolve(home) + "/", "~/"], [path.resolve(home), "~"]);
  const one = (t) => swaps.reduce((acc, [from, to]) => acc.split(from).join(to), t);
  const local = (v) =>
    typeof v === "string" ? one(v) : Array.isArray(v) ? v.map(local) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, local(x)])) : v;
  return local;
}

// The steps that name a file outside the repo, by their place in entries.
// A shell command's paths too (cat /etc/hosts, ~/notes), as far as they can
// be told from its text; /dev is never a file anyone reads from.
const SHELL_PATH = /(?:^|[\s"'=(<>|;&])((?:~|\/)[^\s"'|;&<>()]*)/g;
function outsideOf(entries, inputs, repoDir, home) {
  const root = repoDir ? path.resolve(repoDir) : null;
  const out = [];
  const outsideRoot = (p) => {
    const abs = p.startsWith("~") ? (home ? path.join(home, p.slice(1)) : null) : p;
    if (!abs) return true;
    const rel = path.relative(root, path.resolve(abs));
    return rel.startsWith("..") || path.isAbsolute(rel);
  };
  entries.forEach((e, index) => {
    if (e.kind !== "tool" || !root) return;
    const seen = new Set();
    const input = inputs.get(e);
    const flag = (p) => {
      if (seen.has(p)) return;
      seen.add(p);
      out.push({ index, path: p });
    };
    for (const key of PATH_KEYS) {
      const p = input?.[key];
      if (typeof p === "string" && path.isAbsolute(p) && outsideRoot(p)) flag(p);
    }
    const command = input?.command;
    if (typeof command === "string") {
      for (const m of command.matchAll(SHELL_PATH)) {
        const p = m[1];
        if (p === "/" || p === "~" || p.startsWith("/dev/") || !(p.startsWith("/") || p.startsWith("~/"))) continue;
        if (outsideRoot(p)) flag(p);
      }
    }
  });
  return out;
}

// The snapshot as it was with its first `count` entries: what a preview
// showed, whatever the session did after it.
export function firstEntries(snapshot, count) {
  const removed = snapshot.counts?.[count] ?? snapshot.removed;
  return { version: snapshot.version, title: snapshot.title, entries: snapshot.entries.slice(0, count), removed, outside: snapshot.outside.filter((o) => o.index < count) };
}

// How many of the first `count` entries come before the turn they end in,
// when that turn did no step: the turn that asked to share (the ask and the
// agent's words around the share) isn't part of what is shared. A turn that
// also did work, such as "fix it, then share", is kept.
export function beforeShareTurn(snapshot, count = snapshot.entries.length) {
  const start = Math.max(0, ...(snapshot.turnEnds ?? []).filter((n) => n <= count));
  return snapshot.entries.slice(start, count).some((e) => e.kind === "tool") ? count : start;
}

// The snapshot without the entries at `indexes` (the person chose to leave
// them out), its flags worked out again.
export function dropEntries(snapshot, indexes) {
  const drop = new Set(indexes);
  const entries = snapshot.entries.filter((_, i) => !drop.has(i));
  const kept = new Map();
  snapshot.entries.forEach((e, i) => {
    if (!drop.has(i)) kept.set(e, kept.size);
  });
  const outside = snapshot.outside.filter((o) => !drop.has(o.index)).map((o) => ({ ...o, index: kept.get(snapshot.entries[o.index]) }));
  return { ...snapshot, entries, outside };
}
