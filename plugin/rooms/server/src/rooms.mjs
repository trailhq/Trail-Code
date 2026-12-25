// What the /house pane lists in a folder that has no room of its own, read
// from this computer alone (no relay is asked):
// - the rooms this person is in, one line per room, from each project's
//   room.json, with the folder it lives in;
// - the rooms they could join: a room a repo publishes (REPO_ROOM_FILES), in
//   any folder Claude Code has worked in on this computer, that they're not
//   in yet, and this folder's own room even if they are (from a worktree);
// - this folder: whether it can hold a room (a session with no folder can't
//   keep one) and whether it's a repo that already publishes its room;
// - the name they last joined a room with, to fill in.
// Only the invite of a room published by this very folder is passed on, so
// the pane can join it in one press; the others are joined from their own
// folder.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { REPO_ROOM_FILES, cleanLabel, codeForRepo, decodeInvite, encodeInvite, githubRemoteRepo, parseCode, publishedCode, repoInvite } from "./invite.mjs";
import { originUrl } from "./repo.mjs";
import { isJustMe } from "./just-me.mjs";
import { sameRelay } from "./store.mjs";
import { autoJoinNote, isPlainName, isSpareFolder, keptName, membershipElsewhere, settings } from "./store.mjs";

// Whether a session in this folder joins the room its repo publishes
// (.coffeehouse.json) by itself, and as whom. A repo that commits its room
// means everyone who works in it to be there, so the session joins without
// asking, under the name the person already uses: the one they have in that
// room elsewhere (a worktree, another clone), else the one they last joined
// or started any room with. Only on a relay they already have a room on: a
// repo's file can name any server (a local port, say), and opening a repo
// mustn't be what first connects this machine to it. Not when they've never
// chosen a name (the session offers the room and asks for one), when they
// left this folder's room or a join here needed them (see noteAutoJoin), in
// a folder the desktop app made, a repo Trail is on in just for them, or with
// "autoJoin": false in settings.json.
// Null when it doesn't; the session offers the room instead.
export function autoJoinPlan({ home, projectDir }) {
  if (settings(home).autoJoin === false || isSpareFolder(projectDir)) return null;
  const published = repoInvite(projectDir);
  if (!published || isJustMe(projectDir)) return null;
  const onRelay = (url) => {
    try {
      return sameRelay(url, published.relayUrl);
    } catch {
      return false;
    }
  };
  if (!roomFiles(home).some(({ room }) => onRelay(room.relayUrl))) return null;
  const note = autoJoinNote(home, projectDir);
  if (note?.state === "left" || note?.state === "failed") return null;
  const mine = membershipElsewhere(home, published.relayUrl, published.room);
  const name = mine?.name ?? usualName(home);
  if (!isPlainName(name)) return null;
  return { published, name, member: mine?.name === name ? mine.member : null };
}

// How many of the folders Claude Code has worked in are looked at, newest
// first, and how much of each session's transcript is read for its folder.
const MAX_FOLDERS = 400;
const HEAD_BYTES = 64 * 1024;

export function roomsHere({ home, here, env = process.env, userHome = os.homedir() }) {
  // A shared session's room is in a folder of Coffeehouse's own, and the pane
  // lists it apart.
  const own = ["shares", "visits"].map((d) => path.join(home, d) + path.sep);
  const joined = joinedRooms(home, userHome).filter((r) => !own.some((d) => r.path.startsWith(d)));
  const inRoom = new Set(joined.map((r) => r.key));
  // Trail just for them here: no room is offered, nor sharing with the repo.
  const justMe = isJustMe(here, env, userHome);
  const hereRoom = isSpareFolder(here) || justMe ? null : publishedNear(here, userHome);
  const open = new Map();
  // This folder's own room comes first, and is offered even to someone in it
  // elsewhere: from a worktree or another clone, joining here keeps their
  // name, and nothing else on the pane would put this folder in it.
  if (hereRoom) open.set(hereRoom.key, openRoom(hereRoom, true, userHome));
  for (const start of new Set([...joined.map((r) => r.path), ...workedFolders(env, userHome)])) {
    if (!exists(start) || isSpareFolder(start)) continue;
    const found = publishedNear(start, userHome);
    if (!found || inRoom.has(found.key) || isJustMe(start, env, userHome)) continue;
    const was = open.get(found.key);
    // One line per room: the shortest path (a clone over its worktrees).
    if (was && (was.here || was.path.length <= found.folder.length)) continue;
    open.set(found.key, openRoom(found, false, userHome));
  }
  return {
    here: {
      ...place(here, userHome),
      noFolder: isSpareFolder(here),
      repo: !justMe && repoRoot(here, userHome) !== null,
      // The label above is its GitHub repo's name, not its folder's: the
      // start screen says so under the coffeehouse's name.
      github: cleanLabel(githubRemoteRepo(originUrl(here))?.split("/").at(-1) ?? "") !== "",
      published: hereRoom !== null,
    },
    name: usualName(home),
    joined: joined.map(({ key, ...room }) => room),
    open: [...open.values()],
  };
}

// Puts this folder's room in the repo, for everyone who works in it: the
// room's code (or invite) and name in .coffeehouse.json at the repo's root (or the
// folder's, outside a repo), keeping what the file already says (a relay, a
// name). Nothing is
// committed: the person commits it. A file that can't be read as JSON is
// left alone rather than replaced.
export function publishRoom(store, userHome = os.homedir()) {
  const room = store.room();
  if (!room) return { ok: false, why: "this folder isn't in a room" };
  if (isSpareFolder(store.projectDir)) return { ok: false, why: "this session has no project folder" };
  if (store.state().visibility === "private") return { ok: false, why: "a private room can't be published: its invites are one-time" };
  const already = publishedNear(store.projectDir, userHome);
  if (already) return { ok: false, why: `${already.file} in ${path.basename(already.folder)} already publishes a room` };
  const folder = repoRoot(store.projectDir, userHome) ?? store.projectDir;
  const file = path.join(folder, REPO_ROOM_FILES[0]);
  let kept = {};
  let raw = null;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch {
    // No file yet: written fresh.
  }
  if (raw !== null) {
    let parsed;
    try {
      parsed = JSON.parse(raw.replace(/^\uFEFF/, ""));
    } catch {
      parsed = null;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, why: `${REPO_ROOM_FILES[0]} is there but isn't a plain JSON object, so it was left as it is` };
    }
    kept = parsed;
  }
  // The room's name goes in too, unless the file already names it: the
  // room's own label (a separate room's purpose), else the repo's name as
  // the pane shows it (from origin), else its folder.
  const name = cleanLabel(room.label ?? "") || cleanLabel(place(folder, userHome).label);
  fs.writeFileSync(file, `${JSON.stringify({ ...(name && { name }), ...kept, ...published(room) }, null, 2)}\n`);
  // Shared by the person: the server lists it under the repo on the relay too.
  store.saveRoom({ ...room, repoShare: true });
  return { ok: true, file: REPO_ROOM_FILES[0], folder };
}

// The person said no to the default listing (the pane's Take it off the
// list): the room is marked as not to be listed, and the server takes its
// ask-only listings off the relay (see registerIfShared). A listing with the
// room's invite, which the person chose, is left to Share with the repo's
// own undoing (removing .coffeehouse.json).
export function unlistRoom(store) {
  const room = store.room();
  if (!room) return { ok: false, why: "this folder isn't in a room" };
  if (room.repoShare === true) return { ok: false, why: "it's shared with the repo, so it stays listed" };
  store.saveRoom({ ...room, repoShare: false });
  return { ok: true };
}

// What a repo file holds for this room: its id and code, the same code a
// teammate is sent (see repoInvite), when this member has one and the relay
// can be named in front of it; else the whole up1. invite, for a relay that
// keeps no codes.
function published(room) {
  const code = typeof room.code === "string" ? codeForRepo(room.relayUrl, room.code) : null;
  return code ? { room: room.room, code } : { invite: encodeInvite(room) };
}

// Whether a repo file's entry (its top level, or one of its rooms) publishes
// this room, on its relay, by code or by invite.
function publishes(entry, room) {
  if (!entry || typeof entry !== "object") return false;
  if (typeof entry.code === "string") {
    const relayUrl = parseCode(entry.code)?.relayUrl;
    try {
      return entry.room === room.room && Boolean(relayUrl) && sameRelay(relayUrl, room.relayUrl);
    } catch {
      return false;
    }
  }
  if (typeof entry.invite !== "string") return false;
  try {
    return decodeInvite(entry.invite).room === room.room;
  } catch {
    return false;
  }
}

// An entry that published this room, now publishing it as published(room)
// does, in place of the code or invite it had. An entry that had an up1.
// invite keeps one, refreshed, beside the code: plugins from before codes
// read only the invite, so a room they already know keeps working for them
// after a rotate (AGENTS.md principle 6). Newer plugins read the code first.
// A room first published by code never gets the invite.
function republished(entry, room) {
  const { invite, code, room: id, ...rest } = entry;
  const now = published(room);
  return typeof invite === "string" && !("invite" in now) ? { ...rest, ...now, invite: encodeInvite(room) } : { ...rest, ...now };
}

// After a rotation: puts the room's new code (or invite) in the repo's
// .coffeehouse.json, wherever the file publishes this room (its top level,
// or the matching entry of its rooms list), keeping everything else. A file
// that still had an up1. invite gets the code. Nothing is committed: the
// person commits it.
export function republishRoom(store, userHome = os.homedir()) {
  const room = store.room();
  if (!room) return { ok: false, why: "this folder isn't in a room" };
  const folder = repoRoot(store.projectDir, userHome) ?? store.projectDir;
  const file = path.join(folder, REPO_ROOM_FILES[0]);
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  } catch (err) {
    if (err.code === "ENOENT") return { ok: false, why: `this repo has no ${REPO_ROOM_FILES[0]} to update` };
    return { ok: false, why: `${REPO_ROOM_FILES[0]} isn't a plain JSON object, so it was left as it is` };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { ok: false, why: `${REPO_ROOM_FILES[0]} isn't a plain JSON object, so it was left as it is` };
  const wrote = new Set();
  const rewrite = (entry) => {
    const next = republished(entry, room);
    for (const field of ["code", "invite"]) if (field in next) wrote.add(field);
    return next;
  };
  if (publishes(parsed, room)) parsed = rewrite(parsed);
  if (Array.isArray(parsed.rooms)) {
    parsed.rooms = parsed.rooms.map((r) => (r?.private !== true && publishes(r, room) ? rewrite(r) : r));
  }
  if (!wrote.size) return { ok: false, why: `${REPO_ROOM_FILES[0]} publishes another room, so it was left as it is` };
  fs.writeFileSync(file, `${JSON.stringify(parsed, null, 2)}\n`);
  // What went in: the code, the up1. invite, or both (see republished).
  return { ok: true, file: REPO_ROOM_FILES[0], folder, wrote: [...wrote].join(" and ") };
}

// After the creator rotated the room's invite, a member still holds the old
// token: it lets them in, but a code made from it lets nobody in. Once they
// pull the repo, its .coffeehouse.json has the new invite for this room (a
// file that publishes a code: see adoptRepoCode);
// take its token (and drop the code saved from the old one). True when it
// changed. Only for this room on this relay: a file naming another relay
// can't redirect this member's credentials.
export function adoptRepoToken(store, userHome = os.homedir()) {
  const room = store.room();
  if (!room) return false;
  const folder = repoRoot(store.projectDir, userHome) ?? store.projectDir;
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(path.join(folder, REPO_ROOM_FILES[0]), "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return false;
  }
  const candidates = [parsed?.invite, ...(Array.isArray(parsed?.rooms) ? parsed.rooms.map((r) => r?.invite) : [])];
  for (const text of candidates) {
    if (typeof text !== "string") continue;
    let invite;
    try {
      invite = decodeInvite(text.trim());
    } catch {
      continue;
    }
    if (invite.room !== room.room || !sameRelay(invite.relayUrl, room.relayUrl) || invite.key !== room.key) continue;
    if (invite.token === room.token) return false;
    // The token it replaces is kept until the relay takes the new one: a
    // file from an old branch, or a mistake, must not lose a working token.
    const { code, myCode, ...rest } = room;
    store.saveRoom({ ...rest, token: invite.token, formerToken: room.token });
    return true;
  }
  return false;
}

// The same, for a repo that publishes its room by code (see repoInvite): the
// code in the file opens the room's newer invite. It's looked up (resolve,
// which asks the relay the file names) only when it isn't the code this
// member already has. The same room on the same relay with the same key, or
// nothing changes. True when the token changed; false when it didn't, or the
// relay says the code is gone (the file is stale too). A lookup that may work
// later (the relay unreachable, busy or failing) is thrown, so the caller can
// say so rather than send the person to pull a file they already have.
export async function adoptRepoCode(store, resolve, userHome = os.homedir()) {
  const room = store.room();
  if (!room) return false;
  const published = publishedCodeFor(room, repoRoot(store.projectDir, userHome) ?? store.projectDir);
  if (!published || published.code === room.code) return false;
  let parts;
  try {
    parts = await resolve(published.invite, published.relayUrl);
  } catch (err) {
    if (err?.transient) throw err;
    return false;
  }
  const now = store.room();
  if (now?.room !== room.room || now.token !== room.token) return false; // changed meanwhile
  if (parts.ticket || parts.room !== room.room || parts.key !== room.key || !sameRelay(parts.relayUrl, room.relayUrl) || parts.token === room.token) return false;
  const { code, myCode, ...rest } = now;
  store.saveRoom({ ...rest, token: parts.token, formerToken: room.token, code: published.code });
  return true;
}

// The code a folder's .coffeehouse.json publishes for this room on its
// relay, at the top level or in its rooms list; else null.
function publishedCodeFor(room, folder) {
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(path.join(folder, REPO_ROOM_FILES[0]), "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return null;
  }
  const entries = [parsed, ...(Array.isArray(parsed?.rooms) ? parsed.rooms : [])];
  for (const entry of entries) {
    if (!entry || typeof entry !== "object" || entry.room !== room.room) continue;
    const found = publishedCode(entry);
    try {
      if (found && sameRelay(found.relayUrl, room.relayUrl)) return found;
    } catch {
      // A relay that can't be compared isn't this room's.
    }
  }
  return null;
}

// The relay refused a token taken from the repo: back to the one it replaced.
export function restoreFormerToken(store) {
  const room = store.room();
  if (!room?.formerToken) return false;
  const { formerToken, code, ...rest } = room;
  store.saveRoom({ ...rest, token: formerToken });
  return true;
}

// The room a folder's repo publishes, from the folder itself or a folder
// above it up to the repo's root (outside a repo, the folder alone): a
// package of a monorepo can publish its own room, and the root's covers the
// rest. Where it was found, and the key it's listed under.
function publishedNear(dir, userHome) {
  for (const at of upToRepo(dir, userHome)) {
    const published = repoInvite(at);
    if (published) return { ...published, folder: at, key: roomKey(published.relayUrl, published.room) };
  }
  return null;
}

// The folders it looks in, the nearest first.
function upToRepo(dir, userHome) {
  const root = repoRoot(dir, userHome);
  const all = [path.resolve(dir)];
  while (root !== null && all.at(-1) !== root) {
    const up = path.dirname(all.at(-1));
    if (up === all.at(-1)) break;
    all.push(up);
  }
  return all;
}

// The files a room could be published in there, whether or not they exist:
// one that comes with a pull is a change (hooks/check-inbox/read-from.mjs).
export const roomFilesNear = (dir, userHome = os.homedir()) => upToRepo(dir, userHome).flatMap((at) => REPO_ROOM_FILES.map((file) => path.join(at, file)));

// The room this folder could join, for the line above the prompt outside a
// room: the one its repo publishes, by name when it has one. Null without
// one, in a session's temporary folder, and where Trail is just for them.
export function publishedHere(dir, userHome = os.homedir()) {
  if (isSpareFolder(dir) || isJustMe(dir)) return null;
  const found = publishedNear(dir, userHome);
  return found ? { roomName: found.roomName ?? null, file: found.file } : null;
}

// The id of the room this folder's repo publishes, or null: how mode.mjs
// tells a coffeehouse anyone who can open the repo may join. A folder in no
// repo publishes nothing.
export function publishedRoomId(dir, userHome = os.homedir()) {
  return isSpareFolder(dir) || repoRoot(dir, userHome) === null ? null : publishedNear(dir, userHome)?.room ?? null;
}

// A repo's room as the pane lists it; its invite only when it's this
// session's folder's.
function openRoom(found, here, userHome) {
  return { ...place(found.folder, userHome), file: found.file, here, ...(found.roomName && { roomName: found.roomName }), ...(here && { invite: found.invite }) };
}

// The rooms in this person's projects, one per room: a room kept in two
// folders (a clone and its worktree) is listed once, at the shorter path.
// A folder that's gone, or a session's temporary one, keeps nobody's room.
function joinedRooms(home, userHome) {
  const byRoom = new Map();
  for (const { room } of roomFiles(home)) {
    if (typeof room.projectDir !== "string" || !exists(room.projectDir) || isSpareFolder(room.projectDir)) continue;
    const key = roomKey(room.relayUrl, room.room);
    const was = byRoom.get(key);
    if (was && was.path.length <= room.projectDir.length) continue;
    byRoom.set(key, { key, ...place(room.projectDir, userHome), ...(cleanLabel(room.label ?? "") && { roomName: cleanLabel(room.label) }) });
  }
  return [...byRoom.values()].sort((a, b) => a.label.localeCompare(b.label));
}

// The name this person last joined or started a room with.
// The name the person goes by here: the one kept on this computer (see
// keptName), else the one in the room file changed last.
export function usualName(home) {
  return keptName(home) ?? lastName(home);
}

export function lastName(home) {
  const named = roomFiles(home).filter(({ room }) => isPlainName(room.name));
  named.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return named[0]?.room.name ?? null;
}

function roomFiles(home) {
  const projects = path.join(home, "projects");
  let dirs;
  try {
    dirs = fs.readdirSync(projects);
  } catch {
    return [];
  }
  const found = [];
  for (const dir of dirs) {
    const file = path.join(projects, dir, "room.json");
    try {
      const room = JSON.parse(fs.readFileSync(file, "utf8"));
      if (room && typeof room.room === "string" && typeof room.relayUrl === "string") found.push({ room, mtimeMs: fs.statSync(file).mtimeMs });
    } catch {
      // Not a room, or not one this version reads.
    }
  }
  return found;
}

// The folders Claude Code has worked in on this computer, newest first: the
// folder each project's latest session ran in, as its transcript records it.
// Only that field is read.
function workedFolders(env, userHome) {
  const projects = path.join(env.CLAUDE_CONFIG_DIR || path.join(userHome, ".claude"), "projects");
  let dirs;
  try {
    dirs = fs.readdirSync(projects, { withFileTypes: true }).filter((d) => d.isDirectory());
  } catch {
    return [];
  }
  const latest = [];
  for (const d of dirs) {
    const dir = path.join(projects, d.name);
    let newest = null;
    try {
      for (const name of fs.readdirSync(dir)) {
        if (!name.endsWith(".jsonl")) continue;
        const mtimeMs = fs.statSync(path.join(dir, name)).mtimeMs;
        if (!newest || mtimeMs > newest.mtimeMs) newest = { file: path.join(dir, name), mtimeMs };
      }
    } catch {
      continue;
    }
    if (newest) latest.push(newest);
  }
  latest.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const folders = [];
  for (const { file } of latest.slice(0, MAX_FOLDERS)) {
    const cwd = cwdOf(file);
    if (cwd && path.isAbsolute(cwd)) folders.push(cwd);
  }
  return folders;
}

function cwdOf(file) {
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const buf = Buffer.alloc(HEAD_BYTES);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    const m = buf.subarray(0, n).toString("utf8").match(/"cwd":"((?:[^"\\]|\\.)*)"/);
    return m ? JSON.parse(`"${m[1]}"`) : null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

// The repo a folder is in: the nearest folder up from it holding .git (a
// clone's folder, or a worktree's file), or null outside one. The home folder
// and the folders above it never count: a home folder kept in git (dotfiles)
// isn't the repo of every folder in it.
function repoRoot(dir, userHome) {
  const top = path.resolve(userHome);
  let at = path.resolve(dir);
  for (;;) {
    if (holds(at, top)) return null;
    if (exists(path.join(at, ".git"))) return at;
    const up = path.dirname(at);
    if (up === at) return null;
    at = up;
  }
}

// Whether folder `a` is `b` or one of the folders above it.
function holds(a, b) {
  return a === b || b.startsWith(a.endsWith(path.sep) ? a : a + path.sep);
}

// A folder as the pane shows it: its name, and its path with ~ for home.
// Its name is the repo's, without the owner, when it has an origin: a
// worktree's folder is named for the worktree, which says nothing to a person.
function place(folder, userHome) {
  const shown = folder === userHome || folder.startsWith(userHome + path.sep) ? `~${folder.slice(userHome.length)}` : folder;
  const repo = cleanLabel(githubRemoteRepo(originUrl(folder))?.split("/").at(-1) ?? "");
  return { label: repo || path.basename(folder) || folder, path: folder, shown };
}

function roomKey(relayUrl, room) {
  let relay = relayUrl;
  try {
    relay = new URL(relayUrl).origin;
  } catch {
    // Kept as written.
  }
  return `${relay}#${room}`;
}

function exists(p) {
  try {
    fs.statSync(p);
    return true;
  } catch {
    return false;
  }
}
