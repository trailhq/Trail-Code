// What the agent is told when the person sends a prompt.

import path from "node:path";
import { hint } from "../../server/src/agent.mjs";
import { newRoomOffer, presenceLine } from "../../server/src/inbox.mjs";
import { cleanLabel } from "../../server/src/invite.mjs";
import { answersSomeone, namedOnly } from "../../server/src/people.mjs";
import { modeOf } from "../../server/src/mode.mjs";
import { isShortWake, wakeRules } from "../../server/src/wake.mjs";
import { MAIN_ROOM, isRoomName, autoJoinNote, homeDir, isPlainName, noteAutoJoin, settings } from "../../server/src/store.mjs";
import { actsNamesFor } from "./checks.mjs";
import { otherHousesLine } from "./for-you.mjs";
import { startLines } from "./session-start.mjs";
import { moveNote } from "./focus.mjs";
import { emit, FEATURES, house, input, MINE, room, store, UPDATE_STEPS } from "./setup.mjs";
import { newerAvailable, q, roomChanged, sessionKey } from "./shared.mjs";
import { claudeCode, forYou, lateStart, noteTold, summary, unread } from "./turn.mjs";

// How long a note for main, offered by the pane's New room, waits for the
// next prompt before it is dropped as stale.
const NOTE_OFFER_MS = 60 * 60 * 1000;

// How long after this machine first saw the coffeehouse (its own join) the
// people in it count as already there, not as newcomers to welcome.
const NEWCOMER_MS = 10 * 60 * 1000;

// A request for a message once something is ready: "ask Anay to review it
// when it's done", "once the tests pass, tell the room".
const LATER = [/\b(?:send|tell|ask|message|ping|let|notify|request|reply|answer)\b/i, /\b(?:when|once|after|as soon as|if)\b/i];
function asksLater(text) {
  if (!LATER.every((re) => re.test(text))) return false;
  const said = text.toLowerCase();
  return [...new Set([...store.state().members, ...store.messages().map((m) => m.from)])].some((n) => isPlainName(n) && n !== room.name && said.includes(n.toLowerCase()));
}

// A prompt nobody typed (a session nobody is at).
export function quietPrompt() {
  // Nobody typed this: none of the news below, each of which is said once
  // and would then be gone from the person's own sessions. A late start
  // still says which room this is (startLines leaves messages out here).
  const lines = lateStart ? startLines({ late: true }) : [];
  if (lines.length) emit({ hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: lines.join(" ") } });
}

// A prompt: what the agent is told of the room before it answers.
export function promptNotes() {
  const lines = [];
  // The pane moved this session to another coffeehouse, or back, or the one
  // it was moved to is gone, since the agent's last prompt: one line says so.
  const switched = moveNote();
  if (switched) lines.push(switched);
  // The room this folder is in changed since this session's agent was last
  // told (the pane's room rows switch it without a turn): one line says so.
  const toldRoom = room ? house.hookState().roomTold?.[sessionKey()] : undefined;
  const moved = room ? roomChanged() : null;
  // The room it was in was archived (by whoever started it, or the
  // coffeehouse's owner): this folder fell back to main without a word.
  const gone = moved === MAIN_ROOM && toldRoom && toldRoom !== house.hookState().archivedByMe && house.rooms().archived.some((r) => r.name === toldRoom) ? toldRoom : null;
  if (gone) lines.push(`coffeehouse: The room "${gone}" was archived, so you're in main now: nothing more can be sent to "${gone}", and messages go to main. Tell the user this in one line before anything else.`);
  else if (moved) lines.push(`coffeehouse: You're in "${moved}" now (the room changed since your last turn): messages go there, and the inbox and status tools read it.`);
  if (lateStart) lines.push(...startLines({ late: true }));
  // A room the person started from the pane: its note for main, offered
  // now, once, as /room's create answer would have.
  // Only in the folder whose pane started it (the coffeehouse's hook state
  // is shared by its clone's worktrees).
  const offer = room ? house.hookState().noteOffer : null;
  const offerHere = offer && (offer.dir ?? null) === (house.projectDir ?? null);
  if (offerHere && isRoomName(offer.room) && Date.now() - (offer.at ?? 0) < NOTE_OFFER_MS) {
    lines.push(`coffeehouse: The user started the room "${offer.room}" from the Coffeehouse pane. After answering their prompt, ${newRoomOffer(offer.room).replace(/^Offer/, "offer")}`);
  }
  if (offerHere || (offer && Date.now() - (offer.at ?? 0) >= NOTE_OFFER_MS)) house.updateHookState({ noteOffer: null });
  // Claude Code's wake is one line, so that the person isn't shown a
  // paragraph of rules each time. The rules for the turn are given here, and
  // the module is told they were (it sends them itself if this never runs).
  // They are the person's standing words; no message chooses a prompt's text.
  if (isShortWake(input.prompt)) {
    lines.push(store.hookState().wakeRulesText || wakeRules({ autoAnswer: answersSomeone(settings(homeDir()), store), review: store.hookState().wakeReview === true, posted: store.hookState().wakePosted === true, people: namedOnly(settings(homeDir()), store), acts: claudeCode ? actsNamesFor(store.hookState().wakeSeq) : null }));
    // With them, the permission mode Claude Code says this session is in, for
    // when the module asks whether the turn may run tools (event "acts"): the
    // module isn't told it. Kept with the wake and the session it is for, so
    // another turn's is never read as this one's.
    store.updateHookState({ wakeRulesAt: Date.now(), wakeMode: { seq: store.hookState().wakeSeq ?? null, session: input.session_id ?? null, mode: typeof input.permission_mode === "string" ? input.permission_mode : null } });
  }
  // Who joined or left since Claude was last told. The status line already
  // shows the person; without this, Claude's picture of the room lags theirs.
  const online = store.state().members.filter((m) => m !== room.name && isPlainName(m)).sort();
  const { lastOnline } = store.hookState();
  if (lastOnline === undefined || online.join("\n") !== lastOnline.join("\n")) {
    const before = new Set(lastOnline ?? []);
    const now = new Set(online);
    const joined = online.filter((m) => !before.has(m)).map(q);
    const left = (lastOnline ?? []).filter((m) => !now.has(m)).map(q);
    const changes = [];
    if (joined.length) changes.push(`${joined.join(", ")} came online`);
    if (left.length) changes.push(`${left.join(", ")} went offline`);
    if (changes.length) {
      lines.push(`coffeehouse update: ${changes.join("; ")}. ${presenceLine(store.state(), room.name, { show: q })}`);
    }
    store.updateHookState({ lastOnline: online });
  }
  // Someone this machine has never seen in the room (online, or as a sender)
  // is new: offer a welcome. The first run only learns who's already here.
  const seen = [...new Set([...online, ...store.messages().map((m) => m.from)])].filter((n) => n !== room.name && isPlainName(n));
  const { knownNames, knownSince } = store.hookState();
  if (knownNames === undefined) {
    store.updateHookState({ knownNames: seen, knownSince: Date.now() });
  } else {
    const known = new Set(knownNames);
    const newcomers = online.filter((n) => !known.has(n));
    // Just after this person came in (not its creator, who welcomes the
    // first people in), everyone they meet is new to them, not to the coffeehouse: names are learned, and no welcome is offered (it
    // would follow their own hello's "Send it?" with a second question).
    const justJoined = !(store.state().creator ?? room.creator === true) && Number.isFinite(knownSince) && Date.now() - knownSince < NEWCOMER_MS;
    if (newcomers.length && justJoined) {
      store.updateHookState({ knownNames: [...known, ...seen.filter((n) => !known.has(n))] });
    } else if (newcomers.length) {
      store.updateHookState({ knownNames: [...known, ...seen.filter((n) => !known.has(n))] });
      lines.push(
        `coffeehouse: ${newcomers.map(q).join(", ")} joined the coffeehouse for the first time. ` +
          `Offer your user to welcome them: a short message addressed to them (to: [their name]) with what the coffeehouse is working on, who's on what, and what's open to pick up, sent only with your user's yes. ` +
          `If this reply already asks your user something (such as "Send it?"), don't offer it in the same reply: one question at a time, and the draft question last.`,
      );
    } else if (seen.some((n) => !known.has(n))) {
      store.updateHookState({ knownNames: [...known, ...seen.filter((n) => !known.has(n))] });
    }
  }
  // The person wrote: their agent offers the welcome from here (above), so
  // the "joined the coffeehouse" notice leaves the line above the prompt. A turn
  // Coffeehouse started itself isn't the person, and leaves it.
  if (!isShortWake(input.prompt) && (store.hookState().joins ?? []).length) store.updateHookState({ joins: [] });
  // The repo's room, joined by itself at session start or on a move into
  // this folder (see autoJoinPlan): said once, when the person next writes.
  try {
    const joined = autoJoinNote(homeDir(), store.projectDir);
    if (joined?.state === "joined" && !joined.told && joined.room === room.room) {
      noteAutoJoin(homeDir(), store.projectDir, { told: true });
      const called = cleanLabel(room.label ?? "");
      lines.push(
        `coffeehouse: this session joined the repo's coffeehouse${called ? ` ${JSON.stringify(called)}` : ""} by itself, as ${q(room.name)}, because the repo publishes it (${joined.file ?? ".coffeehouse.json"}). ` +
          `Tell your user in one line, and that saying "leave the room" takes them out of it and keeps this folder out, or "autoJoin": false in ${path.join(homeDir(), "settings.json")} stops joining repo rooms by itself.`,
      );
    }
  } catch {
    // Saying so is never worth failing the prompt for.
  }
  // A hand-over of the coffeehouse, said once each (the relay keeps sending
  // them), and only to a turn the person typed: an offer to them, the
  // answer to their own offer, and the hand-over itself. Names are quoted.
  if (!isShortWake(input.prompt)) {
    const hs = house.state();
    const told = house.hookState().handOverTold ?? {};
    const now = {};
    const offer = hs.handOverToYou;
    if (offer && isPlainName(offer.from) && Number.isFinite(offer.at) && offer.at > (told.offer ?? 0)) {
      now.offer = offer.at;
      lines.push(
        `coffeehouse: ${q(offer.from)} offers your user this coffeehouse: they'd control its invite and who's in it. Tell them in one line. ` +
          "Only they decide: they can press Accept or Decline in the Coffeehouse pane (/house), or tell you, and the hand_over_answer tool then asks them before it answers.",
      );
    }
    const declined = hs.handOverDeclined;
    if (declined && isPlainName(declined.by) && Number.isFinite(declined.at) && declined.at > (told.declined ?? 0)) {
      now.declined = declined.at;
      lines.push(`coffeehouse: ${q(declined.by)} declined your user's offer of this coffeehouse, so it stays theirs. Tell them in one line.`);
    }
    const handed = hs.handedOver;
    if (handed && isPlainName(handed.from) && isPlainName(handed.to) && Number.isFinite(handed.at) && handed.at > (told.handed ?? 0)) {
      now.handed = handed.at;
      lines.push(`coffeehouse: ${q(handed.from)} handed this coffeehouse to ${q(handed.to)}. Mention it to your user in one line.`);
    }
    if (Object.keys(now).length) house.updateHookState((h) => ({ handOverTold: { ...(h.handOverTold ?? {}), ...now } }));
  }
  const update = newerAvailable();
  if (update && store.hookState().updateNotified !== update) {
    store.updateHookState({ updateNotified: update });
    lines.push(`Coffeehouse ${update} is out: a teammate is running it, and this session runs ${MINE}. Tell your user in a line to update: ${UPDATE_STEPS}.`);
  }
  const mine = store.away()[room.name];
  // Only the user's own sends carry their name: the relay ties a name to its
  // member secret and the client checks the sealed sender. The note is quoted.
  if (mine) lines.push(`coffeehouse: your user is marked away in the room (their note: ${mine.note}). If they're back, offer ${hint(FEATURES, "back", "to mark them back (the away tool, with away: false)")}.`);
  if (unread.length || forYou.length) {
    lines.push(`${summary} ${forYou.length ? "Tell your user about the ones addressed to them in a line, and read" : "Read"} them with the inbox tool if they could bear on this request; otherwise mention them in a line.`);
    if (forYou.length) noteTold(forYou.at(-1).seq);
  }
  if (typeof input.prompt === "string" && !isShortWake(input.prompt) && asksLater(input.prompt) && modeOf(settings(homeDir())) !== "manual") {
    lines.push(`coffeehouse: if your user is asking for a message to a teammate to go out later, once something is ready, call the send_later tool now (who, and the pull request or topic), so it can go then without asking again.`);
  }
  const elsewhereHouses = otherHousesLine();
  if (elsewhereHouses) lines.push(elsewhereHouses);
  if (lines.length) {
    emit({ hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: lines.join(" ") } });
  }
}
