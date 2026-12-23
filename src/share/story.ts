/**
 * A shared session as something to read: what the person asked, what the
 * agent answered, and the work between, folded, each step by what it did. The
 * preview is drawn from it (preview-page.ts), as the share's page is.
 *
 * Pure, and it makes no HTML: whoever draws it escapes it.
 */
import type { Entry } from './snapshot.js';

export type Row = { note: string } | { step: string; command?: string; result?: string; error?: true; refused?: true };
export type Published = { id: string; v: number; title: string };
export type Part = { kind: "reply"; text: string } | { kind: "wait"; text: string } | { kind: "work"; steps: number; rows: Row[] } | ({ kind: "artifact" } & Published);
export type Turn = { ask: string | null; by?: string; gap?: number; parts: Part[] };
export type Inline = { t: "text"; text: string } | { t: "code"; text: string } | { t: "strong"; in: Inline[] } | { t: "em"; in: Inline[] } | { t: "a"; href: string; in: Inline[] };
export type List = { b: "list"; start: number | null; items: { in: Inline[]; sub: List[] }[] };
export type Block = { b: "p" | "h" | "quote"; in: Inline[] } | { b: "code"; text: string } | { b: "table"; head: Inline[][]; rows: Inline[][][] } | List;

// A message this long is an answer, not a word on what comes next.
const REPLY = 400;
// Written by Claude Code, not by the person or the agent.
const words = (e: Entry) => e.text ?? "";
const notice = (e: Entry) => (e.kind === "user" ? /^\s*<task-notification>/.test(words(e)) : e.kind === "assistant" && /^API Error\b/.test(words(e)));

// What a step published, as the snapshot names it, or null.
function published(e: Entry): Published | null {
  const a = e.kind === "tool" ? e.artifact : null;
  return a && /^a\d{1,4}$/.test(a.id) && Number.isInteger(a.v) && a.v > 0 && typeof a.title === "string" ? { id: a.id, v: a.v, title: a.title } : null;
}

// [{ ask, by?, gap?, parts: [{ kind: "reply", text } | { kind: "wait", text } |
//   { kind: "artifact", id, v, title } | { kind: "work", steps, rows: [{ note } | { step, command?, result?, error? }] }] }]
// `by`: whose ask it is, when the snapshot says (the host's or a visitor's);
// `gap`: how many earlier turns a long page left out.
export function story(entries: Entry[]): Turn[] {
  const turns: { ask: string | null; by?: string; gap?: number; did: Entry[] }[] = [];
  for (const e of entries) {
    if (notice(e)) continue;
    if (e.kind === "gap") turns.push({ ask: null, gap: Number(e.turns) || 0, did: [] });
    else if (e.kind === "user") turns.push({ ask: words(e), ...(typeof e.by === "string" && e.by && { by: e.by }), did: [] });
    else {
      if (!turns.length) turns.push({ ask: null, did: [] });
      turns.at(-1)!.did.push(e);
    }
  }
  return turns.map(({ ask, did, ...about }) => {
    const parts: Part[] = [];
    let work: Entry[] = [];
    const fold = () => {
      const steps = work.filter((e) => e.kind === "tool").length;
      if (steps) parts.push({ kind: "work", steps, rows: work.map((e) => (e.kind === "tool" ? stepRow(e) : { note: words(e) })) });
      else for (const e of work) parts.push({ kind: "reply", text: words(e) });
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
      } else if (e.kind === "assistant" && (i === last || words(e).length > REPLY)) {
        fold();
        parts.push({ kind: "reply", text: words(e) });
      } else work.push(e);
    });
    fold();
    return { ask, ...about, parts };
  });
}

// A step as a row: its name, and what it ran and what came back when the
// snapshot has them (shares from 0.1.78 on).
function stepRow(e: Entry): Row {
  const command = typeof e.input?.command === "string" && e.input.command ? e.input.command : null;
  return { step: stepName(e), ...(command && { command }), ...(typeof e.result === "string" && e.result && { result: e.result }), ...(e.error === true && { error: true as const }), ...(e.refused === true && { refused: true as const }) };
}

const DID: Record<string, string> = { Read: "Read", Write: "Wrote", Edit: "Edited", MultiEdit: "Edited", NotebookEdit: "Edited" };
const PLAIN: Record<string, string> = { Bash: "Ran a command", Read: "Read a file", Write: "Wrote a file", Edit: "Edited a file", Grep: "Searched the code", Glob: "Looked for files", WebSearch: "Searched the web", WebFetch: "Read a web page", ToolSearch: "Looked up its tools", Agent: "Handed work to another agent", Task: "Handed work to another agent" };

// What a step did, in the agent's own words where it gave some, else the
// first line of the command it ran.
export function stepName(e: Entry): string {
  const tool = e.tool ?? "";
  const given = (k: string) => {
    const v = e.input?.[k];
    return typeof v === "string" && v.trim() ? v.trim().split("\n")[0].slice(0, 160) : null;
  };
  if (e.refused) return `Not run: ${given("description") ?? tool}`;
  const skill = given("skill");
  const file = given("file_path") ?? given("notebook_path");
  if (file && DID[tool]) return `${DID[tool]} ${file}`;
  if (tool === "Skill" && skill) return `Used the ${skill.split(":").pop()} skill`;
  const command = given("command");
  return given("description") ?? (command && `Ran ${command}`) ?? PLAIN[tool] ?? `Used ${tool.startsWith("mcp__") ? tool.split("__").pop()!.replace(/_/g, " ") : tool}`;
}

// The asks to jump to: not one-word answers ("2", "yes"), which say nothing
// in a list.
export function asksWorthListing(turns: Turn[]): { turn: number; label: string }[] {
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
const isTable = (lines: string[], i: number) => /^\s*\|/.test(lines[i]) && /^\s*\|[\s:|-]*-[\s:|-]*$/.test(lines[i + 1] ?? "");
const cells = (row: string) =>
  row
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((c) => inline(c.trim()));

// The markdown agents write, as blocks: p, h, quote ({ in }), code ({ text }),
// table ({ head, rows }) and list ({ start: null | number, items: [{ in, sub }] }).
export function markdown(src: string): Block[] {
  const lines = String(src).split("\n");
  const blocks: Block[] = [];
  let i = 0;
  const list = (): List => {
    const [, lead, mark] = lines[i].match(ITEM)!;
    const ordered = /\d/.test(mark);
    const items: { text: string; sub: List[] }[] = [];
    while (i < lines.length) {
      if (!lines[i].trim()) {
        // A gap between items doesn't end the list; one before anything else does.
        const next = lines.slice(i, i + 3).find((l) => l.trim())?.match(ITEM);
        if (!next || next[1].length < lead.length) break;
        i++;
        continue;
      }
      const m = lines[i].match(ITEM);
      const item = items.at(-1);
      if (!m) {
        // More of the item above, when it is indented under it.
        if (!item || !/^\s/.test(lines[i]) || FENCE.test(lines[i])) break;
        item.text += `\n${lines[i++].trim()}`;
      } else if (m[1].length > lead.length + 1 && item) item.sub.push(list());
      else if (m[1].length < lead.length || /\d/.test(m[2]) !== ordered) break;
      else {
        items.push({ text: m[3], sub: [] });
        i++;
      }
    }
    return { b: "list", start: ordered ? parseInt(mark, 10) : null, items: items.map(({ text, sub }) => ({ in: inline(text), sub })) };
  };
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim() || RULE.test(line)) i++;
    else if (FENCE.test(line)) {
      const text: string[] = [];
      for (i++; i < lines.length && !FENCE.test(lines[i]); i++) text.push(lines[i]);
      i++;
      blocks.push({ b: "code", text: text.join("\n") });
    } else if (HEAD.test(line)) {
      blocks.push({ b: "h", in: inline(line.match(HEAD)![1]) });
      i++;
    } else if (isTable(lines, i)) {
      const head = cells(line);
      const rows: Inline[][][] = [];
      for (i += 2; i < lines.length && /^\s*\|/.test(lines[i]); i++) rows.push(cells(lines[i]));
      blocks.push({ b: "table", head, rows });
    } else if (QUOTE.test(line)) {
      const text: string[] = [];
      for (; i < lines.length && QUOTE.test(lines[i]); i++) text.push(lines[i].match(QUOTE)![1]);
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
export function inline(src: string): Inline[] {
  const out: Inline[] = [];
  const text = (t: string) => {
    if (!t) return;
    const last = out.at(-1);
    if (last?.t === "text") last.text += t;
    else out.push({ t: "text", text: t });
  };
  let rest = src;
  for (let m: RegExpMatchArray | null; (m = rest.match(INLINE)); ) {
    text(rest.slice(0, m.index!));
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
    rest = rest.slice(m.index! + used);
  }
  text(rest);
  return out;
}
