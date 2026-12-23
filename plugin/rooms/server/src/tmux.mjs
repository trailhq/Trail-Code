// tmux for review sessions, through one seam so tests can swap it out.
//
// Every call goes to Coffeehouse's own tmux server (`-L coffeehouse`), so it
// never sees, lists or kills the person's own tmux sessions. Arguments are
// passed as an array, never through a shell. Only Node built-ins.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const SOCKET = ["-L", "coffeehouse"];

// Whether a screen shows Claude Code's question about trusting the folder it
// was started in, or one added to it (--add-dir): one of its ways of asking
// (checked against 2.1.353), and its choice to say no, so a review that only talks about the question isn't
// taken for it. In a window too short for the question it says so instead.
// The lines are wrapped to the window, so any run of spaces is one.
const TRUST_ASKED = /quick safety check: is this a project you created or one you trust|is this a directory you created or one you trust|do you trust (?:the files in )?this folder/i;
const TRUST_TOO_SHORT = /to trust this folder, first make the window taller/i;
export function asksTrust(screen) {
  const text = String(screen ?? "").replace(/\s+/g, " ");
  return TRUST_TOO_SHORT.test(text) || (TRUST_ASKED.test(text) && /\bNo, (?:exit|start without it)\b/.test(text));
}

function defaultRunner(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: "utf8", timeout: 10_000 });
  if (r.error) throw r.error;
  return { code: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

// A runner that throws (no tmux installed) is a failed call.
function run(runner, args) {
  try {
    return runner("tmux", args);
  } catch (e) {
    return { code: 1, stdout: "", stderr: String(e?.message ?? e) };
  }
}

// A runner that uses another tmux server, for tests that start real sessions.
export const withSocket = (socket, runner = defaultRunner) => (cmd, args) =>
  runner(cmd, args[0] === "-L" ? ["-L", socket, ...args.slice(2)] : args);

// new-session -e needs tmux 3.2. "tmux 3.4", "tmux next-3.5" and "tmux 3.3a" are
// all seen; a version that can't be read is taken as new enough.
export function tmuxAvailable(runner = defaultRunner) {
  const r = run(runner, ["-V"]);
  if (r.code !== 0) return false;
  const m = /(\d+)\.(\d+)/.exec(r.stdout);
  if (!m) return true;
  return Number(m[1]) > 3 || (Number(m[1]) === 3 && Number(m[2]) >= 2);
}

// Roomy enough for Claude Code's trust question whole; a person attaching
// gives it their own window's size.
const SIZE = ["-x", "160", "-y", "50"];

// Starts a program with an environment read from a file, which is deleted
// before the program runs. First everything the tmux server had is dropped
// but what tmux itself sets for a window. No value is ever an argument.
const WITH_ENV_FILE =
  'exec /usr/bin/env -i TERM="$TERM" TERM_PROGRAM="$TERM_PROGRAM" TMUX="$TMUX" TMUX_PANE="$TMUX_PANE" /bin/sh -c \'. "$1"; rm -f "$1"; shift; exec "$@"\' sh "$@"';
const shellQuote = (v) => `'${String(v).replaceAll("'", "'\\''")}'`;

function writeEnvFile(file, vars) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.rmSync(file, { force: true });
  const lines = Object.entries(vars).filter(([k]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(k)).map(([k, v]) => `export ${k}=${shellQuote(v)}\n`);
  // "wx": never through a link or into a file already there.
  fs.writeFileSync(file, lines.join(""), { mode: 0o600, flag: "wx" });
}

// Starts `argv` in a detached session of its own. One call, so it is also the
// check that the name is free: a session by that name already there is
// "exists", and nothing was started.
//
// A session gets its environment from the tmux server, which whoever started
// it first left as theirs was. `env` is set on the session itself (so it can
// be read back, see sessionWith), as arguments `ps` shows: nothing secret.
// `fileEnv` ({ file, vars }) is the program's whole environment, secrets
// included, handed over in an owner-only file the session deletes as it reads.
export function startSession({ name, cwd, argv, env = {}, fileEnv = null }, runner = defaultRunner) {
  const envArgs = Object.entries(env).flatMap(([k, v]) => ["-e", `${k}=${v}`]);
  if (fileEnv) writeEnvFile(fileEnv.file, fileEnv.vars);
  const command = fileEnv ? ["/bin/sh", "-c", WITH_ENV_FILE, "sh", fileEnv.file, ...argv] : argv;
  const r = run(runner, [...SOCKET, "new-session", "-d", "-s", name, ...SIZE, "-c", cwd, ...envArgs, "--", ...command]);
  if (r.code === 0) return "started";
  if (fileEnv) fs.rmSync(fileEnv.file, { force: true });
  if (/duplicate session/i.test(r.stderr)) return "exists";
  return { error: r.stderr.trim() || `tmux exited ${r.code}` };
}

// What the session with tmux's id `sid` shows: by id, not name, as another
// home's session can hold the same name.
export function paneText(sid, runner = defaultRunner) {
  if (!SESSION_ID.test(String(sid))) return "";
  const r = run(runner, [...SOCKET, "capture-pane", "-p", "-t", sid]);
  return r.code === 0 ? r.stdout : "";
}

// The names of the sessions on Coffeehouse's own server; none when it isn't
// running.
export function listSessions(runner = defaultRunner) {
  const r = run(runner, [...SOCKET, "ls", "-F", "#S"]);
  return r.code === 0 ? r.stdout.split("\n").map((s) => s.trim()).filter(Boolean) : [];
}

// The session by this exact name, as tmux's own id for it ("$3"), and the
// value of a variable it was started with (startSession's `env`; null when
// it has none): read through the id, so the session whose value was read is
// the one killSessionById then closes, even if another took the name since.
// Null when there is no such session. The name is matched exactly (`=name`):
// tmux otherwise falls back to a prefix match, so the review of #1 would find
// the one of #10.
export function sessionWith(name, variable, runner = defaultRunner) {
  const d = run(runner, [...SOCKET, "display-message", "-p", "-t", `=${name}:`, "#{session_id}"]);
  // tmux prints nothing, and says it went well, for a name it doesn't have.
  const sid = d.code === 0 ? d.stdout.trim() : "";
  if (!SESSION_ID.test(sid)) return null;
  const e = run(runner, [...SOCKET, "show-environment", "-t", sid, variable]);
  const line = e.code === 0 ? e.stdout.split("\n").find((l) => l.startsWith(`${variable}=`)) : undefined;
  return { sid, value: line === undefined ? null : line.slice(variable.length + 1) };
}

const SESSION_ID = /^\$\d+$/;

// Closes the session with this id (sessionWith), and nothing else.
export function killSessionById(sid, runner = defaultRunner) {
  if (SESSION_ID.test(String(sid))) run(runner, [...SOCKET, "kill-session", "-t", sid]);
}
