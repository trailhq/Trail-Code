/**
 * The end of a new person's init: enter takes them to a new Claude Code
 * session in the Claude app, or starts Claude Code in this terminal without it.
 * They type /inbox themselves: the app warns about words that come in a link.
 *
 * It opens only on that key. An agent, a script and CI get the line alone.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { commandOnPath } from "../brand.js";
import { callingAgent } from "../hosts/auto.js";

type Env = NodeJS.ProcessEnv;

/** The app's own link for a new session. */
export const NEW_SESSION = "claude://code/new";
const LATER = "  Open a new Claude Code session and type /inbox\n";

interface On {
  app(): boolean;
  command(): boolean;
  /** Whether the system took the link. */
  open(url: string): boolean;
  start(): void;
}

const ran = (command: string, args: string[]) => {
  const r = spawnSync(command, args, { encoding: "utf8", timeout: 10_000, windowsHide: true });
  return { ok: !r.error && r.status === 0, said: r.stdout ?? "" };
};

const here = (env: Env): On => ({
  app() {
    if (process.platform === "darwin") return ["/Applications", join(env.HOME || homedir(), "Applications")].some((d) => existsSync(join(d, "Claude.app")));
    if (process.platform === "win32") return ran("reg", ["query", "HKCR\\claude", "/ve"]).ok;
    return ran("xdg-mime", ["query", "default", "x-scheme-handler/claude"]).said.trim() !== "";
  },
  command: () => Boolean(commandOnPath("claude", env)),
  open(url) {
    if (process.platform === "darwin") return ran("open", [url]).ok;
    if (process.platform === "win32") return ran("rundll32", ["url.dll,FileProtocolHandler", url]).ok;
    return ran("xdg-open", [url]).ok;
  },
  start: () => void spawnSync("claude", [], { stdio: "inherit", env, shell: process.platform === "win32" }),
});

/** Whether the person pressed enter; false where they left it, with ctrl+c or an input that ended. */
async function entered(line: string, io: { input: NodeJS.ReadableStream; output: NodeJS.WritableStream }): Promise<boolean> {
  const rl = createInterface(io);
  const left = new Promise<false>((ok) => rl.once("close", () => ok(false)));
  try {
    return await Promise.race([rl.question(line).then(() => true), left]);
  } catch {
    return false;
  } finally {
    rl.close();
  }
}

export async function endWithClaude(
  { person, env = process.env, io = { input: process.stdin, output: process.stderr }, on = here(env) }: { person: boolean; env?: Env; io?: { input: NodeJS.ReadableStream; output: NodeJS.WritableStream }; on?: On },
): Promise<void> {
  const quiet = !person || callingAgent(env) !== null || Boolean(env.CI && env.CI !== "false" && env.CI !== "0") || Boolean(env.GRAFT_NO_BROWSER);
  const app = !quiet && on.app();
  if (quiet || (!app && !on.command())) return void io.output.write(LATER);
  if (!(await entered(app ? "\n  Press enter to open Claude, then type /inbox " : "\n  Press enter to start Claude Code here, then type /inbox ", io))) return void io.output.write(`\n${LATER}`);
  if (!app) return on.start();
  if (!on.open(NEW_SESSION)) io.output.write(LATER);
}
