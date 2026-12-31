// The process Claude Code starts as Coffeehouse's MCP server
// (dist/supervisor.mjs, built from start-supervisor.mjs): it keeps the
// agent's pipe open and runs the real server (dist/server.mjs) behind it, so
// the server can move to a newer version in the middle of a session.
//
// Claude Code starts a plugin's server once per session and keeps it: an
// update or /reload-plugins moves the hooks and the pane to the new files,
// but the server keeps the code it started with until the session ends, and
// the desktop app never restarts it. Here, every pollMs, the supervisor asks
// its server whether a newer version is installed (the server decides, in
// swap.mjs). At a quiet moment, with no call being answered and nothing held
// for the person, it starts the newer server, gives it the session's
// handshake as the agent sent it, holds any call that arrives meanwhile, and
// then stops the old one. The agent sees one server that never went away:
// - The agent's tools stay the ones the session started with. A tool a newer
//   version adds comes to it with the next session: the hooks and the pane
//   that check each send (register.ts) may be older than the server, and know
//   only those tools. The pane needs the new ones, though: a reload has given
//   it buttons that call them. So Claude Code is told the list changed, and
//   gets the new tools marked as only for an app (_meta.ui.visibility), which
//   its pane can call and its model never sees. Another agent may not know
//   the mark, so it is told nothing.
// - It runs only a server inside the plugin's own install: the same folder,
//   rewritten in place, or another version's folder beside it.
// - A newer server that doesn't start, or that answers the handshake in
//   another protocol version, is stopped and never tried again; the old one
//   keeps serving.
// - The server the session moved from is kept running until the new one has
//   answered a tool call and a few minutes have passed (standbyMs), or for
//   half an hour at most (standbyMaxMs). A move waits for a quiet moment, and
//   an idle session may make no call for a long while: the new version must
//   have shown it answers before the old one goes. If the new one stops on
//   its own meanwhile, the session goes back to the old one and the new
//   version is refused: a broken release can't take Coffeehouse out of an
//   open session, even when its files replaced the old ones in place.
// - A server that stops on its own otherwise is started again. A call it was
//   answering gets an error rather than no answer. One that keeps stopping
//   after a move is refused, and the session goes back to the version it
//   moved from if that version's folder is still beside it. With nothing to
//   go back to, the supervisor gives up, as a failing server always did, and
//   the call that saw it stop last says why and how to start it again.
// - Nothing leaves a session stuck. A call the agent cancels (the person
//   pressed Esc) gets no answer, as the protocol says, so it stops counting
//   as one being answered. A call left unanswered for callMaxMs, longer
//   than any of Coffeehouse's own calls take, gets an error, and its late
//   answer is dropped. A server whose process can't start, as when the Node
//   that ran the supervisor was removed by an upgrade, counts as one that
//   stopped: a move to it fails, and the session stays where it is.
//
// This file never moves on itself during a session, so it does as little as
// it can, uses only Node's own modules, and leaves every rule it can to the
// server. What the two say to each other is additive, and unknown messages
// are ignored, so any supervisor can run any later server:
//   server → supervisor  { type: "ready", version }  started, and connected
//                         to its relay if it is in a room
//   supervisor → server  { type: "swap?" }
//   server → supervisor  { type: "swap", to: { root, version, engine } | null, holds: [string] }
import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { PassThrough } from "node:stream";

// More than this many stops on its own within CRASH_WINDOW_MS and the
// supervisor gives up, as a server that keeps failing did before.
const MAX_CRASHES = 3;
const CRASH_WINDOW_MS = 60 * 1000;
// How long a server stopped by the supervisor gets to close before it is killed.
const STOP_MS = 5000;

const STOPPED_MID_CALL = "Trail's server stopped while answering this. It has started again: try once more.";
const NO_ANSWER = "Trail's server didn't answer this in time, so it was given up on. Try once more; if it keeps happening, reconnect plugin:trail:rooms in /mcp.";
const WENT_BACK = (bad, good) => `Trail's server ${bad} kept stopping, so this session went back to ${good}. Try once more.`;
const GAVE_UP = (version, times) =>
  `Trail's server${version ? ` ${version}` : ""} stopped ${times} times in a minute, so this session has stopped using it. Reconnect plugin:trail:rooms in /mcp, or start a new session, to start it again.`;

// engine: the server file to run first, <plugin>/rooms/server/dist/server.mjs.
// standbyMs: how long the server a session moved from is kept running at
// least, to go back to if the new one stops on its own; it is kept past that
// until the new one has answered a tool call, and standbyMaxMs at most.
// callMaxMs: how long a call may go unanswered before it gets an error.
// node: the Node that runs each server, this one's own.
export function supervise({ engine, input = process.stdin, output = process.stdout, env = process.env, pollMs = 15000, askMs = 2000, startMs = 20000, readyMs = 10000, standbyMs = 3 * 60 * 1000, standbyMaxMs = 30 * 60 * 1000, callMaxMs = 30 * 60 * 1000, node = process.execPath, log = (line) => process.stderr.write(`${line}\n`) }) {
  const hostPid = /^\d+$/.test(env.COFFEEHOUSE_HOST_PID ?? "") ? env.COFFEEHOUSE_HOST_PID : String(process.ppid);
  let current = null;
  let gen = 0;
  // While a server starts, the agent's lines wait here.
  let paused = true;
  const queue = [];
  // Calls the agent made that the current server hasn't answered, and the
  // other way round.
  const calls = new Map(); // key -> { id, method, at }
  const asked = new Set();
  // Calls that got the supervisor's error instead of an answer: their late
  // answers are dropped, so the agent gets one answer per call.
  const gaveUp = new Set();
  // The session's handshake, as the agent sent it, and what came of it.
  let initParams = null;
  let initialized = false;
  let protocolVersion = null;
  let toolNames = null;
  // Whether the agent keeps a tool marked as only for an app from its model.
  const knowsAppTools = () => initParams?.clientInfo?.name === "claude-code";
  const refused = new Set();
  const crashes = [];
  let ended = false;
  let asking = false;
  let lastHolds = "";
  // The server a session just moved from, still running: a release that
  // passes the handshake and then keeps stopping must not take Coffeehouse
  // out of the session, and for files rewritten in place this process is the
  // only copy of the old code left.
  let standby = null;
  let moving = false;

  const key = (id) => JSON.stringify(id);
  const real = (p) => {
    try {
      return fs.realpathSync(p);
    } catch {
      return path.resolve(p);
    }
  };
  const write = (line) => output.write(`${line}\n`);
  const quiet = () => !paused && !asking && calls.size === 0 && asked.size === 0 && queue.length === 0;

  // Never throws: a process that can't start reports it as an error, and
  // counts as one that stopped as it started.
  function start(file, root) {
    const c = { file, root, gen: gen++, ready: false, version: null, retired: false, waiters: [] };
    try {
      c.child = spawn(node, [file], { env: { ...env, COFFEEHOUSE_HOST_PID: hostPid }, stdio: ["pipe", "pipe", "inherit", "ipc"] });
    } catch (err) {
      c.child = notStarted(err);
    }
    // Node reports a process it couldn't start here, often with no exit.
    c.child.on("error", (err) => {
      if (c.child.pid !== undefined || c.exited) return log(`trail: the server's process: ${err.message}`);
      log(`trail: couldn't start the server: ${err.message}`);
      stopped(c, null, `couldn't start: ${err.code ?? err.message}`);
    });
    c.child.stdin.on("error", () => {});
    let buffered = "";
    c.child.stdout.setEncoding("utf8");
    c.child.stdout.on("data", (chunk) => {
      buffered += chunk;
      let nl;
      while ((nl = buffered.indexOf("\n")) >= 0) {
        const line = buffered.slice(0, nl).replace(/\r$/, "");
        buffered = buffered.slice(nl + 1);
        fromServer(c, line);
      }
    });
    c.child.on("message", (m) => {
      if (m?.type === "ready") {
        c.ready = true;
        c.version = typeof m.version === "string" ? m.version : null;
      }
      for (const w of [...c.waiters]) w(m);
    });
    c.child.on("exit", (code, signal) => stopped(c, code, signal));
    return c;
  }

  // In place of a process spawn refused outright: it takes what is written
  // to it, says nothing, and reports the refusal as a process that couldn't
  // start does.
  function notStarted(err) {
    const child = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdin.resume();
    child.stdout = new PassThrough();
    child.kill = () => false;
    child.send = (m, done) => done?.(err);
    process.nextTick(() => child.emit("error", err));
    return child;
  }

  // The next IPC message from c that passes test, or null after ms.
  function next(c, test, ms) {
    return new Promise((resolve) => {
      const done = (value) => {
        clearTimeout(timer);
        c.waiters = c.waiters.filter((w) => w !== waiter);
        resolve(value);
      };
      const waiter = (m) => (m === EXITED ? done(null) : test(m) && done(m));
      const timer = setTimeout(() => done(null), ms);
      c.waiters.push(waiter);
    });
  }
  const EXITED = Symbol("exited");

  // A server started behind a session that is already going: it gets the
  // agent's handshake, and its answer stays here.
  async function handshake(c) {
    if (initParams) {
      const id = `coffeehouse-supervisor-${c.gen}`;
      const answer = new Promise((resolve) => (c.onInit = resolve));
      c.initId = id;
      c.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method: "initialize", params: initParams })}\n`);
      const res = await Promise.race([answer, new Promise((resolve) => setTimeout(() => resolve(null), startMs)), next(c, () => false, startMs + 1000)]);
      if (c.exited) throw new Error(`it stopped as it started (${c.exited})`);
      if (!res?.result) throw new Error(res?.error ? `it refused the handshake: ${res.error.message}` : "it didn't answer the handshake");
      if (protocolVersion && res.result.protocolVersion !== protocolVersion) throw new Error(`it speaks protocol ${res.result.protocolVersion}, the session ${protocolVersion}`);
      if (initialized) c.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
    }
    if (!c.ready) await next(c, (m) => m?.type === "ready", readyMs);
    if (c.exited) throw new Error(`it stopped as it started (${c.exited})`);
  }

  function fromServer(c, line) {
    if (!line.trim()) return;
    let msg = null;
    try {
      msg = JSON.parse(line);
    } catch {}
    if (msg && c.initId !== undefined && msg.id === c.initId && !("method" in msg)) return c.onInit?.(msg);
    // A server starting or stopping speaks to no one.
    if (c !== current || c.retired) return;
    if (!msg || typeof msg !== "object" || Array.isArray(msg)) return write(line);
    if ("method" in msg) {
      if (msg.id !== undefined) asked.add(key(msg.id));
      else if (msg.method === "notifications/tools/list_changed" && c.gen > 0) return;
      return write(line);
    }
    if (gaveUp.delete(key(msg.id))) return;
    const call = calls.get(key(msg.id));
    calls.delete(key(msg.id));
    if (call?.method === "initialize" && msg.result && !protocolVersion) protocolVersion = msg.result.protocolVersion;
    if (call?.method === "tools/call" && msg.result && !c.answered) {
      c.answered = true;
      if (standby) letGo(standby);
    }
    if (call?.method === "tools/list" && Array.isArray(msg.result?.tools)) {
      if (!toolNames) toolNames = new Set(msg.result.tools.map((t) => t.name));
      else if (msg.result.tools.some((t) => !toolNames.has(t.name))) {
        const tools = msg.result.tools.flatMap((t) => (toolNames.has(t.name) ? [t] : knowsAppTools() ? [forApp(t)] : []));
        return write(JSON.stringify({ ...msg, result: { ...msg.result, tools } }));
      }
    }
    write(line);
  }

  const forApp = (tool) => ({ ...tool, _meta: { ...tool._meta, ui: { ...tool._meta?.ui, visibility: ["app"] } } });

  // The session is on another version's server, with other tools: Claude Code
  // asks for the list again, and gets the new ones for its pane.
  function sayToolsChanged() {
    if (toolNames && knowsAppTools()) write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/tools/list_changed" }));
  }

  function fromAgent(line) {
    if (!line.trim()) return;
    let msg = null;
    try {
      msg = JSON.parse(line);
    } catch {}
    if (msg?.method === "initialize" && msg.id !== undefined) initParams = msg.params ?? {};
    if (msg?.method === "notifications/initialized") initialized = true;
    if (paused || !current) return void queue.push({ line, msg });
    deliver(line, msg);
  }

  function deliver(line, msg) {
    if (msg && typeof msg === "object" && msg.id !== undefined) {
      if ("method" in msg) calls.set(key(msg.id), { id: msg.id, method: msg.method, at: Date.now() });
      else asked.delete(key(msg.id));
    }
    // A call the agent cancelled is answered by no one.
    if (msg?.method === "notifications/cancelled" && msg.params?.requestId !== undefined) calls.delete(key(msg.params.requestId));
    current.child.stdin.write(`${line}\n`);
  }

  function flush() {
    paused = false;
    while (queue.length && !paused) {
      const { line, msg } = queue.shift();
      deliver(line, msg);
    }
  }

  function retire(c) {
    c.retired = true;
    c.child.stdin.end();
    setTimeout(() => c.child.kill("SIGTERM"), STOP_MS).unref();
  }

  // The agent's calls the server won't answer get this error instead:
  // those it was answering, and with all, those still waiting to reach it.
  function fail(message, all = false) {
    const ids = [...calls.values()].map((call) => call.id);
    calls.clear();
    asked.clear();
    if (all) {
      for (const { msg } of queue.splice(0)) if (msg && typeof msg === "object" && "method" in msg && msg.id !== undefined) ids.push(msg.id);
    }
    for (const id of ids) write(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32603, message } }));
  }

  function stopped(c, code, signal) {
    // Once: a process that couldn't start may also report an exit.
    if (c.exited) return;
    c.exited = signal ?? `code ${code}`;
    for (const w of [...c.waiters]) w(EXITED);
    if (c === standby) standby = null;
    if (c.retired || c !== current) return;
    if (ended) process.exit(code ?? 0);
    // The server a move is replacing stopped: the move carries on, and starts
    // this one again only if the new one fails (move). Starting it here too
    // would leave two running.
    if (moving) return;
    // A server moved to that stops while the one before it is still kept:
    // back to that one, as it was, and this version is refused for the rest
    // of the session.
    if (c.came && standby === c.came.from) {
      fail(STOPPED_MID_CALL);
      refused.add(c.came.id);
      log(`trail: ${c.version ?? "the newer server"} stopped (${c.exited}) soon after the move; back to ${standby.version ?? "the server before it"}`);
      current = standby;
      standby = null;
      sayToolsChanged();
      return flush();
    }
    restart(c);
  }

  // Starts c's server again, after it stopped on its own; its unanswered
  // calls get an error. A restart that fails ends up in stopped too, as one
  // more stop.
  function restart(c) {
    const now = Date.now();
    crashes.push(now);
    while (crashes.length && now - crashes[0] > CRASH_WINDOW_MS) crashes.shift();
    if (crashes.length > MAX_CRASHES) return keepsStopping(c);
    fail(STOPPED_MID_CALL);
    log(`trail: the server stopped (${c.exited}); starting it again`);
    run(c.file, c.root, c.came);
  }

  function run(file, root, came) {
    paused = true;
    const again = start(file, root);
    again.came = came;
    current = again;
    // One that is running but won't take the handshake is stopped, which
    // brings it back here.
    handshake(again).then(flush, (err) => {
      log(`trail: the server didn't start again: ${err.message}`);
      if (!again.exited) again.child.kill("SIGTERM");
    });
  }

  // A server that stopped too often. One the session moved to is refused,
  // and if the version it moved from has its own folder still beside it, the
  // session goes back to that. Otherwise the supervisor stops, as a server
  // that kept failing always did, and the calls say why: the agent's log of
  // the server keeps only its first lines.
  function keepsStopping(c) {
    const times = crashes.length;
    const from = c.came?.from;
    if (from && real(from.root) !== real(c.root) && fs.existsSync(from.file)) {
      refused.add(c.came.id);
      crashes.length = 0;
      fail(WENT_BACK(c.version ?? "the newer version", from.version ?? "the version before it"));
      log(`trail: ${c.version ?? "the newer server"} stopped ${times} times in a minute (last: ${c.exited}); back to ${from.version ?? "the version before it"}, from its own folder`);
      sayToolsChanged();
      return run(from.file, from.root, from.came);
    }
    log(`trail: the server stopped ${times} times in a minute (last: ${c.exited}); giving up`);
    fail(GAVE_UP(c.version, times), true);
    standby?.child.kill("SIGTERM");
    output.write("", () => process.exit(1));
    setTimeout(() => process.exit(1), STOP_MS);
  }

  // Calls unanswered for callMaxMs get an error, and stop holding a move
  // back.
  function giveUpOnOld() {
    const now = Date.now();
    for (const [k, call] of calls) {
      if (now - call.at < callMaxMs) continue;
      calls.delete(k);
      gaveUp.add(k);
      log(`trail: no answer to a ${call.method} call in ${Math.round(callMaxMs / 1000)}s; gave it an error`);
      write(JSON.stringify({ jsonrpc: "2.0", id: call.id, error: { code: -32603, message: NO_ANSWER } }));
    }
  }

  // Whether a server the current one names may run: inside the plugin's own
  // install, and not one that failed before. Why not, or null. A root is the
  // rooms folder in one version of the plugin (<install>/<version>/rooms), so
  // the install is two folders up from it. Paths are
  // compared as they really are: a server names its own folder by its real
  // path, which a link in the way (macOS's /var, a linked home) changes.
  function refusal(to) {
    if (!to || typeof to.root !== "string" || typeof to.engine !== "string" || !path.isAbsolute(to.root)) return "it isn't a server";
    if (!fs.existsSync(to.engine)) return "its file is missing";
    const root = real(to.root);
    const file = real(to.engine);
    if (!file.startsWith(root + path.sep)) return "it isn't inside its plugin folder";
    const here = real(current.root);
    const install = (r) => path.dirname(path.dirname(r));
    if (root !== here && install(root) !== install(here)) return "it is outside this plugin's install";
    return null;
  }

  async function poll() {
    if (!current?.ready || !quiet() || ended) return;
    asking = true;
    const c = current;
    c.child.send({ type: "swap?" }, () => {});
    const answer = await next(c, (m) => m?.type === "swap", askMs);
    asking = false;
    if (!answer || c !== current || !answer.to) return;
    const holds = Array.isArray(answer.holds) ? answer.holds.filter((h) => typeof h === "string") : [];
    if (holds.length) {
      if (holds.join() !== lastHolds) log(`trail: ${answer.to.version} is installed; waiting for ${holds.join(", ")}`);
      lastHolds = holds.join();
      return;
    }
    lastHolds = "";
    // A server naming its own version has nothing newer to move to.
    if (answer.to.version === c.version) return;
    const id = `${answer.to.engine}@${answer.to.version}`;
    if (refused.has(id)) return;
    const why = refusal(answer.to);
    if (why) {
      refused.add(id);
      return log(`trail: won't run ${answer.to.engine}: ${why}`);
    }
    if (!quiet()) return;
    await move(answer.to, id);
  }

  async function move(to, id) {
    paused = true;
    moving = true;
    const old = current;
    // Only the server last known to work is kept.
    if (standby) {
      const kept = standby;
      standby = null;
      retire(kept);
    }
    log(`trail: moving this session's server to ${to.version} (from ${old.version ?? "an unknown version"})`);
    const fresh = start(path.resolve(to.engine), path.resolve(to.root));
    fresh.came = { from: old, id };
    try {
      await handshake(fresh);
    } catch (err) {
      moving = false;
      refused.add(id);
      fresh.retired = true;
      fresh.child.kill("SIGTERM");
      log(`trail: couldn't move to ${to.version}: ${err.message}; staying on ${old.version ?? "the running version"}`);
      // The old one stopped while the new one started: start it again now.
      if (old.exited) return restart(old);
      return flush();
    }
    moving = false;
    current = fresh;
    // The old one is kept running, out of the session's way, until the new
    // one has answered a call and standbyMs has passed, or for standbyMaxMs
    // at most, then stopped. It stays connected meanwhile, as a second
    // session in the folder would.
    if (!old.exited) {
      standby = old;
      setTimeout(() => {
        old.waited = true;
        letGo(old);
      }, standbyMs).unref();
      setTimeout(() => letGo(old, true), standbyMaxMs).unref();
    }
    sayToolsChanged();
    flush();
    log(`trail: this session's server is now ${fresh.version ?? to.version}`);
  }

  // Stops the kept server once the one after it has answered a call and its
  // few minutes are up, or now.
  function letGo(kept, now = false) {
    if (standby !== kept || !(now || (kept.waited && current?.answered))) return;
    standby = null;
    retire(kept);
  }

  // The agent's side.
  let buffered = "";
  input.setEncoding("utf8");
  input.on("data", (chunk) => {
    buffered += chunk;
    let nl;
    while ((nl = buffered.indexOf("\n")) >= 0) {
      const line = buffered.slice(0, nl).replace(/\r$/, "");
      buffered = buffered.slice(nl + 1);
      fromAgent(line);
    }
  });
  input.on("end", () => {
    ended = true;
    standby?.child.stdin.end();
    if (!current) process.exit(0);
    current.child.stdin.end();
    setTimeout(() => {
      current.child.kill("SIGTERM");
      process.exit(0);
    }, STOP_MS).unref();
  });
  output.on("error", () => process.exit(0));
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.on(signal, () => {
      ended = true;
      standby?.child.kill(signal);
      current?.child.kill(signal);
      setTimeout(() => process.exit(0), STOP_MS).unref();
    });
  }

  current = start(path.resolve(engine), path.resolve(path.dirname(engine), "..", ".."));
  flush();
  setInterval(() => {
    giveUpOnOld();
    void poll().catch((err) => log(`trail: couldn't check for a newer server: ${err.message}`));
  }, Math.min(pollMs, callMaxMs)).unref();
}
