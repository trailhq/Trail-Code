// A shared session as something to read: what the person asked, what the
// agent answered, and the work between, folded, each step by what it did.
// Used by the share's preview (share-page.mjs). The site's /s page has the
// same module (unpair-website, src/lib/session-story.ts): change both.
//
// Pure, and it makes no HTML: whoever draws it escapes it.

// A message this long is an answer, not a word on what comes next.
const REPLY = 400;
// Written by Claude Code, not by the person or the agent. New snapshots leave
// these out (snapshot.mjs); ones already shared have them.
const notice = (e) => (e.kind === "user" ? /^\s*<task-notification>/.test(e.text) : e.kind === "assistant" && /^API Error\b/.test(e.text));

// What a step published, as the snapshot names it, or null.
export function published(e) {
  const a = e.kind === "tool" ? e.artifact : null;
  return a && /^a\d{1,4}$/.test(a.id) && Number.isInteger(a.v) && a.v > 0 && typeof a.title === "string" ? { id: a.id, v: a.v, title: a.title } : null;
}

// [{ ask, by?, gap?, parts: [{ kind: "reply", text } | { kind: "wait", text } |
//   { kind: "artifact", id, v, title } | { kind: "work", steps, rows: [{ note } | { step, command?, result?, error? }] }] }]
// `by`: whose ask it is, when the snapshot says (the host's or a visitor's);
// `gap`: how many earlier turns a long page left out.
export function story(entries) {
  const turns = [];
  for (const e of entries) {
    if (notice(e)) continue;
    if (e.kind === "gap") turns.push({ ask: null, gap: Number(e.turns) || 0, did: [] });
    else if (e.kind === "user") turns.push({ ask: e.text, ...(typeof e.by === "string" && e.by && { by: e.by }), did: [] });
    else {
      if (!turns.length) turns.push({ ask: null, did: [] });
      turns.at(-1).did.push(e);
    }
  }
  return turns.map(({ ask, did, ...about }) => {
    const parts = [];
    let work = [];
    const fold = () => {
      const steps = work.filter((e) => e.kind === "tool").length;
      if (steps) parts.push({ kind: "work", steps, rows: work.map((e) => (e.kind === "tool" ? stepRow(e) : { note: e.text })) });
      else for (const e of work) parts.push({ kind: "reply", text: e.text });
      work = [];
    };
    const last = did.map((e) => e.kind).lastIndexOf("assistant");
    did.forEach((e, i) => {
      const made = published(e);
      if (made) {
        fold();
        parts.push({ kind: "artifact", ...made });
      } else if (e.kind === "wait") {
        fold();
        parts.push({ kind: "wait", text: String(e.text ?? "") });
      } else if (e.kind === "assistant" && (i === last || e.text.length > REPLY)) {
        fold();
        parts.push({ kind: "reply", text: e.text });
      } else work.push(e);
    });
    fold();
    return { ask, ...about, parts };
  });
}

// A step as a row: its name, and what it ran and what came back when the
// snapshot has them (shares from 0.1.78 on).
function stepRow(e) {
  const command = typeof e.input?.command === "string" && e.input.command ? e.input.command : null;
  return { step: stepName(e), ...(command && { command }), ...(typeof e.result === "string" && e.result && { result: e.result }), ...(e.error === true && { error: true }) };
}

const DID = { Read: "Read", Write: "Wrote", Edit: "Edited", MultiEdit: "Edited", NotebookEdit: "Edited" };
const PLAIN = { Bash: "Ran a command", Read: "Read a file", Write: "Wrote a file", Edit: "Edited a file", Grep: "Searched the code", Glob: "Looked for files", WebSearch: "Searched the web", WebFetch: "Read a web page", ToolSearch: "Looked up its tools", Agent: "Handed work to another agent", Task: "Handed work to another agent" };

// What a step did, in the agent's own words where it gave some, else the
// first line of the command it ran.
export function stepName(e) {
  const given = (k) => (typeof e.input?.[k] === "string" && e.input[k].trim() ? e.input[k].trim().split("\n")[0].slice(0, 160) : null);
  const file = given("file_path") ?? given("notebook_path");
  if (file && DID[e.tool]) return `${DID[e.tool]} ${file}`;
  if (e.tool === "Skill" && given("skill")) return `Used the ${given("skill").split(":").pop()} skill`;
  return given("description") ?? (given("command") && `Ran ${given("command")}`) ?? PLAIN[e.tool] ?? `Used ${e.tool.startsWith("mcp__") ? e.tool.split("__").pop().replace(/_/g, " ") : e.tool}`;
}

// The asks to jump to: not one-word answers ("2", "yes"), which say nothing
// in a list.
export function asksWorthListing(turns) {
  return turns.flatMap(({ ask }, turn) => {
    const label = ask?.trim().split("\n")[0].slice(0, 120) ?? "";
    return /\S\s+\S/.test(label) ? [{ turn, label }] : [];
  });
}

const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const FENCE = /^\s*(```|~~~)/;
const HEAD = /^\s{0,3}#{1,6}\s+(.*)$/;
const QUOTE = /^\s*>\s?(.*)$/;
const RULE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const isTable = (lines, i) => /^\s*\|/.test(lines[i]) && /^\s*\|[\s:|-]*-[\s:|-]*$/.test(lines[i + 1] ?? "");
const cells = (row) =>
  row
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((c) => inline(c.trim()));

// The markdown agents write, as blocks: p, h, quote ({ in }), code ({ text }),
// table ({ head, rows }) and list ({ start: null | number, items: [{ in, sub }] }).
export function markdown(src) {
  const lines = String(src).split("\n");
  const blocks = [];
  let i = 0;
  const list = () => {
    const [, lead, mark] = lines[i].match(ITEM);
    const ordered = /\d/.test(mark);
    const out = { b: "list", start: ordered ? parseInt(mark, 10) : null, items: [] };
    while (i < lines.length) {
      if (!lines[i].trim()) {
        // A gap between items doesn't end the list; one before anything else does.
        const next = lines.slice(i, i + 3).find((l) => l.trim())?.match(ITEM);
        if (!next || next[1].length < lead.length) break;
        i++;
        continue;
      }
      const m = lines[i].match(ITEM);
      const item = out.items.at(-1);
      if (!m) {
        // More of the item above, when it is indented under it.
        if (!item || !/^\s/.test(lines[i]) || FENCE.test(lines[i])) break;
        item.text += `\n${lines[i++].trim()}`;
      } else if (m[1].length > lead.length + 1 && item) item.sub.push(list());
      else if (m[1].length < lead.length || /\d/.test(m[2]) !== ordered) break;
      else {
        out.items.push({ text: m[3], sub: [] });
        i++;
      }
    }
    out.items = out.items.map(({ text, sub }) => ({ in: inline(text), sub }));
    return out;
  };
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim() || RULE.test(line)) i++;
    else if (FENCE.test(line)) {
      const text = [];
      for (i++; i < lines.length && !FENCE.test(lines[i]); i++) text.push(lines[i]);
      i++;
      blocks.push({ b: "code", text: text.join("\n") });
    } else if (HEAD.test(line)) {
      blocks.push({ b: "h", in: inline(line.match(HEAD)[1]) });
      i++;
    } else if (isTable(lines, i)) {
      const head = cells(line);
      const rows = [];
      for (i += 2; i < lines.length && /^\s*\|/.test(lines[i]); i++) rows.push(cells(lines[i]));
      blocks.push({ b: "table", head, rows });
    } else if (QUOTE.test(line)) {
      const text = [];
      for (; i < lines.length && QUOTE.test(lines[i]); i++) text.push(lines[i].match(QUOTE)[1]);
      blocks.push({ b: "quote", in: inline(text.join("\n")) });
    } else if (ITEM.test(line)) blocks.push(list());
    else {
      const text = [line];
      for (i++; i < lines.length && lines[i].trim() && ![FENCE, HEAD, QUOTE, ITEM, RULE].some((re) => re.test(lines[i])) && !isTable(lines, i); i++) text.push(lines[i]);
      blocks.push({ b: "p", in: inline(text.join("\n")) });
    }
  }
  return blocks;
}

// Code, a link, bold, italics, a bare address. No lookbehind: a browser
// without it would refuse the whole script.
const INLINE = /`([^`\n]+)`|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|\*\*(\S(?:[^\n]*?\S)??)\*\*|(^|[^\w*])\*([^\s*](?:[^*\n]*[^\s*])?)\*(?![\w*])|(https?:\/\/[^\s<>()"'`*]+)/;

// [{ t: "text" | "code", text } | { t: "strong" | "em", in } | { t: "a", href, in }]
export function inline(src) {
  const out = [];
  const text = (t) => {
    if (!t) return;
    if (out.at(-1)?.t === "text") out.at(-1).text += t;
    else out.push({ t: "text", text: t });
  };
  let rest = src;
  for (let m; (m = rest.match(INLINE)); ) {
    text(rest.slice(0, m.index));
    let used = m[0].length;
    if (m[1] !== undefined) out.push({ t: "code", text: m[1] });
    else if (m[3]) out.push({ t: "a", href: m[3], in: [{ t: "text", text: m[2].replace(/[`*]/g, "") }] });
    else if (m[4]) out.push({ t: "strong", in: inline(m[4]) });
    else if (m[6]) {
      text(m[5]);
      out.push({ t: "em", in: inline(m[6]) });
    } else {
      const href = m[7].replace(/[.,;:!?]+$/, "");
      used = href.length;
      out.push({ t: "a", href, in: [{ t: "text", text: href }] });
    }
    rest = rest.slice(m.index + used);
  }
  text(rest);
  return out;
}
