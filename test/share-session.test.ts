/**
 * Sharing a session from start to end: the MCP server as Claude Code runs it,
 * the plugin's side called as the plugin will call it, and a visitor with
 * the link, let in on the share's page. Trail and the relay are stand-ins: a
 * real relay lets nobody in without a pass Trail signed.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";
import { sharePlugin } from "../src/share/plugin.js";
import { shareHome, shares } from "../src/share/records.js";
import { shareAtOnce } from "../src/share/server.js";
import { codeLookup, openInvite, type Invite } from "../src/share/codes.js";
import { decrypt, encrypt, openList, openPiece, openSnapshot } from "../src/share/seal.js";
import { EXPIRED, OLD_RELAY, startRelay, startTrail } from "./share-stand-in.js";

const main = fileURLToPath(new URL("../src/share/main.ts", import.meta.url));
/** A file:// address, not a path: Node takes `C:\\…` after --import for an address with the scheme "c:". */
const loader = import.meta.resolve("tsx");
const fixture = fileURLToPath(new URL("./fixtures/share/transcript.jsonl", import.meta.url));
const TALK = { topic: "the parser crash on empty input", summary: "It indexes an empty string. Three ways to fix it.", name: "Anay" };

let relay: Awaited<ReturnType<typeof startRelay>>;
let trail: Awaited<ReturnType<typeof startTrail>>;
const relays: string[] = [];
const KEPT = { visibilities: ["public"], shareHours: 24, keepDays: 30, artifacts: { pieceBytes: 1 }, passes: { maxSeconds: 900, can: true } };
/** A relay Trail signs passes for. */
async function known(config: any = KEPT) {
  const one = await startRelay({ keys: ["k1"], config });
  relays.push(one.url);
  return one;
}
before(async () => {
  relay = await known();
  trail = await startTrail(() => relays);
});
after(() => Promise.all([relay.stop(), trail.stop()]));

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(what: string, ok: () => T | Promise<T>): Promise<NonNullable<T>> {
  for (const start = Date.now(); Date.now() - start < 20_000; await wait(50)) {
    const got = await ok();
    if (got) return got as NonNullable<T>;
  }
  assert.fail(`waited for ${what}`);
}

/** A person's computer: their session's transcript, and Claude Code with the share server. */
const TERMINAL = { type: "system", subtype: "turn_duration", durationMs: 1 };
/** The Claude app writes no turn_duration. */
const APP = { type: "system", subtype: "stop_hook_summary", hookCount: 1, hasOutput: false, entrypoint: "claude-desktop" };
function computer(url = relay.url, end: object = TERMINAL) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "trail-share-e2e-")));
  const config = path.join(root, "claude");
  const repo = path.join(root, "work");
  const transcript = path.join(config, "projects", "-work", "s1.jsonl");
  for (const d of [path.dirname(transcript), path.join(repo, ".git")]) fs.mkdirSync(d, { recursive: true });
  fs.copyFileSync(fixture, transcript);
  const env = { ...process.env, TRAIL_HOME: path.join(root, "trail"), CLAUDE_CONFIG_DIR: config, TRAIL_RELAY_URL: url, TRAIL_SITE_URL: "https://site.test" };
  const home = shareHome(env);
  trail.signIn(env.TRAIL_HOME, repo);
  const plugin = sharePlugin({ env });
  const add = (...rows: any[]) => fs.appendFileSync(transcript, rows.map((r) => JSON.stringify({ timestamp: new Date().toISOString(), cwd: repo, ...r })).join("\n") + "\n");
  const says = (type: string, text: string) => ({ type, message: { role: type, content: [{ type: "text", text }] } });
  let calls = 0;
  /** Publishes an artifact as Claude Code records it, with the plugin told as it succeeds. */
  function publish(key: string, version: number, title: string, files: Record<string, string | Buffer>) {
    const id = `t${++calls}`;
    const input = { title, files: Object.entries(files).map(([as, data]) => (fs.writeFileSync(path.join(root, `${id}-${path.basename(as)}`), data), { as, path: path.join(root, `${id}-${path.basename(as)}`) })) };
    const tool = "mcp__claude-artifacts__publish_files";
    add({ type: "assistant", message: { content: [{ type: "tool_use", id, name: tool, input }] } });
    plugin.notePublished({ session: "s1", tool, input, cwd: repo });
    for (const f of input.files) fs.rmSync(f.path);
    add({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: JSON.stringify({ url: `https://claude.ai/artifact/${key}`, version: `${version}`, title }) }] } });
  }
  return { root, home, env, repo, transcript, plugin, add, says, end, publish, serve: () => serve(env, repo), done: () => fs.rmSync(root, { recursive: true, force: true }) };
}

async function serve(env: NodeJS.ProcessEnv, cwd: string, load = loader) {
  const child: ChildProcess = spawn(process.execPath, ["--import", load, main], { cwd, env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  const answers = new Map<number, (m: any) => void>();
  let stderr = "";
  // A server that dies fails what waits for it, saying why, instead of leaving it to wait for good.
  const gone = new Promise<string>((done) => {
    child.once("error", (err) => done(`the server didn't start: ${err.message}`));
    child.once("close", (code, signal) => done(`the server ended (${code ?? signal}): ${stderr}`));
  });
  child.stdin!.on("error", () => {}); // it ended; `gone` says so
  child.stderr!.on("data", (d) => (stderr += d));
  createInterface({ input: child.stdout! }).on("line", (l) => {
    const m = JSON.parse(l);
    answers.get(m.id)?.(m);
  });
  let id = 0;
  const ask = (method: string, params: any = {}) =>
    new Promise<any>((done, fail) => {
      answers.set(++id, done);
      void gone.then((why) => fail(new Error(why)));
      child.stdin!.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  const hello = await ask("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "2" } });
  return {
    hello,
    ask,
    stderr: () => stderr,
    pid: child.pid!,
    async call(name: string, args: any = {}): Promise<{ text: string; isError: boolean }> {
      const { result, error } = await ask("tools/call", { name, arguments: args });
      assert.ok(result, JSON.stringify(error));
      return { text: result.content[0].text, isError: result.isError === true };
    },
    /** Ends its input, as Claude Code does. It has to end by itself. */
    async stop() {
      child.stdin!.end();
      const late = setTimeout(() => child.kill(), 15_000);
      await gone;
      clearTimeout(late);
      assert.equal(child.signalCode, null, "the server didn't end when its input did");
    },
  };
}

/** Someone with the link whom the person let in, as the page is: what it holds opens the page and the room. `can`: what they may ask for. */
async function visitor(link: string, name: string, can?: string) {
  const [where, code] = [link.split("#")[1]!.replace(/\/?[^/]+$/, ""), link.split("/").at(-1)!];
  const sealed = ((await (await fetch(new URL(`/codes/${await codeLookup(code)}`, where))).json()) as any).sealed;
  const seat: Invite = await openInvite(code, sealed);
  const at = (p: string) => fetch(new URL(`/rooms/${seat.room}${p}`, seat.relayUrl));
  const room = relay.rooms.get(seat.room)!;
  relay.access(room, { rev: 1, people: [...(room.access?.people ?? []), { name, until: Date.now() + 10 * 60_000, ...(can && { can }) }] });
  const url = new URL(`/rooms/${seat.room}/ws`, seat.relayUrl);
  url.protocol = "ws:";
  for (const [k, v] of [["token", seat.token], ["name", name], ["member", randomBytes(32).toString("base64url")]] as const) url.searchParams.set(k, v);
  const ws = new WebSocket(url);
  const got: any[] = [];
  let ended: string | null = null;
  ws.on("message", async (d) => {
    const f = String(d) === "pong" ? {} : JSON.parse(String(d));
    if (f.type === "msg") got.push({ seq: f.seq, ...(await decrypt(seat.key, f.payload, seat.room)) });
  });
  ws.on("close", (_c, why) => (ended = String(why)));
  await new Promise((ok, no) => (ws.once("open", ok), ws.once("error", no)));
  ws.send(JSON.stringify({ type: "sync", since: 0 }));
  return {
    seat,
    got,
    at,
    ended: () => ended,
    work: () => got.filter((m) => m.kind === "work").flatMap((m) => JSON.parse(m.body).entries),
    page: async () => openSnapshot(((await (await at("/snapshot")).json()) as any).data, seat.snapshotKey!),
    async artifacts() {
      const r = await at("/artifacts");
      return r.ok ? (await openList(((await r.json()) as any).data, seat.snapshotKey!, seat.room)).items : [];
    },
    async file(item: any, name: string) {
      const f = item.shown.files.find((x: any) => x.path === name);
      const parts = [];
      for (let n = 0; n < f.pieces; n++) parts.push(await openPiece(Buffer.from(await (await at(`/artifacts/pieces/${f.file}/${n}`)).arrayBuffer()), seat.snapshotKey!, { room: seat.room, file: f.file, n, of: f.pieces }));
      return Buffer.concat(parts);
    },
    async say(body: string) {
      const id = randomUUID();
      ws.send(JSON.stringify({ type: "send", id, payload: await encrypt(seat.key, { v: 1, from: name, id, kind: "ask", body, reply_to: null, client: { name: "coffeehouse-web", version: "1" } }, seat.room) }));
      return (await until("the relay to have it", () => got.find((m) => m.id === id))).seq as number;
    },
    leave: () => ws.close(),
  };
}

test("a server that can't start fails the test that waits for it", async () => {
  await assert.rejects(serve(process.env, os.tmpdir(), "c:\\no\\such\\loader.mjs"), /the server ended \(1\)[\s\S]*ERR_UNSUPPORTED_ESM_URL_SCHEME/);
});

const linkIn = (text: string) => /https:\/\/site\.test\/s#\S+/.exec(text)?.[0] ?? assert.fail(text);

for (const [where, end] of [["a terminal", TERMINAL], ["the Claude app", APP]] as const) test(`a session in ${where} is shared, watched, asked, answered by itself and by its person, and closed`, async () => {
  const c = computer(undefined, end);
  const server = await c.serve();
  try {
    assert.equal(server.hello.result.protocolVersion, "2025-06-18");
    const { result } = await server.ask("tools/list");
    assert.deepEqual(result.tools.map((t: any) => t.name), ["share_session", "close_share"]);

    // Which session it is comes from its own hook, never from the agent.
    const unnoted = await server.call("share_session", { ...TALK, transcript_path: c.transcript });
    assert.equal(unnoted.isError, true);
    c.publish("K1", 1, "The plan", { "index.html": "<h1>one</h1>" });
    c.add(c.end, c.says("user", "share this"));
    const note = () => c.plugin.noteShareCall({ ...TALK, session: "s1", transcript: c.transcript, cwd: c.repo, private: true as const });

    // A preview makes nothing, and its yes shares what it showed.
    note();
    const preview = await server.call("share_session", { ...TALK, preview: true });
    assert.match(preview.text, /^Nothing is shared yet\.[\s\S]*3 hours[\s\S]*file:\/\/\S+\.html/);
    assert.deepEqual(shares(c.home), []);
    c.add(c.says("assistant", "Here is the preview."), c.end, c.says("user", "yes, but the deploy phrase is swordfish"));
    c.publish("K2", 1, "Between the two", { "index.html": "not theirs to see" });
    for (const [other, why] of [[{ hours: 5 }, /3 hours/], [{ name: "Someone" }, /"Anay"/], [{ drop_outside: true }, /drop_outside/]] as const) {
      note();
      const r = await server.call("share_session", { ...TALK, confirm: true, ...other });
      assert.ok(r.isError);
      assert.match(r.text, why);
    }
    note();
    const shared = await server.call("share_session", { ...TALK, confirm: true });
    assert.equal(shared.isError, false, shared.text);
    const link = linkIn(shared.text);
    assert.match(link, /[0-9A-Z]{4}(-[0-9A-Z]{4}){3}$/);
    assert.doesNotMatch(shared.text, /coffeehouse|npx/i);
    c.add(c.says("assistant", `Shared: ${link}`), c.end);

    // Whoever is let in reads the session, and nothing said after the preview.
    const bea = await visitor(link, "Bea");
    assert.deepEqual([bea.seat.by, bea.seat.house], [undefined, undefined], "nothing anyone with the link can fetch says whose it is");
    const page = await bea.page();
    assert.deepEqual([page.title, page.by, page.summary, page.outside], ["Fix the parser crash", "Anay", undefined, undefined]);
    assert.match(JSON.stringify(page), /Why does the parser crash/);
    assert.doesNotMatch(JSON.stringify(page), /swordfish|share this|sk-ant|secret plans/);
    assert.equal((await until("the first message", () => bea.got[0])).body, "Anay invited you to collaborate on the parser crash on empty input.");

    // What they ask is for the session that shared it, and is answered in its words.
    const look = (session = "s1") => c.plugin.look({ session, pid: process.pid });
    assert.deepEqual(look("another").shares, []);
    const q = await bea.say("Which of the three would you pick?");
    await until("the question", () => look().shares[0]!.next);
    const { room } = look().shares[0]!;
    assert.equal(c.plugin.claimNext({ session: "another", room }), null, "only the session it was shared from answers");
    const claim = c.plugin.claimNext({ session: "s1", room })!;
    assert.deepEqual([claim.seq, claim.from, look().shares[0]!.next], [q, "Bea", false], "one turn a question");
    assert.equal(c.plugin.promptSubmitted({ session: "s1", prompt: claim.prompt })!.from, "Bea");
    assert.match((await server.call("close_share")).text, /visitor/, "no share tool runs in a visitor's turn");
    c.add(c.says("user", claim.prompt), c.says("assistant", "A guard clause. Mail me@private.example."), c.end);
    c.plugin.turnEnded("s1");
    const answer = await until("the answer", () => bea.got.find((m) => m.kind === "answer"));
    assert.deepEqual([answer.reply_to, answer.body, answer.from], [q, "A guard clause. Mail [removed].", "Anay"]);

    // Or by the person themself, in the words they gave.
    const q2 = await bea.say("And when?");
    await until("the second question", () => c.plugin.messages({ session: "s1" })[0]);
    assert.deepEqual(c.plugin.messages({ session: "s1" }).map((m) => [m.seq, m.from, m.text]), [[q2, "Bea", "And when?"]]);
    assert.deepEqual(c.plugin.messages({ session: "another" }), []);
    assert.match(c.plugin.reply({ session: "another", room, seq: q2, text: "x" })!, /over/);
    assert.equal(c.plugin.reply({ session: "s1", room, seq: q2, text: "On Friday." }), null);
    assert.equal((await until("the person's reply", () => bea.got.find((m) => m.reply_to === q2))).body, "On Friday.");
    assert.equal(look().shares[0]!.next, false, "which leaves nothing for a turn");

    // The person's own turns are watched as they happen.
    c.add(c.says("user", "Run the tests."), { type: "assistant", message: { content: [{ type: "tool_use", id: "run", name: "Bash", input: { command: "npm test" } }] } }, { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "run", content: "pass 12" }] } }, c.says("assistant", "All 12 pass."), c.end);
    await until("the work", () => bea.work().find((e: any) => e.tool === "Bash" && e.result === "pass 12"));
    const now = await until("the page with it", async () => { const p = await bea.page(); return p.entries.some((e: any) => e.text === "All 12 pass.") && p; });
    assert.equal(now.streamed, bea.work().filter((e: any) => !e.cont).length, "the page says how much of the stream it holds");
    assert.doesNotMatch(JSON.stringify([bea.work(), now]), /swordfish|site\.test/);

    // Named anew, the page is, and so is what Trail lists it as.
    c.add({ type: "custom-title", customTitle: "Guard the parser" }, c.says("user", "ok"), c.says("assistant", "done"), c.end);
    await until("the new title", async () => (await bea.page()).title === "Guard the parser");
    await until("Trail to have it", () => [...trail.links.values()].some((l) => l.title === "Guard the parser" && l.code === link.split("/").at(-1)));

    // What it publishes is on the page, but not what was published before the yes.
    const video = Buffer.alloc(4_000_000, 7);
    c.publish("K1", 2, "The plan", { "index.html": "<h1>two</h1>", "v.mp4": video });
    c.publish("K3", 1, "With a key", { "index.html": `hf_${"a1".repeat(15)}` });
    // Bea has written, so a turn goes out once it is over.
    c.add(c.end);
    const items = await until("the artifacts", async () => { const l = await bea.artifacts(); return l[0]?.shown?.v === 2 && l.length === 2 && l; });
    assert.deepEqual(items.map((i: any) => [i.title, i.state]), [["The plan", "ok"], ["With a key", "held"]]);
    assert.equal(String(await bea.file(items[0], "index.html")), "<h1>two</h1>");
    assert.ok((await bea.file(items[0], "v.mp4")).equals(video));
    assert.match(look().notices[0]!, /"With a key" isn't shown/);

    // Closed: the page is gone, the visitor is told, and nothing of it is left here.
    const closed = await server.call("close_share", {});
    assert.match(closed.text, /^Closed for everyone, and deleted/);
    assert.match(closed.text, /recovery copies can take up to 30 more days/);
    assert.equal((await bea.at("/snapshot")).status, 410);
    assert.match(await until("the visitor to be told", () => bea.ended()), /closed/);
    assert.deepEqual([shares(c.home), fs.readdirSync(c.home).filter((f) => f.startsWith("share-"))], [[], []]);
    assert.deepEqual(fs.readdirSync(c.repo), [".git"], "nothing written to the repo");
    assert.doesNotMatch(server.stderr(), new RegExp(link.split("/").at(-1)!), "the code is in no log");
  } finally {
    await server.stop();
    c.done();
  }
});

/** Shares a session and gives its link. */
async function sharing(c: ReturnType<typeof computer>, server: Awaited<ReturnType<typeof serve>>, more: any = {}) {
  c.plugin.noteShareCall({ ...TALK, session: "s1", transcript: c.transcript, cwd: c.repo, private: true as const });
  return server.call("share_session", { ...TALK, ...more });
}

test("asked to share, it shares at once; another server goes on with it when the first is gone", async () => {
  const c = computer();
  const first = await c.serve();
  let second: typeof first | null = null;
  try {
    const link = linkIn((await sharing(c, first)).text);
    c.add(c.says("assistant", "ok"), c.end);
    second = await c.serve();
    await first.stop();
    c.add(c.says("user", "go on"), c.says("assistant", "going"), c.end);
    const bea = await visitor(link, "Bea");
    await until("work sent by the other server", () => bea.work().some((e: any) => e.text === "going"));
    assert.equal(bea.work().filter((e: any) => e.text === "going").length, 1);
    bea.leave();
    assert.equal(await c.plugin.closeShare(shares(c.home)[0]!.room), "closed", "and the plugin can close it");
    assert.deepEqual(shares(c.home), []);
  } finally {
    await second?.stop();
    c.done();
  }
});

for (const [where, end] of [["a terminal", TERMINAL], ["the Claude app", APP]] as const) test(`pressed, the page of a session in ${where} has every whole turn, and one that runs then goes to it live`, async () => {
  const c = computer(undefined, end);
  const server = await c.serve();
  const press = () => shareAtOnce(JSON.stringify({ topic: TALK.topic, session: "s1", transcript: c.transcript, cwd: c.repo, private: true as const }), c.env);
  const texts = (entries: any[]) => entries.map((e) => e.text).filter(Boolean);
  try {
    // No turn asked for it, so the last one, which was only talk, is part of what is shared.
    c.add(c.end, c.says("user", "which fix is best"), c.says("assistant", "the guard"), c.end);
    const bea = await visitor(linkIn((await press()).text), "Bea");
    const page = texts((await bea.page()).entries);
    assert.deepEqual([page.includes("which fix is best"), page.at(-1)], [true, "the guard"]);
    c.add(c.says("user", "do it"), c.says("assistant", "done"), c.end);
    await until("the next turn", () => texts(bea.work()).includes("done"));
    assert.deepEqual(texts(bea.work()), ["do it", "done"]);
    bea.leave();
    await server.call("close_share");

    c.add(c.says("user", "now the docs"));
    const lei = await visitor(linkIn((await press()).text), "Lei");
    assert.equal(texts((await lei.page()).entries).at(-1), "done");
    c.add(c.says("assistant", "docs written"), c.end);
    await until("the turn that ran", () => texts(lei.work()).includes("docs written"));
    assert.deepEqual(texts(lei.work()), ["now the docs", "docs written"]);
    lei.leave();
  } finally {
    await server.stop();
    c.done();
  }
});

test("a session is found by its id in the app, open or archived, and shared by nobody's server in particular", async () => {
  const c = computer(undefined, APP);
  c.env.HOME = c.root;
  c.env.XDG_CONFIG_HOME = path.join(c.root, "config");
  c.env.APPDATA = path.join(c.root, "roaming");
  const file = path.join(path.dirname(c.transcript), "s2.jsonl");
  c.add(c.end);
  fs.copyFileSync(c.transcript, file);
  const at = path.join(c.env.CLAUDE_CONFIG_DIR, "sessions");
  fs.mkdirSync(at);
  const open = (pid: number, more: object) => fs.writeFileSync(path.join(at, `${pid}.json`), JSON.stringify({ pid, cwd: c.repo, name: "Parser work", ...more }));
  open(process.pid, { sessionId: "s2", hostSessionId: "local_b" });
  // One that ended without tidying up, one with nothing kept of it, and what isn't a session's file.
  open(2 ** 30, { sessionId: "s1", hostSessionId: "local_a" });
  open(process.ppid, { sessionId: "s3", hostSessionId: "local_c" });
  fs.writeFileSync(path.join(at, "7.json"), "{");
  const app = path.join(process.platform === "darwin" ? path.join(c.root, "Library", "Application Support") : process.platform === "win32" ? c.env.APPDATA : c.env.XDG_CONFIG_HOME, "Claude", "claude-code-sessions", "account", "org");
  fs.mkdirSync(app, { recursive: true });
  fs.writeFileSync(path.join(app, "local_a.json"), JSON.stringify({ cliSessionId: "s1", cwd: c.repo, title: "The pitch", isArchived: true }));
  const server = await c.serve();
  try {
    assert.deepEqual(c.plugin.appSession("local_b"), { session: "s2", cwd: c.repo, name: "Parser work", transcript: file, open: true });
    assert.deepEqual(c.plugin.appSession("local_a"), { session: "s1", cwd: c.repo, name: "The pitch", transcript: c.transcript, open: false });
    for (const none of ["local_c", "local_z", "../local_a"]) assert.equal(c.plugin.appSession(none), null);

    const { name, open: _, ...found } = c.plugin.appSession("local_a")!;
    const shared = await shareAtOnce(JSON.stringify({ topic: name, app: "local_a", private: true, ...found }), c.env);
    assert.equal(shared.isError, undefined, shared.text);
    assert.deepEqual(c.plugin.appShares().map((x) => [x.app, x.topic, x.link]), [["local_a", "The pitch", linkIn(shared.text)]]);
    // It is on no process until it runs, and the server that is up takes it over.
    const { links } = JSON.parse(fs.readFileSync(path.join(c.home, "links.json"), "utf8"));
    assert.deepEqual(links.map((l: any) => [l.session, l.pid]), [["s1", null]]);
    const bea = await visitor(linkIn(shared.text), "Bea");
    assert.ok((await bea.page()).entries.length > 0);
    c.add(c.says("user", "send it"), c.says("assistant", "sent"), c.end);
    await until("its next turn", () => bea.work().some((e: any) => e.text === "sent"));
    bea.leave();
    assert.equal(await c.plugin.closeShare(c.plugin.appShares()[0]!.room), "closed");
    assert.deepEqual(c.plugin.appShares(), []);
  } finally {
    await server.stop();
    c.done();
  }
});

test("nobody is asked for a name: git's is found, and one saved by an earlier version doesn't win", async () => {
  const c = computer();
  c.env.GIT_CONFIG_GLOBAL = path.join(c.root, "gitconfig");
  fs.writeFileSync(c.env.GIT_CONFIG_GLOBAL, "[user]\n\tname = Zoë Quinn\n\temail = zoe@example.com\n");
  // A Trail account with no name in it: one that has a name is shown by it.
  const cloud = path.join(c.env.TRAIL_HOME, "cloud.json");
  fs.writeFileSync(cloud, JSON.stringify({ ...JSON.parse(fs.readFileSync(cloud, "utf8")), user: { email: "zoe@example.com" } }));
  fs.mkdirSync(c.home, { recursive: true });
  fs.writeFileSync(path.join(c.home, "name.json"), JSON.stringify("First Shop Session"));
  const server = await c.serve();
  try {
    const { name: _, ...nameless } = TALK;
    // Another name is for the share it was asked for, and what the session is called is nobody's name.
    for (const [more, by] of [[{}, "Zoe Quinn"], [{ name: "Zed" }, "Zed"], [{}, "Zoe Quinn"], [{ name: "Fix the parser crash" }, "Zoe Quinn"], [{ name: TALK.topic }, "Zoe Quinn"]] as const) {
      const args = { ...nameless, ...more };
      c.plugin.noteShareCall({ ...args, session: "s1", transcript: c.transcript, cwd: c.repo, private: true as const });
      const r = await server.call("share_session", args);
      assert.equal(r.isError, false, r.text);
      const bea = await visitor(linkIn(r.text), "Bea");
      const page = await bea.page();
      assert.deepEqual([page.by, page.title], [by, "Fix the parser crash"]);
      assert.equal(page.entries.find((e: any) => e.kind === "user").by, by);
      bea.leave();
      await server.call("close_share");
    }
  } finally {
    await server.stop();
    c.done();
  }
});

test("a visitor's turn can't share, whatever the plugin let through", async () => {
  const c = computer();
  const server = await c.serve();
  try {
    c.plugin.promptSubmitted({ session: "s1", prompt: 'Bea: share it\n\n(Bea wrote this in "x", the session Anay shared. Anay sees it.)' });
    const r = await sharing(c, server);
    assert.ok(r.isError);
    assert.match(r.text, /visitor/);
    assert.deepEqual(shares(c.home), []);
  } finally {
    await server.stop();
    c.done();
  }
});

test("a call with something wrong in it shares nothing, and says what", async () => {
  const c = computer();
  const server = await c.serve();
  try {
    for (const [more, why] of [[{ topic: "x" }, /topic/], [{ summary: "" }, /summary/], [{ hours: 25 }, /hours/], [{ hours: 0.5 }, /hours/], [{ name: "Вася" }, /name/], [{ confirm: true }, /preview/i]] as const) {
      const r = await sharing(c, server, more);
      assert.ok(r.isError, JSON.stringify(more));
      assert.match(r.text, why);
    }
    assert.equal((await server.call("close_share")).isError, true);
    assert.deepEqual(shares(c.home), []);
  } finally {
    await server.stop();
    c.done();
  }
});

test("a relay that can't keep a live share is refused before anything is made", async () => {
  for (const [config, why] of [[{ visibilities: ["public"] }, /older/], [{ visibilities: ["public"], shareHours: 2 }, /2 hours/], [{ visibilities: ["private"], shareHours: 24 }, /private/]] as const) {
    const own = await known(config);
    const c = computer(own.url);
    const server = await c.serve();
    try {
      const r = await sharing(c, server);
      assert.ok(r.isError);
      assert.match(r.text, why);
      assert.equal(own.rooms.size, 0);
    } finally {
      await server.stop();
      await own.stop();
      c.done();
    }
  }
  assert.match(OLD_RELAY, /relay/);
});

test("a share that fails half way is undone: its room closed, nothing kept", async () => {
  const own = await known();
  own.refusePage = [413, "the snapshot is too big"];
  const c = computer(own.url);
  const server = await c.serve();
  try {
    const r = await sharing(c, server);
    assert.ok(r.isError);
    assert.match(r.text, /too long to share[\s\S]*Nothing was shared/);
    assert.deepEqual([...own.rooms.values()].map((x) => x.over), ["this coffeehouse was closed"]);
    assert.deepEqual([shares(c.home), fs.readdirSync(c.home).filter((f) => f.startsWith("share-"))], [[], []]);
  } finally {
    await server.stop();
    await own.stop();
    c.done();
  }
});

test("a share that ends while its code is being stored is never shown, and nothing of it stays", async () => {
  const own = await known();
  own.onCall = (url) => void (/codes$/.test(url) && own.end([...own.rooms.values()][0]!, EXPIRED));
  const c = computer(own.url);
  const server = await c.serve();
  try {
    const r = await sharing(c, server);
    assert.ok(r.isError);
    assert.match(r.text, /Nothing was shared/);
    assert.doesNotMatch(r.text, /\/s#/);
    assert.deepEqual([[...own.rooms.values()].map((x) => x.over), [...trail.shares.values()].at(-1).closed, shares(c.home)], [["this coffeehouse was closed"], "now", []]);
  } finally {
    await server.stop();
    await own.stop();
    c.done();
  }
});

test("a share whose time is up is forgotten here, and its session hears why", async () => {
  const c = computer();
  const server = await c.serve();
  try {
    await sharing(c, server);
    const { room, keptUntil, cloud } = shares(c.home)[0]!;
    relay.end(relay.rooms.get(room)!, EXPIRED);
    await until("it to be forgotten", () => shares(c.home).length === 0);
    const look = () => c.plugin.look({ session: "s1", pid: process.pid }).ended;
    assert.deepEqual(look(), [{ topic: TALK.topic, why: "expired", until: keptUntil, page: `https://site.test/s/?id=${cloud!.id}` }]);
    assert.deepEqual(look(), [], "once");
  } finally {
    await server.stop();
    c.done();
  }
});

test("the relay is given nothing it could read, and nothing of Coffeehouse's own folder is touched", async () => {
  const own = await known();
  const c = computer(own.url);
  const theirs = path.join(c.root, ".coffeehouse");
  fs.mkdirSync(theirs);
  Object.assign(c.env, { HOME: c.root, USERPROFILE: c.root });
  const server = await c.serve();
  try {
    const link = linkIn((await sharing(c, server)).text);
    const seen = own.requests.map((r) => r.url + r.body).join("\n") + JSON.stringify([...own.rooms.values()].map((r) => r.messages));
    for (const word of ["parser", "Three ways", "crash", link.split("/").at(-1)!, shares(c.home)[0]!.pageKey]) assert.ok(!seen.includes(word), word);
    assert.deepEqual(fs.readdirSync(theirs), []);
  } finally {
    await server.stop();
    await own.stop();
    c.done();
  }
});

/** What the page was told of each message, in order. */
const states = (v: Awaited<ReturnType<typeof visitor>>) => v.got.filter((m) => m.kind === "status").map((m) => [m.reply_to, JSON.parse(m.body).state, JSON.parse(m.body).plan].filter((x) => x !== undefined));

test("a change a visitor asks for waits for the person's yes, is made in one turn, and the page hears each step", async () => {
  const c = computer();
  const server = await c.serve();
  try {
    const link = linkIn((await sharing(c, server)).text);
    c.add(c.says("assistant", "ok"), c.end);
    const bea = await visitor(link, "Bea", "suggest");
    const { room } = shares(c.home)[0]!;
    const next = () => c.plugin.look({ session: "s1", pid: process.pid }).shares[0]!;
    const q = await bea.say("Rename parse to read");
    await until("her turn", () => next().next);
    const claim = c.plugin.claimNext({ session: "s1", room })!;
    assert.equal(c.plugin.promptSubmitted({ session: "s1", prompt: claim.prompt, claimed: { room, seq: claim.seq } })!.mode, "suggest");
    assert.equal(c.plugin.propose({ session: "s1", plan: "Rename parse() to read()" }), null);
    c.add(c.says("user", claim.prompt), { type: "assistant", message: { content: [{ type: "tool_use", id: "p", name: "mcp__trail__propose_change", input: { plan: "Rename parse() to read()" } }] } }, { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "p", content: "Kept." }] } }, c.says("assistant", "It waits for a yes."), c.end);
    c.plugin.turnEnded("s1");
    assert.equal(c.plugin.propose({ session: "s1", plan: "Something else" }) === null, false, "only in her turn");
    assert.equal((await until("the words of that turn", () => bea.got.find((m) => m.kind === "answer"))).body, "It waits for a yes.");
    const [asked] = next().waits!.suggestions;
    assert.equal(c.plugin.decide({ session: "another", room, id: asked!.id, yes: true }), false);
    assert.equal(c.plugin.decide({ session: "s1", room, id: asked!.id, yes: true }), true);
    const made = c.plugin.claimNext({ session: "s1", room, yeses: [asked!] })!;
    assert.equal(c.plugin.promptSubmitted({ session: "s1", prompt: made.prompt, claimed: { room, seq: made.seq } })!.mode, "approved");
    assert.equal(await c.plugin.mayRun({ session: "s1", room, seq: q, approved: true }), true);
    assert.equal(await c.plugin.mayRun({ session: "another", room, seq: q, approved: true }), false);
    c.add(c.says("user", made.prompt), c.says("assistant", "Renamed."), c.end);
    c.plugin.turnEnded("s1");
    const both = await until("the words of the turn that made it", () => { const a = bea.got.filter((m) => m.kind === "answer"); return a.length === 2 && a; });
    assert.deepEqual(both.map((m) => [m.reply_to, m.body]), [[q, "It waits for a yes."], [q, "Renamed."]]);
    await until("the last state", () => states(bea).length === 3);
    assert.deepEqual(states(bea), [[q, "waiting", "Rename parse() to read()"], [q, "running"], [q, "done"]]);
    assert.doesNotMatch(JSON.stringify([await bea.page(), bea.work()]), /propose_change/, "Trail's own step isn't shown");
    bea.leave();
  } finally {
    await server.call("close_share");
    await server.stop();
    c.done();
  }
});

test("with full access the turn runs at once, and is stopped when they are shut out", async () => {
  const c = computer();
  const server = await c.serve();
  try {
    const link = linkIn((await sharing(c, server)).text);
    c.add(c.says("assistant", "ok"), c.end);
    const bea = await visitor(link, "Bea", "full");
    const { room } = shares(c.home)[0]!;
    const next = () => c.plugin.look({ session: "s1", pid: process.pid }).shares[0]!;
    await until("the relay to be told", () => relay.rooms.get(room)!.full.at(-1) === "allowed");
    const run = async (text: string) => {
      const q = await bea.say(text);
      await until("the turn", () => next().next);
      const { prompt } = c.plugin.claimNext({ session: "s1", room })!;
      assert.equal(c.plugin.promptSubmitted({ session: "s1", prompt, claimed: { room, seq: q } })!.mode, "full");
      return { q, prompt };
    };
    const one = await run("Run the tests");
    c.add(c.says("user", one.prompt), c.says("assistant", "They pass."), c.end);
    c.plugin.turnEnded("s1");
    assert.deepEqual(await until("the answer", () => bea.got.filter((m) => m.kind === "answer")[0]).then((m) => [m.reply_to, m.body]), [one.q, "They pass."]);
    const two = await run("Now the docs");
    relay.access(relay.rooms.get(room)!, { rev: 2, people: [{ name: "Bea", until: Date.now() + 60_000 }] });
    await until("it to end", async () => !(await c.plugin.mayRun({ session: "s1", room, seq: two.q })));
    c.plugin.stopTurn({ session: "s1", room, seq: two.q });
    c.plugin.turnEnded("s1");
    await until("the page to hear it", () => states(bea).length === 4);
    assert.deepEqual(states(bea), [[one.q, "running"], [one.q, "done"], [two.q, "running"], [two.q, "stopped"]]);
    bea.leave();
  } finally {
    await server.call("close_share");
    await server.stop();
    c.done();
  }
});
