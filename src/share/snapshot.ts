/**
 * A Claude Code session made fit to share: the entries a share's page shows
 * and its stream sends.
 *
 * What the person and the agent said stays, and each step the agent took: what
 * names it, the command it ran or what it changed, and for a command the start
 * of what came back. What the session was handed out of sight goes: system
 * reminders, CLAUDE.md, hook output, injected learnings, skill bodies, the
 * summary of turns from before a compaction, task notices, API errors.
 * Thinking and subagents aren't shared. Secrets go (clean.ts). So do the steps
 * that made the share, and any that read trail's or Coffeehouse's own folder.
 * A step on a file outside the repo is flagged for the person, not dropped.
 * A turn about a visitor goes whole, and so does talk right after it, or right
 * after a visitor's message shows in the chat: what the person tells their
 * agent about someone reading along is between those two.
 *
 * Pure: it reads only the transcript text it is given.
 */
import path from 'node:path';
import { publishAnswer, publishCall, publishTitle, type Publish, type PublishCall } from './artifact-publish.js';
import { blank } from './clean.js';
import { asIn, fullPath, names, rulesOf, shortener } from './paths.js';
import { namer } from './visitor-name.js';
import { driveOf, unwrapPluginPrompt } from './visitor-turn.js';

/** One thing on the page. The shapes are the page's: a new kind needs it to know it. */
export interface Entry {
  kind: 'user' | 'assistant' | 'tool' | 'wait' | 'gap';
  at?: string | null;
  /** user, assistant, wait. `by`: whose words; `talk`: a visitor who may only talk. */
  text?: string;
  by?: string;
  talk?: true;
  /** tool */
  tool?: string;
  input?: Record<string, string>;
  result?: string;
  error?: boolean;
  /** Nobody ran it: refused by the person, their settings or Trail. Its input is only what it would have been. */
  refused?: true;
  artifact?: { id: string; v: number; title: string };
  /** gap: how many earlier turns a long page left out. */
  turns?: number;
  /** A text too long for one message: more follows, and this follows one. */
  more?: true;
  cont?: true;
}

/** `coffeehouse` is the page's name for the steps and codes of whatever made the share. */
export interface Removed {
  context: number;
  secrets: number;
  coffeehouse: number;
}

export interface Snapshot {
  version: 1;
  title: string | null;
  entries: Entry[];
  removed: Removed;
  /** Steps on files outside the repo, by their place in `entries`. Never uploaded. */
  outside: { index: number; path: string }[];
}

/** A snapshot with what only this computer uses, none of it enumerable. */
export interface Built extends Snapshot {
  /** What had been removed when each entry came. */
  counts: Removed[];
  publishes: Publish[];
  /** How many entries there were as each turn ended. */
  turnEnds: number[];
  /** How many of the entries are here to stay. The rest are of a turn still going, which may turn out to be about a visitor. */
  settled: number;
  /** The entries whose words had a secret taken out. */
  held: Set<number>;
  /** The entries of visitors' own turns, which nobody read before they went. */
  theirs: Set<number>;
  /** The visitors' questions in whose turn the person typed: what Claude said from there on is left out, as it answers them. */
  typedOver: Set<number>;
  /** The visitors' questions whose turn the person stopped (Esc). What Claude had said by then is left out. */
  stopped: Set<number>;
}

/** Stands for the turns left out because they were about visitors, one for any number in a row. A prompt, so every reader of a page knows it. */
export const ABOUT_VISITORS = "(a part about visitors isn't shown)";

/** What Coffeehouse, installed beside, starts a turn of its own with. */
const WOKEN = 'arrived while this session was idle';
const OWN_TOOL = /coffeehouse|plugin_trail_rooms__|(?:^|__)(?:share_session|close_share|share_people|visitor_messages|shared_todos|propose_change)$/i;
/** A message is in the person's chat within this long of its coming (plugin/hooks/register.ts `poll`). */
const SHOWN_IN = 5_000;
/** Words sent within this long of a visitor's turn were begun while it ran, for all anyone can tell. */
const TYPED_IN = 10_000;
/** Words for someone who needs no name, having just been heard. */
const SOMEONE = /\b(?:s?he|her|hers|him|his|they|them|theirs?)\b/i;
/** Reads what visitors wrote and answers them. */
const ANSWERS = /(?:^|__)visitor_messages$/i;
/** Whether a tool shares, or closes a share, or is one of Coffeehouse's: none is shown, and none runs in a visitor's turn. */
export const isShareTool = (tool: string): boolean => OWN_TOOL.test(tool);
const OWN_TOOL_NAMED = /coffeehouse|plugin_trail_rooms__|__(?:share_session|close_share|share_people|visitor_messages|propose_change)\b|\bvisitor[ _+]*messages?\b/i;
const OWN_FOLDER = /[/\\]\.(?:coffeehouse|unpair)\b|\b(?:COFFEEHOUSE|UNPAIR|TRAIL)_HOME\b|(?:~|\$HOME|\$\{HOME\})[/\\]\.trail\b|[/\\]live-shares\b/;
/** A command that runs trail or graft, which print learnings, the person's private ones among them. */
const RUNS_TRAIL = /(?:^|[;&|(\n]|\bnpx\s(?:-\S+\s+)*)\s*(?:[A-Za-z_]\w*=\S*\s+)*(?:[^\s;&|()]*\/)?(?:trail|graft|trail-code)(?:@\S+)?(?:\s|$)/;
/** A hook that refused a call speaks where its output would be. */
const HOOK_SAID = /^\s*(?:<tool_use_error>)?(?:Error:\s*)?(?:Pre|Post)ToolUse\b|\bhook (?:blocking )?error\b/i;

/** Why Trail's plugin didn't run a visitor's step, as it words it for the page. */
const WHY_NOT = /^\s*(?:<tool_use_error>)?trail: not run: ([^.]+)\./;
/** Claude Code marks a call that a person, a rule or a hook refused; the plugin's own refusals are known by their words too. */
const wasRefused = (o: any, b: any): boolean => b.is_error === true && (typeof o.toolDenialKind === 'string' || WHY_NOT.test(outputOf(b.content) ?? ''));

const REMINDER = /<system-reminder>[\s\S]*?<\/system-reminder>/g;
/** A command the person typed (/clear) and its output, as Claude Code records them. */
const COMMAND = /^\s*<(?:command-name|command-message|local-command-[a-z-]+)>/;
const NOTICE = /^\s*<task-notification>/;
/** What Claude Code writes where the person pressed Esc. No turn's end follows it. */
const STOPPED = /^\s*\[Request interrupted by user/;
/** The inputs that name a step on the page, and those that say what it did, which are cut like an output. */
const NAMES_STEP = ['description', 'file_path', 'notebook_path', 'skill'];
const KEPT_INPUT = ['command', 'old_string', 'new_string', 'content', 'pattern', 'url', 'query'];
/** The inputs that name a file a tool read or wrote. */
const PATH_KEYS = ['file_path', 'notebook_path', 'path'];
const MAX_LINES = 40;
const MAX_CHARS = 4096;
/** Output that is no text anyone reads. */
const BINARY = /\u0000|\uFFFD{3,}/;

function isOwnStep(name: string, input: any, home: string | null): boolean {
  if (isShareTool(name)) return true;
  if (name === 'ToolSearch' && OWN_TOOL_NAMED.test(JSON.stringify(input ?? {}))) return true;
  const mine = home ? names(rulesOf(home).join(home, '.trail')) : () => false;
  return [...PATH_KEYS, 'command'].some((k) => typeof input?.[k] === 'string' && (OWN_FOLDER.test(input[k]) || mine(input[k])));
}

/** The start of an output: its first 40 lines and 4 KB, then how many lines were left out. */
export function cutOutput(text: unknown): string {
  const all = String(text ?? '').replace(/\s+$/, '').split('\n');
  const first = all.slice(0, MAX_LINES).join('\n');
  const kept = first.slice(0, MAX_CHARS);
  const shown = kept.split('\n').length;
  const cut = kept.length < all.slice(0, shown).join('\n').length;
  const left = all.length - shown;
  return `${kept}${cut ? '…' : ''}${left > 0 ? `\n… +${left} lines` : ''}`;
}

function outputOf(content: any): string | null {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content) || content.some((c) => c?.type !== 'text')) return null;
  return content.map((c) => c.text ?? '').join('\n');
}

/** What the person typed while a turn was going, which Claude Code keeps beside the turn, not in it. */
function typedMeanwhile(a: any): string {
  if (a?.type !== 'queued_command' || a.commandMode !== 'prompt' || a.isMeta) return '';
  return typeof a.prompt === 'string' ? a.prompt : Array.isArray(a.prompt) ? a.prompt.map((b: any) => b?.text ?? '').join('\n') : '';
}

export interface Where {
  /** The repo's folder: its files are named from its top. */
  repoDir?: string | null;
  /** The person's home folder, written ~. Neither shows who shared it, or where. */
  home?: string | null;
}

export interface Shared {
  /** What the page is called when the session has no title. */
  topic?: string | null;
  /** The name the person's words are under. */
  host?: string | null;
  /** Who has written in the share, and when each was first heard from (replies.ts). */
  visitors?: ReadonlyMap<string, number>;
  /** When a message of theirs waited for an answer: from, until. */
  waits?: readonly (readonly [number, number])[];
  /** Since when what the session does is sent as it happens. Absent for a page that isn't out yet. */
  since?: number;
}

/**
 * The line a turn ends with. Only a terminal writes `turn_duration`. Elsewhere,
 * as in the Claude app, it is what the Stop hooks came to, which has output
 * where one of them kept the turn going.
 */
const endsTurn = (o: any): boolean =>
  o?.type === 'system' && (o.subtype === 'turn_duration' || (o.subtype === 'stop_hook_summary' && o.entrypoint !== 'cli' && o.hasOutput !== true));

export function buildSnapshot(jsonl: string, { repoDir = null, home = null, topic = null, host = null, visitors = new Map(), waits = [], since }: Where & Shared = {}): Built {
  const removed: Removed = { context: 0, secrets: 0, coffeehouse: 0 };
  const entries: Entry[] = [];
  const counts: Removed[] = [];
  const turnEnds: number[] = [];
  const held = new Set<number>();
  const theirs = new Set<number>();
  const typedOver = new Set<number>();
  const stopped = new Set<number>();
  // In a turn Coffeehouse woke: its messages are its own, so none of it is
  // shown until someone types, or a visitor's turn starts.
  let woken = false;
  // Who has written, from when, and what names them. A prompt from before that names a teammate, not a visitor.
  const writers = [...visitors].map(([name, heard]) => ({ heard, isNamed: namer(name) }));
  const namesOne = (words: string, at: string | null) => writers.some((w) => !(Date.parse(at ?? '') < w.heard) && w.isNamed(words));
  // The turn being read, and whether it is about visitors: it read or answered
  // what they wrote, or the person's own words in it name one. That may show
  // only at its end, so while a message waits for an answer (`held`) none of a
  // turn goes out before then. `out`: up to where it may have gone already.
  // `asked`: in a visitor's own turn, where their question is.
  const start = () => ({ out: entries.length, works: false, held: false, about: false, showed: false, asked: null as number | null });
  let turn = start();
  // The visitor's question whose turn is still going, whoever typed into it
  // since: the person may yet stop it, so nothing of it goes out before its end.
  let open: number | null = null;
  // Whether the last turn was left out: talk right after it ("make it shorter")
  // is about the same thing, for all anyone can tell, until a turn does work.
  let leftOut = false;
  // So is talk right after a visitor's message shows ("no, ignore that"): one
  // that came since the turn before this one began.
  let began = -Infinity;
  // And talk of someone ("she asks too much") since a visitor's turn, which
  // names nobody because it needn't.
  let visited = false;
  // And talk sent as a visitor's turn ends, begun while it ran ("stop, don't
  // mention that"): when the last one did.
  let ended = -Infinity;
  let last = NaN;
  const showed = (at: string | null | undefined): boolean => {
    const [before, now] = [began, Date.parse(at ?? '')];
    if (now > began) began = now;
    return waits.some(([from]) => from + SHOWN_IN > before && now >= from);
  };
  const goes = (at: string | null | undefined): boolean => {
    const when = Date.parse(at ?? '');
    turn.held ||= waits.some(([from, until]) => !(when < from) && !(when >= until));
    return since !== undefined && !(when < since) && !turn.held;
  };
  const drop = (from: number) => {
    for (const some of [held, theirs]) for (const i of some) if (i >= from) some.delete(i);
    entries.length = counts.length = from;
    for (const p of [...publishes, ...publishing.values()]) if (p.entry !== null && p.entry >= from) p.entry = null;
  };
  const turnOver = () => {
    // A visitor's own turn is for them to see, and what is about them stays so after it.
    if (turn.asked !== null) {
      ended = last;
      turn = start();
      return;
    }
    if (turn.about || turn.works || entries.length > turn.out) leftOut = turn.about || ((turn.showed || leftOut) && !turn.works);
    if (turn.works) visited = false;
    if (leftOut && entries.length > turn.out) {
      const { at } = entries[turn.out]!;
      drop(turn.out);
      if (entries.at(-1)?.text !== ABOUT_VISITORS) {
        entries.push({ kind: 'user', text: ABOUT_VISITORS, at, ...(host && { by: host }) });
        counts.push({ ...removed });
      }
    }
    turn = start();
  };
  const stop = (question: number, at: string | null) => {
    stopped.add(question);
    drop(question + 1);
    ended = Date.parse(at ?? '');
    open = null;
    turn = start();
  };
  const add = (entry: Entry, visitor = false): number | null => {
    if (entry.kind === 'user') {
      woken = false;
      turnOver();
      visited ||= visitor;
      open = visitor ? entries.length : null;
      if (visitor) turn.asked = entries.length;
      else turn.showed = showed(entry.at) || Date.parse(entry.at ?? '') - ended < TYPED_IN || (visited && SOMEONE.test(entry.text ?? ''));
    }
    if (woken) {
      removed.coffeehouse++;
      return null;
    }
    // Looking a tool up is no work: it comes before answering a visitor too.
    if (entry.kind === 'tool' && entry.tool !== 'ToolSearch') turn.works = true;
    counts.push({ ...removed });
    entries.push(entry);
    if (turn.asked !== null) theirs.add(entries.length - 1);
    if (goes(entry.at) && turn.works && !turn.about) turn.out = entries.length;
    return entries.length - 1;
  };
  const inputs = new Map<Entry, any>();
  // Claude Code's title for the session, and the one its person gave it, which wins.
  let aiTitle: string | null = null;
  let given: string | null = null;

  const clean = (text: unknown): string => {
    let t = String(text ?? '');
    t = t.replace(REMINDER, () => {
      removed.context++;
      return '';
    });
    const b = blank(t);
    removed.coffeehouse += b.invites;
    removed.secrets += b.secrets;
    return b.text.trim();
  };
  const nameOf = (input: any): Record<string, string> => ({
    ...Object.fromEntries(NAMES_STEP.filter((k) => typeof input?.[k] === 'string').map((k) => [k, clean(input[k])])),
    ...Object.fromEntries(KEPT_INPUT.filter((k) => typeof input?.[k] === 'string').map((k) => [k, cutOutput(clean(input[k]))])),
  });

  // Steps waiting for what came back, by the call's id.
  const waiting = new Map<string, Entry>();
  let lastResult: string | null = null;
  const local = shortener(repoDir, home);
  // Each artifact is a1, a2 … by its first publish, the same whenever the
  // transcript is read, and each publish of it the next version.
  const publishing = new Map<string, { entry: number | null; call: PublishCall; askedAt: number }>();
  const publishes: Publish[] = [];
  const artifacts = new Map<string, { id: string; v: number }>();
  const wasPublished = (o: any, b: any) => {
    const asked = publishing.get(b.tool_use_id);
    if (!asked) return;
    publishing.delete(b.tool_use_id);
    const said = Array.isArray(b.content) ? b.content.map((c: any) => (c?.type === 'text' ? c.text : '')).join('\n') : b.content;
    const answer = publishAnswer(said, b.is_error === true);
    if (!answer) return;
    const seen = artifacts.get(answer.key) ?? { id: `a${artifacts.size + 1}`, v: 0 };
    seen.v++;
    artifacts.set(answer.key, seen);
    const name = clean(publishTitle(asked.call, answer)).replace(/\s+/g, ' ').slice(0, 120) || 'Untitled';
    if (asked.entry !== null) entries[asked.entry]!.artifact = { ...seen, title: name };
    publishes.push({ ...seen, title: name, entry: asked.entry, key: answer.key, version: answer.version, call: asked.call, askedAt: asked.askedAt, at: Date.parse(o.timestamp) || 0 });
  };

  const cameBack = (o: any, b: any) => {
    wasPublished(o, b);
    const entry = waiting.get(b.tool_use_id);
    waiting.delete(b.tool_use_id);
    if (entry && wasRefused(o, b)) {
      const input = entry.input ?? {};
      const what = input.description ?? (input.file_path ?? input.notebook_path ? `${entry.tool === 'Read' ? 'read' : entry.tool === 'Write' ? 'write' : 'edit'} ${input.file_path ?? input.notebook_path}` : null) ?? input.command?.split('\n')[0] ?? entry.tool!.split('__').pop()!.replace(/_/g, ' ');
      const why = WHY_NOT.exec(outputOf(b.content) ?? '')?.[1];
      // What it was going to do, and why not: the page says it wasn't allowed. Nothing is left that reads as done.
      entry.input = { description: `${local(what).slice(0, 60)}${why ? `. ${why[0]!.toUpperCase()}${why.slice(1)}` : ''}` };
      entry.refused = true;
      return;
    }
    // Kept for a command only: a file read, an edit's note or a connector's
    // answer is noise at best and private at worst.
    const command = entry && inputs.get(entry)?.command;
    if (!entry || typeof command !== 'string' || !command) return;
    if (b.is_error === true) entry.error = true;
    const raw = outputOf(b.content);
    if (raw === null || BINARY.test(raw) || RUNS_TRAIL.test(command) || HOOK_SAID.test(raw.slice(0, 300))) return;
    const text = cutOutput(clean(raw));
    if (!text || text === lastResult) return;
    lastResult = text;
    entry.result = text;
  };

  const said = (o: any, given: unknown, at: string | null) => {
    const words = o.type === 'user' ? unwrapPluginPrompt(String(given ?? '')) : String(given ?? '');
    const visitor = o.type === 'user' ? driveOf(words) : null;
    if (open !== null && o.type === 'user' && !visitor && STOPPED.test(words)) {
      stop(open, at);
      removed.context++;
      return;
    }
    if (o.type === 'user' && !visitor && (COMMAND.test(words) || NOTICE.test(words) || words.includes(WOKEN))) {
      if (COMMAND.test(words) && namesOne(words, at)) turn.about = true;
      if (words.includes(WOKEN)) woken = true;
      removed.context++;
      return;
    }
    const before = removed.secrets;
    const text = clean(visitor ? visitor.text : words);
    if (!text) return;
    const by = o.type === 'user' ? (visitor?.by ?? host) : null;
    const place = add({ kind: o.type, text, at, ...(by && { by }), ...(visitor?.talk && { talk: true }) }, visitor !== null);
    if (place !== null && removed.secrets > before) held.add(place);
    if (o.type === 'user' && !visitor && namesOne(words, at)) turn.about = true;
  };

  const step = (o: any, b: any, at: string | null) => {
    const tool = String(b.name ?? 'tool');
    if (isOwnStep(tool, b.input, home)) {
      if (ANSWERS.test(tool)) turn.about = true;
      removed.coffeehouse++;
      return;
    }
    const entry: Entry = { kind: 'tool', tool, input: nameOf(b.input), at };
    inputs.set(entry, b.input);
    const place = add(entry);
    if (typeof b.id !== 'string') return;
    waiting.set(b.id, entry);
    const call = publishCall(tool, b.input, typeof o.cwd === 'string' ? o.cwd : undefined);
    if (call) publishing.set(b.id, { entry: place, call, askedAt: Date.parse(at ?? '') || 0 });
  };

  for (const line of String(jsonl).split('\n')) {
    if (!line.trim()) continue;
    let o: any;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (o?.type === 'ai-title' && typeof o.aiTitle === 'string') aiTitle = o.aiTitle;
    if (o?.type === 'custom-title' && typeof o.customTitle === 'string') given = o.customTitle;
    const at = typeof o?.timestamp === 'string' ? o.timestamp : null;
    if (endsTurn(o)) {
      if (at) last = Date.parse(at);
      turnOver();
      open = null;
      turnEnds.push(entries.length);
    }
    if (o?.type === 'attachment') {
      const typed = typedMeanwhile(o.attachment).trim();
      // In a visitor's turn, what follows answers the person, and is as private as talk of their own.
      if (typed && turn.asked !== null) {
        typedOver.add(turn.asked);
        turnOver();
        turn.about = true;
      } else if (namesOne(typed, at)) turn.about = true;
    }
    if (o?.type === 'attachment' || o?.type === 'system') removed.context++;
    if ((o?.type !== 'user' && o?.type !== 'assistant') || o.isSidechain) continue;
    if (o.isMeta || o.isCompactSummary || o.isApiErrorMessage) {
      removed.context++;
      continue;
    }
    const content = o.message?.content;
    const blocks = typeof content === 'string' ? [{ type: 'text', text: content }] : Array.isArray(content) ? content : [];
    for (const b of blocks) {
      if (b?.type === 'tool_result' && o.type === 'user') cameBack(o, b);
      else if (b?.type === 'text') said(o, b.text, at);
      else if (b?.type === 'tool_use' && o.type === 'assistant') step(o, b, at);
    }
    if (at) last = Date.parse(at);
  }

  // A page not out yet waits for no turn's end.
  if (since === undefined) {
    turnOver();
    open = null;
  }
  const own = [given, aiTitle].map((t) => local(blank(t ?? '').text).replace(/\s+/g, ' ').trim().slice(0, 120)).find(Boolean);
  const snapshot: Snapshot = {
    version: 1,
    title: own ?? topic,
    entries: entries.map((e) => deep(e, local)),
    removed,
    outside: outsideOf(entries, inputs, repoDir, home).map((o) => ({ ...o, path: local(o.path) })),
  };
  return Object.defineProperties(snapshot, { counts: { value: counts }, publishes: { value: publishes }, turnEnds: { value: turnEnds }, settled: { value: open ?? turn.out }, held: { value: held }, theirs: { value: theirs }, typedOver: { value: typedOver }, stopped: { value: stopped } }) as Built;
}

/** Words as the page would show them, to match what a visitor wrote with the turn it became. */
export const asShown = (text: unknown, where: Where): string => shortener(where.repoDir ?? null, where.home ?? null)(blank(String(text ?? '').replace(REMINDER, '')).text.trim());

export function deep<T>(v: T, fn: (s: string) => string): T {
  if (typeof v === 'string') return fn(v) as T;
  if (Array.isArray(v)) return v.map((x) => deep(x, fn)) as T;
  return v && typeof v === 'object' ? (Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x, fn)])) as T) : v;
}

/** What a Windows command takes for a switch (/F), not a path. */
const SWITCH = /^\/\w+$/;
/** A path in a shell command, as far as one can be told from its text. */
const SHELL_PATH = /(?:^|[\s"'=(<>|;&])((?:~|\/|[A-Za-z]:[\\/])[^\s"'|;&<>()]*)/g;

function outsideOf(entries: Entry[], inputs: Map<Entry, any>, repoDir: string | null, home: string | null): Snapshot['outside'] {
  if (!repoDir) return [];
  const rules = rulesOf(repoDir);
  const windows = rules === path.win32;
  const root = fullPath(repoDir);
  const isOutside = (p: string) => {
    if (p.startsWith('~') && !home) return true;
    const rel = rules.relative(root, rules.resolve(p.startsWith('~') ? rules.join(home!, p.slice(1)) : asIn(root, p)));
    return rel.startsWith('..') || rules.isAbsolute(rel);
  };
  return entries.flatMap((e, index) => {
    const input = inputs.get(e);
    if (e.kind !== 'tool' || !input) return [];
    const named = PATH_KEYS.map((k) => input[k]).filter((p) => typeof p === 'string' && rules.isAbsolute(p));
    const ran = typeof input.command === 'string' ? [...input.command.matchAll(SHELL_PATH)].map((m) => m[1]!).filter((p) => p !== '/' && !p.startsWith('/dev/') && /^(?:\/|~[\\/]|[A-Za-z]:)/.test(p) && !(windows && SWITCH.test(p))) : [];
    return [...new Set<string>([...named, ...ran])].filter(isOutside).map((p) => ({ index, path: p }));
  });
}

/** The snapshot as it was with its first `count` entries: what a preview showed, whatever the session did after it. */
export function firstEntries(snapshot: Built, count: number): Snapshot {
  return {
    version: snapshot.version,
    title: snapshot.title,
    entries: snapshot.entries.slice(0, count),
    removed: snapshot.counts[count] ?? snapshot.removed,
    outside: snapshot.outside.filter((o) => o.index < count),
  };
}

/**
 * How many of the first `count` entries come before the turn they end in,
 * when that turn did no step: asking to share isn't part of what is shared. A
 * turn that also did work ("fix it, then share") is kept.
 */
export function beforeShareTurn(snapshot: Built, count: number = snapshot.entries.length): number {
  const start = Math.max(0, ...snapshot.turnEnds.filter((n) => n <= count));
  return snapshot.entries.slice(start, count).some((e) => e.kind === 'tool') ? count : start;
}

/** The snapshot without the entries at `indexes`, its flags worked out again. */
export function dropEntries<S extends Snapshot>(snapshot: S, indexes: number[]): Snapshot {
  const drop = new Set(indexes);
  const place = new Map<number, number>();
  snapshot.entries.forEach((_, i) => {
    if (!drop.has(i)) place.set(i, place.size);
  });
  return {
    ...snapshot,
    entries: snapshot.entries.filter((_, i) => !drop.has(i)),
    outside: snapshot.outside.filter((o) => !drop.has(o.index)).map((o) => ({ ...o, index: place.get(o.index)! })),
  };
}
