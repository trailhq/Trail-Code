// Whether Coffeehouse's own plugin is on in this session too. Both would be in
// the same rooms: two panes, each message said twice, each question answered
// twice. The one the person already has goes on, and this one's rooms stay
// off: its hooks say nothing, its server has no tools, its pane doesn't open.
//
// Read from Claude Code's settings, since the hooks and the server are told
// nothing about other plugins. A Coffeehouse given to one run with
// --plugin-dir is in no settings and isn't seen.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const NAME = /^coffeehouse@/;
// The one a Claude organization gives its members: in no settings, unless the
// person turned it off, and listed in the folder Claude Code keeps for it.
const SYNCED = "coffeehouse@synced";
const LIBRARY = /@claudeai-organization-library$/;
const MANAGED = { darwin: "/Library/Application Support/ClaudeCode", win32: "C:\\Program Files\\ClaudeCode" };

export const BESIDE_TEXT = "Coffeehouse's own plugin is on in this session, so its rooms and tools are used, and Trail's are off here.";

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
  return Array.isArray(latest?.plugins) && latest.plugins.some((p) => p?.name === "coffeehouse");
}

export function besideCoffeehouse({ env = process.env, projectDir = env.CLAUDE_PROJECT_DIR || process.cwd(), configDir = env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), managedDir = MANAGED[process.platform] ?? "/etc/claude-code" } = {}) {
  const on = {};
  // The later ones win, as in Claude Code.
  for (const file of [path.join(configDir, "settings.json"), path.join(projectDir, ".claude", "settings.json"), path.join(projectDir, ".claude", "settings.local.json"), path.join(managedDir, "managed-settings.json")]) {
    for (const [key, value] of Object.entries(json(file)?.enabledPlugins ?? {})) if (NAME.test(key)) on[key] = value !== false;
  }
  if (on[SYNCED] !== false && givenByOrganization(configDir)) return true;
  const wanted = Object.keys(on).filter((k) => on[k]);
  if (!wanted.length) return false;
  // Named in a repo's settings by someone who has it, and not installed here.
  const installed = json(path.join(configDir, "plugins", "installed_plugins.json"))?.plugins;
  return !installed || wanted.some((k) => LIBRARY.test(k) || Object.hasOwn(installed, k));
}
