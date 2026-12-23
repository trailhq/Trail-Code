// Reviews in the room: a message may carry `review`, which says it is part of
// a pull request's review. Only Node built-ins, so the hooks can import it
// without the bundled server.
//
//   review: { pr, commit, kind, branch?, base? }
//     pr      the pull request's link, on whatever host the team uses
//     commit  the head commit the message is about, in full
//     kind    request    the author asks for a review          (an ask)
//             posted     the review is on GitHub, at the link in the
//                        body; only Coffeehouse sends it         (an answer)
//     branch  the pull request's branch, and `base` the branch it merges into
//
// The field is sealed with the message and is additive: a plugin from before
// it ignores it and shows the message as the plain ask or answer it also is,
// so everything a person needs is in the body too.

import fs from "node:fs";
import path from "node:path";
import { closesAsk, memberWakeFired, wakeClaimRoom } from "./store.mjs";

export const REVIEW_KINDS = ["request", "posted"];
// The one that asks the other side's agent to look at a commit.
export const REVIEW_ASKS = ["request"];

// A link with no query or fragment, on any host: it reaches the reading
// agent's context, so it is held to plain URL characters.
const PR_LINK = /^https:\/\/[A-Za-z0-9.-]{1,100}(?::\d{1,5})?\/[A-Za-z0-9._~\/-]{1,250}$/;
// A full commit id (SHA-1 or SHA-256): it is given to git as an argument.
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
// A branch name git accepts, that can't be read as an option or a range.
const BRANCH = /^(?!-)(?!.*\.\.)[A-Za-z0-9._\/-]{1,200}$/;

// The field as this plugin understands it, or null: a field it can't read
// leaves a plain message, as it is for an older plugin.
export function plainReview(review) {
  if (!review || typeof review !== "object") return null;
  const { pr, commit, kind, branch, base } = review;
  if (typeof pr !== "string" || !PR_LINK.test(pr)) return null;
  if (typeof commit !== "string" || !COMMIT.test(commit)) return null;
  if (!REVIEW_KINDS.includes(kind)) return null;
  const named = (b) => (typeof b === "string" && BRANCH.test(b) ? b : null);
  return { pr, commit, kind, ...(named(branch) && { branch: named(branch) }), ...(named(base) && { base: named(base) }) };
}

// Why a review field can't go out on this message, or null when it can. A
// request is an ask put to named people, so only they are asked to review; a
// posted line answers one.
export function reviewSendError(review, { kind, to, reply_to }) {
  if (!plainReview(review)) return "review needs the pull request's https link (no ? or #), the full commit id, and a kind: " + REVIEW_KINDS.join(", ");
  if (REVIEW_ASKS.includes(review.kind)) {
    if (kind !== "ask" || !to?.length) return `a review ${review.kind} is an ask addressed to the reviewer by name (kind ask, with to)`;
    return null;
  }
  if (kind !== "answer" || !Number.isInteger(reply_to)) return `review ${review.kind} answer the message they follow (kind answer, with reply_to)`;
  return null;
}

// One line under a message's heading, for the reading agent.
export function reviewLabel(review) {
  if (review?.inferred && typeof review.pr === "string" && PR_LINK.test(review.pr)) {
    return `[review request: ${review.pr}, asked in words; checkout uses the pull request's head commit]`;
  }
  const r = plainReview(review);
  if (!r) return "";
  const on = r.branch ? `, branch ${r.branch}${r.base ? ` into ${r.base}` : ""}` : "";
  return `[review ${r.kind}: ${r.pr} at commit ${r.commit}${on}]`;
}

// --- The reviewer's side ---

// Whether two links are the same pull request: GitHub takes an owner's and a
// repository's name in any case.
const prKey = (pr) => String(pr ?? "").toLowerCase();
export const samePr = (a, b) => prKey(a) === prKey(b);

// A pull request as `<host>/<owner>/<repo>#<n>`, lower-cased, whichever of its
// pages the link is to (/files, /commits, a query or a fragment): what a
// review run is keyed by. A link of another shape, lower-cased as it is.
// "#226" for a pull request's link, as a person reads it.
export const prShort = (pr) => `#${/\/pull\/(\d+)/.exec(String(pr ?? ""))?.[1] ?? "?"}`;

export function prRef(link) {
  const s = String(link ?? "").trim();
  const m = /^https?:\/\/([^/?#]+)\/([^/?#]+)\/([^/?#]+)\/pull\/(\d+)(?:[/?#].*)?$/i.exec(s);
  return (m ? `${m[1]}/${m[2]}/${m[3]}#${Number(m[4])}` : s).toLowerCase();
}

// --- A review asked for in words ---
//
// A teammate shouldn't need to know about the review field to ask for a
// review. Found on 2026-12-14: Karthik's agent asked Rushabh "PR #162 is
// smaller now… Could you take another look?" (#764) as a plain ask, and no
// review started. So a plain message that asks this person to look at or
// review one pull request is read as a review request for it (see
// asked-review.mjs); each commit is reviewed once, so a second ask is a
// request for the pull request's new head. The words are read as the message arrives; the rest
// is decided once, after it is stored, and kept on this device as the
// message's `askedReview: { pr, kind, at }` (see decideAsked in store.mjs).
// Neither ever goes to the relay. Its commit isn't known: the review tool
// takes the pull request's head when it checks it out.

// A look or a review, as something to do.
const LOOK = String.raw`(?:re-?)?review\b|re-?check\b|check\s+(?:it|this|that|my|the|PR|pull)\b|(?:take|have|do)\s+(?:a|another)\s+(?:[\w-]+\s+)?(?:look|review)\b|give\s+(?:\S+\s+){1,6}?(?:a|another)\s+(?:[\w-]+\s+)?(?:look|review)\b|look\s+(?:at|over|again|into|through)\b`;
const SOFTLY = String.raw`(?:(?:please|kindly|also|just|maybe|perhaps|possibly|quickly|then|now)\s+)*`;
const CAN_YOU = new RegExp(String.raw`\b(?:can|could|would|will)\s+you\s+${SOFTLY}(?:${LOOK}|mind\s+(?:(?:re-?)?reviewing|(?:taking|having)\s+(?:a|another)\s+(?:[\w-]+\s+)?look|looking\s+(?:at|over|again))\b)`, "i");
const PLEASE = new RegExp(String.raw`\bplease\s+${SOFTLY}(?:${LOOK})|\bPTAL\b`, "i");
// "Please" and "PTAL" after one of these in the same clause ask for nothing.
const DONT = /\b(?:don['’]?t|do\s+not|no\s+need|never|needn['’]?t)\b[^,;:]*$/i;
// "Sam asked: could you…" passes on what someone said, quote marks or not.
const SAID = /\b(?:said|says|asked|asks|wrote|writes)\b[^.!?]*:\s*$/i;

// The line Coffeehouse shows above a review message (reviewLabel), typed at
// the start of one by an agent that copied what it had seen. It is a label,
// not the sender's words: "asked in words] Bob, asking again: could you
// review…" otherwise reads as passing on what somebody asked (SAID).
const TYPED_LABEL = /^\s*\[review (?:request|posted):[^\]\n]*\]/i;

// A message's own words: without our label, and without what it quotes, which
// is somebody else's. A quote that never closes runs to the end of its line.
function ownWords(body) {
  return String(body ?? "")
    .replace(TYPED_LABEL, " ")
    .replace(/```[\s\S]*?(?:```|$)/g, " ")
    .replace(/^[ \t]*>.*$/gm, " ")
    .replace(/`[^`\n]*`/g, " ")
    .replace(/"[^"\n]*(?:"|$)/gm, " ")
    .replace(/[“«][^”»\n]*(?:[”»]|$)/gm, " ")
    .replace(/(^|[\s(:])‘[^\n]*?(?:’(?![\p{L}\p{N}])|$)/gmu, "$1 ")
    .replace(/(^|[\s(:])'[^\n]*?'(?![\p{L}\p{N}])/gmu, "$1 ");
}

// Whether a message asks its reader, directly, to look at or review
// something: "can you…", "could you…", "please…", "PTAL". Not what its sender
// will do or did ("I'll take a look", "I took another look"), not "don't
// review", not a quoted ask, and not one put to somebody else it names
// (`others`: "Sam, could you…"). When in doubt it isn't one: the message still
// arrives as a plain one.
export function asksForReview(body, others = []) {
  const toOther = (s) => others.some((n) => new RegExp(String.raw`^\W*(?:hi\s+|hey\s+)?@?${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\s*[,:]`, "i").test(s));
  return ownWords(body)
    .split(/(?<=[.!?])\s+|\n+/)
    .some((sentence) => {
      if (toOther(sentence)) return false;
      const can = CAN_YOU.exec(sentence);
      if (can && !SAID.test(sentence.slice(0, can.index))) return true;
      const please = PLEASE.exec(sentence);
      if (!please) return false;
      const before = sentence.slice(0, please.index);
      return !SAID.test(before) && !DONT.test(before);
    });
}

const PR_LINK_IN = /https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/(\d{1,7})(?![\w/])/gi;
// owner/name, perhaps as a link or in backticks. Not a longer path
// ("plugin/hooks/room.tsx"), nor a file ("src/wake.mjs").
const REPO = String.raw`[\x60"'(]*(?:https:\/\/github\.com\/)?(?!(?:src|lib|test|tests|docs|hooks|scripts)\/)([A-Za-z0-9_-][A-Za-z0-9_.-]*\/[A-Za-z0-9_.-]*[A-Za-z0-9_-])(?![\w-]|\.\w|\/\w|#\d)(?<!\.(?:mjs|cjs|jsx|ts|tsx|json|md|py|go|rs|rb|css|html|sh|ya?ml|sql|toml))`;
const IN = String.raw`(?:in|on|of|from|at|for)\s+(?:the\s+)?(?:repo(?:sitory)?\s+)?`;
// The repository said right after a "PR #12", right before it, or at the
// start of the message's sentence ("In acme/app, could you…").
const REPO_AFTER = new RegExp(String.raw`^[\s,]*(?:${IN}${REPO}|\(\s*(?:${IN})?${REPO})`, "i");
const REPO_BEFORE = new RegExp(String.raw`(?:^|[\s(])${REPO}[\x60"')]*(?:['’]s)?\s*[,:]?\s*$`, "i");
const REPO_FIRST = new RegExp(String.raw`(?:^|[.!?\n]\s*)${IN}${REPO}[\x60"')]*\s*[,:]`, "i");
// A repository said without its owner: "PR #12 in the Hello-World repo".
const BARE_REPO = /^\s*(?:in|on|of|from|at|for)\s+(?:the\s+)?[`"']?([\w.-]+)[`"']?\s+repo(?:sitory)?\b/i;

// The GitHub pull requests a message's body names, in any repository: a link,
// "owner/repo#162", or "PR #162" / "pull request 162", which is in the
// repository said with it ("PR #12 in octocat/Hello-World") and otherwise in
// `repo` (owner/name, the folder's own). Any repository counts, not only the
// folder's (decided by Rushabh, 2026-12-15). A bare "#162" is a room message's
// number, never a pull request.
export function githubPrsNamed(body, repo = null) {
  const text = String(body ?? "");
  const found = new Map();
  const add = (where, n) => {
    const pr = `https://github.com/${samePr(where, repo) ? repo : where}/pull/${n}`;
    if (PR_LINK.test(pr) && !found.has(prKey(pr))) found.set(prKey(pr), pr);
  };
  for (const [, owner, name, n] of text.matchAll(PR_LINK_IN)) add(`${owner}/${name}`, n);
  for (const [, owner, name, n] of text.matchAll(/(?:^|[^\w/.:-])([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)#(\d{1,7})(?!\d)/g)) add(`${owner}/${name}`, n);
  for (const m of text.matchAll(/\b(?:PR|pull\s+request)\s*#?\s*(\d{1,7})(?!\d)/gi)) {
    const before = text.slice(0, m.index);
    const after = text.slice(m.index + m[0].length);
    const next = REPO_AFTER.exec(after);
    const named = next?.[1] ?? next?.[2] ?? REPO_BEFORE.exec(before)?.[1] ?? REPO_FIRST.exec(before)?.[1] ?? null;
    if (named) {
      add(named.replace(/\.git$/i, ""), m[1]);
      continue;
    }
    // The number of one already named by its link or owner ("PR #12
    // (https://…/pull/12)"): the same pull request, whatever the folder's.
    if ([...found.values()].some((pr) => pr.endsWith(`/pull/${m[1]}`))) continue;
    // Another repository whose owner isn't said: which one can't be known,
    // and it is never the folder's own.
    const bare = BARE_REPO.exec(after)?.[1];
    if (bare && !/^(?:this|our|same|that|my|your|main)$/i.test(bare) && prKey(bare) !== prKey(repo?.split("/")[1])) continue;
    if (repo) add(repo, m[1]);
  }
  return [...found.values()];
}

// The pull request message `m` asks `me` to look at, or null: a plain ask,
// tell or reply from someone else, addressed to `me` (by name, or a reply to
// one of theirs naming nobody else), that names exactly one
// pull request and asks them directly for a look or a review.
export function askedPr(m, me, repo = null, { repliesToMe = false } = {}) {
  if (!m || plainReview(m.review) || m.from === me || !["ask", "tell", "answer"].includes(m.kind)) return null;
  if (!addressedTo(m, me, repliesToMe)) return null;
  if (!asksForReview(m.body, (m.to ?? []).filter((n) => n !== me))) return null;
  const prs = githubPrsNamed(m.body, repo);
  return prs.length === 1 ? prs[0] : null;
}

// Whether message `m` is a request of `me` for a review, by its review field
// or in words: what comes back on it is never a request to review (a teammate
// answering "I'll take a look now").
export function myReviewRequest(m, me) {
  if (!m || m.from !== me) return false;
  const review = plainReview(m.review);
  return review ? REVIEW_ASKS.includes(review.kind) : asksForReview(m.body) && githubPrsNamed(m.body, "o/r").length > 0;
}

// Addressed to `me`: by name, or as a reply to a message of theirs that names
// nobody else (`repliesToMe`, said when it arrived).
function addressedTo(m, me, repliesToMe) {
  if (Array.isArray(m.to) && m.to.length) return m.to.includes(me);
  return repliesToMe && Number.isInteger(m.reply_to);
}

// What message `m` is as a review: its own review field, or the review it
// was read as when it arrived (askedReview), with no commit yet.
export function reviewOf(m, me) {
  const own = plainReview(m?.review);
  if (own) return own;
  const asked = m?.askedReview;
  if (!asked || asked.kind !== "request" || typeof asked.pr !== "string" || !PR_LINK.test(asked.pr)) return null;
  // A reply to me that named nobody was read as addressed to me when it came.
  if (m.from === me || !addressedTo(m, me, true)) return null;
  return { pr: asked.pr, commit: null, kind: asked.kind, inferred: true };
}

// Whether message `m` asks `me` to act on a review: a request, from someone
// else, addressed to them by name. Why not, when it isn't.
function notAskFor(m, me) {
  const review = reviewOf(m, me);
  if (!m || !review) return `#${m?.seq} isn't a review message`;
  if (!REVIEW_ASKS.includes(review.kind)) return `#${m.seq} is a review ${review.kind}, not a request to review`;
  if (m.from === me) return `#${m.seq} is your own request: its review is done in the reviewer's session`;
  if (!review.inferred && !m.to?.includes(me)) return `#${m.seq} asks ${m.to?.length ? m.to.join(", ") : "nobody by name"} to review, not ${me}`;
  return null;
}

// The review message `seq` if it is one this person was asked to act on: a
// request, from someone else, addressed to them by name. Anything
// else throws with why, so a tool never works from a message that merely
// mentions a review.
export function reviewAskFor(store, seq) {
  const room = store.room();
  if (!room) throw new Error("this project isn't in a coffeehouse");
  const m = store.messages().find((x) => x.seq === seq);
  if (!m) throw new Error(`#${seq} isn't a review message`);
  const why = notAskFor(m, room.name);
  if (why) throw new Error(why);
  return { message: m, review: reviewOf(m, room.name) };
}

// --- The author's side: a review posted on GitHub ---

// The review a "posted" line is about, by its number on the host: the link in
// the body, only when it is to the pull request the line names.
const REVIEW_URL = /https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/\d+#pullrequestreview-(\d{1,20})/g;

// Why message `m` isn't a review of my own pull request posted on GitHub for
// me, or null when it is: a "posted" answer from someone else to a request I
// sent for that pull request. Only then does the author's agent fetch it
// (feedback) with the author's gh: a teammate can't point it at a pull request
// the author didn't ask about.
export function notPostedFor(m, messages, me) {
  const review = plainReview(m?.review);
  if (!m || review?.kind !== "posted") return `#${m?.seq} isn't a review posted on GitHub`;
  if (m.from === me) return `#${m.seq} is your own review, posted for someone else`;
  const asked = messages.find((x) => x.seq === m.reply_to);
  const pr = plainReview(asked?.review)?.pr ?? asked?.askedReview?.pr;
  if (!asked || asked.from !== me || !samePr(pr, review.pr)) return `#${m.seq} doesn't answer a request of yours to review ${review.pr}`;
  return null;
}

// The posted line `seq` and the review's number on GitHub, or throws why.
export function postedReviewFor(store, seq) {
  const room = store.room();
  if (!room) throw new Error("this project isn't in a coffeehouse");
  const messages = store.messages();
  const m = messages.find((x) => x.seq === seq);
  const why = notPostedFor(m ?? { seq }, messages, room.name);
  if (why) throw new Error(why);
  const review = plainReview(m.review);
  const hit = [...String(m.body ?? "").matchAll(REVIEW_URL)].find((x) => prRef(x[0]) === prRef(review.pr));
  if (!hit) throw new Error(`#${seq} doesn't link to a review on ${review.pr}`);
  return { message: m, review, reviewId: hit[1], url: hit[0] };
}

// How long a review request that was read stays open for a wake: past this,
// a request nobody reviewed is left for the person to bring up.
export const REVIEW_OPEN_MS = 3 * 24 * 60 * 60 * 1000;

// The review requests this person was asked to act on and hasn't reviewed or
// declined yet: the inbox keeps listing these even once read, so
// a turn woken for one finds it. Decided from the stored messages alone.
//
// Being read doesn't close one. A request that arrives while the person's
// turn runs is read in that turn (the hooks tell the agent to), and if read
// closed it, no wake would follow and the review would never start. One is
// closed once this person answered it (the posted line, or a plain reply),
// once they marked it ✓ done (how they decline it: see closesAsk), or once a
// later request for the same pull request takes its place. One that was read and is
// older than REVIEW_OPEN_MS is left alone.
export function reviewAsksOpen(store, now = Date.now()) {
  const room = store.room();
  if (!room) return [];
  const me = room.name;
  const messages = store.messages();
  const { readSeq } = store.state();
  // A review asked for in words carries the review it was read as.
  const asks = messages.filter((m) => !notAskFor(m, me)).map((m) => (plainReview(m.review) ? m : { ...m, review: reviewOf(m, me) }));
  if (!asks.length) return [];
  const answered = new Set(messages.filter((m) => m.from === me && Number.isInteger(m.reply_to)).map((m) => m.reply_to));
  const reacted = store.reactionsBySeq();
  const declined = (m) => (reacted.get(m.seq) ?? []).some((r) => r.who === me && closesAsk(m, r));
  const newest = new Map();
  for (const m of asks) newest.set(prKey(m.review.pr), Math.max(newest.get(prKey(m.review.pr)) ?? 0, m.seq));
  return asks.filter((m) => {
    if (answered.has(m.seq) || declined(m)) return false;
    if (newest.get(prKey(m.review.pr)) !== m.seq) return false;
    return m.seq > readSeq || now - (m.ts ?? 0) < REVIEW_OPEN_MS;
  });
}

// The open requests (reviewAsksOpen) a wake may still start a review for:
// each wakes once, for this person, whichever of their folders' sessions
// claimed it (see claimMemberWake). Once its wake fired it stays open in the
// inbox but never wakes again, so a review that failed, or one the person
// left alone, isn't started by every later wake.
export function reviewAsksWaiting(store, now = Date.now(), home = store.home) {
  const room = store.room();
  if (!room) return [];
  return reviewAsksOpen(store, now).filter((m) => !memberWakeFired(home, wakeClaimRoom(store), m.seq, m.ts));
}

// Where this project's review copies are kept: one folder per commit, under
// Coffeehouse's own folder for the project and never inside the person's
// checkout.
export function reviewsRoot(store) {
  return path.join(store.dir, "reviews");
}

export function reviewDir(store, commit) {
  return path.join(reviewsRoot(store), commit.slice(0, 16));
}

// Whether `target` is a file or folder inside `root`, after following every
// link: a pull request can carry a link that points out of its own copy, and
// reading through it must not leave the copy. False when either can't be
// resolved.
export function insideDir(root, target) {
  try {
    const realRoot = fs.realpathSync(root);
    const real = fs.realpathSync(path.resolve(realRoot, target));
    return real === realRoot || real.startsWith(realRoot + path.sep);
  } catch {
    return false;
  }
}
