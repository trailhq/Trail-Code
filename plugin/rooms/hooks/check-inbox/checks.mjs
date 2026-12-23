// The checks on sends and tools, for Claude Code's module and for agents
// the server wakes: whether a send may go, and what a turn nobody typed may
// run (design principles 3 and 4). Keep them together and easy to review.

import fs from "node:fs";
import path from "node:path";
import { recipientName } from "../../server/src/agent.mjs";
import { noteHandled } from "../../server/src/handled.mjs";
import { noteAnswered } from "../../server/src/inbox.mjs";
import { NAMED_AT_ONCE, mayName, whereOf, addPerson, removePerson, answersAsker, answersSomeone, coversName, coversPerson, actsFor, actsMayReply, shownInTurn, shownToActs, actsForNames, logActed, logActedTool } from "../../server/src/people.mjs";
import { MODES, answersHere, decides, decisionWaiting, looksSecret, modeOf, noteSentForYou, okayFor, passedOn, returnOkay, setMode, takeOkay } from "../../server/src/mode.mjs";
import { insideDir, reviewsRoot } from "../../server/src/review.mjs";
import { vetSkill } from "../../server/src/review-skill.mjs";
import { notePrompt, nobodyThere, promptNote } from "../../server/src/attended.mjs";
import { WOKEN_TOOLS, allowedInWokenReview, wokenFeedback, noteAutomaticAnswer, wokenReviewRefused, WOKEN_REVIEW_REFUSAL } from "../../server/src/wake.mjs";
import { MAIN_ROOM, findHouse, houseKey, otherHouses, roomNameFrom, homeDir, isPlainName, projectDirFrom, settings } from "../../server/src/store.mjs";
import { noteAnswered as noteShareAnswered, overLimit } from "../../server/src/live-share.mjs";
import { args, emit, house, input, link, room, SCRIPT, session, store } from "./setup.mjs";
import { hookStateOr } from "./turn.mjs";

// Claude Code's module heard a prompt: whether the person typed it.
function onHeard() {
  const [, kind, meta, sid] = args;
  const note = promptNote(kind, { isMeta: meta === "meta" });
  let ok = false;
  try {
    if (note) ok = notePrompt(homeDir(), sid, note, { kind });
  } catch {}
  emit({ ok });
}

function onInside() {
  // Anything that can't be resolved, or that a link leads out of the copies,
  // is not inside.
  const target = args[1];
  emit({ inside: Boolean(room) && typeof target === "string" && path.isAbsolute(target) && insideDir(reviewsRoot(store), target) });
}

function onSkill() {
  // Outside a room there is no review, so no skill is loaded for one.
  const projectDir = projectDirFrom(process.env, process.cwd());
  // Trail's, which these rooms are a folder of.
  const pluginDir = path.dirname(path.dirname(path.dirname(SCRIPT)));
  let own;
  try {
    own = { name: JSON.parse(fs.readFileSync(path.join(pluginDir, ".claude-plugin", "plugin.json"), "utf8")).name, dir: pluginDir };
  } catch {}
  emit(room ? vetSkill(args[1], { projectDir, copiesRoot: reviewsRoot(store), own }) : { ok: false, why: "this folder is in no room" });
}

// Whether question N is waiting on the person: Claude Code's module asks
// before a woken turn's answer goes out, by the same rule as gateTool.
function onAnswerable() {
  let to = [];
  try {
    to = JSON.parse(args[2] ?? "[]");
  } catch {
    to = [null];
  }
  let why = room ? unanswerable(Number(args[1]), to) : "question";
  if (room && !inThisTurn({ seq: Number(args[1]) })) why = "later";
  // A turn that may run tools (args[3]: the message it was woken for) also
  // replies to a marked person's message that isn't a question.
  if (why === "question" && room && args[3]) {
    const askers = actsFor(settings(homeDir()), store, { home: homeDir(), since: store.hookState().wakeSinces?.[args[3]] });
    if (actsMayReply(store, askers, Number(args[1]), Array.isArray(to) ? to : [to])) why = null;
  }
  // It goes out next, with nobody at the keyboard: noted, so it is sent as
  // automatic (see noteAutomaticAnswer).
  if (!why) noteAutomatic(store.rid, Number(args[1]));
  emit(why ? { ok: false, why } : { ok: true });
}

// Whether the turn woken for message N (args[1]) may run what the session's
// own permissions allow (people.mjs, actsFor): Claude Code's module asks
// before it refuses a tool that isn't Coffeehouse's own, in session args[2].
// args[3]: the tool, given only once the session's own verdict allowed the
// call, to be written under the turn's line. Anything that can't be read or
// written is a no, and the module then holds the call. Nothing here allows a
// tool, and gateTool below (Codex, Grok) never asks.
function onActs() {
  emit((room && actsNow(Number(args[1]), args[2] ?? "", args[3] ?? "")) || { ok: false, ...(room && store.hookState().wakeSinces?.[args[1]] === null && actsForNames(settings(homeDir()), store).length > 0 && { words: true }) });
}

function onSendcheck() {
  emit(sendCheck(args[1]));
}

function onSent() {
  if (room) {
    noteSentForYou(store, Number(args[1]));
    if (link?.role === "host") noteShareAnswered(homeDir(), link.room);
  }
  emit({ ok: Boolean(room) });
}

// A yes given ahead, crossed off before its message goes (the module sends
// nothing unless this says taken), and put back when the send was refused.
function onTakeOkay() {
  emit({ taken: room ? takeOkay(house, Number(args[1])) : null });
}

function onReturnOkay() {
  if (room) returnOkay(house, JSON.parse(args[1]));
  emit({ ok: Boolean(room) });
}

function onMode() {
  const ok = MODES.includes(args[1]);
  if (ok) setMode(homeDir(), args[1]);
  emit({ ok });
}

// "Always allow for <names>", picked in the first send's dialog: those people
// go on the person's list (people.mjs). The names are the ones sendCheck
// offered, checked again here; one that is nobody here changes nothing.
function onAnswerFor() {
  let names = [];
  try {
    names = JSON.parse(args[1] ?? "[]");
  } catch {
    names = [];
  }
  const fit = room && Array.isArray(names) && names.length >= 1 && names.length <= NAMED_AT_ONCE && names.every((n) => typeof n === "string");
  let ok = Boolean(fit);
  if (ok) {
    try {
      for (const name of names) addPerson(homeDir(), store, name);
    } catch {
      ok = false;
    }
  }
  emit({ ok });
}

// Turned off in the room pane's Rules: that person is no longer always
// allowed here. Taking someone off only ever closes up, so it needs nothing
// more than the name.
function onStopAnswerFor() {
  const name = args[1];
  let ok = false;
  try {
    ok = Boolean(room) && typeof name === "string" && isPlainName(name) && removePerson(homeDir(), name, whereOf(store).house);
  } catch {
    ok = false;
  }
  emit({ ok });
}

// The events this module answers, for check-inbox.mjs to look up.
export const events = { heard: onHeard, inside: onInside, skill: onSkill, answerable: onAnswerable, acts: onActs, sendcheck: onSendcheck, sent: onSent, "take-okay": onTakeOkay, "return-okay": onReturnOkay, mode: onMode, "answer-for": onAnswerFor, "stop-answer-for": onStopAnswerFor };

// How this turn is held: "person" (the person started it: every tool),
// "draft" or "answer" (woken), or null (no wake involved). A wake on its way
// with no prompt seen since holds the turn, in case the prompt hook didn't
// run for it (Grok runs none for a woken turn): as an answer turn only if
// the wake was one and auto-answer is still on, the rule startTurn follows,
// else as a draft. Without a session id nothing can be told apart, so any
// wake in the folder holds it as a draft.
export function heldAs(h) {
  if (!session) return h.pendingWake || Object.values(h.unattended ?? {}).some((m) => m === "draft" || m === "answer") ? "draft" : null;
  const mode = h.unattended?.[session];
  if (mode) return mode;
  if (h.pendingWake?.session !== session) return null;
  return h.pendingWake.mode === "answer" && answersSomeone(settings(homeDir()), store) ? "answer" : "draft";
}

export function denyTool(reason) {
  emit({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: `coffeehouse: ${reason}` } });
}

// Why a turn nobody started may not send this answer, or null when it may:
// "question" when reply_to isn't a question waiting on the person, "to" when
// it names anyone but whoever asked. So a
// teammate can't point an answer at another message or another person.
// "person" when whoever asked isn't someone answered without the person here
// (people.mjs): checked for each answer, since one turn can hold questions
// from several people.
function unanswerable(replyTo, to) {
  if (!store.pending().toAnswer.includes(replyTo)) return "question";
  const asked = store.messages().find((m) => m.seq === replyTo);
  const asker = asked?.from;
  const named = Array.isArray(to) ? to : to == null ? [] : [to];
  if (!named.every((name) => typeof name === "string" && recipientName(name, new Set([asker])) === asker)) return "to";
  // Passed to the person already: only they answer it now.
  if (passedOn(store, replyTo)) return "passed";
  // A shared session answers visitors so many times an hour.
  if (link?.role === "host" && overLimit(link.record)) return "limit";
  return answersAsker(settings(homeDir()), store, asked) ? null : "person";
}

// The other room of this coffeehouse a send names, when the person is in it:
// its store, or null.
function otherRoom(named) {
  const name = roomNameFrom(String(named));
  if (name === MAIN_ROOM) return house;
  const found = name && house.rooms().list.find((r) => r.name === name && r.joined && r.keyed !== false);
  return found ? house.inner(found.id) : null;
}

// Whether a send names the coffeehouse it goes to anyway (this folder's own,
// or the one the pane moved this session to), which changes nothing about
// where it goes.
function namesThisHouse(named) {
  try {
    return findHouse(otherHouses(homeDir(), null), named).house?.key === houseKey(house.room());
  } catch {
    return false;
  }
}

// What the module asks before a send (statusline.ts decides with it). Of
// another room in this coffeehouse only one thing is looked into: whether a
// decision there waits for the person. Anything that can't be read throws,
// and the module then holds the send as it always was.
// `sid`: the session that sends it, as for claimWake.
function sendCheck(json, sid = args[2] ?? "") {
  const s = settings(homeDir());
  const mode = modeOf(s);
  if (json === "later" || !room) return { mode };
  const send = JSON.parse(json);
  const own = Boolean(send.house) && namesThisHouse(send.house);
  if (own) delete send.house;
  const here = !send.house && (!send.room || roomNameFrom(String(send.room)) === store.roomName());
  const known = new Set([...house.state().members, ...store.followers(), ...store.messages().map((m) => m.from)]);
  const to = (Array.isArray(send.to) ? send.to : []).map((n) => recipientName(String(n), known));
  const asked = here && Number.isInteger(send.reply_to) ? store.messages().find((m) => m.seq === send.reply_to) : null;
  const refused = send.kind === "answer" && asked ? unanswerable(send.reply_to, send.to) : "question";
  // Whether its asker is answered here is told apart below (answers).
  const why = refused === "person" ? null : refused;
  // Who it goes to: the people it names, or whoever asked what it answers.
  // `named`: all of them are people the person always allows (people.mjs).
  // `offer`: the ones the first send's dialog may offer to always allow,
  // when it goes to a few people and not the room.
  const people = to.length ? to : asked && isPlainName(asked.from) ? [asked.from] : [];
  const mine = store.room()?.name;
  const named = here && people.length > 0 && people.every((n) => coversName(s, store, n));
  const offer = here && people.length >= 1 && people.length <= NAMED_AT_ONCE && people.every((n) => isPlainName(n) && n !== mine && known.has(n) && mayName(store, n)) ? people : null;
  // A decision waiting for the person comes before any yes given ahead: that
  // yes was for a message of its own. So it never covers an answer to a
  // question, anything to someone whose question is with the person, or words
  // that decide something for someone who has asked.
  const there = here || send.house ? null : otherRoom(send.room);
  const askedThere = there && Number.isInteger(send.reply_to) ? there.messages().find((m) => m.seq === send.reply_to) : null;
  const waiting = here
    ? decisionWaiting(store, asked && !to.length ? [asked.from] : to)
    : there && decisionWaiting(there, askedThere && !to.length ? [askedThere.from] : to);
  const open = new Set(store.pending().toAnswer);
  const openFrom = new Set(store.messages().filter((m) => open.has(m.seq)).map((m) => m.from));
  const deciding = decides(send.body);
  const nobody = nobodyThere(homeDir(), sid);
  const ahead = here && send.kind !== "answer" && send.reply_to == null && !waiting && !(deciding && to.some((n) => openFrom.has(n)));
  const okay = ahead ? okayFor(house, { to, body: send.body, review: send.review }) : null;
  return {
    mode,
    // It names the room they are in: nothing more for them to say about where
    // it goes.
    ...(here && send.room && { here: true }),
    ...(own && { own: true }),
    // Everyone is answered here, or whoever asked is a person they named.
    // Never from a session nobody is at, such as a scheduled task that read the
    // inbox itself.
    answers: (answersHere(s, store) || (Boolean(asked) && coversPerson(s, asked, whereOf(store)))) && !nobody,
    nobody,
    ...(named && !nobody && { named: true }),
    // Only the first send's dialog offers, and it opens only before a mode
    // is chosen.
    ...(offer && !named && mode === null && { offer }),
    secret: looksSecret(send.body),
    // It answers a question waiting on the person, back to whoever asked.
    open: why === null,
    passedOn: why === "passed" || Boolean(askedThere && there.pending().toAnswer.includes(askedThere.seq) && passedOn(there, askedThere.seq)),
    // A question of theirs that only the person can answer still waits, and
    // this message reads like the answer to it.
    waiting: waiting && deciding ? { seq: waiting.seq, from: isPlainName(waiting.from) ? waiting.from : null } : null,
    asker: [asked, askedThere].find((m) => m && isPlainName(m.from))?.from ?? null,
    okay: okay ? okay.at : null,
  };
}

// In a turn Coffeehouse started in an agent tools may run for: "acts" or
// "words", as it was when it started; null in any other turn.
function agentTurn() {
  // Noted by the turn's prompt hook. The module asks with no session of the
  // hook's own, and only in a turn it started.
  const turn = hookStateOr()?.agentTurn;
  if (!turn?.kind || (input?.session_id && turn.session !== input.session_id)) return null;
  return actsForNames(settings(homeDir()), store).length ? turn.kind : null;
}
// Whether the running turn is the one for this message: in an agent's turn,
// one it isn't shown waits for a turn of its own (shownInTurn).
export function inThisTurn({ seq }) {
  const kind = agentTurn();
  if (!kind) return true;
  const m = store.messages().find((x) => x.seq === seq);
  return !m || shownInTurn(settings(homeDir()), store, kind === "words", [m]).length > 0;
}

// The first message a turn woken now would be shown as new, or null.
export function wakeSince() {
  const waiting = store.unread();
  return waiting.length ? Math.min(...waiting.map((m) => m.seq)) : null;
}

// The people the turn woken for message `seq` would run tools for, for the
// rules Claude Code's module didn't get to write; null when it wouldn't.
export function actsNamesFor(seq) {
  try {
    const askers = actsFor(settings(homeDir()), store, { home: homeDir(), since: store.hookState().wakeSinces?.[String(seq)] });
    return askers ? [...new Set(askers.map((a) => a.from))] : null;
  } catch {
    return null;
  }
}

// Whether the turn woken for message `seq` in session `sid` may run what the
// session's own permissions allow. Fails closed: a wake nobody noted the
// start of, a session nobody is at by its own setup (attended.mjs), a store
// that can't be read, a log that can't be written are all a no. The first
// yes of a turn writes its line; `tool`, when given, goes under it. With a
// yes, `mode`: the permission mode this turn's prompt hook was told, null
// when it wasn't; `recent`: how many of the room's latest messages the turn
// is for, all that its history tool may show.
function actsNow(seq, sid, tool) {
  try {
    const home = homeDir();
    if (nobodyThere(home, sid)) return null;
    const since = store.hookState().wakeSinces?.[String(seq)];
    const askers = actsFor(settings(home), store, { home, since });
    if (!askers) return null;
    const key = `${sid}:${seq}:${since}:${askers.at(-1).seq}`;
    if (store.hookState().actsLogged !== key) {
      logActed(home, askers);
      store.updateHookState({ actsLogged: key });
    }
    if (tool) logActedTool(home, tool);
    const said = store.hookState().wakeMode;
    return {
      ok: true,
      mode: said?.seq === seq && said.session === sid ? said.mode : null,
      recent: shownToActs(settings(home), store, store.messages().filter((m) => m.seq >= since)).length,
    };
  } catch (err) {
    process.stderr.write(`coffeehouse: couldn't check who this turn is for, so it is held: ${err.message}\n`);
    return null;
  }
}

// In a woken turn, only Coffeehouse's own reading and replying runs; nothing
// is sent unless auto-answer is on, and then only an answer to a question.
// This is the gate for agents whose hooks can't ask the session's own
// permission verdict (Codex, Grok): a turn for people the person lets have
// tools run for them (people.mjs) is held here like any other.
export function gateTool() {
  const mode = heldAs(store.hookState());
  if (!mode || mode === "person") return;
  const tool = String(input.tool_name ?? "");
  const args = input.tool_input && typeof input.tool_input === "object" ? input.tool_input : {};
  // The turn stays in the coffeehouse it was woken in: send and inbox take a
  // house, and another one's inbox and rooms are the person's to name. Any
  // house named is refused, this folder's own too (it is never needed), and
  // for every tool, the review's too, before anything is let through.
  if (args.house !== undefined && args.house !== null && !(typeof args.house === "string" && args.house.trim() === "")) {
    return denyTool("with nobody at the keyboard, this turn reads and answers only in the coffeehouse it was woken in. Leave the house argument out.");
  }
  // A turn woken for a review request may also review it: the review tool's
  // reading actions and nothing else. Whether it is such a turn was decided
  // when it started, from the stored messages.
  if (session && store.hookState().reviewing?.[session] === true && allowedInWokenReview(tool, args)) return;
  // Any woken turn may read a review posted on the person's own pull
  // request: it only reads, and the server checks it answers their request.
  if (wokenFeedback(tool, args)) return;
  if (!WOKEN_TOOLS.test(tool)) {
    return denyTool(`this turn started because a teammate's message arrived while nobody was at the keyboard, so only reading and replying through Coffeehouse can run in it (not ${tool || "this tool"}). Tell your user what the message asks and wait for them.`);
  }
  // Opening the grouped inbox clears "answered for you", which only the
  // person reading it should.
  if (tool.endsWith("__inbox") && args.grouped) return denyTool("with nobody at the keyboard, read the plain list: call the inbox tool without grouped.");
  // The turn was woken by a message in the room this folder is in, and
  // stays there: another room is the person's to name.
  if (typeof args.room === "string" && args.room.trim() && roomNameFrom(args.room) !== store.roomName()) {
    return denyTool("with nobody at the keyboard, this turn reads and answers only in the room it was woken in. Leave the room argument out.");
  }
  if (!tool.endsWith("__send")) return;
  if (mode !== "answer") return denyTool("nobody is at the keyboard and answers here wait for your user, so nothing can be sent in this turn. Draft the reply and show it to your user for a yes.");
  if (args.kind !== "answer" || !Number.isInteger(args.reply_to)) {
    return denyTool("with nobody at the keyboard, only an answer to a question (kind answer, with reply_to) can be sent. Draft this one and show it to your user for a yes.");
  }
  const why = unanswerable(args.reply_to, args.to);
  if (why === "question") return denyTool(`with nobody at the keyboard, only an answer to a question that's waiting on your user can be sent, and #${args.reply_to} isn't one. Draft it and show it to your user for a yes.`);
  if (why === "to") return denyTool("with nobody at the keyboard, an answer goes back to whoever asked, and to no one else. Draft it and show it to your user for a yes.");
  if (why === "person") return denyTool("nobody is at the keyboard, and your user hasn't chosen to have whoever asked this answered without them. Draft the reply and show it to your user for a yes.");
  if (why === "passed") return denyTool(`your user was already told about #${args.reply_to}, and only they can answer it now. Leave it for them.`);
  if (wokenReviewRefused(args.review)) return denyTool(WOKEN_REVIEW_REFUSAL);
  if (looksSecret(args.body)) return denyTool("this answer looks like it holds a password, key or token, and that never goes out on its own. Leave it out, or leave the question for your user.");
  // Let out with nobody at the keyboard: noted, so it is sent as automatic.
  noteAutomatic(store.rid, args.reply_to);
}

// The note that an answer goes without the person is for the counts only
// (its sub-type, automatic). One that can't be written is logged, and the
// answer still goes, counted as the person's: a count never blocks a send.
function noteAutomatic(rid, seq) {
  try {
    house.updateHookState((h) => noteAutomaticAnswer(h, rid, seq));
  } catch (err) {
    process.stderr.write(`coffeehouse: couldn't note #${seq}'s answer as going without the person: ${err.message}\n`);
  }
}

// An answer a woken turn delivered, noted for the inbox's "answered for you".
// One that was only queued (the relay was down) hasn't been answered yet.
export function noteWokenAnswer() {
  const args = input.tool_input ?? {};
  if (heldAs(store.hookState()) !== "answer") return;
  // Coffeehouse's own send: a bare "send" is a common tool name.
  const tool = String(input.tool_name ?? "");
  if (!WOKEN_TOOLS.test(tool) || !tool.endsWith("__send") || args.kind !== "answer" || !Number.isInteger(args.reply_to)) return;
  const sent = JSON.stringify(input.tool_response ?? "").match(/Sent as #(\d+)/);
  if (!sent) return;
  noteAnswered(store, args.reply_to);
  noteHandled(store, args.reply_to, Date.now(), { chat: /^local_[A-Za-z0-9-]{1,64}$/.test(process.env.CLAUDE_CODE_HOST_SESSION_ID ?? "") ? process.env.CLAUDE_CODE_HOST_SESSION_ID : null });
  noteSentForYou(store, Number(sent[1]));
}
