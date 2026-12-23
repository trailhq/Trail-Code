// Teammates' questions for Claude Code's module to answer in the background
// (hooks/background.ts), so no message starts a turn in the person's session.

import { answersAsker, actsInSession } from "../../server/src/people.mjs";
import { ASKS_AT_ONCE, backgroundPrompt } from "../../server/src/background.mjs";
import { asksToAnswer, passedOn } from "../../server/src/mode.mjs";
import { ASKED_HOLD_MS, homeDir, settings } from "../../server/src/store.mjs";
import { args, emit, room, store } from "./setup.mjs";
import { notInBackground, suggestedOpen } from "./shared.mjs";
import { claim, claimAlso } from "./wakes.mjs";

// A question left open this long after it was read is answered even though
// it is no longer new.
const LEFT_OPEN_MS = 3 * 60 * 1000;

// Whether messages start turns here as they always have: in a coffeehouse
// agent's session, which is there to answer and has a Coffeehouse folder of
// its own. The person's own sessions are never started for one.
export const startsTurns = () => actsInSession(homeDir());

// The questions the person's Claude may reply to in the background, oldest
// first: open ones put to them, new or (in auto) read and left, less reviews,
// what is with the person already, and what has a draft waiting.
export function backgroundAsks(now = Date.now()) {
  if (!room) return [];
  const s = settings(homeDir());
  const open = store.pending().toAnswer;
  const drafted = suggestedOpen(open);
  const isNew = new Set(store.unreadForMe().map((m) => m.seq));
  const left = new Set(asksToAnswer(store, s, now).filter((m) => now - (m.ts ?? 0) > LEFT_OPEN_MS).map((m) => m.seq));
  return notInBackground(
    store.messages().filter(
      (m) =>
        m.kind === "ask" && open.includes(m.seq) && (isNew.has(m.seq) || left.has(m.seq)) && !m.review && !m.askedReview && !(m.mayAskReview && now - m.mayAskReview < ASKED_HOLD_MS) && !drafted.has(m.seq) && !passedOn(store, m.seq),
    ),
  );
}

// Takes the newest question (args[1]) and the others waiting with it for this
// session (args[2]), so no other session of the person's answers them too,
// and says what to ask Claude. `sends`: whether a reply to that one may go
// without the person; else it is kept as a draft on its card.
function onBackground() {
  const seq = Number(args[1]);
  const sid = args[2] ?? "";
  const asks = backgroundAsks();
  if (!asks.some((m) => m.seq === seq) || !claim(seq, sid, null).claimed) return emit({ asks: [] });
  const mine = asks.filter((m) => m.seq === seq || (m.seq < seq && claimAlso(m))).slice(-ASKS_AT_ONCE);
  const s = settings(homeDir());
  emit({ asks: mine.map((m) => ({ seq: m.seq, sends: answersAsker(s, store, m) })), prompt: backgroundPrompt(mine, store.messages(), room.name) });
}

export const events = { background: onBackground };
