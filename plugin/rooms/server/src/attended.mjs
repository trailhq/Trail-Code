// Whether anyone is at a Claude Code session: a scheduled task, a -p or SDK
// run, or a session another agent started has nobody reading it until the
// person types in it. Coffeehouse doesn't interrupt such a session for
// messages (hooks/check-inbox.mjs): keeping a finished scheduled run going to
// report a message reports it to nobody, at the bottom of a transcript no
// one reads, and spends the turn on it.
//
// Two things say so, and a prompt the person typed overrides both:
//
// - Claude Code's environment, as its hooks get it.
//   CLAUDE_CODE_SESSION_ATTENDED is "0" for a run that declares nobody at the
//   prompt (claude -p, the Agent SDK, a cloud scheduled task); the desktop
//   app starts its scheduled tasks with CLAUDE_CODE_HOST_SCHEDULED_RUN=1.
//   Older Claude Code sets neither: nothing is known, and today's behaviour
//   stays.
// - Where the session's prompts came from, which only Claude Code's module
//   hears (e.origin on prompt.submit, see hooks/statusline.ts). It notes the
//   person's own prompt ("typed"), and a session's first prompt that isn't
//   theirs ("untyped"): a schedule, another session, or in the desktop app,
//   which stamps every prompt the person types, anything else. An untyped
//   note counts only for a session whose start the hooks saw here
//   (noteSessionFresh): one resumed or reloaded mid-way may have been typed
//   in before, so nothing is known of it.
//
// Kept in the home folder by Claude Code's session id, which survives the
// desktop app restarting a session's process. Newest few hundred.
import fs from "node:fs";
import path from "node:path";

const FILE = "typed-sessions.json";
const MAX = 500;
const DIR_MODE = 0o700;
const FILE_MODE = 0o600;

// First prompts that are never the person's, in any client. A wake
// Coffeehouse started ("plugin") and an owner's ping from Slack are left out:
// they say nothing either way.
const NOT_TYPED = new Set(["scheduled-trigger", "peer", "peer-send-message", "coordinator", "projects-relay", "observer", "observer-activity"]);
// The desktop app stamps what the person types (composer), so there any
// other origin is not them: the app's own prompt to a session an agent
// started, a run with no stamp, a notification.
const DESKTOP_NOT_TYPED = new Set(["sdk", "unclassified", "task-notification", "auto-continuation", ...NOT_TYPED]);

// What a prompt says of whether the person is there, from its origin as
// Claude Code's module hears it: "typed", "untyped", or null (says nothing).
// Which origins count as untyped is decided where it is noted (notePrompt).
export function promptNote(kind, { isMeta = false } = {}) {
  if (kind === "composer" || kind === "bridge") return isMeta ? null : "typed";
  return typeof kind === "string" && DESKTOP_NOT_TYPED.has(kind) ? "untyped" : null;
}

function readAll(home) {
  try {
    const all = JSON.parse(fs.readFileSync(path.join(home, FILE), "utf8"));
    return all && typeof all === "object" && !Array.isArray(all) ? all : {};
  } catch {
    return {};
  }
}

function writeAll(home, all) {
  const kept = Object.fromEntries(
    Object.entries(all)
      .filter(([, v]) => v && Number.isFinite(v.at))
      .sort(([, a], [, b]) => b.at - a.at)
      .slice(0, MAX),
  );
  fs.mkdirSync(home, { recursive: true, mode: DIR_MODE });
  const file = path.join(home, FILE);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(kept, null, 2), { mode: FILE_MODE });
  fs.renameSync(tmp, file);
}

const plainId = (session) => typeof session === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(session);

// A session started here (SessionStart, source "startup"): nobody has typed
// in it yet, and its first prompts can say whether anybody will.
export function noteSessionFresh(home, session, now = Date.now()) {
  if (!plainId(session)) return;
  const all = readAll(home);
  if (all[session]) return;
  writeAll(home, { ...all, [session]: { at: now, typed: null } });
}

// What Claude Code's module heard: the person typed in this session, or a
// prompt came that wasn't theirs. `kind` is the prompt's origin, for the
// desktop app's rule (see DESKTOP_NOT_TYPED).
export function notePrompt(home, session, note, { kind = null, env = process.env, now = Date.now() } = {}) {
  if (!plainId(session)) return false;
  const all = readAll(home);
  const was = all[session];
  if (note === "typed") {
    if (was?.typed === true) return true;
    writeAll(home, { ...all, [session]: { at: now, typed: true } });
    return true;
  }
  if (note !== "untyped" || !was || was.typed !== null) return false;
  const counts = NOT_TYPED.has(kind) || (env.CLAUDE_CODE_ENTRYPOINT === "claude-desktop" && DESKTOP_NOT_TYPED.has(kind));
  if (!counts) return false;
  writeAll(home, { ...all, [session]: { at: now, typed: false } });
  return true;
}

// Whether nobody is at this session: true only when something says so, and
// never once the person has typed in it. Unknown is false, today's behaviour.
export function nobodyThere(home, session, env = process.env) {
  const kept = plainId(session) ? readAll(home)[session] : undefined;
  if (kept?.typed === true) return false;
  if (env.CLAUDE_CODE_SESSION_ATTENDED === "0" || env.CLAUDE_CODE_HOST_SCHEDULED_RUN === "1") return true;
  return kept?.typed === false;
}
