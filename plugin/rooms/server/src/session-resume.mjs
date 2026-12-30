// Going on with a session of the person's that is closed, with what they
// answered it in the pane. Claude Code continues it in the background, as the
// same session and with no window, so its next question comes to Inbox too.

import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const SESSION = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const MAX_WORDS = 5000;
// What `--permission-mode` calls the mode a transcript names. One that asks
// nothing is not taken up again with nobody watching.
const MODES = { default: "manual", manual: "manual", acceptEdits: "acceptEdits", plan: "plan", auto: "auto", dontAsk: "dontAsk", bypassPermissions: "manual" };

const defaultConfigDir = () => process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude");
const call = (claude, args, cwd) =>
  new Promise((resolve) => {
    const child = execFile(claude, args, { cwd, timeout: 15_000, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => resolve({ code: err ? 1 : 0, out: String(stdout), err: String(stderr) }));
    child.stdin?.end();
  });

function transcriptOf(session, configDir) {
  const projects = path.join(configDir, "projects");
  const file = fs.readdirSync(projects).map((d) => path.join(projects, d, `${session}.jsonl`)).find((f) => fs.existsSync(f));
  return file ?? null;
}

// The permission mode of the person's last turn there.
function modeOf(file) {
  const lines = fs.readFileSync(file, "utf8").split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes('"permissionMode"')) continue;
    try {
      const { type, permissionMode } = JSON.parse(lines[i]);
      if (type === "user" && typeof permissionMode === "string") return MODES[permissionMode] ?? "manual";
    } catch {}
  }
  return null;
}

// { ok: true }, or { ok: false, why } with nothing said to the session.
// Claude Code says a session it can't find was started, and makes a copy of
// one that runs: both are looked at first.
export async function resumeWith({ session, folder, words, claude, configDir = defaultConfigDir(), run = call }) {
  const no = (why) => ({ ok: false, why });
  const said = String(words ?? "").trim();
  if (!SESSION.test(String(session ?? "")) || !said || said.length > MAX_WORDS) return no("that answer can’t be sent");
  if (typeof folder !== "string" || !fs.existsSync(folder)) return no("its folder is gone");
  let file = null;
  try {
    file = transcriptOf(session, configDir);
  } catch {}
  if (!file) return no("its conversation isn’t on this computer any more");
  let known;
  try {
    known = JSON.parse((await run(claude, ["agents", "--json", "--all"], folder)).out).filter((a) => a?.sessionId === session);
  } catch {
    return no("Claude Code didn’t say whether it is open");
  }
  if (known.some((a) => a.pid)) return no("it is open now, so answer it there");
  // One that was in the background keeps its own mode, and any option would
  // make a copy of it.
  const mode = known.length ? null : modeOf(file);
  const got = await run(claude, ["--bg", "--resume", session, ...(mode ? ["--permission-mode", mode] : []), "--", said], folder);
  if (got.code === 0 && /\bbackgrounded\b/.test(got.out)) return { ok: true };
  if (/not trusted/i.test(got.err + got.out)) return no("Claude Code doesn’t trust its folder yet. Open the session once and say yes");
  return no("Claude Code couldn’t start it");
}
