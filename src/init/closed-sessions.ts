/**
 * The questions a new person's recent Claude Code sessions ended on, for the
 * list of what is pending on them. Those sessions ran before Trail did, so
 * none kept its own file in `~/.trail/inbox/` (plugin/hooks/inbox.ts); setup
 * writes it for them, once, and the pane shows and answers them as any closed
 * session's. Sessions still open are read as they go instead
 * (plugin/rooms/server/src/open-sessions.mjs): going on with one of those from
 * the pane would run it twice.
 *
 * No model reads any of it, and nothing leaves the computer.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { packagedPlugin } from "../claude/share-plugin.js";
import { flatLine } from "../notes/flatten.js";
import type { End, LiveSession } from "../../plugin/rooms/server/src/open-sessions.mjs";
import { scrub } from "./look-back.js";
import { readSession, scratch, transcriptFiles } from "./sessions.js";
import { eachLine, firstCwd } from "./transcript.js";

/** As long as the inbox shows a closed session's question (CLOSED_KEPT_MS in plugin/hooks/asks.ts). */
const DAYS = 2 * 24 * 3600_000;
/** One written to this lately may still be going, whatever Claude Code's list of open sessions says. */
const GOING_MS = 10 * 60_000;
const MOST = 10;
const ID = /^[\w-]{1,128}$/;

interface Reads {
  endOf(file: string): End | null;
  liveSessions(claudeDir: string): Map<string, LiveSession>;
}

function titleOf(path: string): string {
  let [own, given] = ["", ""];
  eachLine(path, (line) => {
    if (!/"(?:ai|custom)-title"/.test(line)) return;
    try {
      const e = JSON.parse(line) as { type?: string; aiTitle?: string; customTitle?: string };
      if (e.type === "ai-title") own = e.aiTitle ?? own;
      if (e.type === "custom-title") given = e.customTitle ?? given;
    } catch {
      // A line cut short.
    }
  });
  return flatLine(scrub(given || own), 80);
}

/** Writes them, and says how many. */
export async function keepClosedSessions(o: { home: string; trailHome: string; now?: number }): Promise<number> {
  const now = o.now ?? Date.now();
  const from = packagedPlugin();
  if (!from) return 0;
  const { endOf, liveSessions } = (await import(pathToFileURL(join(from.dir, "rooms", "server", "src", "open-sessions.mjs")).href)) as Reads;
  const live = liveSessions(join(o.home, ".claude"));
  const dir = join(o.trailHome, "inbox");
  const recent = transcriptFiles(o.home)
    .filter((f) => f.readable && now - f.mtimeMs < DAYS && now - f.mtimeMs > GOING_MS)
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .slice(0, 200);
  let wrote = 0;
  for (const f of recent) {
    if (wrote === MOST) break;
    const end = endOf(f.path);
    if (end?.how !== "asked" || !end.ask || now - end.at >= DAYS) continue;
    const cwd = firstCwd(f.path);
    if (!cwd || scratch(cwd, o.home)) continue;
    // A script's run has no words of the person's.
    const read = readSession(f.path);
    const you = read?.prompts.at(-1)?.text;
    if (!read || !you || !ID.test(read.id) || live.has(read.id)) continue;
    const file = join(dir, `${read.id}.json`);
    if (existsSync(file)) continue;
    const title = titleOf(f.path);
    const asked = {
      id: "before-trail",
      kind: "asked",
      ask: flatLine(scrub(end.ask), 300),
      ...(end.detail && { detail: flatLine(scrub(end.detail), 400) }),
      ...(end.options && { options: end.options.map((x) => flatLine(scrub(x), 200)) }),
      at: end.at,
    };
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(file, JSON.stringify({ v: 1, session: read.id, folder: cwd, transcript: f.path, ...(title && { title }), you: flatLine(scrub(you), 300), seenAt: 0, asked: [asked] }), { flag: "wx", mode: 0o600 });
    wrote++;
  }
  return wrote;
}
