/**
 * What a plain `trail init` sets up at a terminal where Claude Code is found:
 * Claude Code, with nothing to pick. The other agents on this computer are
 * named in one line, with the command that adds them.
 *
 * Nobody was asked, so nobody said no to anything either: an agent an earlier
 * init set up here is kept and brought up to date, and init removes nothing.
 */
import { statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { cmd, commandOnPath } from "../brand.js";
import { AGENT_NAMES, callingAgent, hostFor, installedAgents, type AgentId } from "../hosts/auto.js";
import { hostIds } from "../hosts/registry.js";
import { readStamp, wiredHostIds } from "../upkeep.js";

const isDir = (p: string): boolean => {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
};

/** Claude Code is on this computer: its folder, its command, or it is what runs init. */
export function claudeFound(home = homedir(), env: NodeJS.ProcessEnv = process.env): boolean {
  return isDir(join(home, ".claude")) || commandOnPath("claude", env) || callingAgent(env) === "claude";
}

/**
 * Claude Code, then what an earlier init set up in this repo. `laptop` is the
 * agents that may be set up outside the repo, where that init kept to some.
 */
export function withoutAsking(repo: string): { ids: string[]; laptop?: string[] } {
  const was = readStamp(repo);
  const known = new Set(hostIds());
  const ids = ["claude", ...(was?.hosts ?? []).filter((id) => known.has(id))];
  const only = was?.opts?.laptop;
  return { ids, ...(only ? { laptop: [...new Set(["claude", ...only])] } : {}) };
}

/**
 * The other agents found on this computer and the command that adds them, or
 * null when there are none. `--agents` takes out every agent it isn't given,
 * so the command also names the ones set up already.
 */
export function othersLine(repo: string, ids: string[], home = homedir()): string | null {
  const found: { arg: string; name: string }[] = installedAgents(home, repo)
    .filter((a: AgentId) => a !== "claude" && !ids.includes(hostFor(a)))
    .map((a) => ({ arg: a, name: AGENT_NAMES[a] }));
  if (isDir(join(home, ".pi")) && !ids.includes("pi")) found.push({ arg: "pi", name: "Pi" });
  if (!found.length) return null;
  // AGENTS.md is read by several agents, and its file can't say which was meant.
  const shared = new Set(["agents", "hermes", "pi", "antigravity"]);
  const onDisk = wiredHostIds(repo).filter((id) => !shared.has(id) || (id === "agents" && !ids.some((i) => shared.has(i))));
  const args = [...new Set([...[...ids, ...onDisk].map((id) => (id === "agents" ? "codex" : id)), ...found.map((f) => f.arg)])];
  const names = found.map((f) => f.name);
  const many = names.length > 1;
  const list = many ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]!;
  return `· ${list} ${many ? "are" : "is"} on this computer too. To add ${many ? "them" : "it"}: ${cmd("graft init")} --agents ${args.join(" ")}`;
}
