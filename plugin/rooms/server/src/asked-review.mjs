// A review asked for in words (see "A review asked for in words" in
// review.mjs). mightAskReview reads only the message's words, so it costs
// nothing as the message arrives; askedReviewFor decides the rest after it is
// stored, since git and gh can take seconds: which pull request it asks this
// person to look at. Every such ask is a request: each commit is reviewed
// once, so asking again is asking for the new head. The `gh` they are signed
// in to says whose pull request it is: one's own is never reviewed this way.
// A gh that fails is asked again next time; the head commit is asked for
// later, by the review tool.

import { execFile } from "node:child_process";
import { askedPr, githubPrsNamed, myReviewRequest, plainReview, samePr } from "./review.mjs";

const TIMEOUT_MS = 8000;
// What is older than this isn't waiting (REVIEW_OPEN_MS): history replayed on
// joining isn't read for asks.
const OLD_MS = 3 * 24 * 60 * 60 * 1000;
const squash = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

function gh(args, cwd) {
  return new Promise((resolve, reject) => {
    execFile("gh", args, { cwd, timeout: TIMEOUT_MS, encoding: "utf8", maxBuffer: 4 * 1024 * 1024, windowsHide: true, env: { ...process.env, GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1" } }, (err, stdout, stderr) =>
      err ? reject(Object.assign(err, { stderr })) : resolve(stdout),
    );
  });
}

// What gh said already, in this process, its failures never: the login, and
// for each pull request whether it is the person's own.
export function askedReviewCache() {
  return { login: null, prs: new Map() };
}

// Whether a reply is to a message of mine, or to my own request for a review.
function replyTo(store, m, me) {
  const to = Number.isInteger(m.reply_to) ? store.messages().find((x) => x.seq === m.reply_to) : null;
  return { repliesToMe: to?.from === me, onMyRequest: myReviewRequest(to, me) };
}

// Whether message `m` may ask this person, in words, to review a pull
// request. From its words and the store alone.
export function mightAskReview(store, m, now = Date.now()) {
  const me = store.room()?.name;
  if (!me || !m || now - (m.ts ?? now) > OLD_MS) return false;
  m = store.namer()(m);
  const { repliesToMe, onMyRequest } = replyTo(store, m, me);
  // "PR #162" is read in the folder's own repository, asked of git later.
  return !onMyRequest && Boolean(askedPr(m, me, "o/r", { repliesToMe }) || askedPr(m, me, null, { repliesToMe }));
}

// { pr, kind } when message `m` asks this person to look at a pull request,
// else null. Never throws.
export async function askedReviewFor(store, m, { cache = askedReviewCache(), run = gh, repoOf = folderRepo, now = Date.now(), log = () => {} } = {}) {
  try {
    if (!mightAskReview(store, m, now)) return null;
    const me = store.room().name;
    m = store.namer()(m);
    const repo = await repoOf(store.projectDir);
    const pr = askedPr(m, me, repo, replyTo(store, m, me));
    if (!pr) return null;
    const said = cache.prs.get(pr.toLowerCase()) ?? (await onGithub(store, pr, { cache, run, log }));
    // With no answer, a pull request they asked others to review is taken
    // for their own.
    if (said ? said.mine : askedOthers(store, pr, me, repo)) {
      log(`trail: #${m.seq} asks for a review of ${pr}, which ${said ? "is" : "looks to be"} your own pull request, so no review starts for it`);
      return null;
    }
    return { pr, kind: "request" };
  } catch (err) {
    log(`trail: couldn't read a message as a review request: ${err.message}`);
    return null;
  }
}

const askedOthers = (store, pr, me, repo) => store.messages().some((x) => myReviewRequest(x, me) && (plainReview(x.review) ? samePr(x.review.pr, pr) : githubPrsNamed(x.body, repo).some((p) => samePr(p, pr))));

// Whether the pull request is this person's own, or null when gh can't say:
// checked again before a review asked for in words starts.
export async function ownPr(store, pr, { cache = askedReviewCache(), run = gh, log = () => {} } = {}) {
  const said = cache.prs.get(pr.toLowerCase()) ?? (await onGithub(store, pr, { cache, run, log }));
  return said ? said.mine : null;
}

async function onGithub(store, pr, { cache, run, log }) {
  try {
    cache.login ||= squash(await run(["api", "user", "--jq", ".login"], store.projectDir)).toLowerCase() || null;
    if (!cache.login) return null;
    const { author } = JSON.parse(await run(["pr", "view", pr, "--json", "author"], store.projectDir));
    if (!author?.login) return null;
    const me = (who) => who?.login?.toLowerCase() === cache.login;
    const said = { mine: me(author) };
    cache.prs.set(pr.toLowerCase(), said);
    return said;
  } catch (err) {
    log(`trail: couldn't ask GitHub about ${pr}: ${squash(err.stderr || err.message).slice(0, 160)}`);
    return null;
  }
}

function git(args, cwd) {
  return new Promise((resolve) => execFile("git", args, { cwd, timeout: 3000, encoding: "utf8", windowsHide: true }, (err, stdout) => resolve(err ? "" : stdout.trim())));
}

// The folder's GitHub repository (owner/name), from its origin remote.
async function folderRepo(dir) {
  const url = await git(["remote", "get-url", "origin"], dir);
  const m = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(url);
  return m ? `${m[1]}/${m[2]}` : null;
}
