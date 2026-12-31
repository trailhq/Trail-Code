// What the agent is told when a session starts in a room.

import { presenceLine, roomPresence } from "../../server/src/inbox.mjs";
import { cleanLabel } from "../../server/src/invite.mjs";
import { answerFor } from "../../server/src/people.mjs";
import { startsTurns } from "./background.mjs";
import { modeOf } from "../../server/src/mode.mjs";
import { otherHouses, isRoomName, homeDir, settings } from "../../server/src/store.mjs";
import { emit, FEATURES, focused, house, room, store } from "./setup.mjs";
import { movedLine, takeMoveChange } from "./focus.mjs";
import { noteRoomTold, q } from "./shared.mjs";
import { forYou, noteTold, quiet, summary, unread } from "./turn.mjs";

// A session starts in a room: what its agent is told.
export function sessionStart() {
  const lines = startLines();
  // A session the pane moved (before a /clear, say) starts where it was
  // moved, and its agent hears so; one whose move was dropped (the
  // coffeehouse picked is gone) hears that instead.
  const change = takeMoveChange();
  if (focused) lines.unshift(movedLine({ to: focused }));
  else if (change && "gone" in change) lines.unshift(movedLine(change));
  emit({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: lines.join(" ") } });
}

// How the person's messages go out, for their agent (the send tool says the
// rest).
function modeLine() {
  const mode = modeOf(settings(homeDir()));
  const named = mode === "auto" ? [] : answerFor(settings(homeDir())).map((p) => p.name);
  const line = modeWords(mode);
  return named.length ? `${line} They chose to always allow ${named.slice(0, 20).map((n) => q(n)).join(", ")}: a message they ask you to send to those people alone goes without a draft or a question, and you tell them in one line what went out.` : line;
}
function modeWords(mode) {
  if (mode === "auto") return "Your user is in auto: send what they ask for without showing a draft or asking, then tell them in one line what went out." + (startsTurns() ? "" : " A teammate's question still waits for them: draft the answer and send it only on their yes.");
  if (mode === null && FEATURES.commands) return "Your user hasn't chosen auto or manual for messages yet: send what they ask for without asking first, and Trail shows them the message and asks.";
  if (FEATURES.commands) return "Your user is in manual: show them each message and ask before sending it, as the rooms skill says."; 
  const show = `unless they gave you the exact words, show them the exact message word for word as a quote and ask ${mode === null ? "them to pick Always allow (recommended), Allow once or Don't send" : '"Send it?"'} first, even when they asked for it.`;
  return `Your user sees every message before the send tool sends it: ${show}${mode === null ? " On Always allow, call the mode tool with auto, then send." : ""}`;
}

// What the agent is told when a session starts in a room: from SessionStart,
// or from the first prompt of a session Coffeehouse was installed in after it
// started (late: that prompt says the unread and who's online itself).
export function startLines({ late = false } = {}) {
  const { others } = roomPresence(store.state(), room.name);
  const lines = [
    FEATURES.commands
      ? `This project is in a room as ${room.name}. Teammates' Claudes can send you notes; use the rooms skill.`
      : `This project is in a room as ${room.name}. Teammates' coding agents can send you notes: read them with the inbox tool.`,
    modeLine(),
  ];
  // Which coffeehouse and which room inside it, once it has more than main.
  const inner = house.rooms().list;
  if (inner.length) {
    const called = cleanLabel(room.label ?? "");
    const joinable = inner.filter((r) => !r.joined && isRoomName(r.name)).map((r) => `"${r.name}"`);
    const also = [...(store.rid ? ['"main"'] : []), ...inner.filter((r) => r.joined && r.id !== store.rid).map((r) => `"${r.name}"`)];
    lines.push(
      `${called ? `The team room is ${JSON.stringify(called)}. ` : ""}It has rooms: your user is in "${store.roomName()}", and messages go there unless they name another room.` +
        (also.length ? ` They also follow ${also.join(", ")}.` : "") +
        (joinable.length ? ` Rooms they can join with the room tool: ${joinable.join(", ")}.` : ""),
    );
  }
  // A late start's prompt says the unread and who's online itself. With
  // nobody there, nothing is said of them, so nothing is marked told.
  if ((unread.length || forYou.length) && !late && !quiet) {
    lines.push(`${summary} Read them with the inbox tool when it fits.`);
    if (forYou.length) noteTold(forYou.at(-1).seq);
  }
  const news = quiet ? [] : store.elsewhere().filter((e) => e.unread);
  if (news.length) lines.push(`In their other rooms: ${news.map((e) => `${e.unread} new in "${e.name}"${e.forMe ? ` (${e.forMe} for you)` : ""}`).join(", ")}.`);
  if (others.length && !late) lines.push(presenceLine(store.state(), room.name, { show: q }));
  const houses = yourOtherHouses();
  if (houses.length) lines.push(`Your user's other rooms on this computer: ${houses.map((h) => JSON.stringify(h)).join(", ")}. To read, send or react in one, name it as house in the inbox, send, react or room tool; nothing there wakes this session.`);
  noteRoomTold();
  return lines;
}

// The names of the person's other coffeehouses, for the agent.
export function yourOtherHouses() {
  try {
    return otherHouses(homeDir(), room ? store : null)
      .filter((h) => !h.kind)
      .map((h) => cleanLabel(h.name))
      .filter(Boolean);
  } catch {
    return [];
  }
}
