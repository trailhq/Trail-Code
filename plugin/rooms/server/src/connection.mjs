// The connection to this folder's room, and following the session as it
// moves between folders and rooms.

import { askedReviewFor } from "./asked-review.mjs";
import { announceRuns } from "./review-announce.mjs";
import { plainClient } from "./agent.mjs";
import { RelayConnection } from "./relay-client.mjs";
import { adoptRepoCode, adoptRepoToken } from "./rooms.mjs";
import { Store, isSpareFolder } from "./store.mjs";
import { askedReviews, log, home, VERSION, FEATURES, store, connection, currentProjectDir, currentPluginVersion, countsOff, newMemberSecret, installFor, resolvePublished, server, forgetRoomInMemory, setConnection, setStore } from "./context.mjs";
import { registerIfShared, registerRoom } from "./listing.mjs";
import { tendOtherHouses, answerShares, dropOver } from "./houses.mjs";
import { tokenFor } from "./signin.mjs";
import { standingCode } from "./invitation.mjs";
import { autoJoin } from "./joining.mjs";

export function connect(room) {
  // A token the creator rotated away still connects, but its codes let
  // nobody in: take the repo's newer invite first, when it has one.
  if (store.state().tokenCurrent === false) {
    if (adoptRepoToken(store)) {
      store.updateState({ tokenCurrent: true });
      room = store.room();
    } else {
      // A repo that publishes a code: looked up, then connected again with
      // the token it opens.
      const target = store;
      void adoptRepoCode(target, resolvePublished)
        .then((changed) => {
          if (!changed || store !== target || target.room()?.room !== room.room) return;
          target.updateState({ tokenCurrent: true });
          connect(target.room());
        })
        .catch((err) => log(`coffeehouse: couldn't look up the repo's newer room code: ${err.message}`));
    }
  }
  if (!room.member) {
    room = { ...room, member: newMemberSecret() };
    store.saveRoom(room);
  }
  connection?.close();
  setConnection(
    new RelayConnection({
      store,
      room,
      log,
      version: VERSION,
      pluginVersion: currentPluginVersion,
      githubToken: () => tokenFor(store.room() ?? room),
      client: () => plainClient(server.server.getClientVersion()),
      commands: FEATURES.commands,
      noCount: countsOff(),
      install: installFor(room.relayUrl),
      askedReview: (s, m) => askedReviewFor(s, m, { cache: askedReviews, log }),
      // A review posted on GitHub gets its line in the room from whichever of
      // the person's servers is connected there (review-announce.mjs).
      onLive: (c) => announceRuns(c),
    }),
  );
  connection.connect();
  // Once in, list the room under this folder's repo, if this member should.
  void connected(15_000)
    .then((ok) => (ok ? registerRoom() : null))
    .catch((err) => log(`coffeehouse: after connecting: ${err.message}`));
  // A public room's creator keeps a code, so the room can go in the repo by
  // its code (see publishRoom) even when start couldn't make one.
  void connected(15_000)
    .then((ok) => (ok && !store.room()?.code && store.state().creator && roomVisibility() === "public" ? standingCode() : null))
    .catch((err) => log(`coffeehouse: couldn't make the room's code: ${err.message}`));
}

// Waits until this session's connection is in, up to `ms`: the relay counts
// someone a member (who may store invite codes) once they've connected.
export async function connected(ms = 5000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    if (store.state().connected) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return store.state().connected === true;
}

// Public or private: the relay's word once connected, else what was chosen
// at start, else public (a room from before rooms had a kind).
export function roomVisibility() {
  return store.state().visibility ?? store.room()?.visibility ?? "public";
}

// Moves to the session's real folder once the hooks have recorded it, leaving
// the room of the folder we started in, if any.
function followProject() {
  const next = new Store(home, currentProjectDir());
  if (next.dir === store.dir) return;
  log(`coffeehouse: session moved from ${store.projectDir} to ${next.projectDir}`);
  markOffline();
  connection?.close();
  setConnection(null);
  // A room joined while the session sat in a pre-warmed spare folder belongs
  // to the folder it moved to.
  if (!next.room() && store.room() && isSpareFolder(store.projectDir)) {
    store.moveRoomTo(next);
    log(`coffeehouse: moved the room joined in ${store.projectDir} to ${next.projectDir}`);
  }
  setStore(next);
  const room = store.room();
  if (room) connect(room);
  else autoJoin();
}

// Another process sharing this folder (a second session there) left its room,
// or left and started or joined another: this server's connection is for a
// room the folder is no longer in. It is closed, with what was held for that
// room, and the room the folder is in now, if any, is connected. A session
// that started in no room finds one here once another session of the folder
// joins it: its hooks read the room from then on, so its tools must too.
function followRoom() {
  const now = store.room();
  if (!connection) {
    if (now) connect(now);
    return;
  }
  if (now?.room === connection.room.room) return;
  log(`coffeehouse: this folder left room ${connection.room.room}${now ? ` for room ${now.room}` : ""}`);
  connection.close();
  setConnection(null);
  forgetRoomInMemory();
  setStore(new Store(home, store.projectDir));
  if (now) connect(store.room());
}

export function safeFollow() {
  try {
    followProject();
    followRoom();
    registerIfShared();
  } catch (err) {
    log(`coffeehouse: couldn't follow the session's folder: ${err.message}`);
  }
  try {
    tendOtherHouses();
  } catch (err) {
    log(`coffeehouse: couldn't look after your other coffeehouses: ${err.message}`);
  }
  try {
    dropOver();
  } catch (err) {
    log(`coffeehouse: couldn't clear a shared session that is over: ${err.message}`);
  }
  answerShares();
}

// When the session ends, record that this side is offline, so status readers
// (the hooks and the status line) don't trust a stale "connected".
export function markOffline() {
  try {
    // Only if this process still holds the connection: a newer process of the
    // same member (a plugin reload) may already be connected.
    if (store.room() && connection?.ownsState()) store.updateState({ connected: false, members: [] });
  } catch (err) {
    log(`coffeehouse: couldn't record going offline: ${err.message}`);
  }
}
