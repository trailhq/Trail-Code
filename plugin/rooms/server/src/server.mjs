// Coffeehouse MCP server: one per coding-agent session (Claude Code, Codex,
// Grok Build or any MCP client). It keeps this project's
// room connection open, writes incoming messages to the local store (where
// the hooks see them), gives the agent tools to start, join, send and read,
// and, for an agent it wakes itself, wakes an idle session (see wake.mjs).

// The server is split by feature area, so a change to one area touches its
// own module: the tools are in tools/ (one module per area, each with a
// register function), what they share is in context.mjs, and this file only
// wires them up and starts.

// First, so a Node too old to run the rest says so and stops.
import "./node-version.mjs";
// Then, so a review session's server stops here (review-gate.mjs).
import "./review-gate.mjs";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { experimentalWakeDeclared } from "./agent.mjs";
import { readInstall } from "./install.mjs";
import { boundPluginRoot, boundPluginVersion, pruneLatest, pruneSessions } from "./store.mjs";
import { holdsNow, newerPlugin, settle } from "./swap.mjs";
import { useEnvironmentProxy } from "./proxy.mjs";
import { FEATURES, HOST_PID, NO_FOLDER, PLUGIN_ROOT, TRAIL_VERSION, autoJoining, connection, drafted, fail, followRequestSession, home, log, server, sessionDir, signIn, standingCodeRun, store } from "./context.mjs";
import { connect, markOffline, safeFollow } from "./connection.mjs";
import { dropHouse, others } from "./houses.mjs";
import { FOR_FIRST } from "./first-todos.mjs";
import { autoJoin } from "./joining.mjs";
import { watchForWake } from "./wake-command.mjs";
import { registerBadge } from "./tools/badge.mjs";
import { registerBoard } from "./tools/board.mjs";
import { registerFeedback } from "./tools/feedback.mjs";
import { registerMessages } from "./tools/messages.mjs";
import { registerMode } from "./tools/mode.mjs";
import { registerOwner } from "./tools/owner.mjs";
import { registerReview } from "./tools/review.mjs";
import { registerRooms } from "./tools/rooms.mjs";
import { registerSignIn } from "./tools/signin.mjs";
import { pendingJoins, registerStartJoin } from "./tools/start-join.mjs";
import { registerStatus } from "./tools/status.mjs";
import { registerTodos } from "./tools/todos.mjs";
import { registerVisit } from "./tools/visit.mjs";

export { welcomeBrief } from "./tools/start-join.mjs";

// Before anything reaches the network: a proxy the environment names
// (HTTPS_PROXY and the like) is the only way out on some networks.
useEnvironmentProxy();

const existing = store.room();
if (existing) connect(existing);
// A folder in no room asks the relay about its repo only when the person
// starts a room: a lookup at every session start would tell the relay which
// repos they open.

watchForWake();

setInterval(safeFollow, 2000).unref();
pruneSessions(home);
pruneLatest(home);

// Every tool works on the session's current folder.
const tool = (name, config, handler) =>
  server.registerTool(name, config, async (args, extra) => {
    followRequestSession(extra?._meta);
    safeFollow();
    // Feedback needs no room, so it works before the folder is known.
    if (FEATURES.serverWake && !sessionDir && name !== "feedback") return fail(NO_FOLDER);
    // An agent with hooks notes each turn itself (hooks/check-inbox.mjs). One
    // without them (it can't wake an idle session either, so a tool call
    // means someone is there) is active while it uses the room's tools. An
    // agent that declares an experimental wake has hooks, whether or not the
    // person's switch reached this server (Grok passes it only to hooks).
    if (!FEATURES.wake && !experimentalWakeDeclared()) {
      try {
        store.noteTurn();
        connection?.reportTurn();
      } catch {
        // Presence is never worth failing a tool call for.
      }
    }
    return handler(args);
  });

// The tools, in the order agents have always been given them. A tool that
// isn't named here comes after these, so a new one needs no line here.
const ORDER = ["start", "make_private", "hand_over", "hand_over_answer", "rotate", "invites", "invite", "join", "read_shared_session", "message_session", "session_todos", "send", "react", "inbox", "review", "history", "status", "mode", "send_later", "auto_answer", "away", "stats", "feedback", "badge", "follow", "verify", "require_sign_in", "remove", "room", "leave"];
const defined = new Map();
const define = (name, config, handler) => {
  if (defined.has(name)) throw new Error(`the tool ${name} is defined twice`);
  defined.set(name, [config, handler]);
};
for (const register of [registerStartJoin, registerOwner, registerMessages, registerReview, registerStatus, registerMode, registerBadge, registerFeedback, registerSignIn, registerRooms, registerVisit, registerTodos, registerBoard]) register(define);
const ordered = [...ORDER.filter((name) => defined.has(name)), ...[...defined.keys()].filter((name) => !ORDER.includes(name))];
for (const name of ordered) if (!FOR_FIRST || name === "add_todos") tool(name, ...defined.get(name));

// On exit, also your other coffeehouses this session listened to or used:
// offline the same way, and the claim to listen given up, so another
// session takes it at once. (Moving folders keeps them: see tendOtherHouses.)
process.on("exit", () => {
  markOffline();
  for (const key of [...others.keys()]) dropHouse(key);
});
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => process.exit(0));
process.stdin.on("end", () => process.exit(0));

await server.connect(new StdioServerTransport());
log(`trail: project ${store.projectDir}, state in ${store.dir}`);
// The first run makes this folder's install, so it is dated when Coffeehouse
// was installed, not when the first room was joined.
try {
  readInstall(home);
} catch (err) {
  log(`trail: couldn't make this install's id: ${err.message}`);
}
// Once everything above is set up: a folder with no room joins its repo's.
if (!store.room()) autoJoin();

// Run by the supervisor (supervisor.mjs), which asks now and then whether
// this session should move to a newer version of the plugin, installed
// beside this one or over it (swap.mjs), and moves only when nothing waits
// on this server. It is told when this server is ready: started, and
// connected to its relay if the folder is in a room, so the new server is
// in the room before the old one leaves it.
const SWAP_SETTLE_MS = /^\d+$/.test(process.env.COFFEEHOUSE_SWAP_SETTLE_MS ?? "") ? Number(process.env.COFFEEHOUSE_SWAP_SETTLE_MS) : 10 * 1000;
let swapSeen = null;
let holdingSince = null;
function swapAnswer(now = Date.now()) {
  const hooks = FEATURES.serverWake ? {} : { version: boundPluginVersion(home, HOST_PID), root: boundPluginRoot(home, HOST_PID) };
  let ready;
  ({ seen: swapSeen, ready } = settle(swapSeen, newerPlugin({ version: TRAIL_VERSION, pluginRoot: PLUGIN_ROOT, hooks }), now, SWAP_SETTLE_MS));
  let holds;
  // Sends still waiting for the relay's answer, on this folder's connection
  // and those to the person's other coffeehouses: only this process would
  // hear whether they went.
  const queued = [connection, ...[...others.values()].map((o) => o.conn)].reduce((n, c) => n + (c?.pending?.size ?? 0), 0);
  ({ holds, since: holdingSince } = holdsNow({ drafted, signIn, pendingJoins, autoJoining, standingCodeRun, queued }, holdingSince, now));
  return { type: "swap", to: ready, holds };
}
if (process.send) {
  process.channel?.unref();
  process.on("message", (m) => {
    if (m?.type !== "swap?") return;
    try {
      process.send(swapAnswer(), () => {});
    } catch (err) {
      log(`trail: couldn't check for a newer version: ${err.message}`);
    }
  });
  const until = Date.now() + 8000;
  while (store.room() && !connection?.open && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
  process.send({ type: "ready", version: TRAIL_VERSION }, () => {});
}
