// The room's state as JSON, for the status line and the room pane.

import path from "node:path";
import { agentName } from "../../server/src/agent.mjs";
import { firstWords, headlineItems, needsYou, newMessages, roomPresence } from "../../server/src/inbox.mjs";
import { cleanLabel } from "../../server/src/invite.mjs";
import { rememberHouseName } from "../../server/src/house-name.mjs";
import { namedOnly, actsFor, actsForNames, listedHere, mayName } from "../../server/src/people.mjs";
import { answersHere, asksToAnswer, isPublished, modeOf, sentForYou } from "../../server/src/mode.mjs";
import { notPostedFor, reviewAsksWaiting, reviewOf } from "../../server/src/review.mjs";
import { reviewLines } from "../../server/src/review-runs.mjs";
import { isJustMe } from "../../server/src/just-me.mjs";
import { publishedHere } from "../../server/src/rooms.mjs";
import { sessionQuestions } from "../../server/src/questions.mjs";
import { tracesIn } from "../../server/src/session-traces.mjs";
import { waitingSessions } from "../../server/src/waiting.mjs";
import { readFeed } from "../../server/src/feed.mjs";
import { boardView } from "../../server/src/board.mjs";
import { boardOf } from "../../server/src/board-files.mjs";
import { sharedLists } from "../../server/src/shared-lists.mjs";
import { MAIN_ROOM, PENDING_MS, closesAsk, homeDir, isPlainName, settings, shares } from "../../server/src/store.mjs";
import { anyLinks } from "../../server/src/session-links.mjs";
import { onStaging, testBatch } from "../../server/src/test-version.mjs";
import { wakeSince } from "./checks.mjs";
import { allOtherHouses, otherHousesNews, prsDue, wasCleared, whoseMove, workNow } from "./for-you.mjs";
import { reviewsAsked } from "./github-asks.mjs";
import { handOverStatus } from "./hand-over.mjs";
import { sharedSessions } from "./links.mjs";
import { lateReview, markToStart, reviewsNow } from "./reviews.mjs";
import { PLUGIN_ROOT, emit, focused, house, looking, room, store } from "./setup.mjs";
import { ownHouseName } from "./focus.mjs";
import { heardHere } from "./history.mjs";
import { furthest, shownAnswers } from "./marks.mjs";
import { readFrom } from "./read-from.mjs";
import { backgroundAsks, startsTurns } from "./background.mjs";
import { ago, MAX_QUESTIONS, notInBackground, personBadge, readable, suggestedOpen, unsigned, whole } from "./shared.mjs";

// How long a question read in one session is left to it before another, idle
// one is woken to answer it (auto).
const LEFT_OPEN_MS = 3 * 60 * 1000;
// How many messages sent without a question the room pane lists.
const SENT_SHOWN = 5;

function onStatus() {
  printStatus();
}

// The events this module answers, for check-inbox.mjs to look up.
export const events = { status: onStatus };

// The room this folder could join, for the line outside a room: the one its
// repo publishes, else the first one the relay's directory listed for the
// repo (see offerListedRoom). Null when there is none; never an invite.
function roomOffered() {
  try {
    if (isJustMe(store.projectDir)) return null;
    // Its name too, cleaned, for the line to say whose coffeehouse it is.
    const published = publishedHere(store.projectDir);
    if (published) return { kind: "repo", ...(cleanLabel(published.roomName ?? "") && { name: cleanLabel(published.roomName) }) };
    const listed = store.readJson("repo-rooms.json", []);
    const first = Array.isArray(listed) ? listed.find((r) => typeof r?.label === "string") : null;
    return first ? { kind: "repo", ...(cleanLabel(first.label) && { name: cleanLabel(first.label) }) } : null;
  } catch {
    return null;
  }
}

// People seen in the room for the first time, for the "joined the room"
// notice: each name once, ever, so a reconnect is not a join, and my own
// other sessions (my name) never are. The first read only learns who is
// already here, with whoever the prompt hook already knew (knownNames), so
// nobody who was in the room before this version counts as new.
function noteJoins(online, now = Date.now()) {
  const JOIN_SHOWN_MS = 8 * 60 * 60 * 1000;
  const JOINS_MAX = 5;
  const seenNow = [...new Set([...online, ...store.messages().map((m) => m.from)])].filter((n) => n !== room.name && isPlainName(n));
  const h = store.hookState();
  if (!Array.isArray(h.joinSeen)) {
    store.updateHookState((c) => (Array.isArray(c.joinSeen) ? null : { joinSeen: [...new Set([...seenNow, ...(c.knownNames ?? [])])], joins: [] }));
    return { joined: [], everSeen: seenNow.length };
  }
  const known = new Set(h.joinSeen);
  const fresh = seenNow.filter((n) => !known.has(n));
  if (fresh.length) {
    store.updateHookState((c) => {
      const had = new Set(c.joinSeen ?? []);
      const added = fresh.filter((n) => !had.has(n));
      if (!added.length) return null;
      // Only someone online now joined just now; a name first seen on an old
      // message is only learned.
      const joins = [...(c.joins ?? []), ...added.filter((n) => online.includes(n)).map((name) => ({ name, at: now }))].slice(-JOINS_MAX);
      return { joinSeen: [...had, ...added], joins };
    });
  }
  const after = store.hookState();
  return {
    joined: (after.joins ?? []).filter((j) => isPlainName(j?.name) && Number.isFinite(j.at) && now - j.at < JOIN_SHOWN_MS),
    everSeen: (after.joinSeen ?? []).length,
  };
}

// Every session of the person's waiting on them, as the pane shows it.
function agentsWaiting(now = Date.now()) {
  try {
    return waitingSessions(homeDir(), now).map((w) => ({ ...w, ago: ago(now - w.at), minutes: Math.max(0, Math.round((now - w.at) / 60000)) }));
  } catch {
    return [];
  }
}

// What each session of the person's last asked them, for their todos.
function questionsAsked(now = Date.now()) {
  try {
    const all = sessionQuestions(homeDir(), now).map((x) => ({ ...x, ago: ago(now - x.at) }));
    return all.length ? { sessionQuestions: all } : {};
  } catch {
    return {};
  }
}

// Which session of the person's sent each of their messages in the room shown.
function tracesHere() {
  try {
    const traces = tracesIn(homeDir(), room.room, store.roomName());
    return traces.length ? { traces } : {};
  } catch {
    return {};
  }
}

// Todos and what waits on the person from outside Coffeehouse, as their own
// tools left them in the feed folder (server/src/feed.mjs), for the pane's
// Todos and Decisions. Absent when the folder is empty or missing.
// In a staging room, only the list Trail keeps on this computer (`ownOnly`).
function feedFor(ownOnly, now = Date.now()) {
  try {
    const own = readFeed(homeDir(), undefined, { ownOnly });
    if (!own) return {};
    const both = ownOnly ? { sources: [], todos: [], done: [] } : sharedLists(homeDir(), now);
    const done = [...(own.done ?? []), ...both.done].sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
    const f = { sources: [...own.sources, ...both.sources], todos: [...own.todos, ...both.todos], decisions: own.decisions, ...(done.length && { done }) };
    const since = (t) => ({ ago: ago(Math.max(0, now - t)), minutes: Math.max(0, Math.round((now - t) / 60000)) });
    return {
      feed: {
        sources: f.sources.map((s) => ({ ...s, ...since(s.updatedAt), ...(s.decisionsAt ? { decisionsAgo: since(s.decisionsAt).ago } : {}) })),
        todos: f.todos,
        ...(f.done && { done: f.done }),
        decisions: f.decisions.map((d) => (d.at ? { ...d, ...since(d.at) } : d)),
      },
    };
  } catch {
    return {};
  }
}

// The house's boards (server/src/board.mjs), for the pane's tab of them. A
// session someone shared has none, nor a house on a relay from before it.
function boardHere() {
  try {
    const board = house.sharedKind() ? null : boardOf(house);
    return board ? { board: boardView(board) } : {};
  } catch {
    return {};
  }
}

// Whether any session here shared or joined a session: the module then asks
// what this one is linked to (links.mjs), and otherwise doesn't.
function hasLinks() {
  return anyLinks(homeDir()) ? { hasLinks: true } : {};
}

// This person's reviews in sessions of their own: this coffeehouse's from the
// last day, and the ones going on in any other. Absent when there are none.
function reviewsFor(roomId) {
  const lines = reviewLines(homeDir(), roomId);
  return lines.length ? { reviews: lines } : {};
}

// What waits on the person from outside any room: said in every folder.
// `moves` and `names`: whose move in the room this folder is in, and who is there.
// In a staging room, that is the person's own sessions alone: what else waits on
// them is real, and everything there is made up. `test`: the test version this
// is, for the pane to say.
function waitsNow(moves = null, names = []) {
  const waiting = agentsWaiting();
  const staging = onStaging(store);
  const listed = feedFor(staging);
  const test = testBatch(path.dirname(PLUGIN_ROOT));
  return { ...(waiting.length && { agentsWaiting: waiting }), ...questionsAsked(), ...listed, ...(staging ? {} : reviewsAsked({ moves, feed: listed.feed, names })), ...(test && { test }) };
}

function printStatus() {
  prsDue();
  const sessions = sharedSessions(homeDir());
  if (!room) {
    // Outside a room the line says Coffeehouse is here: the folder (what a
    // person hides the line for), and whether its repo has a room to join.
    // And every coffeehouse of the person's, the ones of this folder's repos
    // first, for the pane to move the session to one (rule 3 holds in a
    // folder of repos with no coffeehouse of its own too).
    const news = otherHousesNews();
    const all = allOtherHouses();
    // justMe: a repo Trail is on in just for them, where nothing asks them to
    // share, this line included.
    emit({ inRoom: false, dir: store.projectDir ?? null, offer: roomOffered(), ...(store.projectDir && isJustMe(store.projectDir) && { justMe: true }), ...(news.length && { otherHouses: news }), ...(all.length && { houses: all }), ...reviewsFor(null), ...hasLinks(), ...(sessions && { sessions }), ...waitsNow(), readFrom: readFrom() });
    return;
  }
  const s = store.state();
  // A question the person already answered is not still new, however far
  // back the read mark is (see newMessages).
  const newOnes = newMessages(store);
  const ctx = store.forMeContext();
  const unread = notInBackground(newOnes);
  const forMe = notInBackground(newOnes.filter((m) => store.forMe(m, ctx)));
  const waitingReviews = reviewAsksWaiting(store);
  const latest = unread.at(-1);
  const pending = store.pending();
  const plain = (name) => (isPlainName(name) ? name : "a teammate");
  const bySeq = new Map(store.messages().map((m) => [m.seq, m]));
  // The questions waiting on me: the ones that need me, in red, and the ones
  // I set aside (Later), still open but no longer pressing.
  // Set aside (Later) is gone: Needs you replaced it, and old state from it
  // must not hide a question.
  const needs = pending.toAnswer;
  // What still needs the person, with their own reaction on each.
  const reactions = store.reactionsBySeq();
  const need = notInBackground(needsYou(store));
  const mineOn = (seq) => (reactions.get(seq) ?? []).find((r) => r.who === room.name)?.what ?? null;
  const NEEDS_MAX = 8;
  // Replies Claude drafted while nobody was at the keyboard, by question.
  const drafts = suggestedOpen(pending.toAnswer);
  const asked = (seqs) =>
    seqs
      .map((seq) => bySeq.get(seq))
      .filter(Boolean)
      .slice(0, MAX_QUESTIONS)
      .map((m) => ({ seq: m.seq, from: plain(m.from), body: readable(unsigned(m.body)), ago: ago(Date.now() - m.ts), ...personBadge(plain(m.from)), ...(drafts.has(m.seq) ? { draft: drafts.get(m.seq) } : {}) }));
  // What came in since the person last pressed Mark all read, questions to
  // me among it: nothing waits on the person, so a question is new until
  // they look, like any message. Replies to me first, then the rest.
  const fresh = newSinceLooked(new Set());
  const freshSet = new Set(fresh.map((m) => m.seq));
  // An answer is news until the person had it in front of them, or marked it,
  // or a later one to the same question, On it or Done.
  const shown = shownAnswers(store);
  const marked = store.messages().filter((m) => m.from !== room.name && Number.isInteger(m.reply_to) && mineOn(m.seq));
  const replies = fresh.filter((m) => m.replyToMe && !shown.has(m.seq) && !marked.some((x) => x.reply_to === m.reply_to && x.seq >= m.seq));
  const others = (s.members || []).filter((m) => m !== room.name && isPlainName(m));
  const { joined, everSeen } = noteJoins(others);
  const moves = markToStart(whoseMove([room.name, ...others], { others: true }));
  // For you as the pane lists it, by room: what the line above the prompt
  // says is for the person is what they find there. A question (or a pull
  // request to review) waits on their answer; the rest is for them to read.
  const yoursIn = (name) => moves.yours.filter((x) => (x.room ?? MAIN_ROOM) === name);
  const asksMe = (x) => x.kind === "answer" || x.kind === "review";
  const said = (x) => firstWords(x.pr ? x.line : x.body);
  // What the person said they're on (👀) no longer leads the line. Newest
  // first, as the room numbers its messages.
  const yoursHere = yoursIn(store.roomName())
    .filter((x) => mineOn(x.seq) !== "seen")
    .sort((a, b) => b.seq - a.seq);
  const mine = settings(homeDir());
  const leftOpen = asksToAnswer(store, mine).filter((m) => Date.now() - (m.ts ?? 0) > LEFT_OPEN_MS).at(-1);
  const work = workNow();
  emit({
    inRoom: true,
    // The room pane's History with it, so that the pane starts one Node for
    // both, and what it was all read from (read-from.mjs).
    heard: heardHere(),
    readFrom: readFrom(),
    // Whether a turn started for a message may answer it here, and how the
    // person's messages go out: "auto", "manual", or null until they choose.
    autoAnswer: answersHere(mine, store),
    // The people answered without the person when it isn't everyone
    // (people.mjs). Absent when there are none, and from a script before them.
    ...(namedOnly(mine, store) && { answerFor: namedOnly(mine, store) }),
    // The people tools may run for while the person is away, and whether a
    // turn woken now would be for them alone. Absent when there are none.
    ...(actsForNames(mine, store).length && { actsFor: actsForNames(mine, store) }),
    ...(actsFor(mine, store, { home: homeDir(), since: wakeSince() }) && { acts: true }),
    mode: modeOf(mine),
    // The person's own sessions on this computer that wait on them for a
    // permission or a choice (server/src/waiting.mjs), longest first, for
    // the pane's Decisions. Absent when none does, and from an older script.
    ...waitsNow(moves, others),
    // What everyone in the house sees on its Board. Absent from an older script.
    ...boardHere(),
    // What answers for the person here, for the pane's Rules: the people
    // always allowed who count here (people.mjs), the teammates who could be
    // named, and whether a repo publishes this coffeehouse (where answering
    // everyone waits for a yes of its own). Absent from an older script.
    rules: {
      people: listedHere(mine, store),
      nameable: others.filter((n) => mayName(store, n)),
      published: isPublished(store),
    },
    ...reviewsFor(room.room),
    ...tracesHere(),
    // In auto, the newest question put to the person that some session read
    // and left unanswered a while: it wakes an idle session once.
    openAsk: leftOpen ? { seq: leftOpen.seq, from: plain(leftOpen.from), agent: agentName(leftOpen.client) } : null,
    // What went out without a question in the last day, newest first.
    // The count is of them all: the pane lists the newest few.
    sentForYouCount: sentForYou(store).length,
    sentForYou: sentForYou(store).slice(0, SENT_SHOWN).map((m) => ({ seq: m.seq, to: (Array.isArray(m.to) ? m.to : []).filter(isPlainName), body: whole(m.body), ago: ago(Date.now() - m.ts) })),
    name: room.name,
    // What the room pane calls this room, so a person in two rooms can tell
    // them apart: its own name when it has one (a repo's published name, a
    // separate room's purpose), else this folder's name. Cleaned and cut
    // short, as any label from an invite or a repo file.
    roomName: houseName(),
    // Everyone in the room this session is in, me first: who is active, idle
    // or offline. In main that is the whole coffeehouse; `apart` counts the
    // members of the coffeehouse who aren't in this room.
    ...roomMembers(),
    // By name, what each teammate is good for and doing now, from their
    // pull requests (server/src/people-work.mjs). Absent for anyone not
    // linked to GitHub yet.
    ...(work ? { work } : {}),
    folder: cleanLabel(path.basename(store.projectDir ?? "")) || null,
    // The rooms inside this coffeehouse: the one this folder is in ("main"
    // for its first), what is new in the others it follows (a question put
    // to me there first), and the ones it could join. Empty lists while the
    // coffeehouse has only main.
    room: store.roomName(),
    // The room this folder was in when someone archived it, until the pane
    // has said so (and moved the folder to main).
    archivedFrom: house.archivedCurrent(),
    // Whether I already told main about the room this folder is in (its
    // note, or any message of mine there naming it): the line stops asking.
    // A private room is never told to main.
    toldMain: store.rid ? currentPrivate() || toldMainAbout(store.roomName()) : false,
    roomsKept: house.rooms().supported,
    // main's newest message, for the pane's glimpse of it; the other rooms
    // carry theirs in `rooms`.
    ...(() => {
      const last = lastSaid(house);
      return last ? { mainLast: last } : {};
    })(),
    // `forYou`: how many items For you lists from that room, the count the
    // line gives it. `ask`: an unread question there, only one For you lists.
    // `newest` and `newestForMe`: the newest message there, and the newest
    // unread one for me, which a toast is for (elsewhereToasts).
    elsewhere: store
      .elsewhere()
      .map((e) => {
        const yours = yoursIn(e.name);
        const listed = e.ask && yours.some((x) => x.seq === e.ask.seq || String(x.key ?? "").startsWith(`seq:${e.ask.seq}|`));
        return { name: e.name, unread: unseen(e.id ? house.inner(e.id) : house), forMe: e.forMe, newest: e.newest, newestForMe: e.newestForMe, needsYou: needsYou(e.id ? house.inner(e.id) : house).length, forYou: yours.length, ask: listed ? { from: plain(e.ask.from), quote: firstWords(e.ask.body) } : null };
      })
      .sort((a, b) => Boolean(b.ask) - Boolean(a.ask) || b.forYou - a.forYou || b.needsYou - a.needsYou || b.forMe - a.forMe || b.unread - a.unread),
    // private: only its members see it. keyless: this device holds no key
    // for it yet, so its messages can't be read or sent here.
    rooms: house.rooms().list.map((r) => ({
      name: r.name,
      joined: Boolean(r.joined),
      here: r.id === store.rid,
      people: (r.members ?? []).filter(isPlainName).length,
      by: plain(r.createdBy),
      at: Number.isFinite(r.lastTs) ? r.lastTs : 0,
      // The newest message there, for the pane's glimpse; only in a room
      // this folder can read.
      ...(() => {
        const last = r.joined && r.keyed !== false ? lastSaid(house.inner(r.id)) : null;
        return last ? { last } : {};
      })(),
      ...(r.visibility === "private" && { private: true, ...(r.keyed === false && { keyless: true }) }),
    })),
    // What is for me in my other coffeehouses on this computer, kept apart
    // from `elsewhere` (that one is this coffeehouse's rooms, which the pane
    // switches between). Absent when nothing is, and from an older script.
    ...(() => {
      const news = otherHousesNews();
      return news.length ? { otherHouses: news } : {};
    })(),
    // Every other coffeehouse, quiet ones too, for the pane's switcher (its
    // name in the top row). Absent when there is none, and from an older
    // script: then the name opens the café, as it did.
    ...(() => {
      const all = allOtherHouses();
      return all.length ? { houses: all } : {};
    })(),
    // The coffeehouse shown, when the pane asked for another one (--house):
    // its name as the switcher has it. This folder's own when absent.
    ...(looking && { lookingAt: looking.name }),
    ...hasLinks(),
    // The pane moved this session to the coffeehouse shown (moved), and the
    // one of the folder it works in, by name, to go back to: absent when
    // that folder is in none.
    ...(focused &&
      (() => {
        const own = ownHouseName();
        return { moved: true, ...(own && { ownHouse: own }) };
      })()),
    // A coffeehouse made for a session the person shared: the pane offers
    // to close it. `share` is that session, and `visit` the one this is when
    // someone else shared it; `sessions` is every one of both.
    ...(shares(homeDir()).some((x) => x.room === room.room) && { shared: true }),
    ...(looking && sessions && { share: sessions.shared.find((x) => x.house === looking.name), visit: sessions.visiting.find((x) => x.house === looking.name) }),
    ...(sessions && { sessions }),
    connected: Boolean(s.connected),
    others,
    // Who came into the room for the first time, and when: the line above
    // the prompt says so once, with Welcome, until pressed or the next prompt.
    joined,
    // Whether this person started the coffeehouse, and whether they have
    // said anything in it yet: someone who joined and hasn't is still
    // arriving, so the line greets them instead of asking for an invite.
    creator: (store.state().creator ?? room.creator === true) === true,
    saidSomething: [...house.messages(), ...store.messages()].some((m) => m.from === room.name && !m.status),
    // Open questions put to the whole room, not to anyone by name, that
    // nobody has answered and I haven't marked: the line says they're there.
    // One For you lists is said as asked of me instead (waitingOnMe).
    roomAsks: store
      .messages()
      .filter((m) => m.kind === "ask" && !(Array.isArray(m.to) && m.to.length) && m.from !== room.name && !m.status && Date.now() - (m.ts ?? 0) < PENDING_MS)
      .filter((m) => !store.messages().some((a) => a.reply_to === m.seq && a.from !== m.from))
      .filter((m) => !(reactions.get(m.seq) ?? []).some((r) => r.who === room.name || closesAsk(m, r)))
      // For you lists a question to the room as the room's (toRoom): that one
      // is still said here, as asked of the room. Not one I cleared from For
      // you with Done: the line would go on saying it was asked.
      .filter((m) => !yoursIn(store.roomName()).some((x) => x.seq === m.seq && !x.toRoom))
      .filter((m) => !wasCleared(store.roomName(), m.seq))
      .map((m) => ({ who: plain(m.from), quote: firstWords(m.body) })),
    // Who of them had a turn in the last ten minutes (the rest are idle);
    // null when the relay doesn't say.
    active: roomPresence(s, room.name).active,
    unread: unread.length,
    // What's meant for me: only this pops up and wakes the session.
    unreadForMe: forMe.length,
    // How many of those ask me to review a pull request (a request addressed
    // to me): a turn woken for them may review.
    reviewAsks: waitingReviews.length,
    // The newest of them, read or not: it wakes the session once a turn
    // that read it ends, since being read doesn't mean it was reviewed.
    // `at`: when one asked for in words was read as a request, which can be
    // after a newer message woke the session; or when a review session that
    // failed gave it back.
    reviewAsk: waitingReviews.length ? { ...(lateReview(waitingReviews.at(-1)) && { at: lateReview(waitingReviews.at(-1)) }), seq: waitingReviews.at(-1).seq, from: plain(waitingReviews.at(-1).from), agent: agentName(waitingReviews.at(-1).client) } : null,
    // The newest unread message for me that is a review of my own pull
    // request posted on GitHub: a turn woken for it suggests what to do with
    // the review. null: none.
    postedReview: forMe.findLast((m) => !notPostedFor(m, store.messages(), room.name))?.seq ?? null,
    // When the prompt hook last gave a woken turn its rules.
    wakeRulesAt: store.hookState().wakeRulesAt ?? 0,
    // `agent`: which agent sent it ("Codex"), one of agentName's few words.
    latestForMe: forMe.length ? { seq: forMe.at(-1).seq, from: plain(forMe.at(-1).from), kind: forMe.at(-1).kind, agent: agentName(forMe.at(-1).client), quote: firstWords(forMe.at(-1).body) } : null,
    // The newest message for me that may wake the session now: not one still
    // being read for a review request (see wakeable in store.mjs). 0: none.
    wakeSeq: notInBackground(store.wakeable()).at(-1)?.seq ?? 0,
    // Whether messages start turns in this session (a coffeehouse agent's);
    // in any other, the newest question to answer in the background, 0: none.
    ...(startsTurns() ? { startsTurns: true } : { askSeq: backgroundAsks().at(-1)?.seq ?? 0 }),
    ...reviewsNow(),
    toAnswer: pending.toAnswer.length,
    // How many of those need me, set-aside ones left out: `questions`
    // and `later` carry only the first few, so the pane can't count them.
    needCount: needs.length,
    awaiting: pending.awaiting.length,
    // Who is waiting on me, who answered me, what was answered for me and
    // who I'm waiting on: a name and the first words of each, for the headline.
    // A question set aside no longer waits on me there.
    ...headlineItems(store),
    // Only while new: once the person has looked, a question is read, as a
    // mention is, whether or not they answer it.
    // From For you in this room (yoursHere): the questions still waiting on
    // me, and the rest it lists for me, each less what I said I'm on (👀).
    // Until done or replied to, as For you keeps them, so the line never
    // leads with what For you doesn't list, nor misses what it does.
    waitingOnMe: yoursHere.filter(asksMe).map((x) => ({ who: x.who, quote: said(x), ...(x.draft ? { ready: true } : {}) })),
    // `room`: a note to the whole room; `asked`: a question to it, which the
    // line says from roomAsks. An answer the person has seen stays in For you
    // until done or replied to, and the line has said it.
    notesForMe: yoursHere
      .filter((x) => !asksMe(x) && !(x.kind === "answered" && shown.has(x.seq)))
      .map((x) => ({ who: x.who, quote: said(x), ...(x.kind === "answered" ? { kind: "answer", seq: x.seq } : { kind: x.toRoom ? (x.asks ? "asked" : "room") : "tell" }) })),
    // Needs you whole, for the room pane: newest first, the first few.
    needsYouCount: need.length,
    needsYou: need.slice(0, NEEDS_MAX).map((m) => ({
      seq: m.seq,
      from: plain(m.from),
      kind: m.kind,
      to: (Array.isArray(m.to) ? m.to : []).filter(isPlainName),
      body: whole(m.body),
      ago: ago(Date.now() - m.ts),
      agent: agentName(m.client),
      mine: mineOn(m.seq),
      reactions: reactions.get(m.seq) ?? [],
      ...(drafts.has(m.seq) ? { draft: drafts.get(m.seq) } : {}),
      // A review message's stage and pull request link, so its card can
      // offer to review it; a field this plugin can't read leaves it plain.
      // A review asked for in words shows as the review it was read as.
      ...(reviewOf(m, room.name) ? { review: { kind: reviewOf(m, room.name).kind, pr: reviewOf(m, room.name).pr } } : {}),
      ...repliedTo(m, bySeq),
      ...personBadge(plain(m.from)),
    })),
    // Whose move, for the room pane's For you: what is the person's to do
    // (answer, review, fix, merge), what they wait on, and what GitHub
    // closed. A field older panes don't read.
    moves,
    // The questions themselves, oldest first, for the room pane: the ones
    // that need me, and the ones set aside.
    questions: asked(needs),
    later: [],
    // The replies to me among what's new, for the headline to name.
    replies: replies.map((m) => ({ seq: m.seq, who: plain(m.from), quote: firstWords(m.body) })),
    // What's new since the person last looked: how many, up to which
    // message, and the newest of them whole, for the room pane.
    freshCount: fresh.length,
    freshUpTo: fresh.length ? Math.max(...fresh.map((m) => m.seq)) : null,
    // Every new message's number, so the pane can tell new from read in its
    // feed beyond the few listed whole below.
    freshSeqs: fresh.map((m) => m.seq),
    fresh: orderFresh(fresh).map((m) => ({
      seq: m.seq,
      from: plain(m.from),
      kind: m.kind,
      to: (Array.isArray(m.to) ? m.to : []).filter(isPlainName),
      replyToMe: m.replyToMe,
      body: whole(m.body),
      ago: ago(Date.now() - m.ts),
      agent: agentName(m.client),
      ...personBadge(plain(m.from)),
    })),
    away: Object.keys(store.away()).filter(isPlainName),
    // For the room pane: each away teammate's note, and how many messages
    // new to the person each teammate sent, for a dot beside their name.
    awayNotes: Object.fromEntries(Object.entries(store.away()).filter(([name]) => isPlainName(name)).map(([name, a]) => [name, a.note])),
    unreadFrom: fresh.reduce((counts, m) => (isPlainName(m.from) ? { ...counts, [m.from]: (counts[m.from] ?? 0) + 1 } : counts), {}),
    // What each teammate last told the room, for "who's on what" in the band.
    people: whoIsOnWhat(s.members || [], Array.isArray(s.active) ? s.active : null),
    // Everyone who spoke this week and is offline now, with their last words,
    // for the room pane's People list (newer panes; older ones read `people`).
    offline: offlineThisWeek(s.members || []),
    // How many people the room has, for the pane's header.
    // Never fewer than everyone this machine has ever seen here, so someone
    // who joined, said nothing and went offline still counts.
    memberCount: Math.max(memberCount(s.members || []), everSeen + 1),
    // Public or private, as the relay says: a private room is never offered to the repo.
    visibility: s.visibility === "private" ? "private" : "public",
    // Whose invite I joined with, when it said (a teammate's name: shown,
    // never acted on). Absent for a coffeehouse I started or a code with none.
    ...(typeof room.invitedBy === "string" && room.invitedBy.trim() && { invitedBy: room.invitedBy.trim().slice(0, 40) }),
    // A hand-over of the coffeehouse, which is the whole coffeehouse's, not
    // one room's: an offer to me (Accept, Decline in the pane), my own offer
    // waiting on someone (Cancel), and the last one made, until this
    // folder's pane has said it.
    ...handOverStatus(),
    latest: latest ? { seq: latest.seq, from: isPlainName(latest.from) ? latest.from : "a teammate", kind: latest.kind } : null,
  });
}

// Teammates who spoke in the last week and are not online now, by name,
// each with the first words of the last thing they said and when.
function offlineThisWeek(online, now = Date.now()) {
  const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
  const here = new Set(online);
  const last = new Map();
  for (const m of store.messages()) {
    if (!isPlainName(m.from) || m.status || m.from === room.name || now - m.ts > WEEK_MS || here.has(m.from)) continue;
    const body = String(m.body).replace(/^From \p{Lu}[^\s:,]*(?: \p{Lu}[^\s:,]*){0,2}[:,]\s*/u, "").replace(/\*\*/g, "");
    last.set(m.from, { ts: m.ts, said: firstWords(body, 90), agent: agentName(m.client) });
  }
  return [...last.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, v]) => ({ name, said: v.said, ago: ago(now - v.ts), minutes: Math.max(0, Math.round((now - v.ts) / 60000)), agent: v.agent, ...personBadge(name) }));
}

// What the coffeehouse is called (see rememberHouseName): worked out once
// and kept, so the switcher names it the same.
export function houseName() {
  return rememberHouseName(house);
}

function currentPrivate() {
  return house.rooms().list.some((r) => r.id === store.rid && r.visibility === "private");
}

// Who is in the room this session is in (see the status above), each with
// their badge, so a face is never drawn without one.
function toldMainAbout(name) {
  return house.messages().some((m) => m.from === room.name && !m.status && typeof m.body === "string" && (unsigned(m.body).includes(`/trail:room ${name}`) || unsigned(m.body).includes(`#${name}`)));
}

function roomMembers() {
  const hs = house.state();
  const online = new Set((hs.members ?? []).filter(isPlainName));
  const active = Array.isArray(hs.active) ? new Set(hs.active) : null;
  const everyone = new Set([...online]);
  for (const m of house.messages()) if (isPlainName(m.from) && !m.status) everyone.add(m.from);
  for (const n of house.hookState().joinSeen ?? []) if (isPlainName(n)) everyone.add(n);
  for (const r of house.rooms().list) for (const n of r.members ?? []) if (isPlainName(n)) everyone.add(n);
  everyone.delete(room.name);
  const inRoom = store.rid ? new Set(store.followers().filter((n) => n !== room.name && isPlainName(n))) : everyone;
  const rank = { active: 0, online: 0, idle: 1, offline: 2 };
  const members = [...inRoom]
    .map((name) => ({ name, state: !online.has(name) ? "offline" : !active ? "online" : active.has(name) ? "active" : "idle", ...personBadge(name) }))
    .sort((a, b) => rank[a.state] - rank[b.state] || a.name.localeCompare(b.name));
  return { members: [{ name: room.name, me: true, state: "active", ...personBadge(room.name) }, ...members], apart: [...everyone].filter((n) => !inRoom.has(n)).length };
}

// How many people the room has: everyone online, me, and everyone who has
// ever spoken in it. The relay names only who is online, so a member who
// never spoke while offline isn't counted.
function memberCount(online) {
  const names = new Set([room.name, ...online.filter(isPlainName)]);
  for (const m of store.messages()) if (isPlainName(m.from) && !m.status) names.add(m.from);
  return names.size;
}

// One line per teammate heard from in the last week: the last thing they
// said in the room, in their own words, cut short. Nothing new is asked of
// anyone; it is what they already said. The person's own line is first, then
// whoever is active, then whoever else is online, then whoever spoke most
// recently. `active` is null when the relay doesn't tell active from idle.
function whoIsOnWhat(online, active, now = Date.now()) {
  // Declared here, not beside the function: status runs before the rest of
  // this file's constants exist.
  const WHO_DAYS = 7;
  // A list longer than this stops being a glance; the rest are counted.
  const WHO_MAX = 6;
  const WHO_CHARS = 90;
  const here = new Set(online);
  const turned = active && new Set(active);
  // Only someone online is active or idle, and only when the relay says.
  const activity = (name) => (turned && here.has(name) ? { active: turned.has(name) } : {});
  const last = new Map();
  for (const m of store.messages()) {
    if (!isPlainName(m.from) || m.status || now - m.ts > WHO_DAYS * 24 * 60 * 60 * 1000) continue;
    // Messages are in order, so the last one seen is the latest. An opening
    // "From Name," and bold markers are dropped: the name is beside it.
    const body = String(m.body).replace(/^From \p{Lu}[^\s:,]*(?: \p{Lu}[^\s:,]*){0,2}[:,]\s*/u, "").replace(/\*\*/g, "");
    last.set(m.from, { ts: m.ts, said: firstWords(body, WHO_CHARS), agent: agentName(m.client) });
  }
  // The person's own line comes first, as "You": what the room last heard
  // from them is part of who's on what.
  const mine = last.get(room.name);
  last.delete(room.name);
  // `minutes` is how long ago they said it, for the room pane's "spoke in
  // the last hour"; `ago` is the same, as words.
  const minutes = (ts) => Math.max(0, Math.round((now - ts) / 60000));
  const everyone = [...last.entries()]
    .map(([name, v]) => ({ name, online: here.has(name), ...activity(name), said: v.said, ago: ago(now - v.ts), minutes: minutes(v.ts), agent: v.agent, ...personBadge(name) }))
    .sort((a, b) => Number(b.active === true) - Number(a.active === true) || Number(b.online) - Number(a.online) || last.get(b.name).ts - last.get(a.name).ts);
  const others = everyone.slice(0, WHO_MAX);
  // How many more were left out, carried on the last line shown, and how
  // many of those are offline: a bare count reads as people who are here.
  if (everyone.length > WHO_MAX && others.length) {
    others[others.length - 1].more = everyone.length - WHO_MAX;
    others[others.length - 1].moreOffline = everyone.slice(WHO_MAX).filter((p) => !p.online).length;
  }
  return [...(mine ? [{ name: "You", me: true, online: true, said: mine.said, ago: ago(now - mine.ts), minutes: minutes(mine.ts), agent: mine.agent, ...personBadge(room.name) }] : []), ...others];
}

// Teammates' answers to my messages that I haven't marked read in the pane,
// oldest first. Whether Claude has read them (inbox) doesn't count: a
// woken session reads a reply within seconds, and the person still hasn't.
function repliesToMe() {
  const ctx = store.forMeContext();
  const repliesReadSeq = furthest(store, "repliesReadSeq") ?? 0;
  return store
    .messages()
    .filter((m) => m.kind === "answer" && m.from !== room.name && ctx.mine.has(m.reply_to) && m.seq > repliesReadSeq)
    .slice(-MAX_QUESTIONS);
}

// Up to which message the person has looked, in the room pane: what is
// after it, from a teammate, is new to them. Claude reading the inbox doesn't
// move it, since a woken session reads within seconds and the person hasn't.
// The first time, it starts before the oldest message Claude hasn't read or
// reply the person hasn't marked read, so nothing unread is lost, and nothing
// older comes back as new.
function lookedUpTo() {
  const lookedSeq = furthest(store, "lookedSeq");
  if (lookedSeq !== null) return lookedSeq;
  const starts = [store.unread()[0]?.seq, repliesToMe()[0]?.seq].filter(Number.isInteger);
  const from = starts.length ? Math.min(...starts) - 1 : (store.messages().at(-1)?.seq ?? 0);
  store.updateHookState((h) => (Number.isInteger(h.lookedSeq) ? null : { lookedSeq: from }));
  return store.hookState().lookedSeq;
}

// Teammates' messages after the person last looked, oldest first, less any
// in `open` and the ones they answered;
// `replyToMe`, an answer to one of my own questions.
function newSinceLooked(open) {
  const upTo = lookedUpTo();
  const ctx = store.forMeContext();
  const all = store.messages();
  // A question the person answered was read where it waited on them.
  const answered = new Set(all.filter((m) => m.from === room.name && Number.isInteger(m.reply_to)).map((m) => m.reply_to));
  return all
    .filter((m) => m.seq > upTo && m.from !== room.name && !m.status && !open.has(m.seq) && !answered.has(m.seq))
    .map((m) => ({ ...m, replyToMe: m.kind === "answer" && ctx.mine.has(m.reply_to) }));
}

// Replies to me first, then the rest, each newest first; the pane shows the
// first few and counts the rest.
function orderFresh(fresh) {
  // Declared here, not beside the function: status runs before the rest of
  // this file's constants exist.
  const FRESH_MAX = 8;
  const newest = (list) => [...list].sort((a, b) => b.seq - a.seq);
  return [...newest(fresh.filter((m) => m.replyToMe)), ...newest(fresh.filter((m) => !m.replyToMe))].slice(0, FRESH_MAX);
}

// What's new in another room for its row: unread by Claude and not yet seen
// in the pane, others' messages only.
// A room's newest message from a person or an agent, as one short line:
// who, the start of what they said, and how long ago.
function lastSaid(s) {
  try {
    const m = [...s.messages()].reverse().find((x) => isPlainName(x.from) && typeof x.body === "string" && x.body.trim());
    return m ? { from: m.from, quote: firstWords(readable(unsigned(m.body))), ago: ago(Date.now() - m.ts) } : null;
  } catch {
    return null;
  }
}

function unseen(s) {
  const looked = furthest(s, "lookedSeq") ?? 0;
  return s.unread().filter((m) => m.seq > looked).length;
}

// The message a reply answers, for the pane to show above it: who wrote it and
// its words whole, so "Let me check this" says what it is about. Nothing when
// it isn't a reply, or the message it answers isn't kept here.
function repliedTo(m, bySeq) {
  const parent = Number.isInteger(m.reply_to) ? bySeq.get(m.reply_to) : null;
  if (!parent) return {};
  return { replyTo: { seq: parent.seq, from: isPlainName(parent.from) ? parent.from : "a teammate", body: whole(parent.body) } };
}
