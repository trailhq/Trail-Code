// Claude Code's record of the folders a person trusted, read so a review
// copy of a repository they already trust doesn't stop at Claude Code's
// question whether to trust it, with nobody there to answer.
//
// Claude Code keeps it in its config file (`.claude.json` in the folder
// CLAUDE_CONFIG_DIR names, else in the home folder), as
// `projects[<folder>].hasTrustDialogAccepted`. A folder counts as trusted
// when it or a folder above it is, short of the home folder, whose answer
// Claude Code never records; a linked worktree also when its repository's
// main folder is. Checked with Claude Code 2.1.353, where a record for the
// copy's own folder is enough for a worktree of a bare clone.
//
// Only Node built-ins, as the hooks import it.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const claudeConfigFile = (env = process.env, home = os.homedir()) => path.join(env.CLAUDE_CONFIG_DIR || home, ".claude.json");

const isObject = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);

function readConfig(file) {
  try {
    const config = JSON.parse(fs.readFileSync(file, "utf8"));
    return isObject(config) ? config : null;
  } catch {
    return null;
  }
}

const accepted = (projects, dir) => isObject(projects) && projects[dir]?.hasTrustDialogAccepted === true;

// Whether `dir` or a folder above it, short of `home`, is trusted.
function trustedUp(projects, dir, home) {
  for (let at = dir; ; at = path.dirname(at)) {
    if (at === home) return false;
    if (accepted(projects, at)) return true;
    if (path.dirname(at) === at) return false;
  }
}

const git = (dir, args) => {
  const r = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8", timeout: 10_000 });
  return r.status === 0 ? r.stdout.trim() : null;
};

const real = (p) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return null;
  }
};

// Whether the person told Claude Code they trust the git checkout `dir` is
// in: its top folder, or, for a linked worktree, its repository's main one.
export function checkoutTrusted(dir, { file = claudeConfigFile(), home = os.homedir() } = {}) {
  const top = real(git(dir, ["rev-parse", "--show-toplevel"]) ?? "");
  if (!top) return false;
  const projects = readConfig(file)?.projects;
  const homeDir = real(home) ?? home;
  if (trustedUp(projects, top, homeDir)) return true;
  // A linked worktree's common git folder is <main>/.git.
  const common = git(dir, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  const main = common && path.basename(common) === ".git" ? real(path.dirname(common)) : null;
  return Boolean(main && main !== top && trustedUp(projects, main, homeDir));
}

// Records `dir` as trusted in Claude Code's config file, keeping everything
// else in it. Written whole to a file beside it and moved over it, and only
// if the file didn't change while this read it (Claude Code writes it often):
// tried a few times, then given up. True once the record is there; false
// when the file is missing or unreadable, or kept changing.
export function recordTrust(dir, { file = claudeConfigFile() } = {}) {
  const target = real(file);
  if (!target) return false;
  for (let i = 0; i < 3; i++) {
    let before;
    let config;
    try {
      before = fs.statSync(target);
      config = JSON.parse(fs.readFileSync(target, "utf8"));
    } catch {
      return false;
    }
    if (!isObject(config)) return false;
    const projects = isObject(config.projects) ? config.projects : {};
    if (accepted(projects, dir)) return true;
    const next = { ...config, projects: { ...projects, [dir]: { ...(isObject(projects[dir]) ? projects[dir] : {}), hasTrustDialogAccepted: true } } };
    const tmp = `${target}.coffeehouse-${process.pid}-${i}`;
    try {
      fs.writeFileSync(tmp, JSON.stringify(next, null, 2), { mode: before.mode & 0o777, flag: "wx" });
      const now = fs.statSync(target);
      if (now.mtimeMs !== before.mtimeMs || now.size !== before.size) {
        fs.rmSync(tmp, { force: true });
        continue;
      }
      fs.renameSync(tmp, target);
    } catch {
      fs.rmSync(tmp, { force: true });
      return false;
    }
    if (accepted(readConfig(target)?.projects, dir)) return true;
  }
  return false;
}
