// The setup for an agent's own hook events: who is there, whether the turn
// is the person's, and what is new for this session.

import { declaredFeatures } from "../../server/src/agent.mjs";
import { noteSessionFresh, nobodyThere } from "../../server/src/attended.mjs";
import { driveOf, isShortWake } from "../../server/src/wake.mjs";
import { keepLauncher } from "../status-line.mjs";
import { bindAgentSession, homeDir, inVisitorTurn, noteSessionStarted, noteVisitorTurn, sessionStarted } from "../../server/src/store.mjs";
import { boxFilled, promptedIn } from "../../server/src/questions.mjs";
import { noteTrace } from "../../server/src/session-traces.mjs";
import { clearWaiting, noteWaiting, waitingKind } from "../../server/src/waiting.mjs";
import { WOKEN_TOOLS } from "../../server/src/wake.mjs";
import { heldAs, inThisTurn, noteWokenAnswer } from "./checks.mjs";
import { trackAsks } from "./for-you.mjs";
import { AGENT, claudePid, DECLARED, event, FEATURES, input, MINE, session, store } from "./setup.mjs";
import { notInBackground, q, sessionKey } from "./shared.mjs";
import { startSession, startTurn, touchSession } from "./wakes.mjs";

// What the hooks set up for an agent's own events (session, prompt, tool,
// stop, notify, ...), past the module's and the panes' steps, for the
// modules that answer them; set in check-inbox.mjs's order.
export let startKey, lateStart, START_EVENT, claudeCode, quiet;
export let unread, forMe, askCtx, readUpTo, forYou, asks, senders, summary;

// Whether this turn answers a visitor to a session shared with Trail, whose
// prompt says whose words it is (src/share/visitor-turn.ts). One that
// compacts midway still does.
export function visitorsTurn() {
  const visitor = event === "prompt" && driveOf(input.prompt) !== null;
  if (!claudePid) return visitor;
  if (event === "prompt" || (event === "session" && input.source !== "compact")) noteVisitorTurn(homeDir(), claudePid, visitor);
  return inVisitorTurn(homeDir(), claudePid);
}

// The session's binding, the late start, whether anybody is there, and
// the turn's start, before anything is read for it.
export function startHookEvent() {
  // Which folder this session is in, for the server: Codex starts it from a
  // background process in another folder, and names the session in requests.
  if (session && (event === "session" || event === "prompt")) bindAgentSession(homeDir(), session, store.projectDir, Date.now(), AGENT, MINE);
  // An agent's own status line (Grok Build's [ui.status_line]) runs a command
  // at a fixed path; point it at this copy of the plugin. Only that agent's
  // hooks do, so a Claude Code or Codex session in the same home doesn't
  // re-point it at its own copy.
  if (event === "session" && declaredFeatures(DECLARED).includes("status-command")) {
    try {
      keepLauncher(homeDir());
    } catch {
      // The status line keeps its last launcher; the session goes on.
    }
  }
  if (session && event === "session") startSession();
  // Coffeehouse installed (or reloaded) in a session already running, with
  // /reload-plugins: Claude Code ran no SessionStart for it, so its first
  // prompt says what the session's start would have (see sessionStarted).
  startKey = typeof input.session_id === "string" && input.session_id ? input.session_id : claudePid;
  lateStart = false;
  if (startKey && (event === "session" || event === "prompt")) {
    try {
      // Only a prompt the person typed: a wake's turn leads with its own rules.
      lateStart = event === "prompt" && !isShortWake(input.prompt) && !sessionStarted(homeDir(), startKey);
      if (event === "session" || lateStart) noteSessionStarted(homeDir(), startKey);
    } catch {
      // Saying it late is never worth failing the hook for.
      lateStart = false;
    }
  }
  START_EVENT = event === "session" ? "SessionStart" : "UserPromptSubmit";
  // Nobody at this Claude Code session (a scheduled task, a -p or SDK run, a
  // session another agent started, until the person types in it; see
  // server/src/attended.mjs): messages don't interrupt it, mid-turn or at its
  // end, and it marks nothing told that the person hasn't been told. Unknown
  // is today's behaviour. Codex and Grok name themselves and keep theirs.
  claudeCode = !AGENT && !FEATURES.serverWake;
  if (claudeCode && event === "session" && input.source === "startup") {
    try {
      noteSessionFresh(homeDir(), input.session_id);
    } catch {}
  }
  quiet = false;
  if (claudeCode && ["session", "prompt", "tool", "stop"].includes(event)) {
    try {
      quiet = nobodyThere(homeDir(), input.session_id);
    } catch {
      quiet = false;
    }
  }
  if (session && event === "prompt") startTurn();
  if (session && event === "tool") {
    touchSession();
    noteWokenAnswer();
  }
}

// A Claude Code session that waits on the person (a permission, a question),
// for the room pane's Decisions in any session on this computer
// (server/src/waiting.mjs), in or out of a coffeehouse: its notification
// notes it, and what it does after takes it off: the tool it asked for
// running, a prompt, the end of its turn. Only Claude Code's: its
// notifications are the ones read here. Never worth failing a hook for.
export function noteWaitingSession() {
  if (AGENT || FEATURES.serverWake) return;
  const sid = typeof input.session_id === "string" ? input.session_id : null;
  if (!sid) return;
  try {
    if (event === "notify") {
      const kind = waitingKind(input.notification_type, input.message);
      if (!kind) return;
      const chat = /^local_[A-Za-z0-9-]{1,64}$/.test(process.env.CLAUDE_CODE_HOST_SESSION_ID ?? "") ? process.env.CLAUDE_CODE_HOST_SESSION_ID : null;
      noteWaiting(homeDir(), { session: sid, kind, message: input.message, folder: store.projectDir, chat, pid: claudePid });
    } else if (event === "tool") {
      // Only the tool it asked for: another that ran beside the prompt (a
      // parallel call, a subagent's) leaves it waiting.
      clearWaiting(homeDir(), sid, { tool: typeof input.tool_name === "string" ? input.tool_name : "" });
    } else if (["session", "prompt", "stop"].includes(event)) {
      clearWaiting(homeDir(), sid);
    }
  } catch {
    // The pane lists one fewer, or one too many until its time is up.
  }
}

// A message this session sent to the room, kept by its number there, so its
// answer can say which conversation asked (server/src/session-traces.mjs). One
// to another team room has its number there, and isn't kept.
export function noteSentFrom() {
  if (AGENT || event !== "tool" || !store.room()) return;
  const tool = String(input.tool_name ?? "");
  const asked = input.tool_input ?? {};
  if (!WOKEN_TOOLS.test(tool) || !tool.endsWith("__send") || asked.house) return;
  const sent = JSON.stringify(input.tool_response ?? "").match(/Sent as #(\d+)/);
  if (!sent) return;
  try {
    noteTrace(homeDir(), { house: store.room().room, room: asked.room || store.roomName(), seq: Number(sent[1]), session: input.session_id, chat: process.env.CLAUDE_CODE_HOST_SESSION_ID, folder: store.projectDir });
  } catch {
    // The answer says less about where it was asked; it still comes.
  }
}

// What this session last asked the person, for the todo it works on
// (server/src/questions.mjs). Only in the desktop app, whose chats the pane
// can name. The app's box has a hook of its own (box, for its one tool), so
// that no other tool call has to start Node to look for it.
export function noteQuestion() {
  if (AGENT || FEATURES.serverWake || input.agent_id) return;
  const chat = process.env.CLAUDE_CODE_HOST_SESSION_ID;
  try {
    if (event === "prompt") promptedIn(homeDir(), chat, String(input.prompt ?? ""));
    else if (event === "box") boxFilled(homeDir(), chat, input.tool_input);
  } catch {
    // The todo says less about its session; the turn goes on.
  }
}

// Which turn this is, and that this session had one.
export function noteThisTurn() {
  // Which kind of turn this is, for what it is told of and may answer.
  if (event === "prompt" && claudeCode && store.room()) {
    const h = store.hookState();
    const kind = isShortWake(input.prompt) ? h.wakeKind ?? null : null;
    if (kind || h.agentTurn) store.updateHookState({ agentTurn: kind ? { session: input.session_id ?? null, kind } : null });
  }
  if (event === "prompt" || event === "tool" || event === "stop") {
    try {
      // A tool call or stop in a turn a wake started isn't the person's. Grok
      // runs no prompt hook for that turn, so noteTurn can't tell from its text;
      // the wake still on its way to this session says so (see heldAs).
      const woken = event !== "prompt" && session && ["draft", "answer"].includes(heldAs(store.hookState()));
      if (!woken) store.noteTurn({ session: typeof input.session_id === "string" ? input.session_id : null, prompt: event === "prompt" ? String(input.prompt ?? "") : null });
    } catch {
      // Presence is never worth failing a hook for.
    }
    try {
      trackAsks();
    } catch {
      // For you's note is never worth failing a hook for.
    }
  }
}

// What is new for this session, read once for the event's answer.
export function readNews() {
  unread = notInBackground(store.unread());
  // Only messages meant for me (store.forMe) interrupt: the tool and stop hooks
  // and the wake. The rest wait for a prompt, where the summary counts them.
  forMe = notInBackground(store.unreadForMe());
  // Questions I'm asked, not every question I see while following the room.
  askCtx = store.forMeContext();
  readUpTo = store.state().readSeq;
  forYou = newForMe("toldFor");
  asks = forYou.filter((m) => store.askedOfMe(m, askCtx));
  // A session seen for the first time starts from the shared read mark: what
  // was read before it started isn't news to it.
  if (askCtx && hookStateOr() && !Number.isInteger(hookStateOr().toldFor?.[sessionKey()])) noteTold(readUpTo, ["toldFor", "stopToldFor"]);
  senders = [...new Set(unread.map((m) => q(m.from)))].join(", ");
  summary =
    (unread.length ? `${unread.length} unread Trail message(s) from ${senders}` : "Trail") +
    (forYou.length ? `, addressed to you: ${named(forYou)}.${elsewhereNote(forYou)}` : ", none addressed to you.");
}

// Found on 2026-12-10: Anay's note to Rushabh (#686, a tell) never reached
// the session Rushabh was using. The person's sessions in one folder, and in
// its worktrees, share one read mark, and another of them read the inbox, so
// every other session's hooks counted it as read and said "none addressed to
// you". So each session keeps its own mark of how far its agent has been told
// of messages addressed to the person, whoever read them: a note, a question
// or an answer.
const TOLD_KEEP = 100;
// Two marks per session: `toldFor`, what the agent was told of at a prompt or
// mid-turn; `stopToldFor`, what the stop hook kept it going for, which it
// does once per message even if it was told mid-turn. Reading the inbox moves
// both. Hook state that can't be read gives no news (the pretool check reads
// it again, and fails closed on its own).
export function hookStateOr() {
  try {
    return store.hookState();
  } catch {
    return null;
  }
}
function toldUpTo(which = "toldFor") {
  const t = hookStateOr()?.[which]?.[sessionKey()];
  return Number.isInteger(t) ? t : store.state().readSeq;
}
export function noteTold(seq, which = ["toldFor"]) {
  const key = sessionKey();
  if (!Number.isInteger(seq) || !hookStateOr()) return;
  store.updateHookState((h) => {
    const changes = {};
    for (const w of which) if (seq > (h[w]?.[key] ?? -1)) changes[w] = Object.fromEntries(Object.entries({ ...(h[w] ?? {}), [key]: seq }).sort((a, b) => b[1] - a[1]).slice(0, TOLD_KEEP));
    return Object.keys(changes).length ? changes : null;
  });
}
// What this session's agent hasn't been told of yet (by `which` mark), meant
// for me: unread, or addressed to me and read in another session.
export function newForMe(which) {
  if (!askCtx) return [];
  const from = toldUpTo(which);
  // One already answered for the person isn't news: the pane says what went.
  const me = store.room()?.name;
  const answered = new Set(store.messages().filter((m) => m.from === me && m.reply_to && !m.passed && !m.status).map((m) => m.reply_to));
  const addressed = notInBackground(store.messages().filter((m) => m.seq > from && store.forMe(m, { ...askCtx, followAll: false })));
  return [...new Map([...forMe.filter((m) => m.seq > from), ...addressed].map((m) => [m.seq, m])).values()].filter((m) => !answered.has(m.seq) && inThisTurn(m)).sort((a, b) => a.seq - b.seq);
}
// Each by its number and sender, never its text: the agent reads it with the
// inbox tool (or history, once another session has read it).
export const named = (list) => list.map((m) => `#${m.seq} from ${q(m.from)} (${m.kind === "ask" ? "a question" : m.kind === "answer" ? "an answer" : "a note"})`).join(", ");
export const elsewhereNote = (list) => {
  const read = list.filter((m) => m.seq <= readUpTo);
  return read.length ? ` ${read.map((m) => `#${m.seq}`).join(" and ")} ${read.length === 1 ? "was" : "were"} read in another of your user's sessions, so the inbox tool won't show ${read.length === 1 ? "it" : "them"} as new: read ${read.length === 1 ? "it" : "them"} with the history tool.` : "";
};
