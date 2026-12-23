// Joining a room: what the join tool and joining by itself share, and
// joining this folder's repo room with nobody to ask (autoJoin).

import { autoJoinPlan } from "./rooms.mjs";
import { noteAutoJoin } from "./store.mjs";
import { log, home, store, connection, autoJoining, newMemberSecret, resolvePublished, setAutoJoining, setConnection } from "./context.mjs";
import { connect } from "./connection.mjs";
import { quietSignIn } from "./signin.mjs";

// Joins the room this folder's repo publishes, by itself, when the session's
// folder has none (see autoJoinPlan): the steps of the join tool, with nobody
// to ask. Whatever needs the person (a name that's taken there, GitHub
// sign-in, an invite whose key doesn't match) leaves the folder out of the
// room, noted as failed, and the session offers the room instead. Its hooks
// tell the agent what happened, so the person hears it (see check-inbox).
export function autoJoin() {
  // Busy only for this folder: one still waiting to look its code up again
  // doesn't hold up the folder the session moved to.
  if (autoJoining === store || store.room()) return;
  let plan;
  try {
    plan = autoJoinPlan({ home, projectDir: store.projectDir });
  } catch (err) {
    log(`coffeehouse: couldn't check this folder's repo room: ${err.message}`);
    return;
  }
  if (!plan) return;
  const target = store;
  setAutoJoining(target);
  joinPublished(target, plan)
    .catch((err) => log(`coffeehouse: couldn't join this repo's room by itself: ${err.message}`))
    .finally(() => {
      if (autoJoining === target) setAutoJoining(null);
    });
}

// How long auto-join waits before looking a published code up again, at
// first and at most (COFFEEHOUSE_AUTO_JOIN_RETRY_MS shortens it in tests).
const AUTO_JOIN_RETRY_MS = Number(process.env.COFFEEHOUSE_AUTO_JOIN_RETRY_MS) || 5_000;
const AUTO_JOIN_RETRY_MAX_MS = Math.max(AUTO_JOIN_RETRY_MS, 5 * 60_000);

async function joinPublished(target, { published, name, member }) {
  const { invite, file, roomName, code, ...rest } = published;
  const note = (state, why) =>
    noteAutoJoin(home, target.projectDir, { state, room: published.room, roomName, name, file, at: Date.now(), told: false, ...(why && { why }) });
  let credentials = rest;
  if (code) {
    // A published code is looked up on the relay the file names. A relay
    // that can't be reached, or answers "too many" or an error, may answer
    // later: tried again, less often each time, while the session is still
    // in this folder, as a saved room keeps reconnecting. Only a code the
    // relay doesn't have, or retired, is a join that needs the person.
    let parts;
    for (let wait = AUTO_JOIN_RETRY_MS; ; wait = Math.min(wait * 2, AUTO_JOIN_RETRY_MAX_MS)) {
      try {
        parts = await resolvePublished(invite, published.relayUrl);
        break;
      } catch (err) {
        if (!err.transient) return note("failed", "the code the repo publishes didn't work");
        log(`coffeehouse: couldn't look up this repo's room code yet (${err.message}); trying again in ${Math.round(wait / 1000)}s`);
      }
      await new Promise((r) => setTimeout(r, wait).unref?.());
      if (store !== target || target.room()) return; // the session moved on, or joined, meanwhile
    }
    if (parts.room !== published.room || parts.ticket) return note("failed", "the code the repo publishes opens another room");
    credentials = { relayUrl: parts.relayUrl, room: parts.room, token: parts.token, key: parts.key, code };
    if (store !== target || target.room()) return; // the session moved on, or joined, while it was looked up
  }
  const room = { ...credentials, name, member: member ?? newMemberSecret(), ...(roomName && { label: roomName }) };
  beginEmpty(target);
  target.saveRoom(room);
  connect(room);
  quietSignIn(room);
  log(`coffeehouse: joining ${target.projectDir}'s repo room as ${name}, by itself`);
  // The session may move to another folder meanwhile: then the room stays
  // saved for this one, as a join there would have left it.
  const here = () => store === target && connection !== null;
  const giveUp = (why) => {
    connection.close();
    setConnection(null);
    target.leave();
    note("failed", why);
    log(`coffeehouse: didn't join this repo's room by itself: ${why}`);
  };
  await new Promise((r) => setTimeout(r, 1500));
  if (!here()) return;
  // Reasons are our own words, never the relay's: the hooks pass them on.
  if (connection.refused) return giveUp(connection.nameTaken ? `the name "${name}" is taken there` : "the relay refused it");
  if (connection.renewing) await connection.renewing;
  if (!here()) return;
  if (connection.authFailed && !connection.needsSignIn) await new Promise((r) => setTimeout(r, 500));
  if (connection.renewing) await connection.renewing;
  if (!here()) return;
  if (connection.needsSignIn) return giveUp("the room asks for GitHub sign-in");
  // In (or not reachable yet, and kept like a join: it keeps retrying).
  note("joined");
  if (!target.state().connected) return;
  await historySettled();
  if (!here()) return;
  if (!target.messages().length && target.unreadable().length) return giveUp("the published invite's key doesn't match the room");
  // A newcomer starts caught up: the history is context, not news.
  target.markRead(target.state().lastSeq);
}

// Waits until the room's history has stopped arriving after a join (the
// relay sends it all on sync), up to a few seconds.
export async function historySettled(quietMs = 600, maxMs = 6000, of = null) {
  const start = Date.now();
  let seen = (of ?? store).state().lastSeq;
  let since = Date.now();
  while (Date.now() - start < maxMs) {
    await new Promise((r) => setTimeout(r, 150));
    const now = (of ?? store).state().lastSeq;
    if (now !== seen) {
      seen = now;
      since = Date.now();
    } else if (Date.now() - since >= quietMs) return;
  }
}

// A folder with no room starts one from nothing: whatever is left in its
// state folder for a room (written by another process sharing it, for the
// room it was in) is deleted before the new room is saved, so a new room never
// shows an old room's messages, members, read marks or questions.
export function beginEmpty(s) {
  if (!s.room()) s.clearRoomData();
}
