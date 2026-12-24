// Reviews asked of the person on GitHub itself: the open pull requests that
// wait on their review because another person put them down by name. Not the
// ones that reach them through a team, nor the ones a bot put them down for.
//
// Read with their own gh beside the rest (pr-state.mjs), one query a host, and
// kept in its file, so a review that was given, or is no longer wanted, is
// gone at the next read.
//
// Others wrote all of it: a link is made only of parts that look like one, and
// a title is one plain line, for the person's eyes. Neither a title nor a name
// goes in a prompt (the pane's github-asks.ts).

import fs from "node:fs";
import path from "node:path";

const DAY = 24 * 60 * 60 * 1000;
// One asked longer ago than this has been passed over: it isn't brought up.
export const ASKED_DAYS = 14;
// How many pull requests one read looks through, the ones a bot asked for
// among them.
const READ_MAX = 50;

const isName = (v) => typeof v === "string" && /^[A-Za-z0-9_.-]{1,100}$/.test(v);
const isLogin = (v) => typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,50}$/.test(v);
// Line ends, and what draws text over or under other text.
const UNSEEN = /[\u0000-\u001f\u007f-\u009f\u200b\u200e\u200f\u2028-\u202e\u2060-\u2069\ufeff]+/g;

export function asksQuery(now = Date.now()) {
  // Asking for a review updates the pull request.
  const since = new Date(now - ASKED_DAYS * DAY).toISOString().slice(0, 10);
  const wanted = `is:pr is:open archived:false user-review-requested:@me updated:>=${since} sort:updated-desc`;
  return `query { viewer { login } search(type: ISSUE, first: ${READ_MAX}, query: ${JSON.stringify(wanted)}) { nodes { ... on PullRequest { number title state repository { name isArchived owner { login } } reviewRequests(first: 100) { nodes { requestedReviewer { __typename ... on User { login } } } } timelineItems(last: 50, itemTypes: [REVIEW_REQUESTED_EVENT]) { nodes { ... on ReviewRequestedEvent { createdAt actor { __typename login } requestedReviewer { __typename ... on User { login } } } } } } } } }`;
}

// What GitHub said, as [{ key, url, repo, number, title, by, at }]: `by` is the
// login of whoever asked, `at` when. Null when it said nothing of use.
export function asksFrom(host, data) {
  const me = data?.viewer?.login;
  if (typeof me !== "string" || !Array.isArray(data.search?.nodes)) return null;
  const isMe = (r) => r?.__typename === "User" && String(r.login).toLowerCase() === me.toLowerCase();
  return data.search.nodes.flatMap((p) => {
    const { name: repo, isArchived } = p?.repository ?? {};
    const owner = p?.repository?.owner?.login;
    if (p?.state !== "OPEN" || isArchived || !isName(owner) || !isName(repo) || !Number.isInteger(p.number)) return [];
    if (!(p.reviewRequests?.nodes ?? []).some((r) => isMe(r?.requestedReviewer))) return [];
    // Asked, taken back and asked again: the last one is the one that stands.
    const asked = (p.timelineItems?.nodes ?? []).filter((e) => isMe(e?.requestedReviewer)).at(-1);
    const at = Date.parse(asked?.createdAt ?? "");
    if (asked?.actor?.__typename !== "User" || !isLogin(asked.actor.login) || !Number.isFinite(at)) return [];
    const title = String(p.title ?? "").replace(UNSEEN, " ").replace(/\s+/g, " ").trim().slice(0, 200);
    return [{ key: `${host}/${owner}/${repo}#${p.number}`.toLowerCase(), url: `https://${host}/${owner}/${repo}/pull/${p.number}`, repo, number: p.number, title: title || `${repo} PR ${p.number}`, by: asked.actor.login, at }];
  });
}

// The person's Done on one, on this computer: { key: when it was asked }.
// Asked for again since, it is back.
const doneFile = (home) => path.join(home, "github", "asks-done.json");
const DONE_MAX = 200;
export function asksDone(home) {
  try {
    const kept = JSON.parse(fs.readFileSync(doneFile(home), "utf8"));
    return kept && typeof kept === "object" && !Array.isArray(kept) ? kept : {};
  } catch {
    return {};
  }
}
export function noteAskDone(home, key, at) {
  const newest = Object.entries({ ...asksDone(home), [key]: at }).sort((a, b) => b[1] - a[1]).slice(0, DONE_MAX);
  const file = doneFile(home);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.${process.pid}`, JSON.stringify(Object.fromEntries(newest)));
  fs.renameSync(`${file}.${process.pid}`, file);
}

// The kept ones that still wait, the newest first. `fresh`: asked for since
// this computer first looked, so the person is told of it and not only shown.
export function asksWaiting(cache, { done = {}, now = Date.now() } = {}) {
  return Object.entries(cache.asks ?? {})
    .flatMap(([host, asks]) => asks.map((a) => ({ ...a, fresh: a.at > (cache.asksSince?.[host] ?? Infinity) })))
    .filter((a) => now - a.at <= ASKED_DAYS * DAY && !(done[a.key] >= a.at))
    .sort((a, b) => b.at - a.at);
}
