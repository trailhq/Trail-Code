// Whether Trail is on in a folder's repo just for this person (`trail init
// --just-me`): nothing there asks them to share, so no room is offered,
// joined by itself or listed for the repo. The mark is in the repo's folder
// in ~/.trail, found as src/notes/home.ts finds it, which the plugin's copy
// can't import; test/rooms-hooks.test.ts holds the two equal.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const MARK = "just-me";
const read = (file) => fs.readFileSync(file, "utf8");

export function checkoutRoot(start) {
  for (let dir = path.resolve(start); ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, ".git"))) return dir;
    if (dir === path.dirname(dir)) return null;
  }
}

// The git dir with the repo's config, and the main checkout's folder: `top`
// itself for a submodule, and for a worktree of a bare repo, which has none
// (`bare`).
export function repoOf(top) {
  const dot = path.join(top, ".git");
  if (fs.statSync(dot).isDirectory()) return { common: dot, main: top };
  const target = read(dot).split("\n").find((l) => l.startsWith("gitdir:"))?.slice("gitdir:".length).trim();
  if (!target) return { common: dot, main: top };
  const own = path.resolve(top, target);
  let common = own;
  try {
    common = path.resolve(own, read(path.join(own, "commondir")).trim());
  } catch {
    // A submodule, with a git dir of its own.
  }
  const worktree = common !== own && path.basename(path.dirname(own)) === "worktrees" && path.basename(common) === ".git";
  return { common, main: worktree ? path.dirname(common) : top, bare: common !== own && !worktree };
}

// origin's address, else the first remote's.
function remoteUrl(config) {
  let section = "";
  let first = null;
  for (const line of config.split("\n").map((l) => l.trim())) {
    if (line.startsWith("[")) section = line;
    const [name, ...rest] = line.split("=");
    const url = rest.join("=").trim();
    if (!section.startsWith('[remote "') || name.trim().toLowerCase() !== "url" || !url) continue;
    if (section === '[remote "origin"]') return url;
    first ??= url;
  }
  return first;
}

function segment(s) {
  let out = s.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+/, "");
  while (out.endsWith("-")) out = out.slice(0, -1);
  return /^\.+$/.test(out) ? "" : out;
}

function keyFromRemote(url) {
  const s = url.trim();
  const scheme = s.indexOf("://");
  const rest = scheme === -1 ? s : s.slice(scheme + 3);
  const cut = rest.indexOf(scheme === -1 ? ":" : "/");
  if (cut === -1 || s.slice(0, Math.max(scheme, 0)).toLowerCase() === "file") return null;
  // Without a scheme, a Windows drive or a path is a folder on this computer.
  if (scheme === -1 && (cut <= 1 || rest.slice(0, cut).includes("/"))) return null;
  const host = segment(rest.slice(0, cut).split("@").pop().replace(/:\d*$/, ""));
  const parts = rest.slice(cut + 1).replace(/\.git\/?$/i, "").split("/").map(segment).filter(Boolean);
  return host && parts.length ? [host, ...parts].join("/") : null;
}

export function isJustMe(dir, env = process.env, userHome = os.homedir()) {
  try {
    const top = checkoutRoot(dir);
    if (!top) return false;
    const repos = path.join(env.TRAIL_HOME ? path.resolve(env.TRAIL_HOME) : path.join(userHome, ".trail"), "repos");
    const { common, main } = repoOf(top);
    let url = null;
    try {
      url = remoteUrl(read(path.join(common, "config")));
    } catch {
      // No config: named by its folder.
    }
    const key = (url && keyFromRemote(url)) || `local/${segment(main) || "root"}`;
    const at = (k) => path.join(repos, ...k.split("/"));
    if (fs.existsSync(at(key))) return fs.existsSync(path.join(at(key), MARK));
    // A repo whose remote changed keeps the folder it had.
    const moved = JSON.parse(read(path.join(repos, "index.json"))).aliases?.[key];
    return typeof moved === "string" && fs.existsSync(path.join(at(moved), MARK));
  } catch {
    return false;
  }
}
