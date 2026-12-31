/**
 * A new person's `trail init`: Trail goes into Claude Code, what is pending on
 * them is looked for, and that is all. No code map, nothing kept for later
 * sessions, no question, and no file in the repo, which stays as it was.
 *
 * What they see then is Home, in the plugin's pane: their sessions that were
 * open already (plugin/rooms/server/src/open-sessions.mjs), the questions
 * closed ones ended on (closed-sessions.ts), and what is open for them in the
 * Slack and email their Claude reads (first-todos.ts).
 *
 * `trail init --full` is the whole setup, and so is an init that names a part
 * of it, in a repo that has Trail, or by someone who had it before this.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { brand } from "../brand.js";
import { addPlugin, hasPlugin, packagedPlugin, pluginTargets, whyNoPlugin } from "../claude/share-plugin.js";
import { globalHelpersDir } from "../hosts/claude-global.js";
import { isJustMe } from "../notes/just-me.js";
import { readStamp } from "../upkeep.js";
import { readJsonSafe, trailPath } from "../util/private-fs.js";
import { keepClosedSessions } from "./closed-sessions.js";
import { beginFirstTodos } from "./first-todos.js";
import { claudeFound } from "./no-questions.js";

type Env = NodeJS.ProcessEnv;
interface Sessions { noteSetup(trailHome: string): boolean; openSessions(o: { claudeDir: string; trailHome: string }): unknown }

/** The flags of init that only the whole setup has. Commander gives the `--no-` ones as `false`, and as `true` when they aren't there. */
export interface InboxOptions {
  inbox?: boolean; full?: boolean; plain?: boolean; dryRun?: boolean;
  build?: boolean; agents?: string[] | boolean; allAgents?: boolean; listAgents?: boolean; mcp?: boolean; hooks?: boolean; statusline?: boolean; yes?: boolean; global?: boolean; verbose?: boolean;
  justMe?: boolean; team?: boolean; connect?: string; pair?: string; server?: string; lookBack?: boolean; claudeMemory?: string;
}
const names = (o: InboxOptions): boolean =>
  Boolean(o.full || o.allAgents || o.listAgents || o.yes || o.verbose || o.justMe || o.team || o.lookBack) ||
  [o.agents, o.connect, o.pair, o.server, o.claudeMemory].some((v) => v !== undefined && v !== true) ||
  [o.build, o.mcp, o.hooks, o.statusline, o.global].includes(false);

/** The repo's team committed `.trail/`: trail is shared here already. */
export function trailCommitted(repo: string): boolean {
  const r = spawnSync("git", ["ls-files", "--", ".trail"], { cwd: repo, encoding: "utf8", windowsHide: true });
  return r.status === 0 && r.stdout.trim().length > 0;
}

const noted = (env: Env): boolean => readJsonSafe(trailPath(env, "first-look.json")) !== null;

/**
 * This person had Trail before the short setup: its plugin, its hooks for the
 * whole computer (from before init added the plugin), or a repo init wrote in
 * (all there is after `--no-global`).
 */
function hadTrail(env: Env, home: string): boolean {
  if (noted(env)) return false;
  if (hasPlugin(env) || existsSync(join(globalHelpersDir(home), "graft-hooks.cjs"))) return true;
  try {
    return readdirSync(trailPath(env, "state", "installed")).length > 0;
  } catch {
    return false;
  }
}

/** Whether init is the short setup here. `--inbox` asks for it; without, it is for someone who never had Trail. */
export function wantsInboxOnly(repo: string, opts: InboxOptions, { env = process.env, home = homedir() }: { env?: Env; home?: string } = {}): boolean {
  if (brand(env) !== "trail") return false;
  if (opts.inbox) return true;
  if (names(opts) || !claudeFound(home, env) || hadTrail(env, home)) return false;
  return !trailCommitted(repo) && !isJustMe(repo, env) && !readStamp(repo);
}

/** Does it, and says so on stderr. Whether Trail is in Claude Code now, for open-claude.ts to take them there. */
export async function runInboxOnly(opts: { plain?: boolean; dryRun?: boolean; person: boolean; cliPath: string; env?: Env }): Promise<boolean> {
  const env = opts.env ?? process.env;
  const say = (l: string) => console.error(l);
  if (opts.dryRun) {
    const plan = pluginTargets(env);
    for (const w of plan) say(`  ${w.path}  ${w.what}`);
    say(plan.length ? "· nothing written, and nothing in this folder would be" : "· nothing to add: Trail is set up in Claude Code already, or was taken out of it");
    return false;
  }
  const home = env.HOME || env.USERPROFILE || homedir();
  // Someone who has Trail keeps the init and the Home they had.
  const had = hadTrail(env, home);
  const plugin = addPlugin({ env });
  for (const l of plugin.lines) say(l);
  if (!plugin.lines.length) for (const l of plugin.on ? ["✓ Trail is in Claude Code already"] : whyNoPlugin(env)) say(l);
  // Init never stops for what it can't find.
  try {
    const from = had ? null : packagedPlugin();
    if (from) {
      const trailHome = trailPath(env);
      const { noteSetup, openSessions } = (await import(pathToFileURL(join(from.dir, "rooms", "server", "src", "open-sessions.mjs")).href)) as Sessions;
      // Once: a question that is gone by a second init is one they were done with.
      if (noteSetup(trailHome)) await keepClosedSessions({ home, trailHome });
      // Notes which are open, so that what they ask is kept if they close before the pane is first opened.
      openSessions({ claudeDir: env.CLAUDE_CONFIG_DIR || join(home, ".claude"), trailHome });
    }
  } catch {
    /* Home starts with what sessions say from here on */
  }
  if (!plugin.on) return false;
  const looking = await beginFirstTodos({ asked: opts.person, person: opts.person, plain: opts.plain === true, cliPath: opts.cliPath, env });
  if (looking) say(looking.line);
  return true;
}
