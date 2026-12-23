// Waking a session for a message, and the sessions and turns of an agent
// the server wakes (Codex, Grok; see server/src/wake.mjs).

import { answersSomeone, actsFor, actsForNames } from "../../server/src/people.mjs";
import { asksToAnswer } from "../../server/src/mode.mjs";
import { notPostedFor, reviewAsksWaiting } from "../../server/src/review.mjs";
import { nobodyThere } from "../../server/src/attended.mjs";
import { noteWakeSince, STALE_SESSION_MS, WAKE_MARK, dropSession, liveSessions } from "../../server/src/wake.mjs";
import { claimMemberWake, forgetAgentSession, homeDir, pruneAgentSessions, settings, wakeClaimRoom } from "../../server/src/store.mjs";
import { wakeSince } from "./checks.mjs";
import { lateReview } from "./reviews.mjs";
import { claimLinkWake } from "./links.mjs";
import { AGENT, args, emit, input, link, room, session, store } from "./setup.mjs";

function onWake() {
  if (link) return claimLinkWake(link, link.sid, Number(args[1]));
  emit(claim(Number(args[1])));
}

// The events this module answers, for check-inbox.mjs to look up.
export const events = { wake: onWake };

export function onEnd() {
  forgetSession();
  forgetAgentSession(homeDir(), session);
}

// --- An agent the server wakes (see the top of check-inbox.mjs and wake.mjs) ---

// A session starts: it can be woken, and has no turn running. Sessions not
// used for a day (closed without saying so) are forgotten, with the folders
// saved for them.
export function startSession() {
  const now = Date.now();
  store.updateHookState((h) => {
    const sessions = { ...liveSessions(h.sessions, now), [session]: now };
    const kept = (map) => Object.fromEntries(Object.entries(map ?? {}).filter(([id]) => id in sessions));
    return { sessions, turns: { ...kept(h.turns), [session]: { state: "idle", at: now } }, unattended: kept(h.unattended), reviewing: kept(h.reviewing), agents: ofAgent(kept(h.agents)) };
  });
  pruneAgentSessions(homeDir(), STALE_SESSION_MS, now);
}

// Every hook event marks its session as the one used last, so the wake goes
// to the session the person is working in, and a session dropped after a
// wake couldn't reach it comes back. A tool call also keeps a running turn
// running: a turn is taken as over only once its hooks have gone quiet (see
// STALE_TURN_MS in wake.mjs), so a long turn isn't woken and held mid-way.
export function touchSession() {
  store.updateHookState((h) => {
    const now = Date.now();
    const turn = h.turns?.[session];
    return {
      sessions: { ...h.sessions, [session]: now },
      agents: ofAgent(h.agents),
      ...(turn?.state === "running" && { turns: { ...h.turns, [session]: { ...turn, at: now } } }),
    };
  });
}

// The folder's record of which agent each session is, with this session's:
// its server wakes only its own agent's sessions (see wake.mjs). Every event
// writes it, so a session recorded before agents were named gets its name at
// its next hook. Hooks that give no agent leave the record as it is.
function ofAgent(agents) {
  return AGENT ? { ...agents, [session]: AGENT } : agents;
}

// A turn starts. It is the wake's when a wake is on its way to this session
// and the turn's text carries the mark, or has no text at all (fails closed:
// only a turn that plainly started from the person keeps every tool). A turn
// carrying the mark with no wake on its way is held too: a teammate can't
// write a turn's text, so only the person could have typed it. A woken turn
// may send answers only if auto-answer is on now, whatever it was at the wake.
export function startTurn() {
  const text = typeof input.prompt === "string" ? input.prompt : "";
  const autoAnswer = answersSomeone(settings(homeDir()), store);
  const now = Date.now();
  store.updateHookState((h) => {
    const pending = h.pendingWake?.session === session ? h.pendingWake : null;
    const woken = pending ? text.trim() === "" || text.includes(WAKE_MARK) : text.includes(WAKE_MARK);
    const answers = pending?.mode === "answer" && autoAnswer;
    return {
      sessions: { ...h.sessions, [session]: now },
      agents: ofAgent(h.agents),
      turns: { ...h.turns, [session]: { state: "running", at: now } },
      unattended: { ...h.unattended, [session]: woken ? (answers ? "answer" : "draft") : "person" },
      // Only the turn of a wake that was for a review request may review.
      reviewing: { ...h.reviewing, [session]: Boolean(woken && pending?.review === true) },
      ...(woken && pending && { pendingWake: null }),
    };
  });
}

export function endTurn() {
  if (!session) return;
  const now = Date.now();
  store.updateHookState((h) => ({
    sessions: { ...h.sessions, [session]: now },
    agents: ofAgent(h.agents),
    turns: { ...h.turns, [session]: { state: "idle", at: now } },
    unattended: { ...h.unattended, [session]: null },
    reviewing: { ...h.reviewing, [session]: false },
  }));
}

function forgetSession() {
  store.updateHookState((h) => dropSession(h, session));
}

// The first session to claim a message wakes for it; the others see it taken.
// `sid`: the session that claims it. One that nobody is at must be refused
// before the claim is written, so that another session still wakes for it.
export function claim(seq, sid = args[3] ?? "", rules = typeof args[2] === "string" && args[2] ? args[2] : null) {
  if (!Number.isInteger(seq) || seq < 1) throw new Error(`coffeehouse: wake needs a message number, got ${args[1]}`);
  // Refused before anything is written: the person's own session still wakes.
  if (!room || nobodyThere(homeDir(), sid)) {
    return { claimed: false, review: false };
  }
  // Under the folder's lock, so two sessions can't both claim it.
  // With the claim, the rules Claude Code's module wrote for the turn it is
  // about to start, for the prompt hook to give it. Its own words, never a
  // message's.
  // The person's own claim, across their folders, inside the folder's: a
  // session of theirs in another folder may have woken for it already.
  // `review`: whether the message is a review request still waiting, which
  // alone makes the turn a review turn (decided here, from the store).
  const asked = reviewAsksWaiting(store).find((m) => m.seq === seq);
  const review = Boolean(asked);
  // A review of the person's own pull request, posted on GitHub: its turn
  // suggests what to do with it, and never runs tools for anyone.
  const posted = !review && !notPostedFor(store.messages().find((m) => m.seq === seq), store.messages(), room.name);
  let claimed = false;
  store.updateHookState((h) => {
    // One asked for in words may be known as a request only after a newer
    // message's wake: the person's own claim then decides alone.
    // So may a question left by an agent's turn that ran tools for others.
    const left = seq <= (h.wakeSeq ?? 0) && h.leftClaimed !== seq && actsForNames(settings(homeDir()), store).length > 0 && asksToAnswer(store, settings(homeDir())).some((m) => m.seq === seq);
    if (seq <= (h.wakeSeq ?? 0) && !lateReview(asked) && !left) return null;
    const wakeSeq = Math.max(seq, h.wakeSeq ?? 0);
    // One that started the turn it was left by is claimed already: again, once.
    claimed = claimMemberWake(homeDir(), wakeClaimRoom(store), seq, Date.now(), store.messages().find((m) => m.seq === seq)?.ts) || (left && seq === h.wakeSeq);
    // With the claim, the first message the turn will be shown as new, for
    // when the module asks whether the turn may run tools (event "acts").
    if (!claimed) return { wakeSeq };
    // What kind of turn an agent's is, settled here with its rules: one given
    // the rules for words only never runs tools, whoever writes while it runs.
    const since = Math.min(wakeSince() ?? seq, seq);
    const runs = !left && !review && !posted && args[4] !== "words" && actsFor(settings(homeDir()), store, { home: homeDir(), since }) !== null;
    return { wakeSeq, ...(left && { leftClaimed: seq }), wakeRulesText: rules, wakeReview: review, wakePosted: posted, wakeKind: runs ? "acts" : "words", wakeSinces: noteWakeSince(h.wakeSinces, seq, runs ? since : null) };
  });
  return { claimed, review: claimed && review };
}

// An older question taken along with a claimed one, answered in the same go:
// the person's own claim, across their folders.
export const claimAlso = (m) => claimMemberWake(homeDir(), wakeClaimRoom(store), m.seq, Date.now(), m.ts);
