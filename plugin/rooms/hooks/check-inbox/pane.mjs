// What the room pane's buttons do: rooms, sharing, the switcher, settings,
// marks of what the person has seen, and drafts kept for them.

import { plainLook } from "../../server/src/badge.mjs";
import { clearSentForYou } from "../../server/src/mode.mjs";
import { queueGuideEvent } from "../../server/src/guide-events.mjs";
import { noteHandled } from "../../server/src/handled.mjs";
import { clearAnswered, noteAnswered } from "../../server/src/inbox.mjs";
import { publishRoom, roomsHere, unlistRoom } from "../../server/src/rooms.mjs";
import { shareCallKey } from "../../server/src/share.mjs";
import { MAIN_ROOM, isRoomName, roomNameFrom, homeDir, updateSettings, noteShareCall } from "../../server/src/store.mjs";
import { noteShown } from "./marks.mjs";
import { listedHere } from "./no-room.mjs";
import { args, emit, event, house, MINE, room, store } from "./setup.mjs";

// As long as a message may be (send's limit).
const MAX_DRAFT_CHARS = 8000;

// The room pane in a folder with no room: the rooms to open or join instead.
function onRooms() {
  const found = roomsHere({ home: homeDir(), here: store.projectDir });
  // Listed for its repo with only whom to ask (the default): the pane's
  // Share card says so. Not once the person took it off the list, while the
  // server is still taking it off the relay.
  const asked = house.room()?.repoShare !== false && (house.room()?.asked ?? []).length > 0;
  emit({ ...found, ...(asked && { here: { ...found.here, asked } }), ...(!house.room() && { listed: listedHere() }) });
}

// The room pane's Share with the repo, pressed by the person.
// The module notes which session a share call comes from, just before the
// call (store.mjs, noteShareCall): args are the call's {topic, summary} as
// JSON, the transcript and the session id.
function onShareContext() {
  let call = {};
  try {
    call = JSON.parse(String(args[1] ?? "{}"));
  } catch {}
  noteShareCall(homeDir(), shareCallKey(call ?? {}), { transcript: String(args[2] ?? ""), session: String(args[3] ?? "") });
  emit({ ok: true });
}

function onPublish() {
  emit(publishRoom(house));
}

// The room pane's Take it off the list, pressed by the person.
function onUnlist() {
  emit(unlistRoom(house));
}

// The room pane's switcher: moves this folder to a room it already follows
// ("main" for the coffeehouse's first). Joining one needs the relay, so the
// pane asks the session for that instead.
function onSwitch() {
  const name = roomNameFrom(args[1]);
  const to = name === MAIN_ROOM ? null : house.rooms().list.find((r) => r.name === name && r.joined);
  const ok = Boolean(room) && (name === MAIN_ROOM || Boolean(to));
  if (ok) {
    // Only the pane switches this way: the person was in the room they
    // leave, so it is seen to its last message, and its row under ROOMS
    // counts from there. (The room entered keeps what's new drawn as new in
    // its feed.) Claude's own read mark is untouched.
    seenAll(store);
    house.setCurrentRoom(to ? to.id : null);
  }
  emit({ ok });
}

// The room pane's New room, after Create: the note for main is offered by
// the agent on the next prompt, as /room's create answer offers it. Not for
// a private room: main isn't told of it.
function onNoteOffer() {
  const name = roomNameFrom(args[1]);
  const isPrivate = house.rooms().list.some((r) => r.name === name && r.visibility === "private");
  const ok = Boolean(room) && isRoomName(name) && name !== MAIN_ROOM && !isPrivate;
  if (ok) house.updateHookState({ noteOffer: { room: name, at: Date.now(), dir: house.projectDir ?? null } });
  emit({ ok });
}

// The room pane's guide (How to use): one of its moments, queued in this
// folder's state for the server to send to the relay's usage counts
// (relay-client.mjs's sendGuideEvents). Anything but a guide event is
// refused.
function onGuide() {
  const change = house.updateHookState((h) => queueGuideEvent(h, { event: args[1], detail: args[2] ?? null }, Date.now(), MINE));
  emit({ ok: change !== null });
}

// The room pane's Settings: the character the person picked (JSON), or
// "null" for the one drawn from their name. One for all their coffeehouses,
// in settings.json; each server sends it to its relay (RelayConnection's
// sendLook), so teammates see it within a ping.
function onLook() {
  const typed = args[1];
  let look = null;
  let ok = true;
  if (typed && typed !== "null") {
    try {
      look = plainLook(JSON.parse(typed));
    } catch {
      look = null;
    }
    ok = look !== null;
  }
  if (ok) updateSettings(homeDir(), { look });
  emit({ ok });
}

function onLooked() {
  markLooked(Number(args[1]));
}

// `shown <seq,seq,...> [room]`: these messages were put before the person,
// opened in the pane or read out by Claude, in the room named or this one.
function onShown() {
  const seqs = String(args[1] ?? "").split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0);
  const there = args[2] && roomNameFrom(args[2]) !== store.roomName() ? roomNameFrom(args[2]) : null;
  const inner = there && there !== MAIN_ROOM ? house.rooms().list.find((r) => r.name === there && r.joined) : null;
  const ok = Boolean(room) && seqs.length > 0 && (!there || there === MAIN_ROOM || Boolean(inner));
  if (ok) noteShown(!there ? store : inner ? house.inner(inner.id) : house, seqs);
  emit({ ok });
}

function onLater() {
  setAside(Number(args[1]));
}

function onSuggest() {
  suggest(Number(args[1]), args[2]);
}

function onOffer() {
  offer(Number(args[1]), args[2]);
}

function onAnswered() {
  if (room && event === "answered") {
    noteAnswered(store, Number(args[1]));
    noteHandled(store, Number(args[1]));
  }
  if (room && event === "seen") clearAnswered(store);
  emit({ ok: Boolean(room) });
}

function onWelcomed() {
  if (room && (store.hookState().joins ?? []).length) store.updateHookState({ joins: [] });
  emit({ ok: Boolean(room) });
}

// Clear and Clear all on Sent for you: off the person's list, on this
// computer (mode.mjs's clearSentForYou). Args: the message, and "older" for
// every one up to it.
function onClearSent() {
  emit({ ok: Boolean(room) && clearSentForYou(store, Number(args[1]), { older: args[2] === "older" }) });
}

// The events this module answers, for check-inbox.mjs to look up.
export const events = { rooms: onRooms, "share-context": onShareContext, publish: onPublish, unlist: onUnlist, switch: onSwitch, "note-offer": onNoteOffer, guide: onGuide, look: onLook, "replies-read": onLooked, looked: onLooked, shown: onShown, later: onLater, "undo-later": onLater, suggest: onSuggest, offer: onOffer, answered: onAnswered, seen: onAnswered, welcomed: onWelcomed, "clear-sent": onClearSent };

// A room seen to its last message, as the pane's own mark (lookedSeq).
function seenAll(s) {
  const last = s.messages().at(-1)?.seq;
  if (!Number.isInteger(last)) return;
  s.updateHookState((h) => (last > (h.lookedSeq ?? 0) ? { lookedSeq: last } : null));
}

// The person pressed Mark all read in the room pane, up to `seq`.
function markLooked(seq) {
  if (!Number.isInteger(seq) || seq < 1) throw new Error(`trail: ${event} needs a message number, got ${args[1]}`);
  if (room) {
    store.updateHookState((h) => {
      const change = {
        ...(seq > (h.lookedSeq ?? 0) ? { lookedSeq: seq } : {}),
        ...(seq > (h.repliesReadSeq ?? 0) ? { repliesReadSeq: seq } : {}),
      };
      return Object.keys(change).length ? change : null;
    });
  }
  emit({ ok: Boolean(room) });
}

// Later and Undo, from a room pane before Needs you: nothing to do now (Done
// closes a message instead), so older panes get a plain yes.
function setAside(seq) {
  if (!Number.isInteger(seq) || seq < 1) throw new Error(`trail: ${event} needs a message number, got ${args[1]}`);
  emit({ ok: Boolean(room) });
}

// Claude drafted `body` as the reply to question `seq` in a turn nobody typed
// (a wake). Nothing is sent: it waits on the question's card in the room pane
// until the person presses Send, or says yes to it in the chat. Only an open
// question takes one, and an answered question's draft is dropped.
function suggest(seq, body) {
  if (!Number.isInteger(seq) || seq < 1) throw new Error(`trail: suggest needs a message number, got ${args[1]}`);
  const text = String(body ?? "").trim();
  if (!text) throw new Error("trail: suggest needs the reply's text");
  const open = room ? store.pending().toAnswer : [];
  if (open.includes(seq)) {
    store.updateHookState((h) => ({
      suggested: {
        ...Object.fromEntries(Object.entries(h.suggested ?? {}).filter(([s]) => open.includes(Number(s)))),
        [seq]: { body: text.slice(0, MAX_DRAFT_CHARS), at: Date.now() },
      },
    }));
  }
  emit({ ok: open.includes(seq) });
}

// What Claude offered with question `seq`, for the person to settle it: what
// it is about, and the answers that fit it (hooks/background.ts made them one
// line each). Only shown: an answer goes on the person's press.
function offer(seq, given) {
  if (!Number.isInteger(seq) || seq < 1) throw new Error(`trail: offer needs a message number, got ${args[1]}`);
  const { about, choices } = JSON.parse(given);
  const open = room ? store.pending().toAnswer : [];
  if (open.includes(seq)) {
    store.updateHookState((h) => ({
      offered: {
        ...Object.fromEntries(Object.entries(h.offered ?? {}).filter(([s]) => open.includes(Number(s)))),
        [seq]: { ...(typeof about === "string" && { about }), ...(Array.isArray(choices) && { choices: choices.filter((c) => typeof c === "string") }) },
      },
    }));
  }
  emit({ ok: open.includes(seq) });
}
