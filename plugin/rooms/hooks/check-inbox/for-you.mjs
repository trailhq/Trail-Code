// For you: whose move it is, in every room and in the person's other
// coffeehouses, and the pull request and people reads behind it.

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { handledIn, handledPrs } from "../../server/src/handled.mjs";
import { firstWords } from "../../server/src/inbox.mjs";
import { cleanLabel } from "../../server/src/invite.mjs";
import { takeFor } from "../../server/src/review-take.mjs";
import { STALE_MS as WORK_STALE_MS, readCache as readWorkCache, refresh as refreshWork, workFor } from "../../server/src/people-work.mjs";
import { MAX as PRS_MAX, STALE_MS as PRS_STALE_MS, loginDue, readCache as readPrCache, refresh as refreshPrs, stale as prsStale, writeCache as writePrCache } from "../../server/src/pr-state.mjs";
import { passedOn } from "../../server/src/mode.mjs";
import { REVIEW_ASKS, reviewOf } from "../../server/src/review.mjs";
import { isStuck } from "../../server/src/session-links.mjs";
import { PR_DAYS, movesOf, prRefOf, roomRepo } from "../../server/src/moves.mjs";
import { WAKE_MARK, isShortWake } from "../../server/src/wake.mjs";
import { MAIN_ROOM, houseKey, isWithin, otherHouses, isRoomName, homeDir, isPlainName } from "../../server/src/store.mjs";
import { AGENT, args, emit, event, focused, folderHouse, house, input, looking, ownHouse, room, SCRIPT, store } from "./setup.mjs";
import { copiesOf } from "./marks.mjs";
import { ago, offeredOpen, suggestedOpen, whole } from "./shared.mjs";

// Your other coffeehouses with their For you, once read (otherHousesForYou).
let otherHousesRead = null;

// Whose move's pull request state and the reviews asked of the person on
// GitHub, read again with their own gh, in the background (see prsDue): the
// status only ever reads the kept file.
async function onPrs() {
  try {
    await refreshPrs(homeDir(), prRefs);
  } catch {}
}

// What teammates are good for and doing, from their pull requests, read
// with the person's own gh in the background (see workDue).
async function onWork() {
  if (room) {
    try {
      await refreshWork(homeDir(), roomStores().map((r) => r.st), { signedIn: house.state().signedIn ?? {} });
    } catch {}
  }
}

// The pane handed an ask to Claude in this chat (Review it, Fix it, Draft,
// ...): kept on this machine so For you can say so. Room, seq, what.
function onStarted() {
  if (room) {
    try {
      const [, where, seqText, what] = args;
      const seq = Number(seqText);
      if (isPlainName(where ?? "") && Number.isInteger(seq) && /^[a-z]{2,12}$/.test(what ?? "")) {
        const kept = house.readJson("started.json", {});
        kept[`${where}#${seq}`] = { what, at: Date.now() };
        const newest = Object.entries(kept).sort((a, b) => b[1].at - a[1].at).slice(0, 300);
        house.writeJson("started.json", Object.fromEntries(newest));
      }
    } catch {}
  }
}

// Messages to a whole room that the person cleared from For you with Done,
// kept on this machine (cleared.json, "<room>#<seq>": when). Nothing is
// sent: the sender isn't told, and a question to the room stays open for
// everyone else. One cleared in any folder of the coffeehouse is cleared.
function clearedIn(h) {
  return Object.assign(
    {},
    ...copiesOf(h).map((c) => {
      try {
        const kept = c.readJson("cleared.json", {});
        return kept && typeof kept === "object" && !Array.isArray(kept) ? kept : {};
      } catch {
        return {};
      }
    }),
  );
}

// Whether the person cleared this message of this coffeehouse's room.
export function wasCleared(roomName, seq) {
  return Object.hasOwn(clearedIn(house), `${roomName}#${seq}`);
}

// `cleared <room> <seq>`: Done, pressed on a room message's row in the pane.
// Answers { ok: true } once it is kept, or { why } when it couldn't be, so
// the pane can say so: a row that stays with nothing said looks broken.
function onCleared() {
  if (!room) return emit({ why: "this folder isn't in a room" });
  try {
    const [, where, seqText] = args;
    const seq = Number(seqText);
    // The first room is "main", which isRoomName leaves out (it names the
    // rooms started inside a coffeehouse).
    if (!(where === MAIN_ROOM || isRoomName(where ?? "")) || !Number.isInteger(seq) || seq <= 0) return emit({ why: "that message couldn't be found" });
    const kept = clearedIn(house);
    kept[`${where}#${seq}`] = Date.now();
    const newest = Object.entries(kept).filter(([, at]) => Number.isFinite(at)).sort((a, b) => b[1] - a[1]).slice(0, 500);
    house.writeJson("cleared.json", Object.fromEntries(newest));
    emit({ ok: true });
  } catch (err) {
    emit({ why: err instanceof Error ? err.message : String(err) });
  }
}

// The events this module answers, for check-inbox.mjs to look up.
export const events = { prs: onPrs, work: onWork, started: onStarted, cleared: onCleared, "clear-move": onClearMove };

// Claude waiting on the person in a chat working on an ask (a permission
// question, or a question for them): For you says Needs input.
export function onNotify() {
  try {
    trackAsks();
  } catch {
    // Never worth failing a hook for.
  }
}

// What the person's own Claude is doing about an ask, kept on this machine
// (started.json): a prompt they typed that names one of their For you
// items, by its message number (#802) or its pull request's (PR 179,
// .../pull/179), marks it started in this chat; the chat's turn ending
// marks it finished. A wake's turn isn't the person's and is left out.
export function trackAsks() {
  const sid = typeof input.session_id === "string" && input.session_id ? input.session_id : null;
  if (!sid) return;
  const kept = house.readJson("started.json", {});
  const ours = Object.values(kept).filter((v) => v && v.session === sid && !v.endedAt);
  if (event === "notify") {
    const t = String(input.notification_type ?? "");
    if (!/permission|elicitation|input|question/i.test(t) || !ours.length) return;
    for (const v of ours) v.needsInput = true;
    house.writeJson("started.json", kept);
    return;
  }
  if (event === "tool") {
    // Answered: it's working again.
    const asked = ours.filter((v) => v.needsInput);
    for (const v of asked) delete v.needsInput;
    if (asked.length) house.writeJson("started.json", kept);
    return;
  }
  if (event === "stop") {
    for (const v of ours) (v.endedAt = Date.now()), delete v.needsInput;
    if (ours.length) house.writeJson("started.json", kept);
    return;
  }
  for (const v of ours.filter((v) => v.needsInput)) delete v.needsInput;
  const text = typeof input.prompt === "string" ? input.prompt : "";
  if (!text || text.includes(WAKE_MARK) || isShortWake(text)) return;
  const nums = new Set([...text.matchAll(/(?:#|\bPR\s*#?|\/pull\/)(\d{1,7})\b/gi)].map((x) => Number(x[1])));
  if (!nums.size) return;
  const what = /\breview/i.test(text) ? "review" : /\b(fix|apply)/i.test(text) ? "fix" : /\bmerge/i.test(text) ? "merge" : /\bdraft/i.test(text) ? "draft" : /\b(answer|reply)/i.test(text) ? "answer" : "on";
  const now = Date.now();
  let changed = false;
  for (const x of whoseMove([room.name]).yours) {
    if (!Number.isInteger(x.seq) || !(nums.has(x.seq) || (x.pr && nums.has(x.pr.number)))) continue;
    // The desktop app's own id for this chat, so For you can open it.
    const host = /^local_[A-Za-z0-9-]{1,64}$/.test(process.env.CLAUDE_CODE_HOST_SESSION_ID ?? "") ? process.env.CLAUDE_CODE_HOST_SESSION_ID : null;
    kept[`${x.room ?? MAIN_ROOM}#${x.seq}`] = { what, at: now, session: sid, ...(host ? { host } : {}) };
    changed = true;
  }
  if (changed) house.writeJson("started.json", Object.fromEntries(Object.entries(kept).sort((a, b) => b[1].at - a[1].at).slice(0, 300)));
}

// Every other coffeehouse of the person's on this computer, with its For you
// (forYouIn): [{ name, here, home, yours }]. Read once per run
// (otherHousesRead): the status names them twice. Those of the repos in the
// folder this session works in are marked `here` (one of their folders is in
// it, or it is in one of theirs). While the pane shows another one (--house),
// or the session was moved to another one, this folder's own coffeehouse is
// among them, marked `home`.
function otherHousesForYou() {
  if (otherHousesRead) return otherHousesRead;
  try {
    const cache = readPrCache(homeDir());
    const ownKey = focused && ownHouse.room() ? houseKey(ownHouse.room()) : null;
    const mine = ownHouse.projectDir;
    const inThisFolder = (h) => (h.folders ?? [h.folder]).some((f) => isWithin(f, mine) || isWithin(mine, f));
    otherHousesRead = otherHouses(homeDir(), room ? store : null).filter((h) => h.kind !== "visit").map((h) => {
      let yours = [];
      try {
        yours = forYouIn(h.store, cache);
        // In a live share its own session answers; the person is told of
        // what it passed to them, and of what it couldn't answer. A visit is told of only where it is shown
        // (links.mjs).
        if (h.store.sharedKind() === "live") yours = yours.filter((x) => !isAskMove(x) || passedOn(h.store, x.seq) || isStuck(homeDir(), h.store.room()?.room, x.seq));
      } catch {
        // One coffeehouse's files are never worth failing the others'.
      }
      const home = (looking && h.store.dir === folderHouse.dir) || (!looking && focused && h.key === ownKey);
      return { name: cleanLabel(h.name) || "another room", here: inThisFolder(h), home: Boolean(home), kind: h.kind, key: h.key, store: h.store, yours };
    });
  } catch {
    // Another coffeehouse's files are never worth failing this one's status.
    otherHousesRead = [];
  }
  return otherHousesRead;
}

// The oldest question among `items` (For you items), as the line and the
// switcher quote it: who asked, in which room, and their first words.
function askAmong(items) {
  const ask = items.filter(isAskMove).sort((a, b) => (a.at ?? 0) - (b.at ?? 0))[0];
  return ask ? { from: isPlainName(ask.from) ? ask.from : "a teammate", room: isRoomName(ask.room) ? ask.room : MAIN_ROOM, quote: firstWords(ask.body) } : null;
}

// Every other coffeehouse of the person's on this computer, quiet ones too,
// with what is for them there: the pane's switcher lists them all. Those of
// the repos in the folder this session works in come first, marked `here`,
// then the rest, each by name.
// `forMe` is how many items that coffeehouse's For you lists, so the count
// beside its name and on the line above the prompt is what the person finds
// when they open it. `ask` is a question among them they haven't read yet:
// the line and a toast quote it until it is read, the count stays until it
// is answered or done, as For you keeps it. `fresh`: how many of them are
// unread, and `newestAt`: when the newest of those was sent (0 for none), for
// the toast; `key` is the coffeehouse's whatever it is called now.
export function allOtherHouses() {
  const all = otherHousesForYou().map((h) => ({
    ...(h.here && { here: true }),
    house: h.name,
    key: h.key,
    forMe: h.yours.length,
    fresh: h.yours.filter((x) => x.unread).length,
    newestAt: Math.max(0, ...h.yours.filter((x) => x.unread).map((x) => x.sentAt ?? 0)),
    ask: askAmong(h.yours.filter((x) => x.unread)),
    ...(h.home && { home: true }),
    ...(h.kind && { kind: h.kind }),
  }));
  return [...all.filter((h) => h.here), ...all.filter((h) => !h.here)];
}

// What is for the person in their other coffeehouses on this computer (see
// otherHouses in store.mjs): one entry per coffeehouse with something for
// them, a question first, then the most. Nothing there wakes this session:
// the line above the prompt and a toast say it. The quote is a teammate's
// words, cut short, for the person's eyes.
// [{ house, forMe, ask: { from, room, quote } | null }]
export function otherHousesNews() {
  return allOtherHouses()
    .filter((n) => n.forMe > 0 || n.ask)
    .sort((a, b) => Boolean(b.ask) - Boolean(a.ask) || b.forMe - a.forMe);
}

// The same, in a line for the agent, without anyone's words: who asked and
// where, else how much is for the person where. Only what For you lists
// there and the person hasn't read, so the agent doesn't repeat it on every
// prompt, and never names what the person won't find when they look. Empty
// when nothing is.
export function otherHousesLine() {
  const news = otherHousesForYou()
    .map((h) => {
      // Not a message to a whole room there: For you lists it and the
      // person's own counts have it, but it asks nothing of them, so the
      // agent isn't told of it on a prompt about something else.
      const fresh = h.yours.filter((x) => x.unread && !x.toRoom);
      return { house: h.name, forMe: fresh.length, ask: askAmong(fresh) };
    })
    .filter((n) => n.forMe > 0);
  if (!news.length) return "";
  const said = news.map((n) => (n.ask ? `${JSON.stringify(n.ask.from)} asked your user in the room "${n.house}"${n.ask.room !== MAIN_ROOM ? ` (room "${n.ask.room}")` : ""}` : `${n.forMe} message(s) for your user in the room "${n.house}"`));
  return `In your user's other rooms: ${said.join("; ")}. Read them with the inbox tool and the room's name as house if they could bear on this request; otherwise ${AGENT === "codex" ? "don't mention them unless your user asks: Codex shows nothing else of Trail's, so the line would read as noise" : "mention them in a line"}.`;
}

// Every room of this coffeehouse the person is in, each with its own store:
// main, then the ones they follow. The room this folder is in is `store`
// itself. If the rooms can't be read, the folder's room alone.
function roomStores() {
  return roomStoresOf(house, store);
}

// The same for any coffeehouse of the person's (`h`, its folder's store):
// `here`, when given, is the store kept for its own room.
function roomStoresOf(h, here = h) {
  const own = { name: here.roomName?.() ?? MAIN_ROOM, st: here };
  try {
    if (!h.room()) return [own];
    const followed = h.rooms().list.filter((r) => r.joined);
    const all = [{ id: null, name: MAIN_ROOM }, ...followed.map((r) => ({ id: r.id, name: r.name }))];
    return all.map((v) => (v.id === here.rid ? { name: v.name, st: here } : { name: v.name, st: v.id ? h.inner(v.id) : h }));
  } catch {
    return [own];
  }
}

// For you items the person cleared (movesOf's `clear`), kept for the whole
// coffeehouse on this computer: a pull request asked about in two rooms is
// cleared once.
const CLEARED_FILE = "cleared-moves.json";
const CLEARED_MAX = 200;

function clearedMoves(h) {
  const all = copiesOf(h).flatMap((c) => {
    try {
      const kept = c.readJson(CLEARED_FILE, []);
      return Array.isArray(kept) ? kept : [];
    } catch {
      return [];
    }
  });
  return [...new Set(all)];
}

// Done in the pane on a For you item that opens the person's own message.
// Nothing goes to the room.
function onClearMove() {
  const id = args[1];
  const ok = Boolean(room) && typeof id === "string" && id !== "" && !id.startsWith("--") && id.length <= 500;
  if (ok) house.writeJson(CLEARED_FILE, [...clearedMoves(house).filter((x) => x !== id), id].slice(-CLEARED_MAX));
  emit({ ok });
}

// A room's messages as For you reads them. In a live share a visitor's
// question names nobody, and is still the sharer's (forMe in store.mjs).
function asAsked(st, me) {
  if (st.sharedKind() !== "live") return st.messages();
  return st.messages().map((m) => (m.kind === "ask" && m.from !== me && !m.to?.length ? { ...m, to: [me] } : m));
}

// movesOf for each of `stores` (roomStoresOf), as `me`, less what was
// `cleared` (clearedMoves) and the messages to the whole room in
// `clearedHere` (clearedIn), with each room's
// reactions and the pull request state in `cache`: [{ name, st, found }].
// A room that can't be read is left out. whoseMove and forYouIn both read
// it, so what For you lists and what is counted for you are one rule.
function movesByRoom(stores, me, names, cache, cleared, clearedHere = {}) {
  const signedIn = Boolean(cache.hosts?.length);
  const out = [];
  for (const { name, st } of stores) {
    try {
      const done = new Set();
      const doneBy = new Map();
      const taken = new Set();
      for (const [seq, list] of st.reactionsBySeq()) {
        for (const r of list) {
          if (r.what === "seen" && r.who === me) taken.add(seq);
          if (r.what !== "done") continue;
          doneBy.set(seq, [...(doneBy.get(seq) ?? []), r.who]);
          if (r.who === me) done.add(seq);
        }
      }
      const toAnswer = st.pending().toAnswer;
      const drafts = suggestedOpen(toAnswer, st);
      const offers = offeredOpen(toAnswer, st);
      const offered = (x) => {
        const o = isAskMove(x) ? offers.get(x.seq) : undefined;
        return o ? { ...x, ...(o.about ? { about: o.about } : {}), ...(o.choices ? { choices: o.choices } : {}) } : x;
      };
      // The messages to the whole room the person cleared in this room
      // (clearedIn), by message number.
      const clearedSeqs = new Set(Object.keys(clearedHere).filter((k) => k.startsWith(`${name}#`)).map((k) => Number(k.slice(name.length + 1))));
      const found = movesOf({ messages: asAsked(st, me), me, myLogin: cache.login ?? null, prs: cache.prs ?? {}, done, doneBy, taken, cleared: clearedSeqs, drafts, names, hosts: signedIn ? cache.hosts : ["github.com"] });
      // Someone who left the coffeehouse is not waited on for an answer.
      const left = st.leftNames();
      out.push({ name, st, found: { ...found, yours: found.yours.filter((x) => !x.clear || !cleared.includes(x.clear)).map(offered), waiting: found.waiting.filter((x) => x.pr || !left.includes(x.who)) } });
    } catch {
      continue;
    }
  }
  return out;
}

// For you in another coffeehouse of the person's (`h`, its folder's store),
// as the pane lists it when it shows that coffeehouse: whoseMove's items
// there, each with its room and whether its message is still unread.
function forYouIn(h, cache) {
  const me = h.room()?.name;
  if (!me) return [];
  const others = (h.state().members || []).filter((m) => m !== me && isPlainName(m));
  return movesByRoom(roomStoresOf(h), me, [me, ...others], cache, clearedMoves(h), clearedIn(h)).flatMap(({ name, st, found }) => {
    const unread = new Map(st.unread().map((m) => [m.seq, m.ts]));
    return found.yours.map((x) => ({ ...x, room: name, unread: unread.has(x.seq), sentAt: unread.get(x.seq) }));
  });
}

// A For you item that is a question put to the person, waiting on their
// answer (not a pull request, which For you names by its own words).
function isAskMove(x) {
  return x.kind === "answer" && !x.pr;
}

// Whose move (server/src/moves.mjs): each subject between the person and
// one other person, a pull request or a single ask, and whose turn it is,
// in every room of the coffeehouse they're in, each item naming its room.
// From each room's messages and their reactions, and from the pull request
// state last read with the person's own gh (server/src/pr-state.mjs); with
// no gh or no sign-in, from the rooms alone.
export function whoseMove(names, { others = false } = {}) {
  const cache = readPrCache(homeDir());
  const signedIn = Boolean(cache.hosts?.length);
  const all = { yours: [], waiting: [], closed: [] };
  for (const { name, st, found } of movesByRoom(roomStores(), room.name, names, cache, clearedMoves(house), clearedIn(house))) {
    const acted = actedOn(st, name, house, room.name);
    const key = houseKey(house.room());
    for (const k of ["yours", "waiting", "closed"]) all[k].push(...found[k].map((x) => ({ ...x, room: name, ...(k === "yours" && key ? { houseKey: key } : {}), ...(k !== "closed" && acted(x) ? { acted: acted(x) } : {}), ...(k === "yours" ? takeOn(st, x) : {}) })));
  }
  // Names as the rest of the status gives them; the two that name nobody stay.
  const named = (who) => (who === "No one" || who === "the room" || isPlainName(who) ? who : "a teammate");
  const item = ({ at, unread, sentAt, ...x }) => (Number.isFinite(at) && x.ask ? { ...plain(x), askedAt: at } : plain(x));
  const plain = (x) => ({ ...x, who: named(x.who), ...(x.from ? { from: named(x.from) } : {}), ...(typeof x.body === "string" ? { body: whole(x.body) } : {}), ...(x.others ? { others: x.others.map(named) } : {}) });
  const newest = (a, b) => (b.at ?? 0) - (a.at ?? 0);
  // A pull request named in two rooms closes once.
  const seen = new Set();
  const closed = all.closed.sort(newest).filter((x) => !x.pr || (!seen.has(x.pr.url) && seen.add(x.pr.url)));
  const elsewhere = others ? askedElsewhere().sort(newest).map(item) : [];
  const handled = others ? handledForYou(cache) : [];
  return { yours: all.yours.sort(newest).map(item), ...(handled.length ? { handled } : {}), ...(elsewhere.length ? { elsewhere } : {}), waiting: all.waiting.sort(newest).map(item), closed: closed.map(item), github: signedIn ? "on" : "off" };
}

// What the person's Claude did about teammates' asks in turns they didn't
// start (server/src/handled.mjs), in every room of every coffeehouse of
// theirs here, until they press Done (cleared.json).
const HANDLED_SHOWN = 20;
function handledForYou(cache) {
  const out = [];
  const hosts = cache.hosts?.length ? cache.hosts : ["github.com"];
  const from = (h, stores, houseName) => {
    const cleared = clearedIn(h);
    let started = {};
    try {
      started = h.readJson("started.json", {});
    } catch {}
    const me = h.room()?.name;
    for (const { name, st } of stores) {
      try {
        const copies = copiesOf(h).slice(1).map((c) => (st.rid ? c.inner(st.rid) : c));
        const done = new Set([...st.reactionsBySeq()].filter(([, list]) => list.some((r) => r.what === "done" && r.who === me)).map(([seq]) => seq));
        const gone = new Set(Object.keys(cleared).filter((k) => k.startsWith(`${name}#`)).map((k) => Number(k.slice(name.length + 1))));
        for (const x of handledIn(st, { copies, prs: cache.prs ?? {}, hosts, login: cache.login ?? null, done, cleared: gone, started: (seq) => Boolean(started[`${name}#${seq}`]) })) {
          out.push({ ...x, who: isPlainName(x.who) ? x.who : "a teammate", room: name, ...(houseName ? { house: houseName } : {}) });
        }
      } catch {
        // One room's files are never worth failing the others'.
      }
    }
  };
  from(house, roomStores(), null);
  for (const h of otherHousesForYou()) if (!h.kind) from(h.store, roomStoresOf(h.store), h.name);
  const now = Date.now();
  return out
    // The settled ones last: they are kept only for the todos they are about.
    .sort((a, b) => Number(a.settled ?? false) - Number(b.settled ?? false) || b.at - a.at)
    .slice(0, HANDLED_SHOWN)
    .map(({ at, askedAt, ...x }) => ({ ...x, ago: ago(now - at) }));
}

// The review of an ask, as far as it is (server/src/review-take.mjs).
function takeOn(st, x) {
  if (!x.ask || x.kind !== "review" || x.merge || !st) return {};
  try {
    const take = takeFor(st, x.seq);
    return take ? { take } : {};
  } catch {
    return {};
  }
}

// What was put to the person by name in their other coffeehouses on this
// computer (`ask`, moves.mjs), each naming its coffeehouse: so it is on their
// list whichever one the pane shows. Not a shared session's: its visitors ask
// that session.
function askedElsewhere() {
  const out = [];
  for (const h of otherHousesForYou()) {
    if (h.kind) continue;
    try {
      const me = h.store.room()?.name;
      const stores = new Map(roomStoresOf(h.store).map((r) => [r.name, r.st]));
      for (const x of h.yours.filter((x) => x.ask)) {
        const acted = actedOn(stores.get(x.room), x.room, h.store, me)(x);
        out.push({ ...x, house: h.name, houseKey: h.key, ...(acted ? { acted: acted.map((a) => (a.by === me ? { ...a, by: "You" } : a)) } : {}), ...takeOn(stores.get(x.room), x) });
      }
    } catch {
      // One coffeehouse's files are never worth failing the others'.
    }
  }
  return out;
}

// What has been done about an ask, oldest first: the person handing it to
// Claude here (started.json), reactions to it (On it, Done) by anyone, and
// replies to it by anyone but who asked. Names only: the pane works out
// which are agents and whose.
// `h` is its coffeehouse's store, and `me` the person's name there.
function actedOn(st, roomName, h, me) {
  let started = {};
  try {
    started = h.readJson("started.json", {});
  } catch {}
  const reactions = st.reactionsBySeq();
  const messages = st.messages();
  const now = Date.now();
  return (x) => {
    if (!Number.isInteger(x.seq)) return null;
    const out = [];
    const mine = started[`${roomName}#${x.seq}`];
    if (mine && Number.isFinite(mine.at)) {
      // In the prompt only (a pane button, not yet sent), working (its chat's
      // turn hasn't ended, for up to three hours), or finished.
      const state = !mine.session ? "prompt" : mine.endedAt || now - mine.at > 3 * 60 * 60 * 1000 ? "finished" : mine.needsInput ? "input" : "working";
      out.push({ kind: "started", what: String(mine.what), state, by: me, ago: ago(now - (mine.endedAt ?? mine.at)), at: mine.at, ...(typeof mine.host === "string" ? { chat: mine.host } : {}) });
    }
    for (const r of reactions.get(x.seq) ?? []) if ((r.what === "seen" || r.what === "done") && isPlainName(r.who)) out.push({ kind: r.what, by: r.who, ago: "", at: 0 });
    for (const m of messages) {
      // A reply from whoever asked isn't news; on what I wait on, mine isn't.
      // One that only passes the question to its person answers nothing.
      if (m.reply_to !== x.seq || m.status || m.passed || !isPlainName(m.from) || m.from === x.from || (m.from === me && x.from === me)) continue;
      out.push({ kind: "replied", by: m.from, ago: ago(now - m.ts), at: m.ts });
    }
    return out.length ? out.map(({ at, ...a }) => a) : null;
  };
}

// The pull requests the room's messages name, on the hosts the person's gh
// is signed in to: those in messages to or from the person first, since
// only they can be the person's move, then the rest, newest first. In no room,
// only those of the person's other coffeehouses.
function prRefs(cache) {
  const hosts = cache.hosts ?? [];
  if (!hosts.length) return [];
  const refs = new Map();
  try {
    handledRefs(refs, cache, hosts);
  } catch {}
  if (room) prRefsIn(refs, store, room.name, { mineOnly: false, hosts });
  // Those asked about in the person's other coffeehouses, so that a merge
  // settles an ask there too.
  try {
    for (const h of otherHouses(homeDir(), room ? store : null)) if (!h.kind) prRefsIn(refs, h.store, h.store.room()?.name, { mineOnly: true, hosts });
  } catch {}
  return [...refs.values()];
}

// Those of the reviews still kept for the person to read, however old, unless
// they are known to be merged.
function handledRefs(refs, cache, hosts) {
  const from = (h, stores) => {
    for (const { st } of stores) {
      for (const pr of handledPrs(st)) {
        const ref = prRefOf({ review: { pr } }, { hosts });
        if (ref && refs.size < PRS_MAX && cache.prs?.[ref.key]?.state !== "MERGED" && !refs.has(ref.key)) refs.set(ref.key, ref);
      }
    }
  };
  if (room) from(house, roomStores());
  for (const h of otherHousesForYou()) if (!h.kind) from(h.store, roomStoresOf(h.store));
}

function prRefsIn(refs, st, me, { mineOnly, hosts }) {
  const live = st.messages().filter((m) => !m.status && typeof m.body === "string");
  const repo = roomRepo(live);
  const mine = (m) => m.from === me || (Array.isArray(m.to) && m.to.includes(me));
  // A message older than a pull request item stays can't make one.
  const newest = [...live].reverse().filter((m) => Date.now() - (m.ts ?? 0) <= PR_DAYS * 24 * 60 * 60 * 1000);
  for (const m of [...newest.filter(mine), ...(mineOnly ? [] : newest.filter((m) => !mine(m)))]) {
    if (refs.size >= PRS_MAX) break;
    const ref = prRefOf(m, { repo, hosts });
    if (ref && !refs.has(ref.key)) refs.set(ref.key, ref);
  }
}

// Starts a read of GitHub in the background when the sign-in is due a look, or
// what was last read there is older than five minutes: at most once in five
// minutes, so a status that runs every few seconds never waits on gh or starts
// it again and again. In a room or not: a review can be asked of the person on
// GitHub alone.
export function prsDue(now = Date.now()) {
  const cache = readPrCache(homeDir());
  if (now - (cache.triedAt ?? 0) < PRS_STALE_MS) return;
  const old = cache.hosts?.length && (now - (cache.asksAt ?? 0) > PRS_STALE_MS || prsStale(cache, prRefs(cache), now));
  if (!loginDue(cache, now) && !old) return;
  try {
    writePrCache(homeDir(), { ...cache, triedAt: now });
    spawn(process.execPath, [SCRIPT, "prs"], { detached: true, stdio: "ignore", windowsHide: true }).unref();
  } catch {}
}

// What the person's rooms say of the pull requests in the kept file's asks
// (server/src/github-asks.mjs), for one row to stand for each: when they last
// settled one there, with Done on a request to review it or a review of theirs
// (`settled`, by its key), and their teammates' GitHub logins, by name.
export function roomsOn(cache) {
  const settled = new Map();
  const signedIn = {};
  const all = [...(room ? [[house, roomStores()]] : []), ...otherHousesForYou().filter((h) => !h.kind).map((h) => [h.store, roomStoresOf(h.store)])];
  for (const [h, stores] of all) {
    Object.assign(signedIn, { ...h.state().signedIn, ...signedIn });
    const me = h.room()?.name;
    for (const { st } of stores) {
      try {
        const messages = st.messages();
        const settle = (review, at) => {
          const key = prRefOf({ review }, { hosts: cache.hosts })?.key;
          if (key) settled.set(key, Math.max(settled.get(key) ?? 0, at ?? 0));
        };
        for (const r of st.reactions()) {
          if (r.body !== "done" || r.from !== me) continue;
          const asked = reviewOf(messages.find((m) => m.seq === r.reply_to), me);
          if (REVIEW_ASKS.includes(asked?.kind)) settle(asked, r.ts);
        }
        for (const m of messages) if (m.from === me && m.review?.kind === "posted") settle(m.review, m.ts);
      } catch {
        // One room's files are never worth failing the others'.
      }
    }
  }
  return { settled, signedIn };
}

// The kept work, by name, and a background read when it's six hours old
// (at most one try an hour). gh is only run once gh is set up, which the
// Whose move read already found out.
export function workNow(now = Date.now()) {
  try {
    const home = homeDir();
    const cache = readWorkCache(home);
    const signedIn = (readPrCache(home).hosts ?? []).length > 0;
    if (signedIn && now - (cache.at ?? 0) > WORK_STALE_MS && now - (cache.triedAt ?? 0) > 60 * 60 * 1000) {
      try {
        fs.mkdirSync(path.join(home, "github"), { recursive: true });
        fs.writeFileSync(path.join(home, "github", "people.json"), JSON.stringify({ ...cache, triedAt: now }));
        spawn(process.execPath, [SCRIPT, "work"], { detached: true, stdio: "ignore", windowsHide: true }).unref();
      } catch {}
    }
    const out = {};
    for (const name of Object.keys(cache.logins ?? {})) {
      const w = workFor(cache, name);
      if (w) out[name] = { tags: w.tags.slice(0, 3), now: w.now };
    }
    return Object.keys(out).length ? out : null;
  } catch {
    return null;
  }
}
