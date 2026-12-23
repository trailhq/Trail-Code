// Coffeehouse's line for an agent's own status line, where the agent runs a
// command to draw one: Grok Build's [ui.status_line], set in the person's
// ~/.grok/config.toml. It reads the session's JSON on stdin
// ({"workspace":{"current_dir":…}}, as Claude Code's status line gives it)
// and prints the room's line for that folder, or nothing outside a room.
//
// The plugin's folder changes from install to install, so the session hook
// keeps a launcher at <Coffeehouse home>/status-line.mjs that points here
// (keepLauncher): that fixed path is the one the config names.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { statusLine } from "../server/src/inbox.mjs";
import { Store, homeDir } from "../server/src/store.mjs";

export const LAUNCHER = "status-line.mjs";

export async function printStatusLine(stdin = process.stdin) {
  try {
    let text = "";
    if (!stdin.isTTY) for await (const chunk of stdin) text += chunk;
    let input = {};
    try {
      input = JSON.parse(text || "{}");
    } catch {
      // No session JSON: the folder the command runs in.
    }
    const dir = [input?.workspace?.current_dir, input?.cwd].find((d) => typeof d === "string" && path.isAbsolute(d)) ?? process.cwd();
    const line = statusLine(new Store(homeDir(), dir));
    if (line) process.stdout.write(`${line}\n`);
  } catch {
    // A line that can't be drawn shows nothing, rather than an error in the
    // person's status row.
  }
}

// Points <home>/status-line.mjs at this copy of the plugin, rewriting it only
// when it points elsewhere. Grok runs the command as a program, so the
// launcher is executable and names node itself.
export function keepLauncher(home, script = fileURLToPath(import.meta.url)) {
  const file = path.join(home, LAUNCHER);
  const body =
    "#!/usr/bin/env node\n" +
    "// Written by Coffeehouse's session hook: draws the room's status line with the installed plugin.\n" +
    "// Once the plugin is gone (uninstalled, or moved before a session rewrites this), it draws nothing.\n" +
    `const line = await import(${JSON.stringify(pathToFileURL(script).href)}).catch(() => null);\n` +
    "if (line) await line.printStatusLine();\n";
  try {
    if (fs.readFileSync(file, "utf8") === body && (fs.statSync(file).mode & 0o100) !== 0) return file;
  } catch {
    // Not written yet.
  }
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, body, { mode: 0o700 });
  fs.chmodSync(file, 0o700);
  return file;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await printStatusLine();
