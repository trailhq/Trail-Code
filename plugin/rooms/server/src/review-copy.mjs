// The reviewer's copy of a pull request: the commit under review, checked out
// in a git worktree of its own under Coffeehouse's folder, so the review never
// touches the checkout the person is working in. Everything Coffeehouse
// writes is under its own folder: the copy, and a clone of the pull request's
// repository kept for reviews (clones/<host>/<path>). The person's own clones
// are only ever read: a commit or a branch tip is copied out of one, and a new
// clone borrows its objects while it is made (git clone --reference, then
// --dissociate, so nothing depends on them after). Nothing is fetched into
// them, and no worktree is added to them.
//
// The link, commit and branch names come from a teammate's message. They are
// checked in review.mjs before they get here (a full commit id, a branch name
// git can't read as an option), git is run without a shell, and no git hook
// runs: a post-checkout hook would otherwise run for the new copy (with
// core.hooksPath=.husky, a script from the working tree), and a review does
// nothing on this machine but check the commit out and read it.

import { execFile, execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { insideDir, reviewDir, reviewsRoot } from "./review.mjs";

const MAX_DIFF_CHARS = 60_000;
const MAX_FILE_BYTES = 400_000;
const MAX_LINES = 800;
// A copy nobody has used for this long is removed at the next checkout.
const STALE_COPY_MS = 14 * 24 * 60 * 60 * 1000;
// And a clone kept for reviews, once no copy uses it.
const STALE_CLONE_MS = 30 * 24 * 60 * 60 * 1000;
// All of one checkout: fetching a commit, or cloning a big repository and
// reading its files on demand, can take a while, but not forever.
const CHECKOUT_DEADLINE_MS = 10 * 60 * 1000;

// Git never stops to ask for anything: in a review turn nobody may be there
// to answer a password prompt, a credential manager's window or an ssh
// passphrase, so each of those fails at once instead.
const GIT_FLAGS = ["-c", "core.hooksPath=/dev/null", "-c", "credential.interactive=false"];
function quietEnv() {
  return {
    ...process.env,
    GIT_TERMINAL_PROMPT: "0",
    GCM_INTERACTIVE: "never",
    GIT_ASKPASS: "",
    SSH_ASKPASS: "",
    GIT_SSH_COMMAND: `${process.env.GIT_SSH_COMMAND || "ssh"} -o BatchMode=yes`,
  };
}

function git(cwd, args, { timeout = 120_000 } = {}) {
  return execFileSync("git", ["-C", cwd, ...GIT_FLAGS, ...args], {
    encoding: "utf8",
    timeout,
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
    env: quietEnv(),
  }).trim();
}

const tryGit = (cwd, args, opts) => {
  try {
    return git(cwd, args, opts);
  } catch {
    return null;
  }
};

// The same without blocking the server, for what talks to another machine or
// may take long: the session's other tools keep answering meanwhile. Each call
// gets what is left of the checkout's deadline.
function gitAsync(cwd, args, deadline) {
  const timeout = deadline - Date.now();
  if (timeout <= 0) return Promise.reject(new Error("the checkout ran out of time"));
  return new Promise((resolve, reject) => {
    execFile("git", ["-C", cwd, ...GIT_FLAGS, ...args], { encoding: "utf8", timeout, maxBuffer: 64 * 1024 * 1024, env: quietEnv() }, (err, stdout, stderr) => {
      if (!err) return resolve(stdout.trim());
      err.stderr = err.killed ? `git ${args[0]} stopped: the checkout ran out of time` : stderr;
      reject(err);
    });
  });
}
const tryGitAsync = (cwd, args, deadline) => gitAsync(cwd, args, deadline).catch(() => null);
const lastLine = (err) => String(err.stderr || err.message).trim().split("\n").at(-1);

const has = (repo, commit) => tryGit(repo, ["cat-file", "-e", `${commit}^{commit}`]) !== null;
const metaFile = (store, commit) => `${reviewDir(store, commit)}.json`;

// The repository a pull request's link names: its host and path, as a key to
// compare remotes by ("github.com/acme/app"), the https address to clone it
// from, and the pull request's number with the ref its host keeps it under,
// when the link's shape says. GitHub's /owner/repo/pull/N, GitLab's
// /group/repo/-/merge_requests/N and Bitbucket's /owner/repo/pull-requests/N.
export function prRepo(pr) {
  let url;
  try {
    url = new URL(pr);
  } catch {
    return null;
  }
  const parts = url.pathname.split("/").filter(Boolean);
  const at = parts.findIndex((p, i) => i >= 2 && ["pull", "pulls", "merge_requests", "pull-requests"].includes(p));
  if (at < 0) return null;
  const repoParts = parts.slice(0, at).filter((p, i, all) => !(p === "-" && i === all.length - 1));
  if (repoParts.length < 2) return null;
  const repoPath = repoParts.join("/").replace(/\.git$/i, "");
  const number = /^\d+$/.test(parts[at + 1] ?? "") ? parts[at + 1] : null;
  const ref = number && (parts[at] === "pull" || parts[at] === "pulls") ? `refs/pull/${number}/head` : number && parts[at] === "merge_requests" ? `refs/merge-requests/${number}/head` : null;
  return { host: url.hostname.toLowerCase(), key: `${url.hostname}/${repoPath}`.toLowerCase(), url: `https://${url.host}/${repoPath}.git`, ref };
}

// A remote's address as the same kind of key: https://host/a/b.git,
// ssh://git@host:22/a/b and git@host:a/b all give "host/a/b". Null for a
// local path, which names no host.
export function remoteKey(address) {
  const s = String(address ?? "").trim();
  let host;
  let p;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      host = u.hostname;
      p = u.pathname;
    } catch {
      return null;
    }
  } else {
    const scp = s.match(/^(?:[^@/\s]+@)?([^:/\s]+):(?!\/)(.+)$/);
    if (!scp) return null;
    [, host, p] = scp;
  }
  if (!host || host === "file") return null;
  const repoPath = p.replace(/^\/+|\/+$/g, "").replace(/\.git$/i, "");
  return repoPath ? `${host}/${repoPath}`.toLowerCase() : null;
}

// The remotes of the git checkout at `dir` (a clone, a worktree or a bare
// repository), read from its config without running git, so that looking
// through a folder of many clones stays quick. Null when `dir` is no checkout.
function remotesOf(dir) {
  let gitDir = null;
  try {
    const dotGit = path.join(dir, ".git");
    const stat = fs.statSync(dotGit, { throwIfNoEntry: false });
    if (stat?.isDirectory()) gitDir = dotGit;
    else if (stat?.isFile()) {
      const linked = fs.readFileSync(dotGit, "utf8").match(/^gitdir:\s*(.+)$/m)?.[1]?.trim();
      if (linked) {
        gitDir = path.resolve(dir, linked);
        const common = fs.readFileSync(path.join(gitDir, "commondir"), { encoding: "utf8", flag: "r" }).trim();
        gitDir = path.resolve(gitDir, common);
      }
    } else if (fs.existsSync(path.join(dir, "HEAD")) && fs.existsSync(path.join(dir, "objects"))) gitDir = dir;
  } catch {
    // A worktree without commondir is its own: its config is in gitDir.
  }
  if (!gitDir) return null;
  let config;
  try {
    config = fs.readFileSync(path.join(gitDir, "config"), "utf8");
  } catch {
    return null;
  }
  const remotes = [];
  let current = null;
  for (const line of config.split("\n")) {
    const section = line.match(/^\s*\[\s*remote\s+"([^"]+)"\s*\]/);
    if (section) current = section[1];
    else if (/^\s*\[/.test(line)) current = null;
    else if (current) {
      const url = line.match(/^\s*url\s*=\s*(.+?)\s*$/)?.[1];
      if (url) remotes.push({ name: current, url });
    }
  }
  return remotes;
}

// Where to look for a clone of the pull request's repository: the folders the
// person named in their settings ("reviewRepos": a clone, or a folder of
// clones) and the usual places people keep code in their home folder. The
// clones found there are only read.
export function reviewSearchRoots({ settings = {}, userHome = os.homedir() } = {}) {
  const named = Array.isArray(settings?.reviewRepos) ? settings.reviewRepos.filter((d) => typeof d === "string" && d.trim()).map((d) => path.resolve(userHome, d.replace(/^~(?=$|\/)/, userHome))) : [];
  const usual = ["work", "code", "src", "projects", "dev", "repos", "git", "github", "Developer", "Documents/GitHub"].map((d) => path.join(userHome, d));
  return [...new Set([...named, ...usual])].filter((d) => d !== userHome && !userHome.startsWith(d + path.sep) && d !== path.parse(d).root);
}

const MAX_DIRS_PER_ROOT = 400;

// Clones of the repository `key` names in the roots, and the remote of each
// that points at it; and every host a remote seen on the way uses.
function findClones(roots, key) {
  const found = [];
  const hosts = new Set();
  const seen = new Set();
  const look = (dir) => {
    let real;
    try {
      real = fs.realpathSync(dir);
    } catch {
      return;
    }
    if (seen.has(real)) return;
    seen.add(real);
    const remotes = remotesOf(real);
    if (!remotes) return false;
    for (const r of remotes) {
      const k = remoteKey(r.url);
      if (k) hosts.add(k.split("/")[0]);
      if (k === key && !found.some((f) => f.repo === real)) found.push({ repo: real, remote: r.name });
    }
    return true;
  };
  for (const root of roots) {
    if (look(root)) continue;
    let entries = [];
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries.slice(0, MAX_DIRS_PER_ROOT)) if (e.isDirectory() && !e.name.startsWith(".")) look(path.join(root, e.name));
  }
  return { found, hosts };
}

// Whether the person already works on the pull request's repository: the
// folder of this coffeehouse's session is a checkout of it, or they have a
// clone of it where checkoutReview looks for one (`roots`). Reads only, and
// runs no git: sessions ask it every few seconds while a request waits.
export function worksOn(store, pr, { roots }) {
  const key = prRepo(pr)?.key;
  if (!key) return false;
  if (checkoutOf(store.projectDir, pr)) return true;
  return findClones(roots, key).found.length > 0;
}

// The top folder of the checkout `dir` is in, when it is a checkout of the
// pull request's repository; else null. Reads only, and runs no git.
export function checkoutOf(dir, pr) {
  const key = prRepo(pr)?.key;
  if (!key) return null;
  for (let at = path.resolve(dir); ; at = path.dirname(at)) {
    const remotes = remotesOf(at);
    if (remotes) return remotes.some((r) => remoteKey(r.url) === key) ? at : null;
    if (at === path.dirname(at)) return null;
  }
}

// Where Coffeehouse keeps the clones it makes for reviews: under its own
// folder, one per repository, shared by every project.
export function clonesRoot(store) {
  return path.join(store.home, "clones");
}

const isRepo = (dir) => remotesOf(dir) !== null;

// A clone kept for reviews, made in a folder of its own and then moved into
// place, so two sessions making one at once never remove each other's. From
// `from` (blobless: files are read from the host as the copy needs them),
// borrowing objects from `reference`, a clone of the person's, while it is
// made; or, with no `from`, an empty repository to copy commits into from the
// person's clones.
async function makeClone(dir, { from, reference }, deadline) {
  fs.mkdirSync(path.dirname(dir), { recursive: true, mode: 0o700 });
  const tmp = fs.mkdtempSync(`${dir}.part-`);
  try {
    if (from) await gitAsync(path.dirname(dir), ["clone", "--bare", "--filter=blob:none", "--no-tags", "--quiet", ...(reference ? ["--reference-if-able", reference, "--dissociate"] : []), from, tmp], deadline);
    else await gitAsync(path.dirname(dir), ["init", "--bare", "--quiet", tmp], deadline);
    try {
      fs.renameSync(tmp, dir);
    } catch (err) {
      if (!isRepo(dir)) throw err;
      fs.rmSync(tmp, { recursive: true, force: true }); // Another session made it first.
    }
  } catch (err) {
    fs.rmSync(tmp, { recursive: true, force: true });
    throw err;
  }
  return fs.realpathSync(dir);
}

// When each clone kept for reviews was last used, so old ones can go.
const usedFile = (store) => path.join(clonesRoot(store), "used.json");
function readUsed(store) {
  try {
    return JSON.parse(fs.readFileSync(usedFile(store), "utf8"));
  } catch {
    return {};
  }
}
function markUsed(store, key, now) {
  const used = readUsed(store);
  used[key] = now;
  fs.writeFileSync(usedFile(store), JSON.stringify(used), { mode: 0o600 });
}

// The repository this session's folder is a clone of, for a link that doesn't
// say which repository it is in.
function ownTarget(own) {
  for (const r of own ? (remotesOf(own) ?? []) : []) {
    const key = remoteKey(r.url);
    if (key) return { host: key.split("/")[0], key, url: r.url, ref: null };
  }
  return null;
}

// The address a clone of the person's fetches from, as Coffeehouse's clone
// can use it: a path relative to their clone made whole.
function remoteAddress(m) {
  const url = (remotesOf(m.repo) ?? []).find((r) => r.name === m.remote)?.url;
  if (!url) return null;
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(url) || /^(?:[^@/\s]+@)?[^:/\s]+:(?!\/)/.test(url) || path.isAbsolute(url) ? url : path.resolve(m.repo, url);
}

// Whether the host lists the pull request's branch or its ref: null when the
// host couldn't be asked, or the request names neither.
async function onHost(from, review, ref, deadline) {
  const wants = [review.branch && `refs/heads/${review.branch}`, ref].filter(Boolean);
  if (!wants.length) return null;
  const out = await tryGitAsync(os.tmpdir(), ["ls-remote", from, ...wants], deadline);
  return out === null ? null : out.length > 0;
}

// Checks the commit out, in a clone of the pull request's repository kept
// under Coffeehouse's folder. That clone is made the first time, over https
// from the pull request's host (only a host one of the person's own clones
// already uses), borrowing objects from a clone of the person's; or, when it
// can't be, from a clone of the person's that has the commit. The commit comes
// from a clone of the person's that has it, else from the host. The person's
// clones are this session's folder, when it is one, and those found where
// they keep code (see reviewSearchRoots): all only read. Returns where the
// copy is, the commit the pull request branched from, and the list of files
// it changes.
//
// `roots`: where to look for clones; `cloneUrl`: the address to clone the
// repository from in place of its https one, or null never to contact the
// host (both for tests).
export async function checkoutReview(store, review, { now = Date.now(), roots = reviewSearchRoots(), cloneUrl, deadlineMs = CHECKOUT_DEADLINE_MS } = {}) {
  const deadline = Date.now() + deadlineMs;
  const own = tryGit(store.projectDir, ["rev-parse", "--show-toplevel"]);
  const target = prRepo(review.pr) ?? ownTarget(own);
  const short = review.commit.slice(0, 12);
  if (!target || target.key.split("/").some((p) => p === ".." || p === ".")) {
    throw new Error(`the pull request's link doesn't say which repository it is in, and this session's folder isn't a clone of one. Open this session in a clone of that repository and ask again`);
  }
  // The person's clones of the repository, this session's first. This
  // session's folder counts when it is one, or has the commit anyway.
  const { found, hosts } = findClones(roots, target.key);
  const ownRemotes = own ? (remotesOf(own) ?? []) : [];
  for (const r of ownRemotes) if (remoteKey(r.url)) hosts.add(remoteKey(r.url).split("/")[0]);
  const ownRemote = ownRemotes.find((r) => remoteKey(r.url) === target.key)?.name;
  const mine = [];
  if (own && (ownRemote || has(own, review.commit))) mine.push({ repo: fs.realpathSync(own), remote: ownRemote ?? (ownRemotes.some((r) => r.name === "origin") ? "origin" : ownRemotes[0]?.name) });
  for (const f of found) if (!mine.some((m) => m.repo === f.repo)) mine.push(f);
  // Every clone of the person's to read from: those, and this session's own
  // even when its remote's address doesn't match the link (an ssh host alias,
  // a mirror), as it may be how they reach the repository.
  const readable = [...mine];
  if (own && ownRemotes.length && !readable.some((m) => m.repo === fs.realpathSync(own))) readable.push({ repo: fs.realpathSync(own), remote: ownRemotes.some((r) => r.name === "origin") ? "origin" : ownRemotes[0].name });
  const holder = mine.find((m) => has(m.repo, review.commit));
  const searched = roots.filter((d) => fs.existsSync(d));
  const from = cloneUrl === undefined ? target.url : cloneUrl;
  const mayAsk = Boolean(from && hosts.has(target.host));
  const settingsFile = path.join(store.home, "settings.json");
  const notPushed = (why) =>
    new Error(
      `commit ${short} may not be pushed yet: it isn't in your clone${mine.length > 1 ? "s" : ""} of ${target.key} (${mine.map((m) => m.repo).join(", ")})${why ? `, ${why}` : ""}. ` + `Ask the author to push it, or fetch it into one of those clones yourself, then ask for the checkout again`,
    );
  const notFound = (why) => {
    const where = own ? `this session's repository (${own})` : `this session's folder (${store.projectDir}), which isn't a git repository,`;
    return new Error(
      `commit ${short} isn't in ${where} and no clone of ${target.key} was found in ${searched.length ? searched.join(", ") : "the folders searched"}${why ? `; ${why}` : ""}. ` +
        `Clone ${target.url} into one of those folders, or add the folder of a clone you have to "reviewRepos" in ${settingsFile} (a list of folders), then ask for the checkout again`,
    );
  };

  const cached = path.join(clonesRoot(store), target.key);
  let repo = isRepo(cached) ? fs.realpathSync(cached) : null;
  if (!repo) {
    // Clones here that lack the commit, and a host that doesn't list the
    // branch: it isn't pushed, and a clone wouldn't have it either.
    if (!holder && mine.length && (!mayAsk || (await onHost(from, review, target.ref, deadline)) === false)) throw notPushed(mayAsk ? `and ${target.host} doesn't list its branch` : "");
    let failed = null;
    if (mayAsk) {
      try {
        repo = await makeClone(cached, { from, reference: (holder ?? mine[0])?.repo }, deadline);
      } catch (err) {
        failed = `cloning ${from} failed: ${lastLine(err)}`;
      }
    } else if (from && !mine.length) failed = `none of your clones uses ${target.host}, so Coffeehouse didn't clone from it`;
    if (!repo && readable.length) repo = await makeClone(cached, { from: null }, deadline);
    if (!repo) throw mine.length ? notPushed(failed) : notFound(failed);
  }
  markUsed(store, target.key, now);
  const hostRemote = cloneUrl !== null && (remotesOf(repo) ?? []).some((r) => r.name === "origin");
  // The commit: copied from a clone of the person's that has it, else fetched
  // from the host, as the commit, the pull request's branch, or the ref its
  // host keeps the pull request under (a pull request from a fork has no
  // branch in the repository): through Coffeehouse's clone's own remote, else
  // the address the person's clones fetch from, run in Coffeehouse's clone.
  if (!has(repo, review.commit) && holder) await tryGitAsync(repo, ["fetch", "--no-tags", "--quiet", holder.repo, review.commit], deadline);
  const sources = [...(hostRemote ? [{ from: "origin", ref: target.ref }] : []), ...readable.map((m) => ({ from: remoteAddress(m), ref: remoteKey(remoteAddress(m)) === target.key ? target.ref : null }))];
  for (const src of sources) {
    for (const want of [review.commit, review.branch && `refs/heads/${review.branch}`, src.ref]) {
      if (has(repo, review.commit)) break;
      if (want && src.from) await tryGitAsync(repo, ["fetch", "--no-tags", "--quiet", src.from, want], deadline);
    }
  }
  if (!has(repo, review.commit)) throw mine.length ? notPushed(hostRemote ? `or on ${target.host}` : "") : notFound(`the clone Coffeehouse keeps for reviews doesn't have it`);

  // Where the pull request branched from: the base branch as the host has it
  // now, else as one of the person's clones last saw it, else the commit's
  // own parent.
  let baseTip = null;
  if (review.base) {
    if (hostRemote && (await tryGitAsync(repo, ["fetch", "--no-tags", "--quiet", "origin", `refs/heads/${review.base}`], deadline)) !== null) baseTip = tryGit(repo, ["rev-parse", "FETCH_HEAD"]);
    for (const m of baseTip ? [] : readable) {
      const tip = tryGit(m.repo, ["rev-parse", "--verify", "--quiet", `refs/remotes/${m.remote}/${review.base}^{commit}`]) ?? tryGit(m.repo, ["rev-parse", "--verify", "--quiet", `refs/heads/${review.base}^{commit}`]);
      if (!tip) continue;
      if (!has(repo, tip)) await tryGitAsync(repo, ["fetch", "--no-tags", "--quiet", m.repo, tip], deadline);
      if (has(repo, tip)) {
        baseTip = tip;
        break;
      }
    }
  }
  const base = (baseTip && tryGit(repo, ["merge-base", review.commit, baseTip])) || tryGit(repo, ["rev-parse", "--verify", "--quiet", `${review.commit}^`]);
  if (!base) throw new Error(`couldn't tell what commit ${short} changes: it has no parent and no base branch was named`);

  pruneCopies(store, now);
  const dir = reviewDir(store, review.commit);
  if (tryGit(dir, ["rev-parse", "HEAD"]) !== review.commit) {
    fs.mkdirSync(reviewsRoot(store), { recursive: true, mode: 0o700 });
    fs.rmSync(dir, { recursive: true, force: true });
    tryGit(repo, ["worktree", "prune"]);
    // In a blobless clone this reads every file from the host: it gets what
    // is left of the deadline, like a fetch.
    await gitAsync(repo, ["worktree", "add", "--detach", "--quiet", dir, review.commit], deadline);
  }
  fs.writeFileSync(metaFile(store, review.commit), JSON.stringify({ pr: review.pr, commit: review.commit, from: base, repo, at: now }), { mode: 0o600 });
  const files = git(repo, ["diff", "--no-ext-diff", "--no-textconv", "--stat=120", base, review.commit]);
  return { dir: fs.realpathSync(dir), from: base, files };
}

// The copy checked out for a commit, or an error saying to check it out.
function copyOf(store, commit) {
  let meta;
  try {
    meta = JSON.parse(fs.readFileSync(metaFile(store, commit), "utf8"));
  } catch {
    throw new Error("this commit isn't checked out for review yet: call the review tool with action checkout first");
  }
  const dir = reviewDir(store, commit);
  if (meta.commit !== commit || tryGit(dir, ["rev-parse", "HEAD"]) !== commit) throw new Error("the review copy is missing or at another commit: call the review tool with action checkout again");
  return { ...meta, dir: fs.realpathSync(dir) };
}

// What the pull request changes, as a diff from where it branched; one file's
// when `file` is given, and what changed since an earlier commit when `since`
// is (the commit a previous round reviewed).
export function reviewDiff(store, commit, { file = null, since = null } = {}) {
  const copy = copyOf(store, commit);
  // A file the pull request deletes isn't in the copy, so the path is checked
  // by its shape: inside the repository, and never an option to git.
  if (file !== null && (typeof file !== "string" || path.isAbsolute(file) || file.startsWith("-") || file.split("/").includes(".."))) throw new Error("file is a path inside the repository");
  const from = since && has(copy.repo, since) ? since : copy.from;
  const out = git(copy.repo, ["diff", "--no-ext-diff", "--no-textconv", from, commit, ...(file ? ["--", file] : [])]);
  if (!out) return file ? `No changes to ${file} between ${from.slice(0, 12)} and ${commit.slice(0, 12)}.` : "No changes.";
  return out.length > MAX_DIFF_CHARS ? `${out.slice(0, MAX_DIFF_CHARS)}\n… (the diff is longer: ask for one file at a time with file)` : out;
}

// Part of one file in the copy, with line numbers. Never a file outside it,
// whatever links the pull request carries.
export function reviewFile(store, commit, file, { from = 1, lines = MAX_LINES } = {}) {
  const copy = copyOf(store, commit);
  if (typeof file !== "string" || !file || !insideDir(copy.dir, file)) throw new Error("file is a path inside the review copy; this one isn't there, or leads out of it");
  const real = fs.realpathSync(path.resolve(copy.dir, file));
  const stat = fs.statSync(real);
  if (stat.isDirectory()) return fs.readdirSync(real, { withFileTypes: true }).map((e) => (e.isDirectory() ? `${e.name}/` : e.name)).join("\n");
  if (stat.size > MAX_FILE_BYTES) throw new Error(`that file is ${stat.size} bytes, too large to read whole: read its diff instead (action diff, with file)`);
  const all = fs.readFileSync(real, "utf8").split("\n");
  const start = Math.max(1, from);
  const shown = all.slice(start - 1, start - 1 + Math.min(lines, MAX_LINES));
  const more = start - 1 + shown.length < all.length ? `\n… (${all.length} lines in all: read on with from: ${start + shown.length})` : "";
  return shown.map((l, i) => `${start + i}\t${l}`).join("\n") + more;
}

// Removes the copy for a commit (the review is over), and git's record of it.
export function removeCopy(store, commit) {
  const dir = reviewDir(store, commit);
  let repo = null;
  try {
    repo = JSON.parse(fs.readFileSync(metaFile(store, commit), "utf8")).repo;
  } catch {
    // No record: remove what is there.
  }
  if (repo) tryGit(repo, ["worktree", "remove", "--force", dir]);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(metaFile(store, commit), { force: true });
  if (repo) tryGit(repo, ["worktree", "prune"]);
}

// Removes copies nobody has used for a while, then clones kept for reviews
// that no copy uses and that haven't been used for a while either.
function pruneCopies(store, now) {
  let names = [];
  try {
    names = fs.readdirSync(reviewsRoot(store)).filter((n) => n.endsWith(".json"));
  } catch {
    names = [];
  }
  for (const name of names) {
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(reviewsRoot(store), name), "utf8"));
      if (now - meta.at > STALE_COPY_MS) removeCopy(store, meta.commit);
    } catch {
      // A record that can't be read is left for the person to look at.
    }
  }
  pruneClones(store, now);
}

function pruneClones(store, now) {
  const used = readUsed(store);
  const root = safeReal(clonesRoot(store));
  if (!root) return;
  let changed = false;
  for (const [key, at] of Object.entries(used)) {
    const dir = path.join(root, key);
    if (now - at <= STALE_CLONE_MS || !dir.startsWith(root + path.sep)) continue;
    tryGit(dir, ["worktree", "prune"]);
    // A copy still checked out from it keeps it (the first entry is the
    // clone itself).
    const inUse = (tryGit(dir, ["worktree", "list", "--porcelain"]) ?? "").split("\n").filter((l) => l.startsWith("worktree ")).length > 1;
    if (inUse) continue;
    fs.rmSync(dir, { recursive: true, force: true });
    delete used[key];
    changed = true;
  }
  if (changed) fs.writeFileSync(usedFile(store), JSON.stringify(used), { mode: 0o600 });
}

const safeReal = (p) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return null;
  }
};

// --- Checks ---
//
// The commands a person lets their agent run in a review copy, by name, from
// their own settings.json:
//
//   "reviewChecks": { "test": "npm ci && npm test", "lint": "npm run lint" }
//
// They are the person's own words, never anything a message or the pull
// request says, so a teammate can choose which commit they run on and nothing
// else. Running one runs the pull request's code on this machine, as this
// person: that is what running its checks means, and why none runs unless the
// person named it.


const CHECK_NAME = /^[A-Za-z0-9_-]{1,32}$/;
const CHECK_OUTPUT_CHARS = 12_000;
const CHECK_TIMEOUT_MS = 15 * 60 * 1000;

export function reviewChecks(settings) {
  const named = settings?.reviewChecks;
  if (!named || typeof named !== "object" || Array.isArray(named)) return {};
  return Object.fromEntries(Object.entries(named).filter(([name, command]) => CHECK_NAME.test(name) && typeof command === "string" && command.trim()));
}

// Runs one named check in the copy and resolves with how it ended and the
// end of what it printed.
export function runCheck(store, commit, command, { timeoutMs = CHECK_TIMEOUT_MS } = {}) {
  const copy = copyOf(store, commit);
  return new Promise((resolve) => {
    const child = spawn(command, { cwd: copy.dir, shell: true, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, CI: "1", GIT_TERMINAL_PROMPT: "0" } });
    let out = "";
    const keep = (d) => {
      out = (out + d).slice(-CHECK_OUTPUT_CHARS);
    };
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({ ok: false, how: `couldn't start: ${err.message}`, output: out });
    });
    child.on("exit", (code, signal) => {
      clearTimeout(timer);
      resolve({ ok: code === 0, how: timedOut ? `stopped after ${Math.round(timeoutMs / 1000)}s` : signal ? `stopped by ${signal}` : `exit ${code}`, output: out.trim() });
    });
  });
}
