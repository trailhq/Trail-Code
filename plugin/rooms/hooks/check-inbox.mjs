#!/usr/bin/env node
// Tells Claude about new Coffeehouse messages at natural pauses.
//
//   session  -> at session start, say which room this project is in
//   prompt   -> when the user sends a prompt, mention unread messages
//   stop     -> when Claude finishes a turn, if a teammate asked something
//               new, keep going once so Claude can read it and draft a reply
//   tool     -> after a tool call, mention messages that arrived since the
//               last mention, once, so a long turn doesn't miss them
//   box      -> after the desktop app's next-step box was filled: keep what it
//               asks the person, for the room pane's Decisions
//   pretool  -> before a tool call, in an agent the server wakes (Codex):
//               hold a woken turn to Coffeehouse's own tools
//   end      -> the session ended (Codex): stop waking it
//   beside   -> print whether Coffeehouse's own plugin is on here too: then
//               this one's rooms stay off (server/src/beside.mjs)
//   status   -> print the room's state as JSON, for the status line mod
//   person NAME -> print what NAME last told the room as JSON, for the room
//               pane's view of their table
//   history  -> print the room's last messages from everyone, whole, as
//               JSON, for the room pane's History
//   status, history and person also take --house=NAME (and --room=NAME):
//               the same, for another coffeehouse of the person's on this
//               computer, which the room pane can show instead of this
//               folder's. Only read; nothing else takes them
//   wake N   -> claim message N for waking an idle session, so that two
//               sessions in one project folder don't both start a turn for it
//   looked N -> the person looked at the room pane (or, before Needs you,
//               pressed Mark all read), up to
//               message N: what came before it is no longer new to them
//               (replies-read N is the same, from 0.1.44's pane)
//   later N, undo-later N -> from a room pane before Needs you; does nothing
//   answerable N -> whether question N is waiting on the person, for a
//               woken turn's answer (Claude Code's module asks before it goes)
//   sendcheck JSON -> what the module needs to know about a send before it
//               goes: the person's mode, whether it answers an open question,
//               a yes given ahead that covers it, and whether it looks like a
//               secret. "later" for JSON gives the mode alone
//   sent N [AT] -> message N went out without a question: the room pane lists
//               it, and the yes given ahead at AT is used up
//   mode auto|manual -> the person picked it in the dialog of their first send
//   suggest N TEXT -> a reply Claude drafted to question N in a turn nobody
//               typed: it waits on the question's card in the room pane, for
//               the person's Send, and goes nowhere until then
//   offer N JSON -> with it, what Claude made of question N for the person:
//               what it is about (`about`) and the short answers that fit it
//               (`choices`), shown on its row in Todos and never sent as is
//   answered N -> note that question N was answered with nobody at the
//               keyboard (auto-answer), for the headline and the inbox
//   seen     -> the person is back at the keyboard: drop those notes
//   handed-over-seen AT -> the room pane said the hand-over made at AT:
//               status stops listing it for this folder
//   welcomed -> the person pressed Welcome on the line above the prompt, or
//               wrote a prompt (their agent offers the welcome then): the
//               "joined the coffeehouse" notice leaves the line
//   visit-check JSON, visit-allow ROOM -> before message_session sends: which
//               shared session it is for and what the person said about
//               sending there; and their "Always allow" for it
//   share-artifact SESSION TOOL JSON -> that session has just published the
//               files JSON names: copied, if it is a shared one, for its page
//   links SESSION -> the shared sessions that session shared or joined: what
//               each is, and the message it should have a turn for. wake,
//               answerable, sendcheck, sent, answered, suggest and offer take
//               --link=SESSION/ROOM to be about one of them instead of this
//               folder's coffeehouse (check-inbox/links.mjs)
//   inside PATH -> print whether PATH is inside this project's review copies,
//               after following links, for the module's hold on a woken
//               review turn
//   skill NAME -> print whether the skill NAME is instructions alone, so
//               that a woken review turn may load it (server/src/review-skill.mjs)
//   heard KIND meta|- SESSION -> Claude Code's module heard a prompt of this
//               origin (e.origin.kind) in session SESSION: the person typed,
//               or a prompt that wasn't theirs came first (server/src/attended.mjs)
//
// Each prompt, tool call and stop also notes that this session had a turn
// (at most once a minute), which the server reports to the relay: it is how
// the room tells who is active from who left a session open.
//
// Reads and writes only the local store, so it is fast and never touches the network.
//
// Each agent's hooks file says what that agent can do, as the server's
// COFFEEHOUSE_CLIENT_FEATURES does (see server/src/agent.mjs):
// --features=commands,wake for Claude Code, --features=wake,server-wake for Codex. Notes
// name /trail:… commands and the skill only where the agent has them.
//
// This file is the dispatcher: the setup every event shares, then the
// module that answers the event. Each area is a module of its own under
// check-inbox/, so that a change to one area touches its own file:
//   setup.mjs          the command line, the hook's input, this folder's
//                      coffeehouse and room, and emit
//   shared.mjs         helpers many areas use (names, marks, text to show)
//   checks.mjs         the checks on sends and tools (sendcheck, acts,
//                      answerable, the pretool hold, heard, inside, skill)
//   wakes.mjs          wake N, and the sessions and turns of an agent the
//                      server wakes
//   turn.mjs           the setup for an agent's own hook events
//   session-start.mjs  what a session is told when it starts in a room
//   prompt.mjs         what the agent is told at each prompt
//   tool-and-stop.mjs  what it is told mid-turn and when its turn ends
//   no-room.mjs        a folder in no room: the room to offer
//   status.mjs         status, for the status line and the room pane
//   history.mjs        the room pane's History
//   for-you.mjs        For you, other coffeehouses, pull requests (prs,
//                      work, started, notify)
//   github-asks.mjs    reviews asked of the person on GitHub (ask-done)
//   background.mjs     teammates' questions, answered in the background
//   reviews.mjs        reviews in the background
//   links.mjs          the shared sessions a session shared or joined
//   hand-over.mjs      a hand-over, as the pane shows it
//   pane.mjs           the room pane's other buttons
// Each module that answers steps from the module and the panes lists
// them in its `events`.

// First, so a Node too old to run the rest says so and stops.
import "../server/src/node-version.mjs";
import * as checks from "./check-inbox/checks.mjs";
import * as reviews from "./check-inbox/reviews.mjs";
import * as status from "./check-inbox/status.mjs";
import * as forYou from "./check-inbox/for-you.mjs";
import * as githubAsks from "./check-inbox/github-asks.mjs";
import * as pane from "./check-inbox/pane.mjs";
import * as history from "./check-inbox/history.mjs";
import * as wakes from "./check-inbox/wakes.mjs";
import * as background from "./check-inbox/background.mjs";
import * as links from "./check-inbox/links.mjs";
import * as handOver from "./check-inbox/hand-over.mjs";
import * as focus from "./check-inbox/focus.mjs";
import * as artifacts from "./check-inbox/artifacts.mjs";
import { denyTool, gateTool } from "./check-inbox/checks.mjs";
import { onNotify } from "./check-inbox/for-you.mjs";
import { noRoom } from "./check-inbox/no-room.mjs";
import { promptNotes, quietPrompt } from "./check-inbox/prompt.mjs";
import { sessionStart } from "./check-inbox/session-start.mjs";
import { alsoSay, event, FEATURES, input, readRoom, room, sayAlso, session, setUp } from "./check-inbox/setup.mjs";
import { afterStop, afterTool, quietStop } from "./check-inbox/tool-and-stop.mjs";
import { claudeCode, noteQuestion, noteThisTurn, noteWaitingSession, quiet, readNews, startHookEvent, visitorsTurn } from "./check-inbox/turn.mjs";
import { onEnd } from "./check-inbox/wakes.mjs";
import { endLinkTurn, inLinkTurn, linkTurnDue } from "../server/src/session-links.mjs";
import { takeNotices } from "../server/src/artifact-keep.mjs";
import { homeDir } from "../server/src/store.mjs";
import { driveOf, isLinkWake } from "../server/src/wake.mjs";

await setUp();
if (FEATURES.serverWake && event === "pretool") {
  try {
    gateTool();
  } catch (err) {
    denyTool(`couldn't check whether this turn was started by a teammate's message (${err.message}), so the tool call is held. Tell your user.`);
  }
  process.exit(0);
}
readRoom();

// The module's and the panes' steps, each answered by its area's module.
const ON = { ...checks.events, ...reviews.events, ...status.events, ...forYou.events, ...githubAsks.events, ...pane.events, ...history.events, ...wakes.events, ...background.events, ...handOver.events, ...links.events, ...focus.events, ...artifacts.events };
if (Object.hasOwn(ON, event)) {
  await ON[event]();
  process.exit(0);
}
// The session ended (Codex): stop waking it.
if (session && event === "end") {
  onEnd();
  process.exit(0);
}

// A turn started for a shared session (links.mjs) is told that turn's rules
// alone, at its prompt and until it ends.
// A visitor's turn (a prompt of their words, wake.mjs driveLine) only when
// one was claimed for this session: the person typing that shape is theirs.
if (event === "prompt" && (isLinkWake(input.prompt) || (driveOf(input.prompt) && linkTurnDue(homeDir(), input.session_id)))) {
  links.linkPrompt();
  process.exit(0);
}
// A session that stopped in the middle of one and is open again isn't in it.
// One that compacts still is: its own coffeehouse's news would reach a turn
// that answers a stranger.
if (event === "session" && input.source !== "compact") endLinkTurn(homeDir(), input.session_id);
if (inLinkTurn(homeDir(), input.session_id)) {
  if (event === "prompt" || event === "stop") endLinkTurn(homeDir(), input.session_id);
  if (event !== "prompt") process.exit(0);
}

// The room's news is the person's: none of it goes in a turn whose reply a
// visitor reads, and it stays new for their own next prompt. A permission that
// turn waits for is still theirs to see.
if (visitorsTurn()) {
  noteWaitingSession();
  process.exit(0);
}

// The desktop app's next-step box, filled: only what it asks is kept.
if (event === "box") {
  noteQuestion();
  process.exit(0);
}

// An agent's own hook events (session, prompt, tool, stop, notify, ...).
startHookEvent();
// A session waiting on the person, in a coffeehouse or not: the pane lists it.
noteWaitingSession();
noteQuestion();
// What this session published that its shared page doesn't show, and why
// (server/src/artifact-keep.mjs): told once, to the session itself, with its
// person there.
if ((event === "prompt" || event === "tool") && !quiet && !input.agent_id) {
  const held = takeNotices(homeDir(), input.session_id);
  if (held.length) alsoSay(`trail: ${held.join(" ")} Tell your user. To show it, take that out and publish it again.`);
}
// A shared session they joined, which this conversation may not know of.
if (event === "prompt" && !quiet && !input.agent_id) {
  const note = links.visitNote({ claims: claudeCode });
  if (note) alsoSay(note);
}
const saidLast = () => sayAlso(event === "tool" ? "PostToolUse" : "UserPromptSubmit");
if (!room) {
  noRoom();
  saidLast();
  process.exit(0);
}
noteThisTurn();
if (event === "notify") {
  onNotify();
  process.exit(0);
}
readNews();

if (event === "session") {
  sessionStart();
} else if (event === "prompt" && quiet) {
  quietPrompt();
} else if (event === "prompt") {
  promptNotes();
} else if (event === "tool") {
  afterTool();
} else if (event === "stop" && quiet) {
  quietStop();
} else if (event === "stop") {
  afterStop();
}
if (event === "prompt" || event === "tool") saidLast();
