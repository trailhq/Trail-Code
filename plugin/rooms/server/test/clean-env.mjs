import child_process from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";

// Tests may be run by an agent in a -p run or a scheduled task, whose
// environment says nobody is there (server/src/attended.mjs). The hooks the
// tests start inherit it, so it is dropped first.
delete process.env.CLAUDE_CODE_SESSION_ATTENDED;
delete process.env.CLAUDE_CODE_HOST_SCHEDULED_RUN;
// Whoever runs them may have Coffeehouse's own plugin on, which these rooms
// stand aside for (server/src/beside.mjs), and rooms of its own to bring over
// (old-home.mjs): the tests read neither.
const empty = fs.mkdtempSync(path.join(os.tmpdir(), "rooms-test-"));
process.env.CLAUDE_CONFIG_DIR ??= path.join(empty, "claude");
process.env.COFFEEHOUSE_HOME ??= path.join(empty, "coffeehouse");
// Nor their home folder, which a process started with no HOME looks up.
const HOME = { HOME: path.join(empty, "home"), USERPROFILE: path.join(empty, "home") };
fs.mkdirSync(HOME.HOME);
Object.assign(process.env, HOME);
// Nor their GitHub: a status reads it in the background with the gh it finds
// first (server/src/pr-state.mjs). This one is signed in to nothing.
const bin = path.join(empty, "bin");
fs.mkdirSync(bin);
fs.writeFileSync(path.join(bin, "gh"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
process.env.PATH = `${bin}${path.delimiter}${process.env.PATH ?? ""}`;
for (const name of ["spawn", "spawnSync", "execFile", "execFileSync"]) {
  const run = child_process[name];
  const withHome = (...args) => run(...args.map((a) => (a && typeof a === "object" && !Array.isArray(a) && a.env ? { ...a, env: { ...HOME, ...a.env } } : a)));
  child_process[name] = Object.defineProperties(withHome, Object.getOwnPropertyDescriptors(run));
}
syncBuiltinESMExports();
process.on("exit", () => fs.rmSync(empty, { recursive: true, force: true }));
