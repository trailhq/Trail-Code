// Pull request state for Whose move (moves.mjs), read with the person's own
// GitHub CLI. Coffeehouse holds no token: `gh` keeps its own sign-in and
// talks only to hosts the person signed in to. Without `gh`, signed out,
// or on any failure, nothing is read and the moves come from the room alone.
//
// Three GraphQL calls per host per refresh: for at most MAX pull requests, for
// the reviews asked of the person there, and for the ones they reviewed that
// were pushed to since (both github-asks.mjs). The answers are kept in a file
// so the status, which runs often, reads only the file; a refresh runs in the
// background (check-inbox prs).

import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { asksFrom, asksQuery, pushedFrom, pushedQuery, reviewedFrom } from "./github-asks.mjs";

export const STALE_MS = 5 * 60 * 1000;
export const MAX = 30;
const LOGIN_MS = 24 * 60 * 60 * 1000;
// Signed in to nothing yet: looked at again sooner.
const NO_LOGIN_MS = 60 * 60 * 1000;

// Runs gh with args; resolves its output (with `both`, what it wrote to
// stderr too, where `gh auth status` writes), rejects on failure.
export function runGh(args, { timeoutMs = 20000, both = false } = {}) {
  return new Promise((resolve, reject) => {
    execFile("gh", args, { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, env: { ...process.env, GH_PROMPT_DISABLED: "1" } }, (err, out, errOut) => {
      if (!err) return resolve(both ? `${out}\n${errOut}` : out);
      // GitHub answers a number that isn't a pull request with an error
      // beside the rest of the data, and gh then exits 1: keep what it said.
      err.stdout = out;
      err.stderr = errOut;
      reject(err);
    });
  });
}

// The hosts the person's gh is signed in to, from `gh auth status`, whose
// host lines are the ones not indented.
export async function signedInHosts(run = runGh) {
  try {
    const out = await run(["auth", "status"], { both: true }).catch((err) => `${err?.stdout ?? ""}\n${err?.stderr ?? ""}`);
    return [...String(out).matchAll(/^([A-Za-z0-9.-]+\.[A-Za-z]{2,})\s*$/gm)].map((x) => x[1].toLowerCase());
  } catch {
    return [];
  }
}

const OWNER = /^[A-Za-z0-9_.-]{1,100}$/;
// The query for some pull requests on one host. Owner and repo come from a
// link in a message, so only plain names are put in it.
export function prQuery(refs) {
  const parts = refs
    .filter((r) => OWNER.test(r.owner) && OWNER.test(r.repo) && Number.isInteger(r.number))
    .map(
      (r, i) =>
        `p${i}: repository(owner: ${JSON.stringify(r.owner)}, name: ${JSON.stringify(r.repo)}) { pullRequest(number: ${r.number}) { state title mergedAt closedAt author { login } reviewDecision latestReviews(first: 20) { nodes { state submittedAt author { __typename login } } } latestOpinionatedReviews(first: 20) { nodes { state author { login } } } reviewRequests(first: 20) { nodes { requestedReviewer { __typename ... on User { login } } } } } }`,
    );
  return parts.length ? `query { ${parts.join(" ")} }` : null;
}

// What GitHub said, by ref key: state, title, author, decision, reviews.
export function prStates(refs, data) {
  const out = {};
  refs.forEach((r, i) => {
    const p = data?.[`p${i}`]?.pullRequest;
    if (!p) return;
    out[r.key] = {
      state: p.state,
      title: typeof p.title === "string" ? p.title.slice(0, 200) : "",
      author: p.author?.login ?? null,
      decision: p.reviewDecision ?? null,
      closedAt: p.mergedAt ?? p.closedAt ?? null,
      reviews: (p.latestReviews?.nodes ?? []).map((n) => ({ login: n.author?.login ?? null, bot: n.author?.__typename === "Bot", state: n.state, at: n.submittedAt })),
      // Whose approval stands, also where they commented since.
      approvedBy: (p.latestOpinionatedReviews?.nodes ?? []).filter((n) => n.state === "APPROVED").map((n) => n.author?.login).filter((l) => typeof l === "string"),
      // Who GitHub still has down to review it.
      requested: (p.reviewRequests?.nodes ?? []).map((n) => n.requestedReviewer?.login).filter((l) => typeof l === "string"),
    };
  });
  return out;
}

// Reads them: one call per host. A host's failure leaves its pull requests
// out; GitHub answers a number that isn't a pull request with an error for
// that one, and the rest still come back.
export async function readPrs(refs, { run = runGh } = {}) {
  const byHost = new Map();
  for (const r of refs.slice(0, MAX)) byHost.set(r.host, [...(byHost.get(r.host) ?? []), r]);
  const out = {};
  for (const [host, list] of byHost) {
    const query = prQuery(list);
    if (query) Object.assign(out, prStates(list, await askHost(host, query, run)));
  }
  return out;
}

// What a host answered a query with, or null.
async function askHost(host, query, run) {
  let text;
  try {
    text = await run(["api", "graphql", "--hostname", host, "-f", `query=${query}`]);
  } catch (err) {
    text = err?.stdout;
  }
  try {
    return JSON.parse(text)?.data ?? null;
  } catch {
    return null;
  }
}

export async function myLogin(run = runGh) {
  try {
    return String(await run(["api", "user", "--jq", ".login"])).trim() || null;
  } catch {
    return null;
  }
}

// The kept answers: { hosts, login, loginAt, prs: { key: { ...state, at } },
// asks: { host: [...] }, pushed: { host: [...] }, reviewed: { host: { key:
// commits since } }, asksAt, asksSince: { host:
// when the asks were first read } }.
export const cacheFile = (home) => path.join(home, "github", "prs.json");
export function readCache(home) {
  try {
    return JSON.parse(fs.readFileSync(cacheFile(home), "utf8"));
  } catch {
    return { prs: {}, hosts: [], login: null };
  }
}
export function writeCache(home, cache) {
  const file = cacheFile(home);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(cache));
  fs.renameSync(tmp, file);
}

// Whether any of these pull requests needs reading again.
export function stale(cache, refs, now = Date.now()) {
  return refs.some((r) => !cache.prs?.[r.key] || now - (cache.prs[r.key].at ?? 0) > STALE_MS);
}

// Whether the sign-in is due another look.
export const loginDue = (cache, now = Date.now()) => now - (cache.loginAt ?? 0) > (cache.hosts?.length ? LOGIN_MS : NO_LOGIN_MS);

// One refresh: the person's hosts and login (a day), the reviews asked of them
// on each host, then the pull requests, kept with the time read. `refs`: those
// pull requests, or what gives them once the hosts are known.
export async function refresh(home, refs, { run = runGh, now = Date.now() } = {}) {
  const cache = readCache(home);
  const signIn = async () => {
    cache.hosts = await signedInHosts(run);
    cache.login = cache.hosts.length ? await myLogin(run) : null;
    cache.loginAt = now;
  };
  if (loginDue(cache, now)) await signIn();
  // A host that didn't answer may be one they signed out of; one that is only
  // out of reach keeps what it last said.
  if (!(await readAsks(cache, run, now))) await signIn();
  for (const k of ["asks", "pushed", "reviewed"]) cache[k] = Object.fromEntries(Object.entries(cache[k]).filter(([host]) => cache.hosts.includes(host)));
  if (!cache.hosts.length) {
    writeCache(home, cache);
    return cache;
  }
  const want = (typeof refs === "function" ? refs(cache) : refs).filter((r) => cache.hosts.includes(r.host));
  const read = await readPrs(want, { run });
  cache.prs = cache.prs ?? {};
  for (const [k, v] of Object.entries(read)) cache.prs[k] = { ...v, at: now };
  writeCache(home, cache);
  return cache;
}

// Whether every host said which reviews are asked of the person there. One
// that did is then asked which they reviewed were pushed to since; with no
// answer to that, it keeps what it last said.
async function readAsks(cache, run, now) {
  cache.asks ??= {};
  cache.pushed ??= {};
  cache.reviewed ??= {};
  cache.asksAt = now;
  let all = true;
  for (const host of cache.hosts) {
    const data = await askHost(host, asksQuery(now), run);
    const asks = asksFrom(host, data);
    if (!asks) {
      all = false;
      continue;
    }
    cache.asks[host] = asks;
    cache.asksSince = { [host]: now, ...cache.asksSince };
    const mine = await askHost(host, pushedQuery(data.viewer.login, now), run);
    const pushed = pushedFrom(host, mine);
    if (pushed) Object.assign(cache, { pushed: { ...cache.pushed, [host]: pushed }, reviewed: { ...cache.reviewed, [host]: reviewedFrom(host, mine) } });
  }
  return all;
}
