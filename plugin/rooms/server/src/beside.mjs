// Whether Coffeehouse's own plugin is on in this session too. Both would be in
// the same rooms: two panes, each message said twice, each question answered
// twice. The one the person already has goes on, and this one's rooms stay
// off: its hooks say nothing, its server has no tools, its pane doesn't open.
//
// The hooks and the server are told nothing about other plugins, so it is
// looked for where each way of having it leaves a trace:
// - installed by the person: Claude Code's settings, those given to this one
//   run with --settings among them;
// - given by their Claude organization, in a terminal: Claude Code's folder of
//   those (its id is coffeehouse@synced);
// - given to this one run with --plugin-dir: Claude Code's command line. The
//   desktop app gives its organization's plugins that way, but hides the
//   command line, so there it is the app's own list (coffeehouse@inline).
// The last two are in no settings, unless the person turned them off.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkoutRoot, repoOf } from "./just-me.mjs";

const NAME = /^coffeehouse@/;
const SYNCED = "coffeehouse@synced";
const INLINE = "coffeehouse@inline";
const LIBRARY = /@claudeai-organization-library$/;
const MANAGED = { darwin: "/Library/Application Support/ClaudeCode", win32: "C:\\Program Files\\ClaudeCode" };

export const BESIDE_TEXT = "Coffeehouse's own plugin is on in this session, so its rooms and tools are used, and Trail's are off here.";

const isCoffeehouse = (p) => p?.name === "coffeehouse";

const json = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};

function givenByOrganization(configDir) {
  const root = path.join(configDir, "plugins", "synced");
  let dirs;
  try {
    dirs = fs.readdirSync(root);
  } catch {
    return false;
  }
  // A folder for each account signed in to here; the one in use is the last updated.
  const latest = dirs.map((d) => json(path.join(root, d, "manifest.json"))).filter(Boolean).sort((a, b) => (b.lastUpdated ?? 0) - (a.lastUpdated ?? 0))[0];
  return Array.isArray(latest?.plugins) && latest.plugins.some(isCoffeehouse);
}

// Claude Code's command line, or null where ps can't say (Windows). The hooks
// get its process id; the server's supervisor passes it on (supervisor.mjs).
function claudeArgs(env) {
  if (process.platform === "win32") return null;
  const pid = [env.CLAUDE_PID, env.COFFEEHOUSE_HOST_PID].find((p) => /^\d+$/.test(p ?? "")) ?? String(process.ppid);
  try {
    return execFileSync("ps", ["-ww", "-o", "args=", "-p", pid], { encoding: "utf8", timeout: 2000, stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

// A folder's name may hold spaces, and ps joins the arguments with them: the
// folder is the longest run of words that is a plugin's.
function givenFolders(args) {
  return args.split(/\s--plugin-dir[\s=]/).slice(1).map((rest) => {
    const words = rest.split(/\s--/)[0].split(" ");
    for (let n = words.length; n > 0; n--) {
      const plugin = json(path.join(words.slice(0, n).join(" "), ".claude-plugin", "plugin.json"));
      if (plugin) return plugin;
    }
    return null;
  });
}

// What this run was given with --settings: the JSON itself, or a file of it.
// Like a folder's name, it may hold spaces: it is the longest run of words
// that reads as one.
function givenSettings(args, projectDir) {
  const words = args.split(/\s--settings[\s=]/).at(1)?.split(" ") ?? [];
  for (let n = words.length; n > 0; n--) {
    const given = words.slice(0, n).join(" ");
    if (!given.startsWith("{")) {
      const file = json(path.resolve(projectDir, given));
      if (file) return file;
      continue;
    }
    try {
      return JSON.parse(given);
    } catch {
      // Words after it are other arguments: try with one fewer.
    }
  }
  return null;
}

function appDir(env) {
  if (process.platform === "darwin") return path.join(os.homedir(), "Library", "Application Support", "Claude");
  if (process.platform === "win32") return path.join(env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "Claude");
  return path.join(env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "Claude");
}

function givenToThisRun(env, args, app) {
  if (args !== null && givenFolders(args).some(isCoffeehouse)) return true;
  const { CLAUDE_CODE_ENTRYPOINT: entry, CLAUDE_CODE_ACCOUNT_UUID: account, CLAUDE_CODE_ORGANIZATION_UUID: org } = env;
  if (entry !== "claude-desktop" || !account || !org || (args !== null && !/\s--args-from-env\b/.test(args))) return false;
  const list = json(path.join(app, "local-agent-mode-sessions", account, org, "rpm", "manifest.json"))?.plugins;
  return Array.isArray(list) && list.some(isCoffeehouse);
}

// The git repo a folder is in, by its git dir, and its main checkout, where it
// has one. Read from git's files, as every hook asks.
function checkoutOf(dir) {
  try {
    const { common, main, bare } = repoOf(checkoutRoot(dir));
    return { repo: fs.realpathSync(common), main: bare ? null : main };
  } catch {
    // In no repo.
    return { repo: null, main: null };
  }
}

const sameFolder = (a, b) => {
  try {
    return fs.realpathSync(a) === fs.realpathSync(b);
  } catch {
    return path.resolve(a) === path.resolve(b);
  }
};

export function besideCoffeehouse({ env = process.env, projectDir = env.CLAUDE_PROJECT_DIR || process.cwd(), configDir = env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), managedDir = MANAGED[process.platform] ?? "/etc/claude-code", args, app = appDir(env) } = {}) {
  const on = {};
  // Those the person turned on, not only the repo they are in.
  const theirs = new Set();
  const here = checkoutOf(projectDir);
  const line = args === undefined ? claudeArgs(env) : args;
  // The later ones win, as in Claude Code. The main checkout's local settings
  // are above the folder's own: git never sees that file, so a linked worktree
  // of a repo has none of what the person set there.
  const shared = json(path.join(projectDir, ".claude", "settings.json"));
  const local = [projectDir, here.main].filter(Boolean).map((dir) => json(path.join(dir, ".claude", "settings.local.json")));
  for (const given of [json(path.join(configDir, "settings.json")), shared, ...local, line && givenSettings(line, projectDir), json(path.join(managedDir, "managed-settings.json"))]) {
    for (const [key, value] of Object.entries(given?.enabledPlugins ?? {})) {
      if (!NAME.test(key)) continue;
      on[key] = value !== false;
      if (on[key] && given !== shared) theirs.add(key);
    }
  }
  if (on[SYNCED] !== false && givenByOrganization(configDir)) return true;
  if (on[INLINE] !== false && givenToThisRun(env, line, app)) return true;
  const wanted = Object.keys(on).filter((k) => on[k] && k !== SYNCED && k !== INLINE);
  if (!wanted.length) return false;
  // Named in a repo's settings by someone who has it, and not installed here:
  // one installed for another repo isn't on in this one, unless the person
  // turned it on themselves.
  const installed = json(path.join(configDir, "plugins", "installed_plugins.json"))?.plugins;
  const forHere = ({ projectPath }) => !projectPath || sameFolder(projectPath, projectDir) || (here.repo !== null && checkoutOf(projectPath).repo === here.repo);
  return !installed || wanted.some((k) => LIBRARY.test(k) || [installed[k] ?? []].flat().some((i) => theirs.has(k) || forHere(i)));
}
