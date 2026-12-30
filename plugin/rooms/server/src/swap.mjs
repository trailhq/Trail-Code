// What a session's server tells the supervisor that runs it (supervisor.mjs)
// when asked whether to move to a newer version: which one, and whether
// anything it holds for the person has to wait for it.
//
// Claude Code and other agents start the server once per session and keep
// it: an update or a reload moves the hooks and the pane to the new files,
// and the server keeps running the code it started with. Two ways a newer
// version shows up while a session runs:
// - The hooks run from another folder: Claude Code keeps each version in a
//   folder of its own, and a reload points the hooks at the new one. They
//   record it for their session (bindSession in store.mjs).
// - The server's own folder was rewritten where it is: an organisation's
//   synced copy of the plugin (the desktop app's), or a checkout that was
//   pulled. Its version on disk moves on past the one it started with.
// Newer goes by Trail's version, which every release raises. The rooms keep a
// number of their own (context.mjs's VERSION), which stays the same from one
// release to the next, so it can't say that one is newer.
// This file holds the rules; the supervisor only checks that what it is
// told to run is inside the plugin's own install, so these rules arrive
// with each new version.
import fs from "node:fs";
import path from "node:path";
import { isVersion, newerVersion, packageVersion, pluginVersion } from "./store.mjs";

// The server's file in a plugin folder: the one the supervisor runs.
export function serverFile(root) {
  return path.join(root, "server", "dist", "server.mjs");
}

// The version of the Trail plugin that a rooms folder is in (<plugin>/rooms):
// the package.json its build writes beside share.mjs, or plugin.json in a copy
// without one.
export function trailVersion(root) {
  const plugin = path.dirname(root);
  return packageVersion(path.join(plugin, "server")) ?? pluginVersion(plugin);
}

// The newest version newer than the one running, from the hooks' folder or
// the server's own, with a server file to run: { root, version, engine }
// (engine: that file), or null. Older hooks than the server are never
// followed back.
//   version     Trail's version when the running server started
//   pluginRoot  the rooms folder it runs from
//   hooks       { version, root } as the session's hooks last recorded them:
//               their rooms folder, and the rooms' own number there
export function newerPlugin({ version, pluginRoot, hooks = {} }) {
  if (!isVersion(version)) return null;
  const found = [];
  if (pluginRoot) found.push({ root: pluginRoot, version: trailVersion(pluginRoot) });
  if (hooks.root && path.isAbsolute(hooks.root) && isVersion(hooks.version) && packageVersion(path.join(hooks.root, "server")) === hooks.version) found.push({ root: hooks.root, version: trailVersion(hooks.root) });
  let best = null;
  for (const f of found) {
    if (!isVersion(f.version) || !newerVersion(f.version, version)) continue;
    if (!fs.existsSync(serverFile(f.root))) continue;
    if (!best || newerVersion(f.version, best.version)) best = f;
  }
  return best && { root: best.root, version: best.version, engine: serverFile(best.root) };
}

// A version is named only once it has been the same for settleMs: a folder
// rewritten in place, or a new one being unpacked, may still be landing.
// seen: what was last found and since when ({ key, at }), kept by the caller.
export function settle(seen, found, now, settleMs) {
  if (!found) return { seen: null, ready: null };
  const key = `${found.root}@${found.version}`;
  const next = seen?.key === key ? seen : { key, at: now };
  return { seen: next, ready: now - next.at >= settleMs ? found : null };
}

// How long something left waiting for the person's yes holds a move back.
// After that the move goes ahead: what was held is dropped with the old
// server, so sending it then fails (nothing unseen goes out), and the person
// asks for it again. A message already sent and waiting for the relay is the
// exception: it holds for as long as it waits.
export const HOLD_MAX_MS = 30 * 60 * 1000;

// What the server holds in memory for the person, which a move would drop:
// each as a few words for the log. since: when holding began, kept by the
// caller.
export function holdsNow(held, since, now) {
  const holds = [];
  if (held.drafted) holds.push("a feedback report waiting for a yes");
  if (held.signIn?.status === "waiting") holds.push("a GitHub sign-in");
  if (held.pendingJoins?.size) holds.push("an invite being joined");
  if (held.autoJoining) holds.push("joining the repo's room");
  if (held.standingCodeRun) holds.push("making the room's code");
  if (!holds.length && !held.queued) return { holds, since: null };
  const start = since ?? now;
  const kept = now - start > HOLD_MAX_MS ? [] : holds;
  // A send the relay hasn't answered yet is known only to this server, which
  // tells the person whether it went. It holds for as long as it waits:
  // stopping the server would leave that send unanswered.
  return { holds: held.queued ? [...kept, "a message waiting for the relay's answer"] : kept, since: start };
}
