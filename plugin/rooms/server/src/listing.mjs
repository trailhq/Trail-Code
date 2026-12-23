// Listing this folder's room under its repo on the relay (the repo
// directory), and taking ask-only listings off again.

import path from "node:path";
import { githubRemoteRepo, repoInvite } from "./invite.mjs";
import { registerRepoRoom, unregisterRepoRoom } from "./relay-client.mjs";
import { sealForRepo } from "./codes.mjs";
import { listedField, listingFor, listingLabel, originUrl, repoKeyOf, repoListing, repoTop, rootCommits } from "./repo.mjs";
import { sameRelay } from "./store.mjs";
import { log, store, registerTried, setRegisterTried, unlistTried, setUnlistTried } from "./context.mjs";
import { roomVisibility } from "./connection.mjs";

// A room to list that isn't listed yet: shared with its repo after it
// connected (Share with the repo in the pane writes repoShare into the room),
// or started before the repo's first commit. Listed now, not at the next
// connect; tried again at most once a minute per room and kind, so a folder
// with no commits doesn't ask git every two seconds.
const REGISTER_RETRY_MS = 60_000;
export function registerIfShared() {
  const room = store.room();
  if (!room || !store.state().connected) return;
  const listing = repoListing(room);
  if (!listing) return void unlistIfRefused(room);
  const key = `${store.dir}:${room.room}:${roomVisibility()}:${listing}`;
  if (registerTried?.key === key && Date.now() - registerTried.at < REGISTER_RETRY_MS) return;
  if ((room[listedField(listing)] ?? []).some((r) => r.endsWith(`:${roomVisibility()}`))) return;
  const tried = { key, at: Date.now() };
  setRegisterTried(tried);
  void registerRoom()
    .then((result) => {
      // A relay with no repo directory, or older than one: not asked again.
      if (result === "off" || result === "unsupported") tried.at = Infinity;
    })
    .catch((err) => log(`coffeehouse: couldn't list the room under its repo: ${err.message}`));
}

// The person said no to the default listing after it was made (Take it off
// the list in the pane sets repoShare to false): its ask-only listings come
// off the relay, and the room forgets them once all are gone. Tried at most
// once a minute, as listing is.
function unlistIfRefused(room) {
  if (room.repoShare !== false || !(room.asked ?? []).length) return;
  const key = `${store.dir}:${room.room}`;
  if (unlistTried?.key === key && (unlistTried.busy || Date.now() - unlistTried.at < REGISTER_RETRY_MS)) return;
  const tried = { key, at: Date.now(), busy: true };
  setUnlistTried(tried);
  void unregisterAsked(room, "on the person's no")
    .then((gone) => {
      const now = store.room();
      if (gone && now?.room === room.room) store.saveRoom({ ...now, asked: [] });
    })
    .finally(() => {
      tried.busy = false;
      tried.at = Date.now();
    });
}

// Takes a room's ask-only listings off its repo's list on the relay, one
// repo key at a time. True when every one is gone (or the relay keeps no
// list to take them off); false when the relay refused one, which is logged.
export async function unregisterAsked(room, why) {
  const asked = Array.isArray(room.asked) ? room.asked : [];
  let gone = true;
  for (const key of new Set(asked.map((entry) => entry.split(":")[0]))) {
    try {
      await unregisterRepoRoom(room, key);
    } catch (err) {
      gone = false;
      log(`coffeehouse: couldn't take the room off its repo's list ${why}: ${err.message}`);
    }
  }
  return gone;
}

// Lists this folder's room under its repo on the relay (the repo directory),
// once per repo key and kind of room, so whoever starts Coffeehouse in a
// clone of the repo later is offered this room instead of starting another.
// Only the room's creator, or a member whose repo publishes this room, does;
// with its invite only when the creator shared it with the repo (or the repo
// publishes it), else with who to ask for one.
export async function registerRoom() {
  const room = store.room();
  if (!room) return;
  const dir = store.projectDir;
  const commits = rootCommits(dir);
  if (!commits.length) return;
  const top = repoTop(dir);
  const published = (top && repoInvite(top)) || repoInvite(dir);
  const publishes = Boolean(published && published.room === room.room && sameRelay(published.relayUrl, room.relayUrl));
  const creator = store.state().creator ?? room.creator === true;
  const listing = listingFor({ creator, room, repoFilePublishesThisRoom: publishes });
  if (!listing) return;
  const visibility = roomVisibility();
  const field = listedField(listing);
  const label = listingLabel({ listing, room, publishedName: publishes ? published.roomName : null, repoName: githubRemoteRepo(originUrl(dir)) ?? path.basename(top ?? dir) });
  const done = new Set(room[field] ?? []);
  const invite = { ...room };
  for (const commit of commits) {
    const key = repoKeyOf(commit);
    if (done.has(`${key}:${visibility}`)) continue;
    const withInvite = visibility === "public" && listing === "join";
    const sealed = withInvite ? await sealForRepo(commit, invite) : null;
    const ask = withInvite ? null : [room.name];
    const result = await registerRepoRoom(invite, key, { label, sealed, ask });
    if (result !== "ok") return result; // an older relay, or one without a directory
    done.add(`${key}:${visibility}`);
  }
  if (store.room()?.room === room.room) store.saveRoom({ ...store.room(), repoKeys: commits.map(repoKeyOf), [field]: [...done] });
}
