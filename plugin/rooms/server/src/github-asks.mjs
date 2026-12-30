// Reviews asked of the person on GitHub itself: the open pull requests that
// wait on their review because another person put them down by name. Not the
// ones that reach them through a team, nor the ones a bot put them down for.
// And the ones they reviewed and didn't approve, once there are new commits
// on them: GitHub takes a person off the reviewers as soon as they review, so
// an author who only pushes the fixes asks nobody.
//
// Read with their own gh beside the rest (pr-state.mjs), a query a host for
// each of the two, and kept in its file, so a review that was given, or is no
// longer wanted, is gone at the next read.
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

// Open pull requests, with what every row needs of one and `more`. Asking for
// a review updates the pull request, and so does a push.
function search(which, more, now) {
  const since = new Date(now - ASKED_DAYS * DAY).toISOString().slice(0, 10);
  const wanted = `is:pr is:open archived:false ${which} updated:>=${since} sort:updated-desc`;
  return `query { viewer { login } search(type: ISSUE, first: ${READ_MAX}, query: ${JSON.stringify(wanted)}) { nodes { ... on PullRequest { number title state repository { name isArchived owner { login } } ${more} } } } }`;
}

export const asksQuery = (now = Date.now()) =>
  search("user-review-requested:@me", `reviewRequests(first: 100) { nodes { requestedReviewer { __typename ... on User { login } } } } timelineItems(last: 50, itemTypes: [REVIEW_REQUESTED_EVENT]) { nodes { ... on ReviewRequestedEvent { createdAt actor { __typename login } requestedReviewer { __typename ... on User { login } } } } }`, now);

// The person's last review of each, the last one that approved or asked for
// changes, and the commits. `me`: their login there.
export function pushedQuery(me, now = Date.now()) {
  const mine = (states) => `reviews(last: 1, author: ${JSON.stringify(me)}, states: [${states}]) { nodes { state submittedAt } }`;
  return search("reviewed-by:@me -author:@me", `author { __typename login } last: ${mine("APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED")} verdict: ${mine("APPROVED, CHANGES_REQUESTED, DISMISSED")} commits(last: 50) { nodes { commit { authoredDate committedDate parents { totalCount } author { name user { login } } committer { user { login } } } } }`, now);
}

const sameLogin = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
// Each open pull request GitHub gave, by what `more` makes of it: { key, url,
// repo, number, title } and that, or none. Null when it said nothing of use.
function pullsFrom(host, data, more) {
  const me = data?.viewer?.login;
  if (typeof me !== "string" || !Array.isArray(data.search?.nodes)) return null;
  return data.search.nodes.flatMap((p) => {
    const { name: repo, isArchived } = p?.repository ?? {};
    const owner = p?.repository?.owner?.login;
    if (p?.state !== "OPEN" || isArchived || !isName(owner) || !isName(repo) || !Number.isInteger(p.number)) return [];
    const title = String(p.title ?? "").replace(UNSEEN, " ").replace(/\s+/g, " ").trim().slice(0, 200);
    return more(p, me).map((x) => ({ key: `${host}/${owner}/${repo}#${p.number}`.toLowerCase(), url: `https://${host}/${owner}/${repo}/pull/${p.number}`, repo, number: p.number, title: title || `${repo} PR ${p.number}`, ...x }));
  });
}

// Those whose review was asked for: `by` is the login of whoever asked, `at`
// when.
export function asksFrom(host, data) {
  return pullsFrom(host, data, (p, me) => {
    const isMe = (r) => r?.__typename === "User" && sameLogin(r.login, me);
    if (!(p.reviewRequests?.nodes ?? []).some((r) => isMe(r?.requestedReviewer))) return [];
    // Asked, taken back and asked again: the last one is the one that stands.
    const asked = (p.timelineItems?.nodes ?? []).filter((e) => isMe(e?.requestedReviewer)).at(-1);
    const at = Date.parse(asked?.createdAt ?? "");
    if (asked?.actor?.__typename !== "User" || !isLogin(asked.actor.login) || !Number.isFinite(at)) return [];
    return [{ by: asked.actor.login, at }];
  });
}

// The person's last review of one, and the commits since; null with none.
//
// Whose commit it is says little: an author's other account and their coding
// agent both commit for them. So all count but the person's own, a bot's, and
// merges, which is what Update branch makes.
function reviewOf(p, me) {
  const last = p.last?.nodes?.[0];
  const reviewed = Date.parse(last?.submittedAt ?? "");
  if (!Number.isFinite(reviewed)) return null;
  const isNew = (date) => Date.parse(date ?? "") > reviewed;
  const mine = (who) => sameLogin(who?.user?.login, me);
  const since = (p.commits?.nodes ?? []).flatMap((n) => (n?.commit ? [n.commit] : [])).filter((c) => isNew(c.committedDate) && !(c.parents?.totalCount > 1) && !mine(c.author) && !mine(c.committer) && !/\[bot\]$/.test(c.author?.name ?? ""));
  return { state: last.state, since, pushed: since.filter((c) => isNew(c.authoredDate)).length };
}

// Those pushed to since the person's last review: `by` is the author's login,
// `at` when the newest commit was made, and `pushed` how many are new, or 0
// where the ones there were only written again (a rebase, or a fix folded in).
// Not one they approved, though they commented since, nor one whose review
// somebody dismissed: a push does that to an approval in some repositories.
export function pushedFrom(host, data) {
  return pullsFrom(host, data, (p, me) => {
    const by = p.author?.login;
    if (p.author?.__typename !== "User" || !isLogin(by) || sameLogin(by, me)) return [];
    const review = reviewOf(p, me);
    if (!review?.since.length || !["CHANGES_REQUESTED", "COMMENTED"].includes(review.state) || p.verdict?.nodes?.[0]?.state === "APPROVED") return [];
    return [{ by, at: Math.max(...review.since.map((c) => Date.parse(c.committedDate))), pushed: review.pushed }];
  });
}

// Every one the person reviewed, by its key, and how many commits are new
// since: for one they are asked for again to say so. Whatever they said then.
export function reviewedFrom(host, data) {
  const pulls = pullsFrom(host, data, (p, me) => {
    const review = reviewOf(p, me);
    return review ? [{ pushed: review.pushed }] : [];
  });
  return pulls && Object.fromEntries(pulls.map((p) => [p.key, p.pushed]));
}

// The person's Done on one, on this computer: { key: when it was asked, or
// pushed to }. Asked for again or pushed to since, it is back.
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
// One asked for again as well as pushed to is the ask. `reviewed`: the person
// reviewed that one before, and how many commits are new since.
export function asksWaiting(cache, { done = {}, now = Date.now() } = {}) {
  const left = (a) => now - a.at <= ASKED_DAYS * DAY && !(done[a.key] >= a.at);
  const asks = Object.entries(cache.asks ?? {})
    .flatMap(([host, asks]) => asks.map((a) => ({ ...a, fresh: a.at > (cache.asksSince?.[host] ?? Infinity), reviewed: cache.reviewed?.[host]?.[a.key] })))
    .filter(left);
  const pushed = Object.values(cache.pushed ?? {}).flat().filter((a) => left(a) && !asks.some((b) => b.key === a.key));
  return [...asks, ...pushed].sort((a, b) => b.at - a.at);
}
