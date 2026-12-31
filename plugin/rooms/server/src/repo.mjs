// A repo's identity for the relay's directory: its first commit. Every
// clone has it, and so does every fork: a private repo's is hard to guess,
// an open-source project's is public. It doesn't depend on where the repo
// is hosted. The relay is sent a hash of it, and the room's label in plain
// text (the GitHub owner/name, or the folder's name).
//
// Coffeehouse never has to be in that commit, or in any: it can be added at
// any point in a repo's life.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { openFromRepo } from "./codes.mjs";
import { REPO_ROOM_FILES, cleanLabel, githubRemoteRepo, relayUrlOrNull, repoInvite } from "./invite.mjs";

export { cleanLabel };
import { isPlainName, sameRelay } from "./store.mjs";

function git(dir, ...args) {
  return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", timeout: 3000, stdio: ["ignore", "pipe", "ignore"], windowsHide: true }).trim();
}

// The repo's first commits, sorted: more than one when unrelated histories
// were merged. None outside a repo, before the first commit, or in a shallow
// clone (it reports where its history was cut, not where it began).
export function rootCommits(dir) {
  try {
    if (git(dir, "rev-parse", "--is-shallow-repository") === "true") return [];
    const out = git(dir, "rev-list", "--max-parents=0", "HEAD");
    return out ? out.split("\n").map((s) => s.trim()).filter((s) => /^[0-9a-f]{40,64}$/.test(s)).sort() : [];
  } catch {
    return [];
  }
}

export function repoKeyOf(commit) {
  return createHash("sha256").update(`coffeehouse-repo:${commit}`).digest("base64url");
}

// How a room is listed under its repo, from what its creator chose:
//   "join": its invite sealed under the repo's first commit, so anyone with a
//           clone can join it (the start skill's choice, or Share with the
//           repo in the pane). A private room has no invite to seal: it is
//           listed as "ask" whatever was chosen.
//   "ask":  only its label and who to ask for an invite (the default for a
//           room started in a repo), so a teammate who starts Coffeehouse in
//           a clone is told the repo has a room instead of starting a second.
//   null:   not listed (the creator said no, or the room is from before
//           rooms were listed by default and nobody chose).
// A room already listed by a version from before this choice counts as
// "join", so the rooms people already find from their clones stay listed.
export function repoListing(room) {
  if (room?.repoShare === true) return "join";
  if (room?.repoShare === "ask") return "ask";
  if (room?.repoShare === false) return null;
  return Array.isArray(room?.registered) && room.registered.length > 0 ? "join" : null;
}

// Where a room remembers the repo keys it was listed under, as
// `${key}:${visibility}`: "registered" for a listing the creator chose (a
// public room's with its invite, a private room's with who to ask), "asked"
// for a default listing of either kind, with only who to ask.
// Apart, so a version from before "ask" never reads an ask listing as the
// person's choice to share the room's invite.
export function listedField(listing) {
  return listing === "ask" ? "asked" : "registered";
}

// The label an ask-only listing carries when the room has no name of its
// own. Such a listing is made without the person's yes, so it doesn't tell
// the relay which repo it is (the owner/name, or a folder name that can be
// a client's): a clone, which knows its own repo, shows that name instead.
export const UNNAMED_LABEL = "coffeehouse";

// The label a room is listed under: an ask-only listing gives only the
// room's own name, else UNNAMED_LABEL; a listing the person chose to share
// (or that the repo's file publishes) names the repo as before.
export function listingLabel({ listing, room, publishedName = null, repoName }) {
  if (listing === "ask") return cleanLabel(room?.label ?? "") || UNNAMED_LABEL;
  return room?.label ?? publishedName ?? repoName;
}

// This folder's repo, as a clone names it: its GitHub owner/name, else its
// folder's name.
export function localRepoName(dir) {
  const top = repoTop(dir) ?? dir;
  return githubRemoteRepo(originUrl(dir)) ?? path.basename(top);
}

// How this member lists the room under the repo they're in, or null: its
// creator as repoListing says, and a member whose repo publishes this very
// room with its invite (the file already gives it to every clone). A member
// who joined from an unrelated folder never lists it, or the room would
// show up under repos it isn't for.
export function listingFor({ creator, room, repoFilePublishesThisRoom }) {
  if (repoFilePublishesThisRoom === true) return "join";
  return creator === true ? repoListing(room) : null;
}

// The repo's top folder, or null.
export function repoTop(dir) {
  try {
    return git(dir, "rev-parse", "--show-toplevel") || null;
  } catch {
    return null;
  }
}

// The repo's origin remote URL, or "".
export function originUrl(dir) {
  try {
    return git(dir, "remote", "get-url", "origin");
  } catch {
    return "";
  }
}

// The rooms this folder's repo already has, for start's first check, from
// (in order) the relay's repo directory, the repo's .coffeehouse.json, and
// rooms this person is in from another clone or worktree of the same repo.
// One entry per room. Each is { source, label, visibility, joinable, ask?,
// members?, name?, room?, invite? } (members: how many are in it, from the
// relay's list); `invite` (credentials, or a published code's
// text) stays in the server, which joins with it, and is never shown. A
// directory entry whose room is on another relay than the one asked is
// dropped: it can't send credentials elsewhere.
export async function findRepoRooms({ projectDir, home, listRepoRooms, defaultRelay }) {
  const commits = rootCommits(projectDir);
  if (!commits.length) return [];
  const found = new Map();
  const add = (relayUrl, room, entry) => {
    const key = `${keyOfRelay(relayUrl)}#${room}`;
    if (!found.has(key)) found.set(key, entry);
  };

  // The repo's own file first: a directory entry can be listed by anyone
  // on the relay who knows the repo's first commit (public for a public
  // repo), so it comes after what the repo itself names.
  const top = repoTop(projectDir) ?? projectDir;
  const published = repoInvite(top);
  if (published) {
    // A published code is passed on as the text to join with, looked up only
    // then; an up1. invite as its credentials.
    const { invite, file, roomName, code, ...credentials } = published;
    const how = code ? invite : credentials;
    add(published.relayUrl, published.room, { source: "file", label: roomName ?? path.basename(top), visibility: "public", joinable: true, ...(code && { room: published.room }), invite: how });
  }
  for (const marker of privateMarkers(top)) {
    add(marker.relay, marker.room, { source: "file", label: marker.label, visibility: "private", joinable: false, ask: marker.ask });
  }

  const ours = new Set(commits);
  for (const room of roomsOnThisMachine(home)) {
    if (path.resolve(room.projectDir) === path.resolve(projectDir)) continue;
    if (!rootCommits(room.projectDir).some((c) => ours.has(c))) continue;
    const { relayUrl, room: id, token, key } = room;
    add(relayUrl, id, { source: "mine", label: room.label ? cleanLabel(room.label) : path.basename(room.projectDir), visibility: "public", joinable: true, name: room.name, invite: { relayUrl, room: id, token, key } });
  }

  // Each sealed entry costs a scrypt to open: at most MAX_OPENED of them.
  let opened = 0;
  for (const commit of commits) {
    let entries;
    try {
      entries = await listRepoRooms(defaultRelay, repoKeyOf(commit));
    } catch {
      entries = null; // unreachable: the repo file and this machine still count
    }
    if (!Array.isArray(entries)) continue;
    for (const e of entries) {
      if (typeof e?.room !== "string" || typeof e?.label !== "string") continue;
      // An unnamed listing: shown with this clone's own repo name.
      const label = e.label === UNNAMED_LABEL ? cleanLabel(localRepoName(projectDir)) || "room" : cleanLabel(e.label);
      if (!label) continue;
      // How many people are in it, where the relay says (a public room's).
      const size = Number.isInteger(e.members) && e.members > 0 ? { members: Math.min(e.members, 9999) } : {};
      if (e.visibility === "private") {
        add(defaultRelay, e.room, { source: "directory", label, visibility: "private", joinable: false, ask: plainNames(e.ask), ...size });
        continue;
      }
      // A public room listed without its invite (by default, until its
      // creator shares it with the repo, or after its invite changed): who to
      // ask, as for a private one.
      if (typeof e.sealed !== "string") {
        add(defaultRelay, e.room, { source: "directory", label, visibility: "public", joinable: false, ask: plainNames(e.ask), ...size });
        continue;
      }
      if (opened >= MAX_OPENED) continue;
      opened += 1;
      let invite;
      try {
        invite = await openFromRepo(commit, e.sealed);
      } catch {
        continue;
      }
      if (!sameRelay(invite.relayUrl, defaultRelay) || invite.room !== e.room) continue;
      add(invite.relayUrl, invite.room, { source: "directory", label, visibility: "public", joinable: true, ...size, invite });
    }
  }

  return [...found.values()];
}

const MAX_OPENED = 10;

function keyOfRelay(url) {
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
}

function plainNames(list) {
  return (Array.isArray(list) ? list : []).filter(isPlainName).slice(0, 10);
}

// A repo's announced private rooms: entries in .coffeehouse.json's `rooms`
// with `private: true`. They carry no credentials, only who to ask.
export function privateMarkers(top) {
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(path.join(top, REPO_ROOM_FILES[0]), "utf8"));
  } catch {
    return [];
  }
  return (Array.isArray(parsed?.rooms) ? parsed.rooms : [])
    .filter((r) => r?.private === true && typeof r.room === "string" && relayUrlOrNull(r.relay))
    .map((r) => ({ relay: relayUrlOrNull(r.relay), room: r.room, label: typeof r.label === "string" && r.label.trim() ? r.label.trim().slice(0, 60) : path.basename(top), ask: plainNames(r.ask) }));
}

// The rooms this person is in on this computer, from each project's
// room.json, where the folder still exists.
function roomsOnThisMachine(home) {
  let dirs;
  try {
    dirs = fs.readdirSync(path.join(home, "projects"));
  } catch {
    return [];
  }
  const rooms = [];
  for (const d of dirs) {
    try {
      const room = JSON.parse(fs.readFileSync(path.join(home, "projects", d, "room.json"), "utf8"));
      if (typeof room?.projectDir === "string" && typeof room.room === "string" && typeof room.relayUrl === "string" && fs.existsSync(room.projectDir)) rooms.push(room);
    } catch {
      // Not a room.
    }
  }
  return rooms;
}
