/**
 * Trail's Claude Code plugin with a stand-in for Claude Code around it, so its
 * rules are tested where there is no `claude`: the hooks module as it ships,
 * its calls answered by the real share engine on a folder of its own.
 */
import { bodyOf } from "../plugin/rooms/server/src/shared-todos.mjs";
import { buildSync } from "esbuild";
import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runHook } from "../src/share/hook.js";
import { noteAccess } from "../src/share/access.js";
import { saveShare, shareOf } from "../src/share/records.js";
import { openRoom, type Message } from "../src/share/room.js";
import { linkSession } from "../src/share/turns.js";
import { talkLine } from "../src/share/visitor-turn.js";
import type { Item } from "../plugin/hooks/asks.js";

export const pluginDir = fileURLToPath(new URL("../plugin", import.meta.url));
export const ROOM = "abc123".padEnd(24, "0");
export const SESSION = "s-anay";
const PID = 4242;

const built = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "trail-plugin-")), "register.mjs");
// What the rooms take from Claude Code's own module. They stand aside here
// (`beside` below), and have their tests in plugin/rooms/tests.
const engine = path.join(path.dirname(built), "claude-code.mjs");
fs.writeFileSync(engine, "export const atom = (ref, initial) => ({ ref, initial });\nexport const read = async ($, a) => a.initial;\nexport const update = async () => undefined;\n");
buildSync({ stdin: { contents: "export { register } from './register'; export { answerCard, answerClosed, answerHere, answerThere, dismiss, lookAgain, runningNow, saysHere, showFound, waiting } from './inbox'; export { answerShare, askShare } from './asking'", resolveDir: path.join(pluginDir, "hooks"), loader: "ts" }, bundle: true, format: "esm", outfile: built, alias: { "claude-code": engine }, tsconfigRaw: "{}", jsxFactory: "h" });
(globalThis as any).h = () => null;
const { register, answerCard, answerClosed, answerHere, answerThere, dismiss, lookAgain, runningNow, saysHere, showFound, waiting, answerShare, askShare } = await import(pathToFileURL(built).href);

/** Who raised an event: Claude Code itself, or this plugin's own call. */
const CORE = { plugin: "engine", tier: "core" };
const OURS = { plugin: "trail", tier: "user" };
/** What the plugin keeps in Claude Code's store outlives a reload, by its folder here. */
const stores = new Map<string, Map<string, unknown>>();

type Hook = ($: any, e: any, next: any) => any;
type Entry = { event: string; match: Record<string, unknown>; hook: Hook; caught?: Hook };
/** The hook that runs now. What it raises through `$` skips it, and runs every other of the plugin's. */
const inHook = new AsyncLocalStorage<Entry>();

/** `rules`: what the session's own permission settings say of a tool. `rows`: its conversation, for one loaded again or resumed. */
export function claudeCode({ rules = {}, mode = "default", interactive = true, surfaces = ["terminal"], id = SESSION, root: shared, env = {}, rows = [] }: { rows?: any[]; root?: string; env?: Record<string, string>; rules?: Record<string, string>; mode?: string | undefined; interactive?: boolean; surfaces?: string[]; id?: string } = {}) {
  const root = shared ?? fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "trail-plugin-home-")));
  const home = path.join(root, "live-shares");
  const cc = {
    /** Where this session's conversation is, and which paths can't be read. */
    transcript: path.join(root, "s.jsonl"), unread: (_: string): boolean => false,
    root, home, mode: mode as string | undefined, id, box: "", rules, rows: [...rows],
    ran: [] as any[], toasts: [] as string[], submitted: [] as string[], scripts: [] as string[], sleep: async (_ms: number): Promise<void> => {}, logs: [] as string[],
    /** Script calls that fail, and what else fails. */
    broken: new Set<string>(), /** Script calls answered here instead. */ says: {} as Record<string, unknown>, checkFails: false, drop: null as string | null,
    /** What the person was asked, and what they answer: a label, or null to put the question away. */
    asked: [] as { question: string; options: string[] }[], state: { status: "idle" } as { status: string } | undefined, opened: [] as string[][], copied: [] as string[], panes: [] as string[], commands: [] as string[],
    /** The connectors' tools by full name, what a call to one answers, and the calls; what the pane's agents were asked; what it keeps. */
    mcpTools: [] as string[], mcp: (_tool: string, _args: any): string => "", called: [] as { tool: string; args: any }[], spawned: [] as string[], stored: stores.get(root) ?? stores.set(root, new Map()).get(root)!,
    /** How long a tool of a visitor's turn waits for them to come in again; the turns ended, and what Claude Code answers a tool with. */
    waitMs: 0, /** Prompts enter with no hook of the plugin's run. */ bare: false, aborted: [] as string[], result: (_: string): any => "ok", /** What a tool that reached Claude Code fails with. */ fails: (_: any): string | null => null,
    /** Claude Code's own permission prompt, before a tool runs, and what happens while it runs. */
    asks: async (_: any): Promise<void> => {}, /** Its verdict on a call, if not by `rules`; what each came to; and the person's answer where it asks. */ verdict: (_: any): any => null, verdicts: [] as string[], permits: async (_: any): Promise<boolean> => true, during: async (_: any): Promise<void> => {}, abortFails: false, /** Whether it says whose call one is. */ saysWhose: true,
    answer: (_: string): string | null | Promise<string | null> => null, tools: [] as any[], env: { ...env } as Record<string, string>, checked: [] as string[], onScript: (_: string) => {},
  };
  const entries: Entry[] = [];
  const timers: { ms: number; fn: () => any }[] = [];
  register((event: string, a: any, b?: any) => {
    const entry: Entry = b ? { event, match: a, hook: b } : { event, match: {}, hook: a };
    entries.push(entry);
    return { catch: (fn: Hook) => void (entry.caught = fn) };
  }, {});
  const $ = {
    plugin: { root: pluginDir },
    env: { get: async (n: string) => ({ TRAIL_HOME: root, HOME: root, ...cc.env } as Record<string, string>)[n] },
    fs: { exists: async (p: string) => { if (cc.unread(p)) throw new Error("EACCES"); return fs.existsSync(p); }, read: async (p: string) => fs.readFileSync(p, "utf8"),
      write: async (p: string, text: string) => (fs.mkdirSync(path.dirname(p), { recursive: true }), fs.writeFileSync(p, text)),
      remove: async (p: string) => fs.rmSync(p),
      // A link that leads nowhere is there, as Claude Code says it.
      stat: async (p: string) => (fs.lstatSync(p), fs.existsSync(p) ? { kind: fs.statSync(p).isFile() ? "file" : "dir", size: fs.statSync(p).size, mtimeMs: fs.statSync(p).mtimeMs, isLink: fs.lstatSync(p).isSymbolicLink(), realPath: fs.realpathSync(p) } : { kind: "other", size: 0, mtimeMs: 0, isLink: true }),
      list: async (p: string) => fs.readdirSync(p, { withFileTypes: true }).map((f) => ({ name: f.name, kind: f.isFile() ? "file" : f.isDirectory() ? "dir" : "other", isLink: f.isSymbolicLink() })) },
    store: { get: async (k: string) => structuredClone(cc.stored.get(k)), set: async (k: string, v: unknown) => void cc.stored.set(k, structuredClone(v)), delete: async (k: string) => void cc.stored.delete(k) },
    mcp: { call: async (server: string, tool: string, args: any) => (cc.called.push({ tool, args }), { content: [{ type: "text", text: cc.mcp(tool, args) }], server }) },
    agent: { spawn: async ({ prompt }: any) => ({ agentId: `a${cc.spawned.push(prompt)}` }) },
    session: { id: async () => cc.id, cwd: async () => root, info: async () => ({ transcriptPath: cc.transcript, platform: "macos", state: cc.state }), surfaces: async () => surfaces, messages: async ({ last = Infinity }: any = {}) => structuredClone(cc.rows.slice(-last)) },
    process: {
      hookEnv: async () => ({ CLAUDE_PID: String(PID) }),
      run: async (argv: string[], init: any) => {
        if (argv[0] === "open") return cc.opened.push(argv), { exitCode: 0, stdout: "", stderr: "" };
        const call = argv.at(-1)!;
        if (argv.some((a) => a.includes("/rooms/"))) return { exitCode: 0, stdout: call === "beside" ? '{"beside":true}' : "{}", stderr: "" };
        cc.scripts.push(call);
        cc.onScript(call);
        if (cc.broken.has(call) || cc.broken.has("*")) return { exitCode: 1, stdout: "", stderr: "broken" };
        if (call in cc.says) return { exitCode: 0, stdout: JSON.stringify(cc.says[call]), stderr: "" };
        return { exitCode: 0, stdout: await runHook(call, init.stdin, { TRAIL_HOME: root, ...cc.env }, { waitMs: cc.waitMs, startWait: () => void cc.scripts.push("waits for a sign-in") }), stderr: "" };
      },
    },
    state: { get: async () => ({ value: cc.mode, version: 1 }) },
    tool: {
      list: async () => cc.mcpTools.map((name) => ({ name })),
      call: async ({ tool, ...input }: any) => api.call(tool, input, undefined, OURS, inHook.getStore()),
      register: async (spec: any) => (cc.tools.push(spec), { tool: `mcp__trail__${spec.name}` }),
      check: async ({ tool }: any) => {
        cc.checked.push(tool);
        if (cc.checkFails) throw new Error("no answer");
        return { decision: cc.rules[tool] ?? "ask" };
      },
    },
    // A question put to the session in the background: `cc.fork`, where a test answers it.
    model: { fork: async ({ prompt }: any) => (cc.fork ? cc.fork(prompt) : { isAnswered: false }) },
    prompt: {
      read: async () => ({ text: cc.box, cursor: 0 }),
      fill: async ({ text }: any) => void (cc.box = text),
      // The plugin's own prompt: its turn starts when a test says so (`visitorTurn`).
      submit: async ({ text }: any) => {
        const got = cc.drop ? { drop: cc.drop } : await enters({ text, origin: { kind: "plugin", name: "trail" } });
        if (got.drop !== undefined) return { drop: got.drop };
        cc.submitted.push(text);
        told.set(text, got.context ?? []);
        return { text };
      },
    },
    turn: { abort: async ({ turnId }: any) => { if (cc.abortFails) throw new Error("not the running turn"); cc.aborted.push(turnId); } },
    command: { register: async ({ name }: any) => (cc.commands.push(name), { command: name }) },
    ui: {
      invalidate: () => {},
      open: async ({ id }: any) => (cc.panes.push(id), { isPlaced: true }),
      copy: async ({ text }: any) => (cc.copied.push(text), { isCopied: true }),
      focus: async () => ({}), scroll: async () => ({}), panes: async () => [],
      resolve: () => ({ Box: "Box", Text: "Text", Button: "Button", Input: "Input", ...(surfaces[0] === "desktop" && { Svg: "Svg" }) }),
      toast: (t: string) => cc.toasts.push(t), log: (t: string) => cc.logs.push(t), 
      ask: async (question: string, { options, header }: any) => {
        const got = await through({ tool: "AskUserQuestion", tool_use_id: `u${++calls}`, questions: [{ question, header, options }] }, OURS, async () => {
          cc.asked.push({ question, options });
          return { result: await cc.answer(question) };
        }, inHook.getStore());
        if (got.deny !== undefined) throw new Error(got.deny);
        if (got.result === null) throw new Error("dismissed");
        return got.result;
      },
    },
    // A sleep is over at once, but for one a test holds.
    clock: { every: (ms: number, fn: () => any) => timers.push({ ms, fn }), now: async () => Date.now(), sleep: (ms: number) => cc.sleep(ms) },
  };
  /** Raises an event; `beneath` is Claude Code's own answer. */
  async function raise(event: string, e: any, beneath: (e: any) => any = (x) => x, origin = CORE, skip?: Entry): Promise<any> {
    const list = entries.filter((x) => x !== skip && x.event === event && Object.entries(x.match).every(([k, v]) => (v instanceof RegExp ? v.test(e[k]) : Array.isArray(v) ? v.includes(e[k]) : e[k] === v)));
    const run = (i: number) => async (given: any): Promise<any> => {
      const entry = list[i];
      if (!entry) return beneath(given);
      const next: any = async (x: any) => ((next.called = true), run(i + 1)(x));
      if (cc.saysWhose) next.origin = origin;
      try {
        return await inHook.run(entry, () => entry.hook($, given, next));
      } catch (err) {
        if (!entry.caught) return next.called ? undefined : run(i + 1)(given);
        return inHook.run(entry, () => entry.caught!($, given, next));
      }
    };
    return run(0)(e);
  }
  /** What each of the plugin's own prompts entered with. */
  const told = new Map<string, readonly string[]>();
  /** A prompt enters: the hooks on it, but not this plugin's own for one it submitted itself, then those of UserPromptSubmit, which run for every prompt. */
  const enters = (e: any): Promise<any> => {
    const beneath = async (x: any) => {
      const said = cc.bare ? {} as any : await raise("classic.UserPromptSubmit", { hook_event_name: "UserPromptSubmit", prompt: x.text }, () => ({}));
      if (said?.block !== undefined) return { drop: `UserPromptSubmit operation blocked by hook:\n${said.block}\n\nOriginal prompt: ${x.text}` };
      return { ...x, context: [...(x.context ?? []), ...(said?.additionalContext ?? [])] };
    };
    return e.origin.kind === "plugin" && e.origin.name === "trail" ? beneath(e) : raise("prompt.submit", e, beneath);
  };
  let calls = 0;
  /** A call on its way: the hooks, Claude Code's own permission check, the hooks before it runs, the tool. */
  const through = (e: any, origin: any, run: (x: any) => any, raiser?: Entry): Promise<any> =>
    raise("tool.call", e, async (x) => {
      const { tool, tool_use_id, agentId, ...input } = x;
      // What the session's own rules and mode say, and the hooks above that.
      const says = await raise("tool.check", { tool, input, tool_use_id, ...(agentId && { agentId }) }, () => ({ ...(cc.verdict(x) ?? { decision: cc.rules[tool] ?? "allow" }) }));
      cc.verdicts.push(`${tool} ${says.decision}`);
      if (says.decision === "deny") return { deny: says.reason ?? "denied" };
      if (says.decision === "ask" && !(await cc.permits(x))) return { deny: "the user said no" };
      await cc.asks(x);
      return raise("tool.run", x, run, origin, raiser);
    }, origin, raiser);
  const wrap = (text: string, by: string) => `The ${by} plugin sent a message:\n${text}\n\nThis is how Claude Code surfaces a prompt a plugin submits between turns — it starts this turn in the user's place. Address the message above.`;
  const api = Object.assign(cc, {
    raise,
    start: () => raise("session.start", { cwd: root, surface: "terminal", isInteractive: interactive }),
    /** A prompt and the turn it starts. Returns the context added to it. */
    async prompt(text: string, origin: any = { kind: "composer" }, more: any = {}) {
      const got = await enters({ text, origin, wait: false, ...more });
      if (got.drop !== undefined) return "";
      if (more.turnId === undefined) await raise("turn.start", { text: origin.kind === "plugin" ? wrap(text, origin.name) : text, turnId: "t" });
      return (got.context ?? []).join("\n");
    },
    /** The turn of what was submitted last, or one with a visitor's line that nobody here submitted. */
    async visitorTurn(text = "which fix?", from = "Bea") {
      const own = cc.submitted.shift();
      if (own === undefined) return api.prompt(talkLine({ from, text, host: "Anay", topic: "the crash" }));
      await raise("turn.start", { text: wrap(own, "trail"), turnId: "t" });
      return (told.get(own) ?? []).join("\n");
    },
    end: (answer = "") => (cc.rows.push({ role: "assistant", text: answer, toolUses: [] }), raise("turn.complete", { reason: "answer", answer, isAborted: false, turnId: "t" })),
    /** What waits on the person, as the pane is given it (plugin/rooms/hooks/house.tsx draws it), read again now. */
    async inbox(): Promise<Item[]> {
      await lookAgain($);
      return waiting();
    },
    /** Gives the plugin the sessions that were open before Trail, as the pane's status has them. */
    found: (open: unknown): void => showFound($, open),
    /** The sessions at work, as the pane is given them. */
    working: () => runningNow(),
    /** Presses choice `n` of what a share asks. */
    answerShare: (i: Item, n: number): Promise<void> => answerShare($, i, n),
    /** Presses one in the pane's Minimal view, which asks it again here. */
    askShare: (i: Item): Promise<void> => askShare($, i),
    /** Puts a question away, as the pane's Hide does. */
    dismiss: (i: Item) => dismiss($, i.dismiss),
    /** Answers another session's question, as its pane does: a choice by its number, or words typed. */
    answerThere: (i: Item, answer: number | string): Promise<boolean> => answerThere($, i.dismiss, answer),
    answerClosed: (i: Item, answer: number | string, go: (to: { session: string; folder: string; words: string }) => Promise<boolean>): Promise<boolean> => answerClosed($, i.dismiss, answer, go),
    /** Answers Claude Code's own question in the pane of the chat that asks it. */
    answerCard: (i: Item, words: string): boolean => answerCard($, i.card, words),
    /** Answers this session's own question; `went`: whether the chat took it. */
    async answerHere(i: Item, answer: number | string, went = true): Promise<string | null> {
      const said = saysHere(i.dismiss!.id, answer);
      if (said) await answerHere($, i.dismiss!.id, async () => went);
      return said;
    },
    /** Calls a tool; `ran` when it reached Claude Code. */
    async call(tool: string, input: any = {}, agentId?: string, origin: any = CORE, raiser?: Entry) {
      const e = { ...input, tool, tool_use_id: `u${++calls}`, ...(agentId && { agentId }) };
      if (!agentId) cc.rows.push({ role: "assistant", text: "", toolUses: [{ tool_use_id: e.tool_use_id, tool, input }] });
      return through(e, origin, async (x) => (cc.ran.push(x), await cc.during(x), cc.fails(x) !== null ? { result: cc.fails(x), isError: true } : { result: cc.result(tool) }), raiser);
    },
    /** An agent starts, by the call that asked for it. */
    spawn: (id: string, more: any = {}) => raise("agent.spawn", { tool_use_id: "", prompt: "look", description: "look", subagentType: "general-purpose", background: false, fork: false, ...more }, () => ({ model: "m", agentId: id })),
    /** What the timers do, once each. */
    async tick() {
      for (const t of timers) await t.fn();
    },
    /** A share of this session, with a visitor who can write. */
    share({ session = SESSION, topic = "the crash", ...more }: any = {}) {
      if (more.access) more = { ownerKey: "k", ...more };
      const folder = path.join(home, "share-the-crash-abc123");
      const now = Date.now();
      saveShare(home, { room: ROOM, relayUrl: "https://relay.example", member: "m", folder, session, name: "Anay", topic, link: "https://team.trailhq.com/s#K7QM", createdAt: now, expiresAt: now + 3 * 3_600_000, pageKey: "k", stream: {} as any, ...more });
      linkSession(home, { session, room: ROOM, pid: PID });
      const room = openRoom(folder);
      if (more.access) room.listen(1, now, true);
      let seq = 0;
      const says = (body: string, from = "Bea", over: Partial<Message> = {}) => room.append({ seq: ++seq, from, ts: Date.now(), id: `m${seq}`, kind: "ask", body, replyTo: null, web: true, ...over } as Message);
      /** One whose turns all came to nothing, which is the person's to answer. */
      const leaves = (body: string, from?: string, over?: Partial<Message>) => {
        says(body, from, over);
        for (let i = 0; i < 3; i++) room.release(seq), room.claim(seq, now - 3_600_000);
      };
      /** The relay says who is let in, with what each may ask for. */
      let rev = 1;
      const lets = (people: Record<string, string | undefined>, up = 0) => noteAccess(folder, { rev: (rev += up), people: Object.entries(people).map(([name, can]) => ({ name, until: Date.now() + 600_000, ...(can && { can }) })) });
      return { folder, lets, says, leaves, todo: (change: any, from = "Bea") => room.appendTodo({ seq: ++seq, from, ts: Date.now(), body: bodyOf(change) }), record: () => shareOf(home, ROOM)! };
    },
  });
  return api;
}
