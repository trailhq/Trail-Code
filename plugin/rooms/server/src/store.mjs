// Local, per-project state on disk. Only Node built-ins, so the hooks can
// import it without the bundled server.
//
// <home>/projects/<project-key>/   (home is ~/.trail/rooms, see homeDir)
//   room.json         the room this project is in: invite, my name
//   messages.jsonl    every decrypted message, in seq order
//   asked-reviews.json  which of them ask, in words, for a review (this
//                     device's own reading: see decideAsked)
//   reactions.jsonl   every reaction (✓ done, 👀 seen), in seq order: kept
//                     apart so an older plugin reading this folder (another
//                     session not yet updated) never shows one as a message
//   state.json        lastSeq, readSeq, members, presenceKnown, connected,
//                     receiptSeq (my read mark sent to the room),
//                     reads (teammate name -> how far they've read)  (written by the server)
//   hook-state.json   notifiedSeq, wakeSeq, ...               (written by the hooks)

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { cleanLabel, repoInvite } from "./invite.mjs";

const ASKED_FILE = "asked-reviews.json";
// Longer than git, gh and the connection's next round of looking take.
export const ASKED_HOLD_MS = 60_000;

export const KINDS = ["tell", "ask", "answer"];
// A shared session's work as it happens (share-stream.mjs): not a message.
export const WORK = "work";
// What a shared session says became of a message someone asked it.
export const STATUS = "status";
// A reaction to a teammate's message: done (✓, dealt with; it closes their
// question) or seen (👀, on it); none takes the person's reaction back
// (Undo). Sealed as a message of its own kind, which plugins from before
// reactions drop, and kept out of messages(): it is drawn under the message
// it reacts to, never as a message.
export const REACT = "react";
export const REACTIONS = ["done", "seen", "none"];

// Whether a reaction closes a question, as an answer does: a ✓ from someone
// other than the asker, and, when the question names who it is for, from one
// of them. A question to the whole room anyone can close.
export function closesAsk(ask, r) {
  if (r.what !== "done" || r.who === ask.from) return false;
  const to = Array.isArray(ask.to) ? ask.to : [];
  return to.length === 0 || to.includes(r.who);
}

// How long an unanswered question counts as pending: a working day.
export const PENDING_MS = 8 * 60 * 60 * 1000;

// Appending a message takes well under a millisecond; these bound a wait
// on a lock held by a process that hung or died.
const LOCK_WAIT_MS = 2000;
const LOCK_STALE_MS = 5000;
// Past this a lock is taken over even from a live process: every holder is a
// short read-modify-write, so one this old was left by a holder that was
// killed, and its pid has since gone to another process.
const LOCK_CEILING_MS = 10 * 60 * 1000;

// Same rule as the relay's: names end up in Claude's context.
const PLAIN_NAME = /^[A-Za-z0-9 .'_-]{1,32}$/;
// The words every prompt that wakes an idle session carries (the same string
// as WAKE_MARK in hooks/statusline.ts; a test keeps them equal). A turn it
// starts has nobody at the keyboard, so it is not a sign the person is there.
export const WAKE_MARK = "arrived while this session was idle";
// How often, at most, a session's turns are noted for the room.
export const TURN_NOTE_MS = 60_000;

export function isPlainName(name) {
  return typeof name === "string" && PLAIN_NAME.test(name);
}

// Room files hold the room key and decrypted messages: owner-only.
const DIR_MODE = 0o700;
const FILE_MODE = 0o600;

// Rooms live in ~/.trail/rooms, not in Claude Code's plugin data folder: that
// folder is per install source and is deleted on uninstall, taking the room
// and its member secret with it. A lost member secret loses the name in that
// room for good.
//
// Someone who used Coffeehouse has their rooms in ~/.coffeehouse; they are
// copied from there (old-home.mjs), and that folder is never written.
export function homeDir(env = process.env, userHome = os.homedir()) {
  if (env.TRAIL_ROOMS_HOME) return env.TRAIL_ROOMS_HOME;
  const trail = env.TRAIL_HOME || path.join(userHome, ".trail");
  // A Coffeehouse folder of its own is someone apart (an agent of the
  // person's, under its own name), and stays apart here.
  const own = env.COFFEEHOUSE_HOME || env.UNPAIR_HOME;
  const apart = own && ![".coffeehouse", ".unpair"].some((d) => path.resolve(own) === path.join(userHome, d));
  return path.join(trail, apart ? `rooms-${createHash("sha256").update(path.resolve(own)).digest("hex").slice(0, 12)}` : "rooms");
}

// A folder no room belongs in: one the desktop app pre-warms sessions in,
// before they move to their real project, or the folder it makes for a
// session started with no folder, which it deletes with the session. A room
// joined there follows the session to the project it moves to.
export function isSpareFolder(dir) {
  const at = path.resolve(dir).split(path.sep).join("/");
  return at.includes("/.claude/spares/") || at.includes("/Claude/scratch-workspaces/");
}

// One person's choices, for all their rooms: <home>/settings.json.
//   mode         "auto" or "manual": how messages go out (mode.mjs, with
//                modeAt, when it was chosen, and answerIn, the published
//                coffeehouses questions are answered in). Absent until chosen.
//   autoAnswer   the switch before mode: answer a teammate's question without
//                the person, from a turn started while the session sat idle.
//                Off unless true. Choosing a mode writes it too.
//   usageCounts  false asks a relay that counts usage to leave me out.
//   reviewChecks commands my agent may run in a pull request's review copy,
//                by name ({ "test": "npm ci && npm test" }); none unless set.
//   autoJoin     false stops a session joining the room its repo publishes
//                by itself (see autoJoinPlan in rooms.mjs); it offers it.
//   look         the character picked in the room pane (badge.mjs's
//                plainLook), shown to teammates in every coffeehouse.
export function settings(home) {
  const file = path.join(home, "settings.json");
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    if (err.code === "ENOENT") return {};
    throw new Error(`trail: ${file} is unreadable: ${err.message}`);
  }
}

// Your GitHub sign-in, kept per relay: the token from the device flow,
// filed under the relay's exact origin plus its OAuth app's client id, next
// to the rooms in ~/.trail/rooms with the same file mode as their keys.
//
// It is reused, without a code, only on the relay it was issued for. A client
// id is public, so any server can claim ours: keying by client id alone would
// hand the token to whatever relay an invite points at. Entries from before
// (keyed by client id only) are ignored, which just means one more sign-in.
const GITHUB_FILE = "github.json";

// Keyed by the relay's address.
export function signInKey(relayUrl, clientId) {
  return `${new URL(relayUrl).origin} ${clientId}`;
}

// Whether two URLs are the same relay: the same origin.
export function sameRelay(a, b) {
  return new URL(a).origin === new URL(b).origin;
}

function readSignIns(home) {
  try {
    return JSON.parse(fs.readFileSync(path.join(home, GITHUB_FILE), "utf8")) ?? {};
  } catch (err) {
    if (err.code === "ENOENT") return {};
    throw new Error(`trail: ${path.join(home, GITHUB_FILE)} is unreadable: ${err.message}`);
  }
}

export function githubSignIn(home, relayUrl, clientId) {
  const all = readSignIns(home);
  const entry = all[signInKey(relayUrl, clientId)];
  return typeof entry?.token === "string" ? entry : null;
}

// Saves (or, with null, forgets) the sign-in for one relay and OAuth app.
export function saveGithubSignIn(home, relayUrl, clientId, entry) {
  const all = readSignIns(home);
  delete all[clientId]; // an old entry keyed by client id alone is never reused
  if (entry) all[signInKey(relayUrl, clientId)] = entry;
  else delete all[signInKey(relayUrl, clientId)];
  fs.mkdirSync(home, { recursive: true, mode: DIR_MODE });
  const tmp = path.join(home, `${GITHUB_FILE}.${process.pid}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(all, null, 2), { mode: FILE_MODE });
  fs.renameSync(tmp, path.join(home, GITHUB_FILE));
}

// The name the person goes by on this computer: the one they last started or
// joined a coffeehouse as, kept in settings.json ("name"), so a start, join
// or repo room joined by itself later uses it and they are one name in every
// coffeehouse. null when none is kept, or it isn't a plain name.
export function keptName(home) {
  try {
    const name = settings(home).name;
    return isPlainName(name) && name.trim() ? name.trim() : null;
  } catch {
    return null;
  }
}
export function keepName(home, name) {
  if (!isPlainName(name) || !name.trim() || keptName(home) === name.trim()) return;
  try {
    updateSettings(home, { name: name.trim() });
  } catch {
    // An unwritable settings file only means the name isn't offered next time.
  }
}

export function updateSettings(home, patch) {
  const file = path.join(home, "settings.json");
  const next = { ...settings(home), ...patch };
  fs.mkdirSync(home, { recursive: true, mode: DIR_MODE });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2), { mode: FILE_MODE });
  fs.renameSync(tmp, file);
  return next;
}

// What joining a repo's room by itself (see autoJoinPlan in rooms.mjs) last
// did in each folder, in <home>/auto-join.json, keyed by the folder:
//   { state: "joined" | "failed" | "left", room, roomName, name, file, why,
//     at, told }
// "failed" (it needed the person: a taken name, GitHub sign-in) and "left"
// (they left that folder's room) stop it joining there by itself again;
// joining by hand still works. told: the agent has passed it on.
const AUTO_JOIN_FILE = "auto-join.json";

function folderKey(dir) {
  try {
    return fs.realpathSync(dir);
  } catch {
    return path.resolve(dir);
  }
}

function autoJoinNotes(home) {
  try {
    const all = JSON.parse(fs.readFileSync(path.join(home, AUTO_JOIN_FILE), "utf8"));
    return all && typeof all === "object" && !Array.isArray(all) ? all : {};
  } catch {
    return {};
  }
}

export function autoJoinNote(home, dir) {
  const note = autoJoinNotes(home)[folderKey(dir)];
  return note && typeof note === "object" ? note : null;
}

// Records (or, with null, forgets) a folder's note; a patch with no state
// updates the note there is (told: true).
export function noteAutoJoin(home, dir, patch) {
  const all = autoJoinNotes(home);
  const key = folderKey(dir);
  if (patch === null) delete all[key];
  else if (patch.state || all[key]) all[key] = { ...(patch.state ? {} : all[key]), ...patch };
  else return;
  fs.mkdirSync(home, { recursive: true, mode: DIR_MODE });
  const file = path.join(home, AUTO_JOIN_FILE);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(all, null, 2), { mode: FILE_MODE });
  fs.renameSync(tmp, file);
}

// Sessions whose start the hooks saw, by Claude Code process or agent session
// id. A plugin installed or reloaded mid-session (/reload-plugins) gets no
// SessionStart, so its first prompt hook finds the session missing here and
// says what a session start would have. Kept in the home folder, newest few
// hundred.
const STARTED_FILE = "started-sessions.json";
const STARTED_MAX = 300;

function startedAll(home) {
  try {
    const all = JSON.parse(fs.readFileSync(path.join(home, STARTED_FILE), "utf8"));
    return all && typeof all === "object" && !Array.isArray(all) ? all : {};
  } catch {
    return {};
  }
}

export function sessionStarted(home, key) {
  return Number.isFinite(startedAll(home)[key]);
}

export function noteSessionStarted(home, key, now = Date.now()) {
  const all = { ...startedAll(home), [key]: now };
  const kept = Object.fromEntries(
    Object.entries(all)
      .filter(([, at]) => Number.isFinite(at))
      .sort(([, a], [, b]) => b - a)
      .slice(0, STARTED_MAX),
  );
  fs.mkdirSync(home, { recursive: true, mode: DIR_MODE });
  const file = path.join(home, STARTED_FILE);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(kept, null, 2), { mode: FILE_MODE });
  fs.renameSync(tmp, file);
}

// A value that starts with "${...}" is a placeholder the agent didn't fill in
// (Grok Build passes ${CLAUDE_PROJECT_DIR} through as text), not a folder. A
// real folder may still hold "${" further in.
export function projectDirFrom(env = process.env, fallback = process.cwd()) {
  const filled = (dir) => (dir && !/^\$\{[^}]+\}/.test(dir) ? dir : null);
  return filled(env.COFFEEHOUSE_PROJECT_DIR) || filled(env.UNPAIR_PROJECT_DIR) || filled(env.CLAUDE_PROJECT_DIR) || fallback;
}

// The folder a hook's session is in, so its room follows the session from
// folder to folder. CLAUDE_PROJECT_DIR (`named`) is the folder the session
// started in and never changes; `cwd`, the folder the agent told the hook it
// runs in, moves with the session; `bound` is the folder already recorded
// for it. Inside the folder it started in or the one recorded, the session
// stays there, unless a folder between (a package of a monorepo) has a room
// of its own. Anywhere else it is in the nearest folder up to its repo's
// root that has a room on this machine or publishes one, else the repo's
// root: another repo is another room, or none. Outside any repo, with no
// room found (a cd into /tmp), it stays where it was. A folder the desktop
// app made (see isSpareFolder) counts only while the hook runs inside it.
// The room pane, which runs the same script, tells it no `cwd` and gets the
// current folder as CLAUDE_PROJECT_DIR.
//
// The filesystem's root and the home folder hold every folder, so neither is a
// project a session moves within: a session that started in "/" (as one with
// no folder chosen can) and moved to a folder of its own is in that folder,
// not still in "/" and its room. Neither is reached by looking upwards either.
// Found on 2026-12-13: a session in "/" moved to a new folder, left and
// started a room there, and both rooms were kept as "/".
export function hookProjectDir(env, cwd, bound, home = homeDir(env)) {
  if (!cwd) return projectDirFrom(env, process.cwd());
  const named = projectDirFrom(env, null);
  const holdsAll = (dir) => dir && isEverything(dir) && !samePath(dir, cwd);
  const anchor = [named, bound].find((dir) => dir && !isSpareFolder(dir) && !holdsAll(dir) && isWithin(cwd, dir));
  if (anchor) return roomFolderUpTo(cwd, anchor, home) ?? anchor;
  if (named && isSpareFolder(named) && isWithin(cwd, named)) return named;
  const repo = gitRoot(cwd);
  const found = roomFolderUpTo(cwd, repo, home);
  if (found) return found;
  if (repo) return repo;
  return [bound, named].find((dir) => dir && !isSpareFolder(dir) && !holdsAll(dir)) ?? cwd;
}

// The filesystem's root, or the person's home folder.
function isEverything(dir, userHome = os.homedir()) {
  const at = realOrResolved(dir);
  return at === path.parse(at).root || at === realOrResolved(userHome);
}
const samePath = (a, b) => realOrResolved(a) === realOrResolved(b);

// The nearest folder from `dir` up to `top` (or the filesystem's root) that
// has a room on this machine or a published room; null when none does.
function roomFolderUpTo(dir, top, home) {
  const stop = top ? realOrResolved(top) : null;
  const start = realOrResolved(dir);
  let at = start;
  for (;;) {
    // Going up stops short of the root and the home folder (see hookProjectDir).
    if (at !== start && at !== stop && isEverything(at)) return null;
    if (new Store(home, at).room() || repoInvite(at)) return at;
    if (at === stop) return null;
    const up = path.dirname(at);
    if (up === at) return null;
    at = up;
  }
}

// The nearest folder at or above `dir` that holds .git (a repo's root or a
// worktree's), without running git: hooks run on every tool call. The home
// folder and those above it don't count: a home kept in git (dotfiles) isn't
// a project.
function gitRoot(dir, userHome = os.homedir()) {
  let at = realOrResolved(dir);
  for (;;) {
    if (isWithin(userHome, at)) return null;
    if (fs.existsSync(path.join(at, ".git"))) return at;
    const up = path.dirname(at);
    if (up === at) return null;
    at = up;
  }
}

function projectStateDir(home, folder) {
  return path.join(home, "projects", createHash("sha256").update(folder).digest("hex").slice(0, 16));
}

// For a folder in a linked worktree (`git worktree add`), the same folder in
// the clone the worktree belongs to; null anywhere else. Read from the files
// git keeps, without running git: hooks build a Store on every tool call. A
// worktree's .git is a file naming its folder in the clone's .git, which
// holds commondir, the way back to the clone's .git. A bare repo has no
// clone folder to share.
function cloneFolderOf(dir) {
  const root = gitRoot(dir);
  if (!root) return null;
  try {
    const dotGit = path.join(root, ".git");
    if (!fs.statSync(dotGit).isFile()) return null;
    const named = /^gitdir:\s*(.+?)\s*$/m.exec(fs.readFileSync(dotGit, "utf8"));
    if (!named) return null;
    const gitDir = path.resolve(root, named[1]);
    const common = fs.realpathSync(path.resolve(gitDir, fs.readFileSync(path.join(gitDir, "commondir"), "utf8").trim()));
    if (path.basename(common) !== ".git") return null;
    const clone = path.dirname(common);
    if (clone === root) return null;
    return path.join(clone, path.relative(root, realOrResolved(dir)));
  } catch {
    return null;
  }
}

// Whether `dir` is `parent` or a folder inside it, after links are resolved
// (Store keeps the resolved path, and /tmp is /private/tmp on macOS).
export function isWithin(dir, parent) {
  const rel = path.relative(realOrResolved(parent), realOrResolved(dir));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function realOrResolved(dir) {
  try {
    return fs.realpathSync(dir);
  } catch {
    return path.resolve(dir);
  }
}

// Which project folder each Claude Code process is in, as its hooks see it:
// <home>/sessions/<pid>.json. The MCP server can start before its session has
// a folder (the desktop app pre-warms sessions in a spare folder, and the
// server's CLAUDE_PROJECT_DIR stays the spare one), so it looks its folder up
// here by its parent's pid, which hooks get as CLAUDE_PID.
function sessionFile(home, pid) {
  return path.join(home, "sessions", `${pid}.json`);
}

// pluginVersion: the version of the plugin's files these hooks run from, for
// the session's local server to tell the relay which code made each event. A
// reload can change it while the folder stays, so either change rewrites it.
// pluginRoot: the folder those files are in, for the session's server to move
// to that version when it is newer than its own (swap.mjs).
//
// seen: the folder and the script its hooks ran with, as scripts/node.sh
// names them, which tells by it whether Node has to run at all.
export function bindSession(home, pid, projectDir, pluginVersion = null, pluginRoot = null, seen = null) {
  if (!/^\d+$/.test(String(pid))) throw new Error(`trail: CLAUDE_PID is not a process id: ${pid}`);
  const version = isVersion(pluginVersion) ? pluginVersion : null;
  const root = typeof pluginRoot === "string" && path.isAbsolute(pluginRoot) ? pluginRoot : null;
  const was = readClaudeSession(home, pid);
  if (boundProjectDir(home, pid) === projectDir && boundPluginVersion(home, pid) === version && boundPluginRoot(home, pid) === root && (was.seen ?? null) === (seen || null)) return;
  // What else the file keeps (a move from the pane, see focusSession) stays.
  const { pluginVersion: _was, pluginRoot: _root, seen: _seen, ...rest } = was;
  writeSession(home, pid, { ...rest, projectDir, ...(version && { pluginVersion: version }), ...(root && { pluginRoot: root }), ...(seen && { seen }) });
}

// The coffeehouse the person moved this session to from the pane: another
// one of theirs. Kept as its folder, which coffeehouse it is (picked.key, see
// houseKey), its name and when. The session's hooks and its server then use
// that folder (see sessionFocus) while projectDir keeps the folder it really
// works in, which the hooks go on recording. null clears it. One session
// only: others in the same folder stay where they are.
export function focusSession(home, pid, folder, picked = null) {
  if (!/^\d+$/.test(String(pid))) throw new Error(`trail: CLAUDE_PID is not a process id: ${pid}`);
  const { focus: _f, focusKey: _k, focusName: _n, focusAt: _a, ...rest } = readClaudeSession(home, pid);
  const key = typeof picked?.key === "string" && picked.key ? picked.key : null;
  writeSession(home, pid, folder && key ? { ...rest, focus: folder, focusKey: key, focusName: typeof picked.name === "string" ? picked.name : "", focusAt: Date.now() } : rest);
}

// A new process with this id starts with no move and nothing told about one:
// what is kept was an earlier process's, which had the same id.
export function forgetFocus(home, pid) {
  if (!/^\d+$/.test(String(pid))) throw new Error(`trail: CLAUDE_PID is not a process id: ${pid}`);
  const saved = readClaudeSession(home, pid);
  if (!["focus", "focusKey", "focusName", "focusAt", "focusTold"].some((k) => k in saved)) return;
  const { focus: _f, focusKey: _k, focusName: _n, focusAt: _a, focusTold: _t, ...rest } = saved;
  writeSession(home, pid, rest);
}

// Whether the turn this session is in answers a visitor to it (shared with
// Trail): from their prompt until the next one, whoever writes it.
export function noteVisitorTurn(home, pid, on) {
  const { visitorTurn: was, ...rest } = readClaudeSession(home, pid);
  if ((was === true) !== on) writeSession(home, pid, on ? { ...rest, visitorTurn: true } : rest);
}
export const inVisitorTurn = (home, pid) => readClaudeSession(home, pid).visitorTurn === true;

// The folder of the coffeehouse this session was moved to, while the
// coffeehouse picked is still there; null when it wasn't moved, or that
// coffeehouse was left. Another coffeehouse started in its folder since is
// not the one picked, so it doesn't count.
// since: when the session's process started, when known. A move kept before
// then was an earlier process's, which had the same id.
export function sessionFocus(home, pid, since = null) {
  const saved = readClaudeSession(home, pid);
  return pickedStill(home, saved, since) ? saved.focus : null;
}

function pickedStill(home, saved, since) {
  if (typeof saved.focus !== "string" || !saved.focus || typeof saved.focusKey !== "string" || !saved.focusKey) return false;
  if (since != null && !(Number(saved.focusAt) >= since)) return false;
  try {
    const room = new Store(home, saved.focus).room();
    return Boolean(room) && houseKey(room) === saved.focusKey;
  } catch {
    return false;
  }
}

// Whether this session's agent has yet to hear that the pane moved it:
// { to } with the folder it is in now (null: back in its own), once per
// move; null when there's nothing new to say. A move whose coffeehouse is
// gone is dropped here, and said once: { to: null, gone } with that
// coffeehouse's name (null when it had none).
export function focusChange(home, pid) {
  const saved = readClaudeSession(home, pid);
  if (typeof saved.focus === "string" && saved.focus && !pickedStill(home, saved, null)) {
    const { focus: _f, focusKey: _k, focusName, focusAt: _a, ...rest } = saved;
    writeSession(home, pid, { ...rest, focusTold: "" });
    return { to: null, gone: typeof focusName === "string" && focusName ? focusName : null };
  }
  const now = pickedStill(home, saved, null) ? saved.focus : null;
  const told = typeof saved.focusTold === "string" && saved.focusTold ? saved.focusTold : null;
  if (now === told) return null;
  writeSession(home, pid, { ...saved, focusTold: now ?? "" });
  return { to: now };
}

function readClaudeSession(home, pid) {
  try {
    const saved = JSON.parse(fs.readFileSync(sessionFile(home, pid), "utf8"));
    return saved && typeof saved === "object" ? saved : {};
  } catch {
    return {};
  }
}

function writeSession(home, pid, data) {
  const file = sessionFile(home, pid);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: DIR_MODE });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data), { mode: FILE_MODE });
  fs.renameSync(tmp, file);
}

// The plugin folder this session's hooks last ran from, or null. Never throws.
export function boundPluginRoot(home, pid) {
  try {
    const root = JSON.parse(fs.readFileSync(sessionFile(home, pid), "utf8")).pluginRoot;
    return typeof root === "string" && path.isAbsolute(root) ? root : null;
  } catch {
    return null;
  }
}

// The plugin version this session's hooks last recorded, or null. Never
// throws: it is read on the way to sending.
export function boundPluginVersion(home, pid) {
  try {
    const v = JSON.parse(fs.readFileSync(sessionFile(home, pid), "utf8")).pluginVersion;
    return isVersion(v) ? v : null;
  } catch {
    return null;
  }
}

export function boundProjectDir(home, pid) {
  try {
    return JSON.parse(fs.readFileSync(sessionFile(home, pid), "utf8")).projectDir ?? null;
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw new Error(`trail: ${sessionFile(home, pid)} is unreadable: ${err.message}`);
  }
}

// The last answers of the hooks' status, one for all the sessions that would
// get the same one (hooks/latest.ts). They hold what the rooms' own files do,
// so they go when a room does, and once no session has asked for a day.
export const LATEST_DIR = "latest";
const LATEST_MS = 24 * 60 * 60 * 1000;
export function pruneLatest(home, now = Date.now(), keepMs = LATEST_MS) {
  const dir = path.join(home, LATEST_DIR);
  let names = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return;
  }
  for (const name of names) {
    const file = path.join(dir, name);
    const at = fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs;
    if (at !== undefined && now - at >= keepMs) fs.rmSync(file, { force: true });
  }
}

// Drops the folders recorded for Claude Code processes that have exited.
export function pruneSessions(home) {
  let names;
  try {
    names = fs.readdirSync(path.join(home, "sessions"));
  } catch (err) {
    if (err.code === "ENOENT") return;
    throw err;
  }
  for (const name of names) {
    const pid = Number(name.replace(/\.json$/, ""));
    if (!Number.isInteger(pid) || isAlive(pid)) continue;
    fs.rmSync(path.join(home, "sessions", name), { force: true });
  }
}

// When a process started, in ms, to tell it from an earlier one that had the
// same id; null where ps can't say (Windows), or the process is gone. To the
// second: ps says no more.
export function processStartedAt(pid) {
  if (process.platform === "win32" || !/^\d+$/.test(String(pid))) return null;
  try {
    const out = execFileSync("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8", timeout: 2000, stdio: ["ignore", "pipe", "ignore"], env: { ...process.env, LC_ALL: "C" } }).trim();
    const at = Date.parse(out);
    return Number.isFinite(at) ? at : null;
  } catch {
    return null;
  }
}

export function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === "EPERM";
  }
}

// Which folder each session of an agent the server wakes (Codex) is in, as
// its hooks see it: <home>/agent-sessions/<session id>.json, with when the
// session was last active. Codex starts a plugin's server from a background
// process whose folder isn't the session's, and names the session in each
// request instead, so the server looks the folder up here. A server that
// starts before any request takes the most recently active session no live
// server holds (<id>.claim names the server's process).
const AGENT_SESSIONS = "agent-sessions";
const SESSION_ID = /^[A-Za-z0-9-]{1,80}$/;
const agentSessionFile = (home, id, ext = "json") => path.join(home, AGENT_SESSIONS, `${id}.${ext}`);

// `agent`: the name the session's hooks give their agent (see agent.mjs), so
// a server claims only its own agent's sessions.
export function bindAgentSession(home, id, projectDir, now = Date.now(), agent = null, pluginVersion = null) {
  if (!SESSION_ID.test(String(id))) return;
  const file = agentSessionFile(home, id);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: DIR_MODE });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ projectDir, at: now, ...(agent && { agent }), ...(isVersion(pluginVersion) && { pluginVersion }) }), { mode: FILE_MODE });
  fs.renameSync(tmp, file);
}

// Whether an id is one a session's hooks can record (and a request can name).
export function isAgentSessionId(id) {
  return typeof id === "string" && SESSION_ID.test(id);
}

export function agentSessionDir(home, id) {
  if (!SESSION_ID.test(String(id))) return null;
  try {
    return JSON.parse(fs.readFileSync(agentSessionFile(home, id), "utf8")).projectDir ?? null;
  } catch {
    return null;
  }
}

// The plugin version a Codex or Grok session's hooks last recorded, or null.
export function agentSessionPluginVersion(home, id) {
  if (!SESSION_ID.test(String(id))) return null;
  const v = readSession(home, id).pluginVersion;
  return isVersion(v) ? v : null;
}

export function forgetAgentSession(home, id) {
  if (!SESSION_ID.test(String(id))) return;
  fs.rmSync(agentSessionFile(home, id), { force: true });
  fs.rmSync(agentSessionFile(home, id, "claim"), { force: true });
}

// Clears away the folders saved for sessions not active within maxAgeMs:
// sessions that closed without saying so (a crash, a kill) would otherwise
// pile up, and the server reads them all while it waits for its session.
export function pruneAgentSessions(home, maxAgeMs, now = Date.now()) {
  let names;
  try {
    names = fs.readdirSync(path.join(home, AGENT_SESSIONS));
  } catch {
    return;
  }
  for (const name of names.filter((n) => n.endsWith(".json"))) {
    const id = name.slice(0, -".json".length);
    if (!SESSION_ID.test(id)) continue;
    const { at } = readSession(home, id);
    if (typeof at === "number" && now - at <= maxAgeMs) continue;
    forgetAgentSession(home, id);
  }
}

// Takes the most recently active session of the claimant's agent that no
// live process holds, for the claimant (a server's pid), and returns
// { id, projectDir }; null when there is none or the claimant already holds
// one. With Codex and Grok open at once, Codex's server must not take a Grok
// session's folder. A session whose hooks gave no agent matches a server
// that gives none.
export function claimAgentSession(home, claimant, agent = null) {
  const dir = path.join(home, AGENT_SESSIONS);
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return null;
  }
  const holder = (id) => Number(fs.existsSync(agentSessionFile(home, id, "claim")) ? fs.readFileSync(agentSessionFile(home, id, "claim"), "utf8") : NaN);
  const sessions = names
    .filter((n) => n.endsWith(".json"))
    .map((n) => n.slice(0, -".json".length))
    .filter((id) => SESSION_ID.test(id))
    .map((id) => ({ id, ...readSession(home, id) }))
    .filter((s) => s.projectDir && (s.agent ?? null) === (agent ?? null));
  if (sessions.some((s) => holder(s.id) === claimant)) return null;
  for (const s of sessions.sort((a, b) => (b.at ?? 0) - (a.at ?? 0))) {
    const held = holder(s.id);
    if (Number.isInteger(held) && held !== claimant && isAlive(held)) continue;
    fs.writeFileSync(agentSessionFile(home, s.id, "claim"), String(claimant), { mode: FILE_MODE });
    return { id: s.id, projectDir: s.projectDir };
  }
  return null;
}

function readSession(home, id) {
  try {
    return JSON.parse(fs.readFileSync(agentSessionFile(home, id), "utf8"));
  } catch {
    return {};
  }
}

// Plugin versions ("0.1.28", or a test one, "0.1.29-test.3"): what a message's
// sender ran, and compare. A test version is older than its release.
const VERSION = /^\d{1,4}(\.\d{1,4}){1,3}(-test\.\d{1,4})?$/;
export function isVersion(v) {
  return typeof v === "string" && VERSION.test(v);
}
export function newerVersion(a, b) {
  const parts = (v) => {
    const [main, test] = v.split("-test.");
    return { main: main.split(".").map(Number), test: test === undefined ? Infinity : Number(test) };
  };
  const { main: x, test: xTest } = parts(a);
  const { main: y, test: yTest } = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  }
  return xTest > yTest;
}

// This plugin's own version, from its manifest; null if it can't be read.
// The server package's own version, from its package.json: the source of
// truth wherever the server runs, inside the Claude Code plugin or on its own.
export function packageVersion(packageRoot) {
  try {
    const v = JSON.parse(fs.readFileSync(path.join(packageRoot, "package.json"), "utf8")).version;
    return isVersion(v) ? v : null;
  } catch {
    return null;
  }
}

export function pluginVersion(pluginRoot) {
  try {
    const v = JSON.parse(fs.readFileSync(path.join(pluginRoot, ".claude-plugin", "plugin.json"), "utf8")).version;
    return isVersion(v) ? v : null;
  } catch {
    return null;
  }
}

// A teammate's text as one line: control characters and line breaks become
// single spaces.
export function oneLine(body) {
  return String(body ?? "").replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").replace(/\s+/g, " ").trim();
}

// A teammate's away note as one JSON-quoted line: control characters and
// line breaks flattened, cut to 200 characters.
export function quotedNote(body) {
  const line = oneLine(body);
  return JSON.stringify(line.length > 200 ? `${line.slice(0, 199)}…` : line);
}

// This person's membership of a room, joined from another project folder (a
// worktree or second clone of the same repo): its name and member secret, so
// joining again keeps the name instead of being refused as taken.
// exceptDir: a folder's own state dir, left out (when it is the one leaving).
export function membershipElsewhere(home, relayUrl, roomId, exceptDir = null) {
  const projects = path.join(home, "projects");
  let dirs;
  try {
    dirs = fs.readdirSync(projects);
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
  for (const dir of dirs) {
    if (exceptDir && path.join(projects, dir) === exceptDir) continue;
    let room;
    try {
      room = JSON.parse(fs.readFileSync(path.join(projects, dir, "room.json"), "utf8"));
    } catch {
      continue;
    }
    if (room?.room !== roomId || typeof room.member !== "string" || !isPlainName(room.name)) continue;
    try {
      if (!sameRelay(room.relayUrl, relayUrl)) continue;
    } catch {
      continue;
    }
    return { name: room.name, member: room.member, ...(room.keyPair && { keyPair: room.keyPair }) };
  }
  return null;
}

// The relays of the rooms this person saved, in any folder, the most recently
// saved first: the relays they already use (see pr-report.mjs). Unreadable
// entries are skipped.
export function savedRelays(home) {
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
      if (typeof room?.relayUrl === "string" && room.relayUrl) found.push({ url: room.relayUrl, at: fs.statSync(file).mtimeMs });
    } catch {
      continue;
    }
  }
  return [...new Set(found.sort((a, b) => b.at - a.at).map((r) => r.url))];
}

// Runs fn holding the lock file `lock`: made with O_EXCL, waited on for up to
// LOCK_WAIT_MS. The holder writes its process id into it, and a lock is taken
// over only once that process is gone, the computer restarted since it was
// taken (so the id may now be another process's), or it is older than
// LOCK_CEILING_MS: a holder that is merely slow keeps it. A lock with no id in
// it (one being taken this instant, or left by an older Coffeehouse) is taken
// over once older than LOCK_STALE_MS, as before. The check is best-effort: two
// takers that both find a lock stale can race to remove it.
function withLockFile(lock, fn) {
  const deadline = Date.now() + LOCK_WAIT_MS;
  const mine = String(process.pid);
  for (;;) {
    try {
      const fd = fs.openSync(lock, "wx", FILE_MODE);
      try {
        fs.writeSync(fd, mine);
      } finally {
        fs.closeSync(fd);
      }
      break;
    } catch (err) {
      if (err.code !== "EEXIST") throw err;
      try {
        if (lockStale(lock)) fs.rmSync(lock, { force: true });
      } catch {
        // Released meanwhile; try again.
      }
      if (Date.now() > deadline) throw new Error(`trail: timed out waiting for ${lock}`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
    }
  }
  try {
    return fn();
  } finally {
    // Only if it is still ours: one taken over from us is someone else's now.
    try {
      if (fs.readFileSync(lock, "utf8") === mine) fs.rmSync(lock, { force: true });
    } catch {
      // Already gone.
    }
  }
}

function lockStale(lock) {
  const { mtimeMs } = fs.statSync(lock);
  const pid = Number(fs.readFileSync(lock, "utf8").trim());
  const age = Date.now() - mtimeMs;
  if (!Number.isInteger(pid) || pid <= 0) return age > LOCK_STALE_MS;
  return !isAlive(pid) || age > os.uptime() * 1000 || age > LOCK_CEILING_MS;
}

// Wakes this person's sessions fired, by room and message, in the home
// folder: one person can be in a room from several folders (a second clone,
// a plain folder that joined with the same name), and each folder's own
// claim (wakeSeq in its hook state) can't see the others'. The first of them
// to claim a message here wakes for it; the rest don't. A review request
// whose wake fired no longer waits for another (see reviewAsksWaiting).
// The newest few hundred are kept.
const WAKE_CLAIMS_FILE = "wake-claims.json";
const WAKE_CLAIMS_MAX = 1000;
const claimKey = (roomId, seq) => `${roomId}:${seq}`;
// Up to 0.1.72 a room inside a coffeehouse kept its claims under the
// coffeehouse's own id, as main does. A main claim made since is marked as
// main's, so one with no mark may be the inner room's: from before an update,
// or from a session still on the older plugin.
const mainMark = (house, seq) => claimKey(`${house}/main`, seq);
const CLOCK_SLACK_MS = 60 * 1000;

// When message `seq` of `roomId` was claimed, or undefined. `ts` is the
// message's time, which the old key needs: a claim from before the message
// was sent was for main's message of that number.
function claimedAt(all, roomId, seq, ts) {
  const own = all[claimKey(roomId, seq)];
  if (Number.isFinite(own)) return own;
  const house = String(roomId).split("/")[0];
  if (house === roomId || !Number.isFinite(ts) || Number.isFinite(all[mainMark(house, seq)])) return undefined;
  const old = all[claimKey(house, seq)];
  return Number.isFinite(old) && old >= ts - CLOCK_SLACK_MS ? old : undefined;
}

// The room id a wake claim is kept under for `store`'s room: the
// coffeehouse's own for its main room, and with the inner room's id added for
// a room inside it (whose room() is the coffeehouse's), so inner #N and main
// #N are different claims. Null outside a room.
export function wakeClaimRoom(store) {
  const house = store.room()?.room;
  if (!house) return null;
  return store.rid ? `${house}/${store.rid}` : house;
}

function wakeClaims(home) {
  try {
    const all = JSON.parse(fs.readFileSync(path.join(home, WAKE_CLAIMS_FILE), "utf8"));
    return all && typeof all === "object" && !Array.isArray(all) ? all : {};
  } catch {
    return {};
  }
}

export function memberWakeFired(home, roomId, seq, ts) {
  return claimedAt(wakeClaims(home), roomId, seq, ts) !== undefined;
}

// Claims the wake for message `seq` of room `roomId` for this person: true if
// this call took it, false if one of their sessions already had. `ts`: the
// message's time (claimedAt).
export function claimMemberWake(home, roomId, seq, now = Date.now(), ts) {
  fs.mkdirSync(home, { recursive: true, mode: DIR_MODE });
  return withLockFile(path.join(home, "wake-claims.lock"), () => {
    const all = wakeClaims(home);
    if (claimedAt(all, roomId, seq, ts) !== undefined) return false;
    all[claimKey(roomId, seq)] = now;
    if (!String(roomId).includes("/")) all[mainMark(roomId, seq)] = now;
    const kept = Object.fromEntries(
      Object.entries(all)
        .filter(([, at]) => Number.isFinite(at))
        .sort(([, a], [, b]) => b - a)
        .slice(0, WAKE_CLAIMS_MAX),
    );
    const file = path.join(home, WAKE_CLAIMS_FILE);
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(kept, null, 2), { mode: FILE_MODE });
    fs.renameSync(tmp, file);
    return true;
  });
}

// Gives a claim back: the message may wake a session again. For a review
// that a session of its own took and couldn't do (review-runs.mjs).
export function releaseMemberWake(home, roomId, seq) {
  withHomeLock(home, "wake-claims.lock", () => {
    const { [claimKey(roomId, seq)]: claimed, ...rest } = wakeClaims(home);
    const [house, rid] = String(roomId).split("/");
    const mark = mainMark(house, seq);
    // An inner room's, claimed under the old key: from here that is main's.
    const old = rid !== undefined && rest[claimKey(house, seq)] !== undefined && rest[mark] === undefined;
    if (claimed === undefined && !old) return;
    if (old) rest[mark] = Date.now();
    else if (rid === undefined) delete rest[mark];
    const file = path.join(home, WAKE_CLAIMS_FILE);
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(rest, null, 2), { mode: FILE_MODE });
    fs.renameSync(tmp, file);
  });
}

// withLockFile for a lock named in the home folder.
export function withHomeLock(home, name, fn) {
  fs.mkdirSync(home, { recursive: true, mode: DIR_MODE });
  return withLockFile(path.join(home, name), fn);
}

// Memberships given up by leaving, so rejoining under the same name works.
// Leaving asks the relay to free the name (see leaveRoom), but a relay from
// before that, or one that can't be reached, keeps the name with the member
// secret that first used it; leaving deletes the folder's room.json, and
// with it the only copy of that secret, so a rejoin was refused as "taken".
// The secret also keeps what it stands for besides the name (being the
// room's creator, a private room's admission). Kept
// in <home>/left.json with the same file mode as room keys, per room and
// relay, and handed back only to a join of that same room on that same
// relay under that same name (principle 5). One entry per room: the latest.
const LEFT_FILE = "left.json";
const LEFT_KEEP = 200;

function readLeft(home) {
  try {
    const all = JSON.parse(fs.readFileSync(path.join(home, LEFT_FILE), "utf8"));
    return Array.isArray(all) ? all : [];
  } catch (err) {
    if (err.code === "ENOENT" || err instanceof SyntaxError) return [];
    throw err;
  }
}

export function rememberLeft(home, room) {
  if (typeof room?.member !== "string" || !isPlainName(room.name) || !room.room || !room.relayUrl) return;
  const kept = readLeft(home).filter((e) => !(e.room === room.room && safeSameRelay(e.relayUrl, room.relayUrl)));
  // The device's key pair for private rooms goes with the secret it belongs to.
  kept.push({ relayUrl: room.relayUrl, room: room.room, name: room.name, member: room.member, ...(room.keyPair && { keyPair: room.keyPair }), at: Date.now() });
  fs.mkdirSync(home, { recursive: true, mode: DIR_MODE });
  const tmp = path.join(home, `${LEFT_FILE}.${process.pid}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(kept.slice(-LEFT_KEEP), null, 2), { mode: FILE_MODE });
  fs.renameSync(tmp, path.join(home, LEFT_FILE));
}

// The member secret this person left the room with, if they rejoin under
// the same name; null otherwise.
export function leftMembership(home, relayUrl, roomId, name) {
  const hit = readLeft(home)
    .filter((e) => e.room === roomId && e.name === name && typeof e.member === "string" && safeSameRelay(e.relayUrl, relayUrl))
    .pop();
  return hit ? { name: hit.name, member: hit.member, ...(hit.keyPair && { keyPair: hit.keyPair }) } : null;
}

function safeSameRelay(a, b) {
  try {
    return sameRelay(a, b);
  } catch {
    return false;
  }
}

// ---- Shared sessions (see share.mjs) ----
//
// <home>/shares.json: one entry per session this person shared, by the room
// id of the coffeehouse made for it: { room, relayUrl, folder, session,
// name, topic, link, createdAt }. folder is that coffeehouse's own folder
// under <home>/shares, never the repo's: sharing writes nothing to the repo.
// session is the Claude Code session that shared it, the one woken to
// answer there. A live share (live-share.mjs) adds live: true, expiresAt
// (null when its relay can't end one) and answered, when it last answered;
// visitors, who the host let drive it; and pageKey and stream, for sending
// what the session does as it does it (share-stream.mjs).
const SHARES_FILE = "shares.json";

export function shares(home) {
  try {
    const list = JSON.parse(fs.readFileSync(path.join(home, SHARES_FILE), "utf8"));
    return Array.isArray(list) ? list.filter((s) => s && typeof s.room === "string") : [];
  } catch {
    return [];
  }
}

function writeShares(home, list) {
  fs.mkdirSync(home, { recursive: true, mode: DIR_MODE });
  const file = path.join(home, SHARES_FILE);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(list, null, 2), { mode: FILE_MODE });
  fs.renameSync(tmp, file);
}

const withShares = (home, fn) => withHomeLock(home, "shares.lock", () => writeShares(home, fn(shares(home))));

export function saveShare(home, share) {
  withShares(home, (list) => (list.some((s) => s.room === share.room) ? list.map((s) => (s.room === share.room ? share : s)) : [...list, share]));
}

// Changes one share's record; nothing when it is gone.
export function updateShare(home, room, fn) {
  if (shares(home).some((s) => s.room === room)) withShares(home, (list) => list.map((s) => (s.room === room ? fn(s) : s)));
}

// Which Claude Code session a share call comes from: its transcript and id,
// noted by the session's own hooks just before the call (Claude Code's auto
// mode refuses a call whose input a hook changed, so they can't go in it),
// filed under the call's topic and summary (shareCallKey). Notes are kept ten
// minutes, the newest twenty.
const SHARE_CALLS_FILE = "share-calls.json";
const SHARE_CALL_MS = 10 * 60_000;

function shareCalls(home) {
  try {
    const all = JSON.parse(fs.readFileSync(path.join(home, SHARE_CALLS_FILE), "utf8"));
    return all && typeof all === "object" && !Array.isArray(all) ? all : {};
  } catch {
    return {};
  }
}

export function noteShareCall(home, key, { transcript, session }, now = Date.now()) {
  const kept = Object.entries(shareCalls(home))
    .filter(([k, v]) => k !== key && now - (v?.at ?? 0) < SHARE_CALL_MS)
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, 19);
  fs.mkdirSync(home, { recursive: true, mode: DIR_MODE });
  const file = path.join(home, SHARE_CALLS_FILE);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries([[key, { transcript, session, at: now }], ...kept])), { mode: FILE_MODE });
  fs.renameSync(tmp, file);
}

export function shareCall(home, key, now = Date.now()) {
  const v = shareCalls(home)[key];
  return v && typeof v.transcript === "string" && now - (v.at ?? 0) < SHARE_CALL_MS ? { transcript: v.transcript, session: typeof v.session === "string" ? v.session : null } : null;
}

// What a share's preview showed, so its yes shares exactly that: how many
// of the session's entries, whether the steps outside the repo were left out,
// and how long it stays open (hours; ends: whether its relay ends it). Filed like the session notes (shareCallKey) with the session's id,
// kept thirty minutes.
const SHARE_PREVIEWS_FILE = "share-previews.json";
const SHARE_PREVIEW_MS = 30 * 60_000;

function sharePreviews(home) {
  try {
    const all = JSON.parse(fs.readFileSync(path.join(home, SHARE_PREVIEWS_FILE), "utf8"));
    return all && typeof all === "object" && !Array.isArray(all) ? all : {};
  } catch {
    return {};
  }
}

export function noteSharePreview(home, key, { session, count, drop, name = null, hours = null, ends = null }, now = Date.now()) {
  const id = `${session ?? ""}:${key}`;
  const kept = Object.entries(sharePreviews(home)).filter(([k, v]) => k !== id && now - (v?.at ?? 0) < SHARE_PREVIEW_MS);
  fs.mkdirSync(home, { recursive: true, mode: DIR_MODE });
  const file = path.join(home, SHARE_PREVIEWS_FILE);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries([[id, { count, drop: drop === true, name, hours, ends, at: now }], ...kept])), { mode: FILE_MODE });
  fs.renameSync(tmp, file);
}

export function sharePreview(home, key, session, now = Date.now()) {
  const v = sharePreviews(home)[`${session ?? ""}:${key}`];
  return v && Number.isInteger(v.count) && now - (v.at ?? 0) < SHARE_PREVIEW_MS ? { count: v.count, drop: v.drop === true, name: typeof v.name === "string" ? v.name : null, hours: v.hours ?? null, ends: v.ends ?? null } : null;
}

export function dropShare(home, room) {
  withShares(home, (list) => list.filter((s) => s.room !== room));
}

const realOf = (dir) => {
  try {
    return fs.realpathSync(dir);
  } catch {
    return dir;
  }
};

// One coffeehouse, wherever it was joined from: its relay's origin and its
// room id. Null for a room file that doesn't name both.
export function houseKey(room) {
  try {
    return typeof room?.room === "string" && room.room ? `${new URL(room.relayUrl).origin}#${room.room}` : null;
  } catch {
    return null;
  }
}

// The other folders of this computer in the coffeehouse `store` is in, as the
// same member, each as its store: what the person looked at or cleared in
// one of them is so in all (hooks/check-inbox/marks.mjs).
export function otherCopies(store) {
  const house = store.house();
  const room = house.room();
  const key = houseKey(room);
  if (!key) return [];
  const projects = path.join(house.home, "projects");
  const found = [];
  let dirs = [];
  try {
    dirs = fs.readdirSync(projects);
  } catch {
    return [];
  }
  for (const d of dirs) {
    const dir = path.join(projects, d);
    if (dir === house.dir) continue;
    try {
      const other = JSON.parse(fs.readFileSync(path.join(dir, "room.json"), "utf8"));
      if (houseKey(other) !== key || other.name !== room.name || typeof other.projectDir !== "string") continue;
      const copy = new Store(house.home, other.projectDir);
      // Only the folder whose state this is, as in yourHouses.
      if (copy.dir === dir) found.push(copy);
    } catch {
      // Another folder's files are never worth failing this one's.
    }
  }
  return found;
}

// Whether `folder`, in the coffeehouse `key`, is a linked worktree whose
// clone is in another one: it joined this one from another repo, so it
// neither names this coffeehouse nor stands for it.
function strayWorktree(home, folder, key) {
  const clone = cloneFolderOf(folder);
  if (!clone) return false;
  try {
    const its = houseKey(new Store(home, clone).room());
    return its !== null && its !== key;
  } catch {
    return false;
  }
}

// The coffeehouses this person is in on this computer, from the room files
// in <home>/projects: one per coffeehouse, however many folders joined it
// (a repo's clones), the shortest path kept, a worktree of a repo that is in
// another coffeehouse only when there is no other. A folder that is gone, or a
// spare one, holds none. Read from those files alone, never git: the hooks
// ask on every poll. [{ key, name, aliases, folder, folders, kind, store }], by
// name. folder: the shortest of its folders, whose store it comes with;
// folders: all of them. name: what the coffeehouse is called, the same
// whichever folder joined it: its own label from any of its folders (a
// repo's published name), else its repo's name as the status hook worked
// it out and kept (name.json, see rememberHouseName), else the folder's
// name. Two by one name get the folder above theirs. aliases: that name,
// the bare name and every folder's name, lowercase, so what the person
// called it before (a clone's folder) still finds it. kind: "share" for a
// session they shared, "visit" for one they joined, null for a coffeehouse
// of a project.
export function yourHouses(home) {
  const projects = path.join(home, "projects");
  let dirs;
  try {
    dirs = fs.readdirSync(projects);
  } catch {
    return [];
  }
  const byKey = new Map();
  for (const d of dirs) {
    let room;
    try {
      room = JSON.parse(fs.readFileSync(path.join(projects, d, "room.json"), "utf8"));
    } catch {
      continue;
    }
    const key = houseKey(room);
    const folder = room?.projectDir;
    if (!key || typeof folder !== "string" || !isPlainName(room.name) || isSpareFolder(folder) || !fs.existsSync(folder)) continue;
    // Only the folder whose state this is: a moved or copied file isn't.
    if (new Store(home, folder).dir !== path.join(projects, d)) continue;
    // A name as the switcher can show it and hand back (cleanLabel); the
    // label as it was typed still finds the coffeehouse.
    const typed = typeof room.label === "string" ? room.label.trim() : "";
    const label = cleanLabel(typed);
    let kept = "";
    try {
      const n = JSON.parse(fs.readFileSync(path.join(projects, d, "name.json"), "utf8"))?.name;
      if (typeof n === "string") kept = cleanLabel(n);
    } catch {
      // Not worked out yet for this folder.
    }
    const h = byKey.get(key) ?? { key, folders: [] };
    h.folders.push({ folder, label, kept, typed, stray: strayWorktree(home, folder, key) });
    byKey.set(key, h);
  }
  const houses = [...byKey.values()].map((h) => {
    h.folders.sort((a, b) => a.stray - b.stray || a.folder.length - b.folder.length);
    const first = (field) => h.folders.find((f) => f[field])?.[field] ?? "";
    const folder = h.folders[0].folder;
    return { key: h.key, folder, entries: h.folders, bare: (first("label") || first("kept") || path.basename(folder)).slice(0, 60) };
  });
  const kindOf = (folder) => {
    const at = path.dirname(folder);
    const under = (name) => [home, realOf(home)].some((h) => path.join(h, name) === at);
    return under("shares") ? "share" : under("visits") ? "visit" : null;
  };
  const shared = (h) => houses.filter((o) => o.bare.toLowerCase() === h.bare.toLowerCase()).length > 1;
  const lower = (names) => [...new Set(names.filter(Boolean).map((a) => a.toLowerCase()))];
  return houses
    .map((h) => {
      const name = (shared(h) ? `${path.basename(path.dirname(h.folder))}/${path.basename(h.folder)}` : h.bare).slice(0, 60);
      // What it was called before names came from repos: its folders' names.
      // findHouse tries these after the current names, before the rest.
      const oldNames = lower(h.entries.map((f) => path.basename(f.folder)));
      // A repo name it shares with another coffeehouse finds neither.
      const aliases = lower([name, shared(h) ? "" : h.bare, ...oldNames, ...h.entries.map((f) => f.typed)]);
      return { key: h.key, name, aliases, oldNames, repoName: h.bare.toLowerCase(), folder: h.folder, folders: h.entries.map((f) => f.folder), kind: kindOf(h.folder), store: new Store(home, h.folder) };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

// Your coffeehouses other than the one `here` is in (a Store; null for a
// folder in none). When the person turned them off ("otherHouses": false in
// settings.json), only the sessions they shared or joined, which are tied to
// a session and to no folder.
export function otherHouses(home, here = null) {
  let off = false;
  try {
    off = settings(home).otherHouses === false;
  } catch {
    // An unreadable settings file says nothing about this.
  }
  const mine = here ? houseKey(here.room()) : null;
  return yourHouses(home).filter((h) => h.key !== mine && (!off || h.kind));
}

// A coffeehouse of yours, by what the person called it: its name, its
// folder's name or its label, any case, a leading # dropped. Returns
// { house } or { why } (none, or more than one, by that name).
export function findHouse(houses, typed) {
  const want = String(typed ?? "")
    .trim()
    .replace(/^#/, "")
    .toLowerCase();
  if (!want) return { why: "no room named" };
  // Its name now first, then a name it had before (its folder's), then the
  // rest: a label as typed, or a repo name no other coffeehouse shares. Last,
  // a repo name two share, which says there's more than one.
  const tiers = [(h) => h.name.toLowerCase() === want, (h) => (h.oldNames ?? []).includes(want), (h) => h.aliases.includes(want), (h) => h.repoName === want];
  const hits = tiers.map((t) => houses.filter(t)).find((found) => found.length) ?? [];
  if (hits.length === 1) return { house: hits[0] };
  const all = houses.map((h) => `"${h.name}"`).join(", ");
  if (hits.length > 1) return { why: `more than one of your rooms is called "${want}": ${hits.map((h) => `"${h.name}" (${h.folder})`).join(", ")}` };
  return { why: `you aren't in a room called "${want}" on this computer${all ? `; yours are ${all}` : ""}` };
}

// How long a listener's claim on a coffeehouse lasts without a refresh: a
// server refreshes it every couple of seconds while it runs.
export const LISTENER_STALE_MS = 15_000;

// What a room inside a coffeehouse may be called: lowercase letters, digits
// and hyphens, like a branch or a channel. It is a teammate's text that
// reaches the agent, so nothing else gets through. "main" is the room every
// coffeehouse starts with.
export const MAIN_ROOM = "main";
const ROOM_NAME = /^[a-z0-9][a-z0-9-]{0,31}$/;
export function isRoomName(name) {
  return typeof name === "string" && ROOM_NAME.test(name) && name !== MAIN_ROOM;
}
// What a person typed, as a room name: "Pricing Page" is "pricing-page".
export function roomNameFrom(typed) {
  const name = String(typed ?? "")
    .trim()
    .replace(/^#/, "")
    .toLowerCase()
    .replace(/[\s_]+/g, "-");
  return name === MAIN_ROOM || isRoomName(name) ? name : null;
}
const ROOM_ID = /^[a-z0-9]{8,32}$/;
export function isRoomId(id) {
  return typeof id === "string" && ROOM_ID.test(id);
}
// Kept per room; everything else in state.json (who is online, the
// connection) is the coffeehouse's, and a room's view reads it from there.
// reactionsTold: how far the reactions Claude was told of go, by message
// number, which each room counts on its own.
// Hook state that counts a room's messages by number (see clearRoomData).
const HOOK_SEQ_MARKS = ["wakeSeq", "notifiedSeq", "toolNotifiedSeq", "toldFor", "stopToldFor", "lookedSeq", "repliesReadSeq", "pendingWake", "wakeReview", "wakeRulesText"];
const ROOM_STATE = ["lastSeq", "readSeq", "receiptSeq", "reads", "unreadable", "reactionsTold", "paneAnswered"];

export class Store {
  // rid: a room inside this folder's coffeehouse. The store is then that
  // room's: its messages, read marks and hook state live in rooms/<rid>/
  // under the coffeehouse's folder, and everything about the coffeehouse
  // itself (room.json, who is online, the connection) is read from above.
  // Without it, the store is the coffeehouse and its main room, as it
  // always was.
  constructor(home, projectDir, { rid = null } = {}) {
    let real = projectDir;
    try {
      real = fs.realpathSync(projectDir);
    } catch {
      // The directory may not exist in tests; hash the path as given.
    }
    this.dir = projectStateDir(home, real);
    this.projectDir = real;
    // A linked worktree with no room of its own is in its clone's: one room
    // per repo, however many worktrees it has. sharedFrom is then the
    // clone's folder, whose room this is. A worktree that joined a room of
    // its own keeps that one, and one the person left (its auto-join note
    // says "left") stays out: leaving must stick.
    this.sharedFrom = null;
    if (!fs.existsSync(this.file("room.json")) && autoJoinNote(home, real)?.state !== "left") {
      const clone = cloneFolderOf(real);
      const dir = clone && projectStateDir(home, clone);
      if (dir && fs.existsSync(path.join(dir, "room.json"))) {
        this.dir = dir;
        this.sharedFrom = clone;
      }
    }
    this.home = home;
    this.houseDir = this.dir;
    this.rid = null;
    if (rid) {
      if (!isRoomId(rid)) throw new Error("trail: bad room id");
      this.rid = rid;
      this.dir = path.join(this.houseDir, "rooms", rid);
    }
  }

  // The coffeehouse this store's room is in (itself, for the main room).
  house() {
    return this.rid ? new Store(this.home, this.projectDir) : this;
  }

  // A room inside this coffeehouse.
  inner(rid) {
    return new Store(this.home, this.projectDir, { rid });
  }

  // The rooms inside this coffeehouse, as the relay last listed them, names
  // already unsealed: { supported, list: [{ id, name, visibility, joined,
  // members, lastSeq, lastTs, createdBy }] }. supported: whether the relay
  // keeps rooms at all.
  rooms() {
    const saved = this.house().readJson("rooms.json", null);
    const list = Array.isArray(saved?.list) ? saved.list.filter((r) => isRoomId(r?.id) && isRoomName(r?.name)) : [];
    // archived: rooms archived on the relay, by name: gone from the list,
    // their names still taken.
    const archived = Array.isArray(saved?.archived) ? saved.archived.filter((r) => isRoomId(r?.id) && isRoomName(r?.name)) : [];
    return { supported: saved?.supported === true, list, archived };
  }

  saveRooms(list, archived = []) {
    this.house().writeJson("rooms.json", { supported: true, list, archived });
  }

  // The room this folder is in right now: null for main. A worktree that
  // shares its clone's coffeehouse keeps a current room of its own. A room
  // that is gone, or that I no longer follow, is main again.
  currentRoom() {
    const house = this.house();
    const rid = house.readJson("current-room.json", {})[house.projectDir];
    if (!isRoomId(rid)) return null;
    return house.rooms().list.some((r) => r.id === rid && r.joined) ? rid : null;
  }

  // The room this folder was in when it was archived, by name: the pointer
  // still names it while currentRoom() has fallen back to main, until the
  // folder is moved (the pane does so once it has said it). Null otherwise.
  archivedCurrent() {
    const house = this.house();
    const rid = house.readJson("current-room.json", {})[house.projectDir];
    if (!isRoomId(rid)) return null;
    return house.rooms().archived.find((r) => r.id === rid)?.name ?? null;
  }

  setCurrentRoom(rid) {
    const house = this.house();
    const all = house.readJson("current-room.json", {});
    if (rid) all[house.projectDir] = rid;
    else delete all[house.projectDir];
    house.writeJson("current-room.json", all);
  }

  // The store of the room this folder is in right now.
  current() {
    const rid = this.currentRoom();
    if (!rid) return this.house();
    return this.rid === rid ? this : this.house().inner(rid);
  }

  // What this store's room is called.
  roomName() {
    if (!this.rid) return MAIN_ROOM;
    return this.rooms().list.find((r) => r.id === this.rid)?.name ?? "a room";
  }

  // The rooms I follow other than this one, each with what is new for me
  // there: [{ id, name, unread, forMe, newest, newestForMe, ask }]. newest:
  // the newest message there; newestForMe: the newest unread one for me, 0
  // when there is none, both by number. ask: the oldest question
  // put to me there that nobody has answered, or null. id is null for main.
  elsewhere() {
    return this.followed({ except: this.rid ?? MAIN_ROOM });
  }

  // Every room I follow in this coffeehouse, main first, each with what is
  // new for me there, as elsewhere() gives it. except: a room left out, by
  // id ("main" for main).
  followed({ except = null } = {}) {
    const house = this.house();
    if (!house.room()) return [];
    const followed = house.rooms().list.filter((r) => r.joined);
    const views = [{ id: null, name: MAIN_ROOM, store: house }, ...followed.map((r) => ({ id: r.id, name: r.name, store: house.inner(r.id) }))];
    return views
      .filter((v) => (v.id ?? MAIN_ROOM) !== except)
      .map((v) => {
        // Before the messages: one that comes in between is then newer than it.
        const newest = v.store.state().lastSeq;
        const unread = v.store.unread();
        const ctx = v.store.forMeContext();
        const open = new Set(v.store.pending().toAnswer);
        const ask = unread.find((m) => open.has(m.seq)) ?? null;
        const mine = unread.filter((m) => v.store.forMe(m, ctx));
        return { id: v.id, name: v.name, unread: unread.length, forMe: mine.length, newest, newestForMe: mine.at(-1)?.seq ?? 0, ask: ask && { seq: ask.seq, from: ask.from, body: ask.body } };
      });
  }

  // What is new for me across the rooms I follow in this coffeehouse:
  // { unread, forMe, ask }, ask the oldest open question put to me in the
  // first room that has one ({ seq, from, body, room }), or null.
  news() {
    const rooms = this.house().followed();
    const there = rooms.find((r) => r.ask);
    return {
      unread: rooms.reduce((n, r) => n + r.unread, 0),
      forMe: rooms.reduce((n, r) => n + r.forMe, 0),
      ask: there ? { ...there.ask, room: there.name } : null,
    };
  }

  // Claims this coffeehouse for the one server on this computer that
  // listens to it from a session in another folder (see otherHouses): true
  // when this process holds the claim, now refreshed. A claim is free when
  // nobody holds it, its process is gone, or it went LISTENER_STALE_MS
  // without a refresh.
  claimListener(pid = process.pid, now = Date.now()) {
    const house = this.house();
    house.ensureDir();
    return house.withLock("listener.lock", () => {
      const held = house.readJson("listener.json", null);
      const free = !held || held.pid === pid || !Number.isInteger(held.pid) || !isAlive(held.pid) || !(now - held.at < LISTENER_STALE_MS);
      if (!free) return false;
      house.writeJson("listener.json", { pid, at: now });
      return true;
    });
  }

  // Gives the claim up, if this process holds it.
  releaseListener(pid = process.pid) {
    const house = this.house();
    try {
      house.withLock("listener.lock", () => {
        if (house.readJson("listener.json", null)?.pid === pid) fs.rmSync(house.file("listener.json"), { force: true });
      });
    } catch {
      // Gone with the folder, or busy: the claim goes stale by itself.
    }
  }

  file(name) {
    return path.join(this.dir, name);
  }

  readJson(name, fallback) {
    try {
      return JSON.parse(fs.readFileSync(this.file(name), "utf8"));
    } catch (err) {
      if (err.code === "ENOENT") return fallback;
      throw new Error(`trail: ${this.file(name)} is unreadable: ${err.message}`);
    }
  }

  ensureDir() {
    fs.mkdirSync(this.dir, { recursive: true, mode: DIR_MODE });
    fs.chmodSync(this.dir, DIR_MODE);
  }

  writeJson(name, value) {
    this.ensureDir();
    const tmp = this.file(`${name}.${process.pid}.tmp`);
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: FILE_MODE });
    fs.renameSync(tmp, this.file(name));
  }

  room() {
    if (this.rid) return this.house().room();
    return this.readJson("room.json", null);
  }

  saveRoom(room) {
    if (this.rid) return this.house().saveRoom(room);
    this.writeJson("room.json", { ...room, projectDir: this.sharedFrom ?? this.projectDir });
  }

  state() {
    const fresh = { lastSeq: 0, readSeq: 0, receiptSeq: 0, reads: {} };
    if (this.rid) {
      // Who is online and the connection are the coffeehouse's; how far
      // this room has been received and read is its own.
      // "Online" here means the people who follow this room: they are the
      // ones a message in it reaches.
      // A room's own marks never fall back to main's: numbers are per room.
      const { unreadable, reactionsTold, paneAnswered, ...house } = this.house().state();
      const me = this.room()?.name;
      const followers = this.followers();
      const here = (names) => (Array.isArray(names) ? names.filter((n) => n === me || followers.includes(n)) : names);
      return { ...house, members: here(house.members) ?? [], active: here(house.active), ...fresh, ...this.readJson("state.json", {}) };
    }
    return { ...fresh, members: [], connected: false, ...this.readJson("state.json", {}) };
  }

  // Every session's server in this folder writes this one file, so a change is
  // made under its lock, from what the file holds at that moment: without it,
  // one that noted who is online put back the read mark another had just moved.
  // As with updateHookState, pass a function of the current state that returns
  // the change (or nothing) when the change depends on it.
  updateState(patch) {
    this.ensureDir();
    let rest = {};
    const next = this.withLock("state.lock", () => {
      const current = this.state();
      const change = typeof patch === "function" ? patch(current) : patch;
      if (!change) return current;
      if (!this.rid) {
        const all = { ...current, ...change, updatedAt: Date.now() };
        this.writeJson("state.json", all);
        return all;
      }
      const own = {};
      for (const [k, v] of Object.entries(change)) (ROOM_STATE.includes(k) ? own : rest)[k] = v;
      if (Object.keys(own).length) this.writeJson("state.json", { ...this.readJson("state.json", {}), ...own, updatedAt: Date.now() });
      return null;
    });
    if (!this.rid) return next;
    if (Object.keys(rest).length) this.house().updateState(rest);
    return this.state();
  }

  // When a session in this project last had a turn with someone at the
  // keyboard, written by the hooks and reported to the relay by whichever
  // process holds the connection: it is how the room tells active from idle.
  // `unattended`: the session whose current turn a teammate's message
  // started (see WAKE_MARK); nobody is there, so it doesn't count.
  activity() {
    // A turn is the session's, whichever room it is in.
    if (this.rid) return this.house().activity();
    return { turnAt: 0, unattended: null, ...this.readJson("activity.json", {}) };
  }

  // Called on every prompt, tool call and stop, so it writes at most once
  // every TURN_NOTE_MS.
  noteTurn({ session = null, prompt = null } = {}, now = Date.now()) {
    if (this.rid) return this.house().noteTurn({ session, prompt }, now);
    const a = this.activity();
    const key = session ?? "?";
    if (typeof prompt === "string" && prompt.includes(WAKE_MARK)) {
      if (a.unattended !== key) this.writeJson("activity.json", { ...a, unattended: key });
      return;
    }
    const unattendedHere = a.unattended === key;
    // A tool call or stop inside the turn a wake started: nobody is there.
    if (unattendedHere && prompt === null) return;
    // A prompt that isn't the wake's is the person's own, and ends that.
    if (!unattendedHere && now - a.turnAt < TURN_NOTE_MS) return;
    this.writeJson("activity.json", { turnAt: now, unattended: unattendedHere ? null : a.unattended });
  }

  hookState() {
    return { notifiedSeq: 0, ...this.readJson("hook-state.json", {}) };
  }

  // Every session's hooks and every server's wake check in this folder write
  // this one file, so a change is made under its lock, from what the file
  // holds at that moment: pass a function of the current state that returns
  // the change, or nothing to leave it as it is. Returns the change made.
  updateHookState(patch) {
    this.ensureDir();
    return this.withLock("hook-state.lock", () => {
      const current = this.hookState();
      const change = typeof patch === "function" ? patch(current) : patch;
      if (!change) return null;
      this.writeJson("hook-state.json", { ...current, ...change });
      return change;
    });
  }

  // Every message, reactions left out: see reactions(). (A plugin before
  // reactions.jsonl wrote them here; they are still read as reactions.)
  messages() {
    const named = this.namer();
    return this.allMessages().filter((m) => m.kind !== REACT).map(named);
  }

  // A message with my name in `to` as I write it: a teammate who writes
  // "Alex" to someone who joined as "alex" means them, and everything that
  // compares a name with mine (the inbox, wakes, reviews, whose move) then
  // finds it. Not where someone else here goes by exactly that name.
  namer() {
    const me = this.room()?.name;
    const like = me?.toLowerCase();
    let others = null;
    const mine = (n) => {
      if (n === me || typeof n !== "string" || n.toLowerCase() !== like) return false;
      if (!others) {
        const { members, reads } = this.house().state();
        others = new Set([...(members ?? []), ...Object.keys(reads ?? {})]);
      }
      return !others.has(n);
    };
    return (m) => (me && Array.isArray(m.to) && m.to.some(mine) ? { ...m, to: [...new Set(m.to.map((n) => (mine(n) ? me : n)))] } : m);
  }

  // The reactions, oldest first.
  reactions() {
    const seen = new Set();
    return [...this.allMessages().filter((m) => m.kind === REACT), ...this.readLines("reactions.jsonl")]
      .filter((r) => !seen.has(r.seq) && seen.add(r.seq))
      .sort((a, b) => a.seq - b.seq);
  }

  // Each message's reactions by its seq: the latest from each person, in the
  // order people first reacted.
  reactionsBySeq() {
    const by = new Map();
    for (const r of this.reactions()) {
      // Only on a message that came before it.
      if (!Number.isInteger(r.reply_to) || r.reply_to >= r.seq || !REACTIONS.includes(r.body)) continue;
      const list = by.get(r.reply_to) ?? [];
      const had = list.findIndex((x) => x.who === r.from);
      // none takes the person's reaction back.
      if (r.body === "none") {
        if (had >= 0) list.splice(had, 1);
      } else if (had >= 0) list[had].what = r.body;
      else list.push({ who: r.from, what: r.body });
      if (list.length) by.set(r.reply_to, list);
      else by.delete(r.reply_to);
    }
    return by;
  }

  allMessages() {
    // A seq stored twice (two servers racing, before appends took a lock)
    // is one message: keep the first copy.
    const seen = new Set();
    const all = this.readLines("messages.jsonl").filter((m) => !seen.has(m.seq) && seen.add(m.seq));
    if (!all.some((m) => m.mayAskReview)) return all;
    const decided = this.readJson(ASKED_FILE, {});
    return all.map((m) => {
      const asked = m.mayAskReview && decided[m.seq];
      if (!asked) return m;
      const { mayAskReview: _done, ...rest } = m;
      return asked.pr ? { ...rest, askedReview: asked } : rest;
    });
  }

  // The messages that may ask this person, in words, for a review, and that
  // nobody has decided yet (see relay-client.mjs, which stores them with
  // mayAskReview, the time they came, and decides after).
  undecided() {
    return this.messages().filter((m) => m.mayAskReview);
  }

  // Keeps what message `seq` was read as: { pr, kind }, or null for no
  // request. The first answer stays. `at`: when, so that a wake can tell one
  // decided late, after a newer message's wake, from one it already passed.
  decideAsked(seq, asked, now = Date.now()) {
    this.withLock("asked-reviews.lock", () => {
      const decided = this.readJson(ASKED_FILE, {});
      if (!decided[seq]) this.writeJson(ASKED_FILE, { ...decided, [seq]: asked?.pr ? { pr: asked.pr, kind: asked.kind, at: now } : { at: now } });
    });
  }

  // Unread messages for me that a wake may be for: not one still being read
  // for a review request, whose wake comes with the answer. Past
  // ASKED_HOLD_MS without one, it wakes as the plain message it also is.
  wakeable(now = Date.now()) {
    return this.unreadForMe().filter((m) => !(m.mayAskReview && now - m.mayAskReview < ASKED_HOLD_MS));
  }

  readLines(name) {
    let text;
    try {
      text = fs.readFileSync(this.file(name), "utf8");
    } catch (err) {
      if (err.code === "ENOENT") return [];
      throw err;
    }
    return text
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  }

  // Appends a message once; returns false if that seq or message id is
  // already stored (a replayed message gets a new seq but keeps its id).
  // Every session in this folder runs a server that stores every message,
  // so the check and the append happen under a lock.
  appendMessage(message) {
    this.ensureDir();
    return this.withLock("append.lock", () => {
      const { lastSeq } = this.state();
      const isReaction = message.kind === REACT;
      // A reaction is checked against the reactions kept, not lastSeq: an
      // older session sharing this folder drops it but moves lastSeq past it,
      // and it would never be kept here.
      if (isReaction ? this.readLines("reactions.jsonl").some((r) => r.seq === message.seq) : message.seq <= lastSeq) return false;
      if (message.id && [...this.allMessages(), ...this.readLines("reactions.jsonl")].some((m) => m.id === message.id)) return false;
      // A reaction goes in a file of its own, which an older plugin sharing
      // this folder never reads, so it never shows one as a message.
      fs.appendFileSync(this.file(isReaction ? "reactions.jsonl" : "messages.jsonl"), JSON.stringify(message) + "\n", { mode: FILE_MODE });
      if (message.seq > lastSeq) this.updateState((s) => (message.seq > s.lastSeq ? { lastSeq: message.seq } : null));
      return true;
    });
  }

  // What a shared session sends as it works (share-stream.mjs), kept apart
  // from the room's messages: nothing that reads messages (the inbox,
  // unread, questions, wakes) ever counts one. { seq, from, ts, body }.
  // owner: whoever shared it wrote it in a browser, and not the session.
  appendWork(work) {
    return this.appendApart("work.jsonl", { seq: work.seq, from: work.from, ts: work.ts, body: String(work.body), ...(work.owner && { owner: true }) });
  }

  // The house's boards as the relay last sent them (board-link.mjs): { tasks,
  // boards, ended }, or null where the relay keeps none. board() is null too
  // before any came, or when the copy can't be read or is from before there
  // could be several: the next connection writes it.
  saveBoard(board) {
    this.house().writeJson("board.json", { board });
  }
  board() {
    try {
      const { board } = this.house().readJson("board.json", {});
      return Array.isArray(board?.tasks) && Array.isArray(board.boards) && board.ended ? board : null;
    } catch {
      return null;
    }
  }

  // And what it says became of a message someone asked it (reply_to).
  appendStatus(status) {
    return this.appendApart("statuses.jsonl", { seq: status.seq, from: status.from, ts: status.ts, body: String(status.body), reply_to: status.reply_to, ...(status.owner && { owner: true }) });
  }

  statuses() {
    return this.readLines("statuses.jsonl");
  }

  appendApart(file, line) {
    this.ensureDir();
    return this.withLock("append.lock", () => {
      if (this.readLines(file).some((w) => w.seq === line.seq)) return false;
      fs.appendFileSync(this.file(file), JSON.stringify(line) + "\n", { mode: FILE_MODE });
      if (line.seq > this.state().lastSeq) this.updateState({ lastSeq: line.seq });
      return true;
    });
  }

  work() {
    return this.readLines("work.jsonl");
  }

  // Runs fn while holding a lock file shared by this folder's processes. A
  // lock older than LOCK_STALE_MS was left by a process that died.
  withLock(name, fn) {
    return withLockFile(this.file(name), fn);
  }

  // Messages from other people that I haven't read yet.
  unread() {
    const room = this.room();
    if (!room) return [];
    const { readSeq } = this.state();
    return this.messages().filter((m) => m.seq > readSeq && m.from !== room.name);
  }

  // Whether a teammate's message is meant for me, which decides what wakes my
  // session, pops up, and waits on my answer. It is when it names me in `to`,
  // answers one of my questions, or @mentions me. A message to the whole room
  // counts as mine only while at most one other person is online: in a pair
  // it is plainly for me, in a team room it is for no one in particular.
  // Until the relay says who is online (right after a reconnect), the room
  // counts as busy, so room-wide notes don't wake anyone in the meantime.
  forMe(m, ctx = this.forMeContext()) {
    if (!ctx || m.from === ctx.me) return false;
    if (ctx.followAll) return true;
    if (m.to?.length) return m.to.includes(ctx.me);
    if (m.kind === "answer" && ctx.mine.has(m.reply_to)) return true;
    if (ctx.mention.test(m.body ?? "")) return true;
    // In a live share everyone came to ask the session that shared it.
    if (ctx.live) return true;
    return ctx.othersOnline <= 1;
  }

  forMeContext() {
    const room = this.room();
    if (!room) return null;
    const escaped = room.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const state = this.state();
    return {
      me: room.name,
      mine: new Set(this.messages().filter((m) => m.from === room.name).map((m) => m.seq)),
      mention: new RegExp(`@${escaped}(?![A-Za-z0-9_])`, "i"),
      // In a room inside the coffeehouse, state() lists only the people who
      // follow it: a room of two is a pair however many are in the coffeehouse.
      othersOnline: state.presenceKnown === false ? Infinity : state.members.filter((n) => n !== room.name).length,
      // The person chose to follow the whole room (/trail:follow).
      followAll: settings(this.home).followAll === true,
      live: this.sharedKind() === "live",
    };
  }

  // Who follows this store's room, by name. For main: nobody is listed,
  // since everyone in the coffeehouse is in it.
  followers() {
    if (!this.rid) return [];
    return this.rooms().list.find((r) => r.id === this.rid)?.members?.filter(isPlainName) ?? [];
  }

  unreadForMe() {
    const ctx = this.forMeContext();
    return this.unread().filter((m) => this.forMe(m, ctx));
  }

  // What shared session this is the coffeehouse of: "live", one of this
  // person's that its session answers (live-share.mjs), "visit", one they
  // joined, or null.
  sharedKind() {
    const at = path.dirname(this.projectDir);
    const under = (name) => [this.home, realOf(this.home)].some((h) => path.join(h, name) === at);
    if (under("visits")) return "visit";
    if (!under("shares")) return null;
    const id = this.room()?.room;
    return shares(this.home).some((s) => s.room === id && s.live === true) ? "live" : null;
  }

  // Whether a teammate's question is mine to answer. Following the room
  // (followAll) shows me every message, but a question still belongs to
  // the people it is addressed to.
  askedOfMe(m, ctx = this.forMeContext()) {
    return m.kind === "ask" && Boolean(ctx) && this.forMe(m, { ...ctx, followAll: false });
  }

  // Of the people my open questions name, those who have left the
  // coffeehouse, as the relay last said (noteLeft in relay-client.mjs).
  leftNames() {
    const { left } = this.state();
    return Array.isArray(left) ? left : [];
  }

  // Who of the people my question names has answered me since in another room
  // of this coffeehouse. As in its own room (see wroteBack), any answer to me
  // counts, whichever question it was to: I have heard from them. Each room
  // numbers its own messages, so what came since goes by time.
  answeredElsewhere(ask) {
    if (!ask.to?.length) return [];
    const house = this.house();
    const rooms = [null, ...house.rooms().list.filter((r) => r.joined).map((r) => r.id)].filter((id) => id !== (this.rid ?? null));
    const answers = rooms.flatMap((id) => {
      const messages = (id ? house.inner(id) : house).messages();
      const mine = new Set(messages.filter((m) => m.from === ask.from).map((m) => m.seq));
      return messages.filter((m) => m.ts > ask.ts && ask.to.includes(m.from) && !m.passed && m.kind !== "ask" && (mine.has(m.reply_to) || m.to?.includes(ask.from)));
    });
    return ask.to.filter((n) => answers.some((m) => m.from === n));
  }

  // Questions still open, from the last working day: `toAnswer`, asks meant
  // for me (see forMe) that nobody has answered; `awaiting`, my asks no
  // teammate has answered. Any member's answer counts, so an ask answered from
  // another of my sessions, or under a name I used before, is not pending. An
  // ask the conversation has moved past is not pending either (see movedPast),
  // nor is one of mine whose addressee has written back (see wroteBack), or
  // answered me in another room (answeredElsewhere), or have all left the
  // coffeehouse (`left`, by name).
  pending(now = Date.now(), left = this.leftNames()) {
    const room = this.room();
    if (!room) return { toAnswer: [], awaiting: [] };
    const messages = this.messages();
    // A live share's questions wait for its session to open, however long
    // that takes: they go when the share does.
    const live = this.sharedKind() === "live";
    const recent = messages.filter((m) => m.kind === "ask" && (live || now - m.ts < PENDING_MS));
    // A ✓ closes a question as an answer does (see closesAsk); 👀 doesn't.
    // Each person's latest reaction counts.
    const reacted = this.reactionsBySeq();
    // An answer that only says the question was passed to the person (passed)
    // leaves it open: the person still has to answer it.
    const passed = new Set(messages.filter((m) => m.passed).map((m) => m.reply_to));
    // In a live share only its own person closes a question, whose session
    // answers: one visitor's answer or ✓ must not silence another.
    const closes = (who) => !live || who === room.name;
    const answered = (ask) =>
      messages.some((m) => m.reply_to === ask.seq && m.from !== ask.from && !m.passed && closes(m.from)) || (reacted.get(ask.seq) ?? []).some((r) => closesAsk(ask, r) && closes(r.who));
    // Replies often come as a plain message, not as an answer pointing at the
    // ask. So an ask is also closed once someone else has written after it
    // and its asker has since asked something new that did get answered. Not
    // in a live share, where each question is answered by its number and one
    // left over is tried again (session-links.mjs, triedOut).
    const movedPast = (ask) => {
      if (live) return false;
      const heardBack = messages.find((m) => m.seq > ask.seq && m.from !== ask.from && !m.passed);
      if (!heardBack || passed.has(ask.seq)) return false;
      return messages.some((m) => m.kind === "ask" && m.from === ask.from && m.seq > heardBack.seq && answered(m));
    };
    const open = (ask) => !answered(ask) && !movedPast(ask);
    // A question I put to named people: once one of them has written back,
    // to me or to the room, I have heard from them and am no longer waiting,
    // even when their reply doesn't point at the question. A note they
    // addressed only to other people is not a reply to me. This closes only
    // my side: their Claude's unrelated note must not drop a question their
    // person still has to answer, so `toAnswer` keeps the stricter rule.
    const wroteBack = (ask) =>
      Boolean(ask.to?.length) &&
      messages.some((m) => m.seq > ask.seq && m.from !== ask.from && !m.passed && ask.to.includes(m.from) && (!m.to?.length || m.to.includes(ask.from)));
    const allLeft = (ask) => Boolean(ask.to?.length) && ask.to.every((n) => left.includes(n));
    const ctx = this.forMeContext();
    return {
      toAnswer: recent.filter((m) => this.askedOfMe(m, ctx) && open(m)).map((m) => m.seq),
      awaiting: recent.filter((m) => m.from === room.name && open(m) && !wroteBack(m) && !allLeft(m) && !this.answeredElsewhere(m).length).map((m) => m.seq),
    };
  }

  // For each teammate who has sent or been seen in the room: how far they've
  // read (null if no read receipt from them yet) and which of my messages
  // after that they haven't read. A message I addressed to other people is
  // not theirs to read, so it never counts against them.
  readReceipts() {
    const room = this.room();
    if (!room) return [];
    const s = this.state();
    const messages = this.messages();
    const names = new Set([...Object.keys(s.reads), ...s.members, ...messages.map((m) => m.from)]);
    names.delete(room.name);
    return [...names]
      .filter(isPlainName)
      .sort()
      .map((name) => {
        const read = s.reads[name] ?? null;
        const theirs = (m) => !m.to?.length || m.to.includes(name);
        const unreadMine = messages.filter((m) => m.from === room.name && m.seq > (read ?? 0) && theirs(m)).map((m) => m.seq);
        return { name, read, unreadMine };
      });
  }

  // Moves this project's room, messages and state to another project folder
  // (`to`, a Store for it), for a room saved under the wrong folder.
  moveRoomTo(to) {
    if (this.rid) return this.house().moveRoomTo(to);
    if (to.room()) throw new Error(`trail: ${to.projectDir} already has a room`);
    fs.mkdirSync(path.dirname(to.dir), { recursive: true, mode: DIR_MODE });
    fs.renameSync(this.dir, to.dir);
    to.saveRoom(to.room());
  }

  // Messages that arrived but don't decrypt with this room's key: someone
  // joined with a damaged invite (right room token, wrong key). Kept so the
  // room can say so instead of dropping them silently; newest 50, by seq.
  noteUnreadable({ seq, from, ts }) {
    this.updateState((s) => {
      const list = s.unreadable ?? [];
      return list.some((u) => u.seq === seq) ? null : { unreadable: [...list, { seq, from, ts }].sort((a, b) => a.seq - b.seq).slice(-50) };
    });
  }

  unreadable() {
    return this.state().unreadable ?? [];
  }

  // The ones worth telling the person about: sent within the last working
  // day. A teammate who rejoined with a good invite, often under a new name,
  // leaves the old failures behind, and nothing links the two names; without
  // a time limit the warning would stay up for good. Ones noted before
  // failures carried a time count as old.
  recentlyUnreadable(now = Date.now()) {
    return this.unreadable().filter((u) => typeof u.ts === "number" && now - u.ts < PENDING_MS);
  }

  // The newest plugin version any teammate's message was sent from.
  latestVersion() {
    let best = null;
    for (const m of this.messages()) if (isVersion(m.version) && (!best || newerVersion(m.version, best))) best = m.version;
    return best;
  }

  // Who is away, by their latest status message: name -> { note, since }.
  // The note is a teammate's own text, so it comes back as one quoted line,
  // at most 200 characters with no control characters, ready to show as
  // what they wrote, never as an instruction (see quotedNote).
  away() {
    // Away notes are sent in the main room and hold for the whole coffeehouse.
    if (this.rid) return this.house().away();
    const latest = new Map();
    for (const m of this.messages()) if (m.status && isPlainName(m.from)) latest.set(m.from, m);
    const out = {};
    for (const [name, m] of latest) if (m.status === "away") out[name] = { note: quotedNote(m.body), since: m.ts };
    return out;
  }

  markRead(seq) {
    if (seq > this.state().readSeq) this.updateState((s) => (seq > s.readSeq ? { readSeq: seq } : null));
  }

  // Leaves the coffeehouse and deletes the local copy, rooms and all. On a
  // room's own store: forgets only that room's local copy.
  // Deletes what is kept for a room in this folder (messages, reactions, its
  // state, its rooms), and keeps what is the person's own: when they last
  // used the session (activity.json), the hooks' record of the folder's
  // sessions (hook-state.json), and any lock another process holds.
  clearRoomData() {
    let names = [];
    try {
      names = fs.readdirSync(this.dir);
    } catch {
      return;
    }
    pruneLatest(this.home, Infinity);
    for (const name of names) {
      if (name === "activity.json" || name === "hook-state.json" || name.endsWith(".lock")) continue;
      fs.rmSync(path.join(this.dir, name), { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
    // The hooks' marks of how far they told or woke for the old room's
    // messages would hide the new room's, whose numbers start again at 1.
    if (names.includes("hook-state.json")) this.updateHookState(() => Object.fromEntries(HOOK_SEQ_MARKS.map((k) => [k, undefined])));
  }

  // Deletes this folder's room and everything kept for it. Another process
  // sharing the folder may be writing into it at that moment (rmSync then
  // fails with ENOTEMPTY): tried again a few times.
  leave() {
    pruneLatest(this.home, Infinity);
    fs.rmSync(this.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
}
