/**
 * What is still open for the person on this computer, for the first todos
 * (first-todos.ts) of someone whose Claude has neither Slack nor email: their
 * open pull requests and the reviews asked of them, as their own `gh` tells
 * it, and the Claude Code sessions they left before the work was done. Read
 * here, by init, so the run that picks from them needs no shell.
 */
import { execFile } from "node:child_process";
import { closeSync, fstatSync, readSync } from "node:fs";
import { basename } from "node:path";
import { flatLine } from "../notes/flatten.js";
import { typedText } from "../trace/claude.js";
import { scrub } from "./look-back.js";
import { openPlain } from "./plain-file.js";
import { scratch, transcriptFiles } from "./sessions.js";
import { firstCwd, readSession } from "./transcript.js";

const GH_MS = 15_000;
const DAY = 24 * 3600_000;
/** How much of a transcript's end says how it ended. */
const TAIL_BYTES = 256 * 1024;
const MOST = 10;

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Their open pull requests and the reviews asked of them, one line each; none without a signed-in `gh`. */
export async function openPullRequests(env: NodeJS.ProcessEnv = process.env): Promise<string[]> {
  const ask = (which: string, says: string) =>
    new Promise<string[]>((done) => {
      const args = ["search", "prs", which, "--state=open", "--sort=updated", `--limit=${MOST}`, "--json", "title,url,repository,updatedAt"];
      execFile("gh", args, { env, timeout: GH_MS, encoding: "utf8", windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, out) => {
        if (err) return done([]);
        try {
          const prs = JSON.parse(out) as { title?: string; url?: string; repository?: { nameWithOwner?: string }; updatedAt?: string }[];
          done(prs.filter((p) => /^https:\/\/\S+$/.test(p.url ?? "")).map((p) => `${says}: "${flatLine(p.title, 160)}" in ${flatLine(p.repository?.nameWithOwner, 80)}, last changed ${flatLine((p.updatedAt ?? "").slice(0, 10))}: ${p.url}`));
        } catch {
          done([]);
        }
      });
    });
  const [asked, own] = await Promise.all([ask("--review-requested=@me", "My review is asked for"), ask("--author=@me", "My own, still open")]);
  return [...asked, ...own];
}

/** How a transcript ended, when that was before the work was done; null when it was done, or can't be told. */
function leftAt(path: string): string | null {
  let lines: string[];
  try {
    const fd = openPlain(path);
    try {
      const size = fstatSync(fd).size;
      const buf = Buffer.alloc(Math.min(size, TAIL_BYTES));
      const got = readSync(fd, buf, 0, buf.length, size - buf.length);
      lines = buf.toString("utf8", 0, got).split("\n").slice(size > buf.length ? 1 : 0);
    } finally {
      closeSync(fd);
    }
  } catch {
    return null;
  }
  for (const line of lines.reverse()) {
    let e: { type?: string; isSidechain?: boolean; isApiErrorMessage?: boolean; message?: { content?: unknown } };
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (!e || typeof e !== "object" || e.isSidechain || (e.type !== "user" && e.type !== "assistant")) continue;
    const content = e.message?.content;
    const parts = typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? (content as { type?: string; text?: string }[]) : [];
    const words = parts.map((p) => (p?.type === "text" ? (p.text ?? "") : "")).join("\n").trim();
    if (e.type === "user") {
      if (/^\[Request interrupted/.test(words)) return "I stopped Claude part way";
      if (typedText(e)) return "Claude never answered";
      if (parts.some((p) => p?.type === "tool_result")) return "it stopped part way";
      continue;
    }
    if (e.isApiErrorMessage) return "it stopped with an error";
    if (parts.some((p) => p?.type === "tool_use")) return "it stopped part way";
    if (!words) continue;
    const last = words.split(/\n+/).at(-1)!;
    return /\?["”')*_\s]*$/.test(last) ? `Claude ended by asking: "${flatLine(scrub(last), 200)}"` : null;
  }
  return null;
}

/** The person's Claude Code sessions of the last `days` days that ended before the work was done, newest first, one line each. */
export function unfinishedSessions(home: string, now: number = Date.now(), days = 14): string[] {
  const out: string[] = [];
  const recent = transcriptFiles(home)
    // One written to in the last ten minutes is still going, this one's own among them.
    .filter((f) => f.readable && now - f.mtimeMs < days * DAY && now - f.mtimeMs > 10 * 60_000)
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .slice(0, 200);
  for (const f of recent) {
    if (out.length === MOST) break;
    const end = leftAt(f.path);
    const cwd = end ? firstCwd(f.path) : null;
    if (!end || !cwd || scratch(cwd, home)) continue;
    // A script's run has no words of the person's.
    const asked = readSession(f.path)?.prompts.at(-1)?.text;
    if (asked) out.push(`In ${flatLine(basename(cwd), 60)}, ${day(f.mtimeMs)}: I asked "${flatLine(scrub(asked), 240)}", and ${end}`);
  }
  return out;
}
