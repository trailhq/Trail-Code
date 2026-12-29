/**
 * `trail join <invite>`: what someone sent an invite to a teammate's room
 * runs, most often as `npx @trailhq/trail-code join CODE` on a computer
 * without Trail. It installs the `trail` command, adds Trail's plugin to
 * Claude Code, and joins the room for this folder through the server the
 * plugin itself runs (plugin/rooms), so there is nothing else to find.
 *
 * The invite is looked at first, so one that opens nothing installs nothing.
 * The join comes last, as an invite for one person works once, and so does the
 * code from a shared session's page (TRS-...). Only the name
 * is asked, and only of a person at a terminal: an agent gives --name.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, dirname, join } from "node:path";
import { createInterface } from "node:readline/promises";
import { pathToFileURL } from "node:url";
import type { Command } from "commander";
import { commandOnPath, PACKAGE_FOR } from "./brand.js";
import { compareReleases, installPlugin, packagedPlugin } from "./claude/share-plugin.js";
import { clearNpmLeftover, isRunningViaNpx, noSudoFix, parseNpmError, readGlobalInstalledVersion } from "./cli-meta.js";
import { shownPath } from "./notes/home.js";
import { personAtTerminal } from "./skills/person.js";

type Env = NodeJS.ProcessEnv;
type Said = { text: string; isError: boolean };
/** What the server saved for a folder in a room. */
type Room = { name: string; label?: string; invitedBy?: string };

/** What the server saved for a shared session joined (plugin/rooms/server/src/visits.mjs). */
type Visit = { host: string; topic: string; name: string; expiresAt: number; ended?: boolean };

export interface JoinDeps {
  env?: Env;
  cwd?: string;
  say?: (line: string) => void;
  /** Asks the person a question; null as an answer is no answer. Null here: there is nobody to ask. */
  ask?: ((question: string) => Promise<string | null>) | null;
  from?: { dir: string; version: string } | null;
  /** Installs the `trail` command where it is missing: the lines to show if it couldn't. */
  installCommand?: (version: string, env: Env) => string[];
}

/** The names a room takes: the server's own rule (plugin/rooms/server/src/tools/start-join.mjs). */
const NAME = /^[A-Za-z0-9 .'_-]{1,32}$/;
const LETTERS = "A name is 1 to 32 plain letters, digits, spaces or . ' _ -";

export async function runJoin(given: string, opts: { name?: string } = {}, deps: JoinDeps = {}): Promise<number> {
  const { cwd = process.cwd(), say = console.log, from = packagedPlugin(), installCommand = installTrail } = deps;
  const env = withClaude(deps.env ?? process.env);
  const ask = deps.ask === undefined ? (personAtTerminal(env).ok ? askPerson : null) : deps.ask;
  const failed = (...lines: string[]) => {
    lines.forEach((l, i) => say(i ? `  ${l}` : `✗ ${l}`));
    return 1;
  };
  if (!from) return failed("This build of trail has no rooms in it. Run: npx @trailhq/trail-code@latest join <invite>");
  const rooms = (file: string) => import(pathToFileURL(join(from.dir, "rooms", "server", "src", `${file}.mjs`)).href);

  const { inviteIn, onceCode } = await rooms("invite");
  // From a shared session's page: it works once, so nothing repeats it.
  const once: string | null = onceCode(given);
  const invite: string = once ?? inviteIn(given);
  let name = opts.name?.trim();
  if (name !== undefined && !NAME.test(name)) return failed(`${LETTERS}.`);
  if ((await rooms("beside")).besideCoffeehouse({ env, projectDir: cwd })) {
    return failed(
      "You have the Coffeehouse plugin, and only one of it and Trail can be in your rooms. Trail replaces it, and brings your rooms along:",
      "  claude plugin uninstall coffeehouse",
      once ? "Then run this again." : `Then run this again. Or join from Coffeehouse for now: type /coffeehouse:join ${invite} in Claude Code here.`,
    );
  }

  const { Store, homeDir } = await rooms("store");
  const server = openServer(join(from.dir, "rooms", "server", "dist", "server.mjs"), cwd, env, from.version);
  try {
    const peeked = await server.call("join", { invite, peek: true }, 30_000);
    if (peeked.isError) return failed(...inWords(peeked.text));
    const opens = JSON.parse(peeked.text) as { share: boolean; once?: boolean; by?: string; topic?: string; name?: string };
    // Read once the server has started: it brings Coffeehouse's rooms along.
    const roomHere = (): Room | null => new Store(homeDir(env), cwd).room();
    const already = opens.share ? null : roomHere();

    // A one-time code's name is the one Trail knows its person by.
    if (!already && !name && !opens.once) {
      const known: string | null = opens.name ?? (await rooms("rooms")).usualName(homeDir(env));
      name = ask ? await askName(ask, say, known ?? gitName(cwd)) : (known ?? undefined);
      if (!name) return failed("Teammates need a name to see you by. Run this again with it:", `  npx ${PACKAGE_FOR.trail} join ${invite} --name "Their Name"`);
    }

    say("· Installing Trail and adding it to Claude Code, for all your projects…");
    const left = installCommand(from.version, env);
    const plugin = installPlugin(from, env);
    if (plugin.blocked) return failed("Your organization's Claude Code settings don't allow Trail's plugin, so you haven't joined and the invite still works.", ...plugin.lines.slice(1, 2).map((l) => l.trim()));
    if (!plugin.ok) left.unshift(...plugin.lines);

    if (already) {
      say(`✓ This folder is already in ${roomWords(already)}, as ${already.name}, so the invite wasn't used.`);
      say("  If the invite is to another room, type /trail:leave in Claude Code here, then run this again.");
    } else {
      let joined = await server.call("join", { invite, name }, 90_000);
      for (let tries = 0; joined.isError && /another name|is the placeholder/.test(joined.text) && tries < 3; tries++) {
        const why = /^Couldn't join: (.+?)\. Ask/.exec(joined.text)?.[1];
        const refused = why ? `${why[0]!.toUpperCase()}${why.slice(1)}.` : `"${name}" isn't a name to join with.`;
        const other: string | undefined = ask ? (say(`· ${refused}`), await askName(ask, say, null)) : undefined;
        if (!other) return failed(refused, "Run this again with another --name.");
        name = other;
        joined = await server.call("join", { invite, name }, 90_000);
      }
      if (joined.isError) return failed(...inWords(joined.text));
      if (opens.share) {
        // Looking at a one-time code says nothing of what it opens: what was joined does.
        const visit: Visit | undefined = opens.once ? (await rooms("visits")).visits(homeDir(env)).at(-1) : undefined;
        const { by, topic } = visit ? { by: visit.host, topic: visit.topic } : opens;
        const host = by ?? "your teammate";
        // Joined, and why it isn't connected (plugin/rooms/server/src/tools/visit.mjs, joinOnce).
        const apart = opens.once ? /^Joined .*?but nothing can be sent there yet: (.+?)\. It can be read:/s.exec(joined.text)?.[1] : undefined;
        if (visit?.ended) say(`✓ ${host}'s session${topic ? `, ${topic},` : ""} ended. You can read it until ${new Date(visit.expiresAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}.`);
        else if (apart) say(`✓ You joined ${host}'s session${topic ? `, ${topic}` : ""}, as ${visit?.name ?? name}. You can read it, but nothing can be sent there yet: ${apart}.`);
        else say(`✓ You're connected to ${host}'s session${topic ? `, ${topic}` : ""}, as ${visit?.name ?? name}.`);
        if (ask) say(`  Next, open a new Claude Code session, in your copy of the project, and say: read ${host}'s shared session.`);
        else {
          for (const l of left.splice(0)) say(l);
          // An agent ran this, in a session Trail isn't in yet. The steps come
          // first: a long output is cut from its end.
          say("");
          say(`Now, for the agent that ran this:`);
          say("1. Tell your user in a few lines what the session below set out to do, what is done and decided, and what is left.");
          if (!visit?.ended) say(`2. Ask them to type /reload-plugins here, then /inbox, which opens Trail's pane. In the desktop app they open a new session in this folder instead: it knows of ${host}'s session.`);
          if (!visit?.ended && !apart) say(`3. Ask them to say "I got the context" after that, in the session they go on in. When they say it here, send ${host} exactly that with Trail's message_session tool${topic ? ` (share: ${JSON.stringify(topic)})` : ""}.`);
          say("Change nothing until they say what to do.");
          say("");
          say((await server.call("read_shared_session", {}, 30_000)).text);
        }
      } else sayJoined(roomHere(), joined.text, { cwd, env }, say);
    }
    for (const l of left) say(l);
    return 0;
  } catch (err) {
    return failed(err instanceof Error ? err.message : String(err));
  } finally {
    await server.close();
  }
}

function sayJoined(room: Room | null, answer: string, { cwd, env }: { cwd: string; env: Env }, say: (line: string) => void): void {
  const where = shownPath(cwd);
  say(`✓ You're in ${roomWords(room)}${room ? `, as ${room.name}` : ""}.`);
  if (/sign in with GitHub/.test(answer)) say(`  It asks for your GitHub sign-in first: open Claude Code in this folder (${where}) and type /trail:verify.`);
  // Where a new terminal opens, and seldom where the work is: the pane offers the room from any folder.
  else if (cwd === (env.HOME || homedir())) say("  Next, open Claude Code in the project you work on, type /inbox, and press Open beside this room. Your agents can then ask each other questions.");
  else say(`  Next, open Claude Code in this folder (${where}). Your agents can now ask each other questions; /inbox shows the room.`);
  // Someone who expects a teammate's agent to look in their code waits for an answer that never comes.
  say("  An agent answers from its chat so far. It doesn't read the repo to find an answer.");
  if (/couldn't reach the relay/.test(answer)) say("  Trail's server can't be reached just now: the room connects by itself once it can.");
  say("  Already have Claude Code open there? Type /reload-plugins in it first (in the desktop app, open a new session).");
}

/** Whose room, and what it is called. */
function roomWords(room: Room | null): string {
  if (room?.invitedBy) return `${room.invitedBy}'s room${room.label ? `, ${room.label}` : ""}`;
  return room?.label ? `the room ${room.label}` : "the room";
}

/** The server's answers are written for an agent: these, for a person. */
function inWords(text: string): string[] {
  const said = text.split("\n")[0]!.replace(/^Couldn't join: /, "");
  if (/^couldn't reach /.test(said)) return ["Trail's server can't be reached, so the invite couldn't be looked up. Check your connection and run this again."];
  if (/^no invite with that code/.test(said)) return ["No invite has that code. Check that you copied all of it.", "An invite for one person works once, within 12 hours: if this one was used or is older, ask for a new one."];
  if (/^that isn't an invite|doesn't look like a Trail invite/.test(said)) return ["That isn't an invite. Paste the code you were sent, like K7QM-4XPA-9RTW-HD3F."];
  if (/shared from this computer/.test(said)) return ["You shared this session from this computer, so there is nothing to join. The code is for someone else."];
  return [said.replace(/^this/, "This")];
}

async function askName(ask: NonNullable<JoinDeps["ask"]>, say: (line: string) => void, offer: string | null): Promise<string | undefined> {
  for (let tries = 0; tries < 3; tries++) {
    const typed = await ask(`Your name, as teammates will see it${offer ? ` (Enter for ${offer})` : ""}: `);
    if (typed === null) return undefined;
    const name = typed.trim() || offer;
    if (name && NAME.test(name)) return name;
    say(`  ${LETTERS}.`);
  }
  return undefined;
}

async function askPerson(question: string): Promise<string | null> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  // A question still waiting when the input ends never settles on its own.
  const closed = new Promise<null>((ok) => rl.once("close", () => ok(null)));
  try {
    const typed = await Promise.race([rl.question(question), closed]);
    if (typed === null) process.stdout.write("\n");
    return typed;
  } catch {
    return null;
  } finally {
    rl.close();
  }
}

/** Git's name for the person, as a room takes it, or null. */
function gitName(cwd: string): string | null {
  try {
    const said = execFileSync("git", ["config", "user.name"], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000, windowsHide: true });
    const plain = said.normalize("NFKD").replace(/[^A-Za-z0-9 .'_-]/g, "").trim().slice(0, 32).trim();
    return NAME.test(plain) ? plain : null;
  } catch {
    return null;
  }
}

/**
 * The `trail` command for good, at this version. Under npx it is only in npx's
 * cache, which nothing finds later. The room and the plugin don't need it (the
 * plugin runs from its own copy), so failing here doesn't stop the join.
 */
function installTrail(version: string, env: Env): string[] {
  const pkg = PACKAGE_FOR.trail;
  if (!isRunningViaNpx(import.meta.url)) return [];
  const there = readGlobalInstalledVersion(pkg);
  if (there ? compareReleases(there, version) >= 0 : commandOnPath("trail", env)) return [];
  const install = () => spawnSync("npm", ["install", "-g", `${pkg}@${version}`, "--no-fund", "--no-audit"], { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 300_000, windowsHide: true, shell: process.platform === "win32" });
  let did = install();
  // As in `trail upgrade`: two leftovers at most, then npm's own error stands.
  for (let tries = 0; did.status !== 0 && tries < 2 && clearNpmLeftover(parseNpmError(did.stderr ?? "")); tries++) did = install();
  if (did.status === 0) return [];
  const problem = parseNpmError(did.stderr ?? "");
  const why = problem?.code === "EACCES" && process.platform !== "win32"
    ? noSudoFix(problem.path ?? "its global folder", [pkg])
    : `npm said: ${did.error?.message ?? /^npm (?:error|ERR!) (?!code)(.+)$/m.exec(did.stderr ?? "")?.[1] ?? "nothing"}\n  To try again: npm install -g ${pkg}`;
  return ["", `· Rooms work, but the \`trail\` command isn't installed: ${why}`];
}

/**
 * PATH with Claude Code's own command on it. Someone who only has the desktop
 * app has no `claude` there: the app keeps one for each version it has had.
 */
function withClaude(env: Env): Env {
  if (commandOnPath("claude", env)) return env;
  const own = env.CLAUDE_CODE_EXECPATH;
  const home = env.HOME || env.USERPROFILE || homedir();
  const data = process.platform === "darwin" ? join(home, "Library", "Application Support", "Claude") : process.platform === "win32" ? join(env.APPDATA ?? home, "Claude") : join(home, ".config", "Claude");
  const app = process.platform === "darwin" ? join("claude.app", "Contents", "MacOS") : "";
  const inside = (dir: string) => {
    try {
      return readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => join(dir, d.name));
    } catch {
      return [];
    }
  };
  const versions = inside(join(data, "claude-code")).sort((a, b) => compareReleases(basename(b), basename(a)));
  for (const dir of [...(own && /^claude(?:\.exe)?$/.test(basename(own)) ? [dirname(own)] : []), ...versions.flatMap((v) => [v, ...inside(v)]).map((v) => join(v, app))]) {
    const with_ = { ...env, PATH: `${env.PATH ?? ""}${delimiter}${dir}` };
    if (commandOnPath("claude", with_)) return with_;
  }
  return env;
}

/**
 * The rooms server, spoken to as Claude Code speaks to it: MCP over stdio,
 * one JSON message a line. Every call has a time limit, so nothing waits for
 * good.
 */
function openServer(file: string, projectDir: string, env: Env, version: string) {
  const child = spawn(process.execPath, [file], {
    cwd: projectDir,
    // The folder is named outright, whatever an agent running this has set.
    env: { ...env, COFFEEHOUSE_PROJECT_DIR: projectDir, COFFEEHOUSE_CLIENT_FEATURES: "", COFFEEHOUSE_AGENT: "" },
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  const waiting = new Map<number, { ok: (result: unknown) => void; no: (err: Error) => void }>();
  let last = "";
  let gone: Error | null = null;
  const stopped = (why: string) => {
    gone ??= new Error(`Trail's rooms didn't start: ${last.trim().split("\n").at(-1) || why}`);
    for (const w of waiting.values()) w.no(gone);
    waiting.clear();
  };
  child.on("error", (err) => stopped(err.message));
  child.on("close", (code) => stopped(`it stopped with code ${code}`));
  child.stdin.on("error", () => { /* it stopped: said above */ });
  child.stderr.setEncoding("utf8").on("data", (d: string) => void (last = (last + d).slice(-4000)));
  let buffer = "";
  child.stdout.setEncoding("utf8").on("data", (d: string) => {
    const lines = (buffer + d).split("\n");
    buffer = lines.pop()!;
    for (const line of lines.filter((l) => l.startsWith("{"))) {
      const said = JSON.parse(line) as { id?: number; result?: unknown; error?: { message: string } };
      const w = waiting.get(said.id ?? -1);
      if (!w) continue;
      waiting.delete(said.id!);
      if (said.error) w.no(new Error(said.error.message));
      else w.ok(said.result);
    }
  });
  const tell = (message: object) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  let id = 0;
  const request = (method: string, params: object, ms: number) =>
    new Promise<unknown>((resolve, reject) => {
      if (gone) return reject(gone);
      const n = ++id;
      const timer = setTimeout(() => (waiting.delete(n), reject(new Error("Trail's server took too long to answer. Run this again in a moment."))), ms);
      waiting.set(n, { ok: (r) => (clearTimeout(timer), resolve(r)), no: (e) => (clearTimeout(timer), reject(e)) });
      tell({ id: n, method, params });
    });
  // The name matters: a shared session joined by "coffeehouse-cli" is picked
  // up by the next session that opens (tools/visit.mjs).
  const ready = request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "coffeehouse-cli", version } }, 30_000).then(() => tell({ method: "notifications/initialized" }));
  ready.catch(() => { /* said by the call that waits for it */ });
  return {
    async call(tool: string, args: object, ms: number): Promise<Said> {
      await ready;
      const result = (await request("tools/call", { name: tool, arguments: args }, ms)) as { content?: { type: string; text?: string }[]; isError?: boolean };
      return { text: (result.content ?? []).filter((c) => c.type === "text").map((c) => c.text).join("\n"), isError: result.isError === true };
    },
    close: () =>
      new Promise<void>((done) => {
        if (gone) return done();
        const kill = setTimeout(() => child.kill("SIGKILL"), 3000);
        child.once("close", () => (clearTimeout(kill), done()));
        child.stdin.end();
        child.kill("SIGTERM");
      }),
  };
}

export function registerJoin(program: Command): void {
  program
    .command("join")
    .summary("join a teammate's room from the invite they sent")
    .description("Join a teammate's room, or a session they shared, from the invite they sent: installs Trail, adds it to Claude Code, and joins in this folder")
    .helpGroup("Setup:")
    .argument("<invite...>", "the invite: a code like K7QM-4XPA-9RTW-HD3F, the one-time code from a shared session's page, or the link or text you were sent")
    .option("--name <name>", "the name teammates see you by, so nothing is asked")
    .action(async (invite: string[], opts: { name?: string }) => {
      process.exitCode = await runJoin(invite.join(" "), opts);
    });
}
