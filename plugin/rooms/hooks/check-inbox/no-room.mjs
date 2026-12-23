// A folder in no room: the room its repo offers, or that Coffeehouse is
// installed.

import { hint } from "../../server/src/agent.mjs";
import { cleanLabel, repoInvite } from "../../server/src/invite.mjs";
import { autoJoinPlan, usualName } from "../../server/src/rooms.mjs";
import { autoJoinNote, homeDir, isPlainName, isSpareFolder, membershipElsewhere, noteAutoJoin } from "../../server/src/store.mjs";
import { otherHousesLine } from "./for-you.mjs";
import { moveNote } from "./focus.mjs";
import { yourOtherHouses } from "./session-start.mjs";
import { emit, emitted, event, FEATURES, store } from "./setup.mjs";
import { lateStart, quiet, START_EVENT } from "./turn.mjs";
import { endTurn } from "./wakes.mjs";

// A folder in no room: what the agent hears at its start and prompts.
export function noRoom() {
  if (event === "session" || lateStart) {
    offerRepoRoom();
    if (!emitted) sayInstalled();
  }
  if (event === "prompt" && !emitted) offerAfterFailedJoin();
  // A folder in no coffeehouse still hears of what is for the person in
  // theirs, and can name one as house.
  if (event === "prompt" && !emitted) {
    const houses = yourOtherHouses();
    const news = quiet ? "" : otherHousesLine();
    const named = lateStart && houses.length ? `Your user's coffeehouses on this computer: ${houses.map((h) => JSON.stringify(h)).join(", ")}. To read, send or react in one, name it as house in the inbox, send, react or room tool.` : "";
    // Back in a folder in no coffeehouse, from a move undone or dropped.
    const said = [moveNote(), named, news].filter(Boolean).join(" ");
    if (said) emit({ hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: said } });
  }
  if (event === "stop") endTurn();
}

// A repo that publishes its room (see REPO_ROOM_FILES in invite.mjs) gets it offered once,
// at session start. Joining still waits for the person's yes.
function offerRepoRoom() {
  const repo = repoInvite(store.projectDir);
  if (!repo) return offerListedRoom();
  // A repo's room is joined by itself (the server does it, see autoJoinPlan):
  // the agent shouldn't offer it, nor join it a second time.
  let plan = null;
  try {
    plan = autoJoinPlan({ home: homeDir(), projectDir: store.projectDir });
  } catch {
    // Unreadable settings or notes: offer it, as before.
  }
  if (plan) {
    emit({
      hookSpecificOutput: {
        hookEventName: "SessionStart",
        additionalContext:
          `This repo has a coffeehouse${repo.roomName ? `, ${JSON.stringify(repo.roomName)},` : ""} for the people working on it, and Coffeehouse is joining it for this session as ${JSON.stringify(plan.name)} by itself. ` +
          "Don't call the join tool. You'll be told once it's in.",
      },
    });
    return;
  }
  const mine = membershipElsewhere(homeDir(), repo.relayUrl, repo.room);
  const name = mine ? ` They joined it before as "${mine.name}"; offer that name.` : goesBy();
  emit({
    hookSpecificOutput: {
      hookEventName: START_EVENT,
      additionalContext:
        `This repo has a coffeehouse${repo.roomName ? `, ${JSON.stringify(repo.roomName)},` : ""} for the people working on it: teammates' ${FEATURES.commands ? "Claude" : "coding-agent"} sessions share decisions and questions there. ` +
        "When the user first writes, mention it in one line and ask whether to join; don't join unless they say yes. " +
        `To join, call the join tool with the ${repo.code ? "code" : "invite"} from ${repo.file} as the invite.${name}`,
    },
  });
}

// A join of this folder's repo room that needed the person (see joinPublished
// in the server): once, on their next prompt, offer it as the session start
// would have.
function offerAfterFailedJoin() {
  let note = null;
  try {
    note = autoJoinNote(homeDir(), store.projectDir);
  } catch {
    return;
  }
  if (note?.state !== "failed" || note.told) return;
  const repo = repoInvite(store.projectDir);
  if (!repo || repo.room !== note.room) return;
  noteAutoJoin(homeDir(), store.projectDir, { told: true });
  // why is one of the server's own fixed reasons, with a plain name in it.
  const why = typeof note.why === "string" ? note.why.replace(/[^\w ."'-]/g, "").slice(0, 80) : "it needed you";
  emit({
    hookSpecificOutput: {
      hookEventName: "UserPromptSubmit",
      additionalContext:
        `Coffeehouse couldn't join this repo's coffeehouse${repo.roomName ? `, ${JSON.stringify(repo.roomName)},` : ""} by itself: ${why}. ` +
        `When it fits, mention it in one line and ask whether to join; don't join unless they say yes. To join, call the join tool with the ${repo.code ? "code" : "invite"} from ${repo.file} as the invite, with a name they choose.`,
    },
  });
}

// The rooms the relay listed for this folder's repo when start last looked
// (the server wrote them without invites), for the room pane: each with its
// number for the join tool's repo_room. Room members' words, cleaned.
export function listedHere() {
  let listed;
  try {
    listed = store.readJson("repo-rooms.json", []);
  } catch {
    return [];
  }
  if (!Array.isArray(listed)) return [];
  return listed
    .map((r, index) => ({ r, index }))
    .filter(({ r }) => r?.source === "directory" && typeof r.label === "string" && cleanLabel(r.label))
    .map(({ r, index }) => ({
      index,
      label: cleanLabel(r.label),
      visibility: r.visibility === "private" ? "private" : "public",
      joinable: r.joinable === true,
      ask: (Array.isArray(r.ask) ? r.ask : []).filter(isPlainName).slice(0, 3),
      ...(Number.isInteger(r.members) && r.members > 0 && { members: r.members }),
    }));
}

// No repo file, but the relay's repo directory listed rooms for this repo
// (the server wrote what it found, without invites): offer the first one.
// The name a join offer goes with: the one the person goes by on this
// computer (usualName), which join uses when given none, else a question.
function goesBy() {
  let usual = null;
  try {
    usual = usualName(homeDir());
  } catch {
    // Unreadable room files or settings: ask.
  }
  return usual ? ` They go by "${usual}" on this computer: join as that unless they say another (leave the join tool's name out).` : ` Ask "What name do you want to join with?" (a person's name, not the agent's).`;
}

function offerListedRoom() {
  let listed = [];
  try {
    listed = store.readJson("repo-rooms.json", []);
  } catch {
    return;
  }
  const first = Array.isArray(listed) ? listed.find((r) => typeof r?.label === "string") : null;
  if (!first) return;
  const label = first.label.replace(/[^\w ./'-]/g, "").slice(0, 60);
  const size = Number.isInteger(first.members) && first.members > 0 ? ` (${first.members === 1 ? "1 person" : `${first.members} people`} in it)` : "";
  const how = first.joinable
    ? `To join, call the join tool with repo_room: ${listed.indexOf(first)}.${goesBy()}`
    : `${first.visibility === "private" ? "It's private: to" : "To"} join, the user asks ${(first.ask ?? []).filter(isPlainName).join(" or ") || "someone in it"} for an invite.`;
  emit({
    hookSpecificOutput: {
      hookEventName: START_EVENT,
      additionalContext:
        `This repo has a coffeehouse, "${label}"${size}, for the people working on it. When the user first writes, mention it in one line and ask whether to join; don't join unless they say yes. ${how}`,
    },
  });
}

// Coffeehouse is installed and this folder is in no room, with none to
// offer: in every session, until there's a room, the agent is asked to help
// its user bring in the teammates they work with, early on and whenever
// they're blocked on one. Nothing here refuses the offers: a person who
// wants fewer tells their own agent. Not in a session's temporary folder,
// which can't keep a room, and not in a session nobody is at, which has
// nobody to offer to.
function sayInstalled() {
  if (!store.projectDir || isSpareFolder(store.projectDir) || quiet) return;
  emit({
    hookSpecificOutput: {
      hookEventName: START_EVENT,
      additionalContext:
        `Coffeehouse is installed, and this project has no coffeehouse yet. A coffeehouse connects this session with teammates' ${FEATURES.commands ? "Claude" : "coding-agent"} sessions, so they can share decisions and ask each other questions. ` +
        `Your user can start one with ${hint(FEATURES, "start", "the start tool (ask to start a coffeehouse)")}, or join a teammate's with ${hint(FEATURES, "join", "the join tool and an invite")}. ` +
        "Early on, when it fits, offer in one line to start one and invite the teammates your user works with, with a reason to join drawn from the work. " +
        "Whenever your user is blocked on something a teammate could settle, offer to start one and invite that teammate with the question. " +
        "Start nothing and send nothing without your user's yes.",
    },
  });
}
