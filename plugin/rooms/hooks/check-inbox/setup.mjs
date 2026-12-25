// check-inbox.mjs's setup, shared by every event: the command line, the
// hook's input, and this folder's coffeehouse and room.

import path from "node:path";
import { fileURLToPath } from "node:url";
import { agentTag, clientFeatures } from "../../server/src/agent.mjs";
import { cleanLabel } from "../../server/src/invite.mjs";
import { besideCoffeehouse } from "../../server/src/beside.mjs";
import { bringRooms } from "../../server/src/old-home.mjs";
import { inReviewSession } from "../../server/src/review-session.mjs";
import { MAIN_ROOM, Store, findHouse, forgetFocus, otherHouses, roomNameFrom, agentSessionDir, bindSession, boundProjectDir, homeDir, hookProjectDir, packageVersion, sessionFocus } from "../../server/src/store.mjs";

// The step and its number (wake N, answered N), without the --features and
// --agent flags. --agent names the agent whose sessions these are, the same
// as its server's COFFEEHOUSE_AGENT (see server/src/agent.mjs).
const flag = process.argv.slice(2).find((a) => a.startsWith("--features="));
const agentFlag = process.argv.slice(2).find((a) => a.startsWith("--agent="));
// The room pane showing another coffeehouse of the person's (see `looking`).
export const houseFlag = process.argv.slice(2).find((a) => a.startsWith("--house="));
export const roomFlag = process.argv.slice(2).find((a) => a.startsWith("--room="));
// A step for a shared session this session is linked to, not for its folder's
// coffeehouse: --link=SESSION/ROOM (see links.mjs).
const linkFlag = process.argv.slice(2).find((a) => a.startsWith("--link="));
export const args = process.argv.slice(2).filter((a) => a !== flag && a !== agentFlag && a !== houseFlag && a !== roomFlag && a !== linkFlag);
export const AGENT = agentTag(agentFlag?.slice("--agent=".length));
export const DECLARED = { COFFEEHOUSE_CLIENT_FEATURES: flag ? flag.slice("--features=".length) : process.env.COFFEEHOUSE_CLIENT_FEATURES };
export const FEATURES = clientFeatures({ ...DECLARED, COFFEEHOUSE_EXPERIMENTAL_WAKE: process.env.COFFEEHOUSE_EXPERIMENTAL_WAKE });

// check-inbox.mjs itself, which these modules are part of: the steps it
// starts in the background run it again, and the plugin is its folder's
// parent.
export const SCRIPT = fileURLToPath(new URL("../check-inbox.mjs", import.meta.url));
// The rooms' folder in the plugin, and the version of what they speak.
export const PLUGIN_ROOT = path.resolve(path.dirname(SCRIPT), "..");
export const MINE = packageVersion(path.join(PLUGIN_ROOT, "server"));
export const event = args[0];
// Whether this run has answered already (see emit): a session's start says
// one thing, not two.
export let emitted = false;
const fromMod = ["heard", "status", "history", "wake", "background", "replies-read", "looked", "shown", "later", "undo-later", "suggest", "offer", "answerable", "sendcheck", "sent", "take-okay", "return-okay", "mode", "answer-for", "stop-answer-for", "acts", "answered", "seen", "welcomed", "handed-over-seen", "rooms", "publish", "unlist", "inside", "skill", "review-start", "review-run", "switch", "look", "prs", "guide", "share-context", "started", "cleared", "ask-done", "note-offer", "work", "clear-sent", "clear-move", "links", "focus", "share-allow", "share-wait"].includes(event);
// What every event shares, set by setUp() in check-inbox.mjs's order;
// `room` is read after the pretool hold (readRoom).
// `link` is the shared session of --link, as links.mjs reads it.
export let input, session, claudePid, bound, folderHouse, looking, link, house, store, room;
// The pane can move this session to another coffeehouse of the person's (see
// focusSession): focused is that coffeehouse's folder, else null, and
// ownHouse stays the coffeehouse of the folder the session works in (the
// same as folderHouse when it wasn't moved).
export let focused, ownHouse;
// --house=NAME, for the focus step: the coffeehouse to move to.
export const houseNamed = houseFlag?.slice("--house=".length) ?? "";

// The setup every event needs, in the order it always ran: the hook's
// input (not for the module's and the panes' steps), rooms of an older
// home adopted, the session, its folder's coffeehouse and room, and the
// session's binding to its folder.
export async function setUp() {
  // A review session (server/src/review-session.mjs) is not in a coffeehouse:
  // nothing is joined, offered or told, before any store is opened. Only the
  // module's events expect an answer, and it is the empty one; status says
  // only that this is a review session, so the module draws no line.
  if (inReviewSession()) {
    if (fromMod) process.stdout.write(event === "status" ? '{"reviewSession":true}\n' : "{}\n");
    await exit();
  }
  // Nor does a session that has Coffeehouse's own plugin on (beside.mjs). The
  // module asks once, as its session starts.
  const beside = besideCoffeehouse();
  if (beside || event === "beside") {
    if (fromMod || event === "beside") process.stdout.write(event === "beside" ? `${JSON.stringify({ beside })}\n` : "{}\n");
    await exit();
  }
  input = fromMod ? {} : JSON.parse((await readStdin()) || "{}");
  bringRooms(homeDir());
  // The session's folder, as its hooks see it: the one it's in now, wherever
  // it moved (see hookProjectDir). Recorded for the MCP server, which may have
  // been started in another one (see bindSession, bindAgentSession).
  // An agent the server wakes (Codex, see server/src/wake.mjs): its hooks name
  // its sessions, say when their turns run, and hold a woken turn to
  // Coffeehouse's own tools. The hold comes first and fails closed: if it
  // can't read what it needs, the tool call is denied.
  session = FEATURES.serverWake && typeof input.session_id === "string" && input.session_id ? input.session_id : null;
  claudePid = /^\d+$/.test(process.env.CLAUDE_PID ?? "") ? process.env.CLAUDE_PID : null;
  bound = claudePid ? boundProjectDir(homeDir(), claudePid) : session ? agentSessionDir(homeDir(), session) : null;
  // The coffeehouse this folder is in, and the room inside it this folder is
  // in right now: everything below reads and marks that room. Only it wakes or
  // interrupts a session; the other rooms followed are counted (see elsewhere).
  // The room pane runs this too, with no cwd: it reads the folder the hooks
  // recorded for its session, the one the MCP server follows and sends from,
  // so a message or a ✓ it sends names a room the server has. A session that
  // moved into a folder with a room of its own (a worktree of a repo that
  // publishes one) left the folder it started in, and a pane still reading
  // that one named rooms the server didn't know. The pane never records one.
  //
  // The person can move a session to another coffeehouse of theirs from the
  // pane (see focusSession): then that coffeehouse's folder is used instead,
  // for everything below, while ownHouse stays the folder the session works
  // in, which is what gets recorded for it.
  const ownFolder = fromMod && bound ? bound : hookProjectDir(process.env, input.cwd, bound);
  // A new Claude Code process starts in its folder's own coffeehouse: its
  // process id may have been an earlier one's, which its pane moved.
  if (claudePid && event === "session" && input.source === "startup") forgetFocus(homeDir(), claudePid);
  focused = claudePid ? sessionFocus(homeDir(), claudePid) : null;
  folderHouse = new Store(homeDir(), focused ?? ownFolder);
  ownHouse = focused ? new Store(homeDir(), ownFolder) : folderHouse;
  // The room pane can show another coffeehouse of the person's instead
  // (--house=NAME, found by name as the tools find it, and --room=NAME for one
  // of its rooms they're in; else its main room, as the tools take it). For
  // reading it (status and history), and for Clear on its Sent for you, Done
  // on your own message in its For you, and Done on a message to the whole
  // room there (cleared), and an answer opened there (shown): lists and notes
  // on this computer. Nothing is sent, and no folder's current room moves.
  const LOOKS = ["status", "history", "clear-sent", "clear-move", "cleared", "shown"];
  looking = houseFlag && LOOKS.includes(event) ? await lookAt(houseFlag.slice("--house=".length), roomFlag?.slice("--room=".length)) : null;
  link = linkFlag ? await linkTo(linkFlag.slice("--link=".length)) : null;
  house = looking ? looking.house : link ? link.store : folderHouse;
  store = looking ? looking.store : link ? link.store : house.room() ? house.current() : house;
  // With the version of the plugin these hooks run from: the session's local
  // server tells the relay which code made each event, and moves to these
  // files when they are newer than its own (see bindSession).
  if (process.env.CLAUDE_PID && !fromMod) bindSession(homeDir(), process.env.CLAUDE_PID, focused ? ownHouse.projectDir : store.projectDir, MINE, PLUGIN_ROOT, process.env.COFFEEHOUSE_HOOK_SEEN);
}

export function readRoom() {
  room = store.room();
}

// Another coffeehouse to show, for --house: { name, house, store }. One not
// found (not the person's, left, or turned off) says why and stops here.
async function lookAt(named, roomNamed) {
  const here = folderHouse.room() ? folderHouse.current() : null;
  const found = findHouse(otherHouses(homeDir(), here), named);
  if (!found.house) {
    emit({ why: found.why });
    await exit();
  }
  const there = found.house.store;
  const name = roomNameFrom(roomNamed ?? "");
  const inner = name && name !== MAIN_ROOM ? there.rooms().list.find((r) => r.name === name && r.joined) : null;
  return { name: cleanLabel(found.house.name) || "another room", house: there, store: inner ? there.inner(inner.id) : there };
}

// The shared session a step names, only for a session linked to it and a step
// that has one; anything else stops here with nothing done.
async function linkTo(named) {
  const STEPS = ["wake", "answerable", "sendcheck", "sent", "answered", "suggest", "offer", "share-wait"];
  const [sid, id] = named.split("/");
  const { linksFor } = await import("../../server/src/session-links.mjs");
  const { linked } = await import("./links.mjs");
  const mine = STEPS.includes(event) ? linksFor(homeDir(), sid).find((l) => l.room === id) : null;
  const found = mine && linked(homeDir(), mine);
  if (found) return { ...found, sid };
  emit({ why: "this session isn't in that shared session" });
  await exit();
}

export function emit(obj) {
  emitted = true;
  const said = obj.hookSpecificOutput;
  if (also && said) {
    said.additionalContext = [also, said.additionalContext].filter(Boolean).join(" ");
    also = null;
  }
  process.stdout.write(JSON.stringify(obj));
}

// Ends this run, once whoever reads it has all that was printed. A pipe takes
// only so much at a time (64 KB), the rest waits for the reader, and
// process.exit drops what still waits: a big room's status reached the café
// cut short, and it drew an empty room. Always awaited, and never comes back.
// A reader that has gone ends the run too.
export function exit() {
  return new Promise(() => process.stdout.write("", () => process.exit(0)));
}

// Something to tell the agent whatever else this event says: with it, or, if
// that is nothing, by itself (sayAlso, once the event is done).
let also = null;
export function alsoSay(text) {
  also = [also, text].filter(Boolean).join(" ");
}
export function sayAlso(hookEventName) {
  if (also) emit({ hookSpecificOutput: { hookEventName } });
}

async function readStdin() {
  if (process.stdin.isTTY) return "";
  let data = "";
  for await (const chunk of process.stdin) data += chunk;
  return data;
}
