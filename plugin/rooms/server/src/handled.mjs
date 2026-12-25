// What the person's Claude did about a teammate's ask in a turn they didn't
// start: a review it posted, or an answer that went out without them. Kept
// for them to read until they press Done, on this computer only: nobody is
// told, and the ask itself is settled as before.
//
// An answer is noted as it goes (noteHandled). A review is found in the
// review runs, which every way of reviewing writes, an older version of this
// plugin running in another session included.
//
// Only Node built-ins.

import { askTitle, prName, prRefOf, roomRepo } from "./moves.mjs";
import { announcedVerdict } from "./review-announce.mjs";
import { runs } from "./review-runs.mjs";
import { takeOf } from "./review-take.mjs";
import { prRef } from "./review.mjs";
import { memberWakeFired, wakeClaimRoom } from "./store.mjs";

const FILE = "handled.json";
const MAX = 200;
// A review is noted from its run for this long after it was posted: what was
// posted before this version came isn't all brought up at once.
const RUN_MS = 24 * 60 * 60 * 1000;

const read = (store) => {
  const kept = store.readJson(FILE, []);
  return Array.isArray(kept) ? kept.filter((e) => Number.isInteger(e?.seq) && Number.isFinite(e.at)) : [];
};
const add = (store, entries) => {
  const seqs = new Set(entries.map((e) => e.seq));
  store.writeJson(FILE, [...read(store).filter((e) => !seqs.has(e.seq)), ...entries].slice(-MAX));
};

// The person's Claude answered #`seq` with nobody at the keyboard.
// `chat`: the desktop app's id of the session whose turn it was, if it was one.
export function noteHandled(store, seq, now = Date.now(), { chat = null } = {}) {
  if (Number.isInteger(seq) && seq > 0) add(store, [{ seq, at: now, ...(chat && { chat }) }]);
}

// A review the person posted themselves waits on its author this long.
const POSTED_MS = 14 * 24 * 60 * 60 * 1000;

// The posted reviews of requests in this room that no turn of the person's
// asked for, and those they posted themselves (`personPosted`), by request: in a session of its own, or in a turn a wake
// started. `started`: whether the person handed that request to their Claude.
function reviewsHere(store, started) {
  const room = store.room();
  const found = new Map();
  for (const r of runs(store.home)) {
    if (r.state !== "posted" || !r.posted?.url) continue;
    for (const q of [r, ...(r.alsoAnswers ?? [])]) {
      if (q.room !== room.room || (q.rid ?? null) !== (store.rid ?? null) || !Number.isInteger(q.seq)) continue;
      if (!r.personPosted && r.inSession && (started(q.seq) || !memberWakeFired(store.home, wakeClaimRoom(store), r.seq))) continue;
      found.set(q.seq, r);
    }
  }
  return found;
}

// What is kept of a review, so its row outlives the run: Coffeehouse forgets
// a run after a month.
const reviewed = (r) => ({ pr: r.pr, url: r.posted.url, said: line(r.verdict || announcedVerdict(r), 100), ...(r.chat && { chat: r.chat }) });

// GitHub names no decision where a repository's rules ask for none, so then
// any person's approval counts.
const approved = (pr) => pr.decision === "APPROVED" || (!pr.decision && (pr.reviews ?? []).some((r) => r.state === "APPROVED" && !r.bot));

// Nothing is left of a review for the person once the pull request is merged
// or closed, or their own approval (`login`) stands on it. Not known from
// GitHub, it isn't said to be.
const settledFor = (pr, login) => pr?.state === "MERGED" || pr?.state === "CLOSED" || Boolean(login && ((pr?.approvedBy ?? []).includes(login) || (pr?.reviews ?? []).some((r) => r.state === "APPROVED" && r.login === login)));

// The pull requests of the reviews kept here, for GitHub to be asked of them
// however old the request is.
export const handledPrs = (store) => read(store).flatMap((e) => (typeof e.pr === "string" ? [e.pr] : []));

const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1).replace(/\s+\S*$/, "")}…` : s);
const line = (s, n) => cut(String(s ?? "").replace(/\s+/g, " ").trim(), n);

// Each as the pane lists it, newest first. `copies`: the same room as other
// folders of this computer keep it; `prs`: pull requests as GitHub last had
// them (pr-state.mjs); `done`: the message numbers they marked ✓, `cleared`:
// the ones they pressed Done on here.
//   { seq, who, at, title, review, said, url?, pr?, unapproved?, state?, settled?, take?, chat?, also?, mine? }
// `settled`: nothing is left for the person to do on that pull request.
// `take`: the review itself (review-take.mjs), while it is kept. `also`: the
// earlier requests about the same pull request, dealt with the same way: one
// row says them all. `mine`: the person posted it, so it waits on whoever
// asked, until the pull request is merged or closed, or they ask again.
export function handledIn(store, { copies = [], prs = {}, hosts = ["github.com"], login = null, done = new Set(), cleared = new Set(), started = () => false, now = Date.now() } = {}) {
  const me = store.room()?.name;
  if (!me || store.sharedKind()) return [];
  const posted = reviewsHere(store, started);
  const kept = new Map([store, ...copies].flatMap(read).map((e) => [e.seq, e]));
  const fresh = [...posted].filter(([seq, r]) => !r.personPosted && !kept.has(seq) && now - (r.stateAt ?? 0) < RUN_MS).map(([seq, r]) => ({ seq, at: r.stateAt, ...reviewed(r) }));
  if (fresh.length) add(store, fresh);
  for (const e of fresh) kept.set(e.seq, e);
  for (const [seq, r] of posted) if (r.personPosted && now - (r.stateAt ?? 0) < POSTED_MS) kept.set(seq, { seq, at: r.stateAt, mine: true, ...reviewed(r) });
  if (!kept.size) return [];
  const messages = store.messages();
  const repo = roomRepo(messages);
  const out = [];
  for (const { seq, at, ...noted } of kept.values()) {
    const ask = messages.find((m) => m.seq === seq);
    if (!ask || ask.from === me || done.has(seq) || cleared.has(seq)) continue;
    const review = typeof noted.pr === "string" && typeof noted.url === "string" ? noted : posted.has(seq) ? reviewed(posted.get(seq)) : null;
    const base = { seq, who: ask.from, at, ...(ask.ts ? { askedAt: ask.ts } : {}) };
    const chat = noted.chat ?? posted.get(seq)?.chat;
    if (chat) base.chat = chat;
    if (review) {
      const ref = prRefOf({ review: { pr: review.pr } }, { hosts });
      const pr = ref && prs[ref.key];
      out.push({
        ...base,
        review: true,
        ...(noted.mine && { mine: true }),
        pr: review.pr,
        title: ref ? `Review ${prName(ref, repo)}` : "Review a pull request",
        said: line(review.said, 100),
        url: review.url,
        // Coffeehouse posts a review as a comment, never an approval.
        ...(pr?.state === "OPEN" && !approved(pr) ? { unapproved: true } : {}),
        ...(pr?.state === "MERGED" || pr?.state === "CLOSED" ? { state: pr.state.toLowerCase() } : {}),
        ...(settledFor(pr, login) ? { settled: true } : {}),
      });
      continue;
    }
    // One that only said it was passed on is still theirs to answer.
    const answer = messages.findLast((m) => m.from === me && m.reply_to === seq && !m.passed && !m.status);
    if (answer) out.push({ ...base, review: false, title: askTitle(ask.body) || `${ask.from}'s question`, said: line(answer.body, 160) });
  }
  // One pull request is one thing to read, as its newest review has it.
  const byPr = new Map();
  const asks = messages.filter((m) => m.from !== me);
  return out
    .sort((a, b) => b.at - a.at || b.seq - a.seq)
    .filter((x) => {
      if (!x.review) return true;
      const first = byPr.get(prRef(x.pr));
      if (first) return void (first.also = [...(first.also ?? []), x.seq]);
      byPr.set(prRef(x.pr), x);
      return true;
    })
    .filter((x) => !x.mine || (!x.state && !asks.some((m) => m.seq > x.seq && m.review?.kind === "request" && prRef(m.review.pr) === prRef(x.pr) && !posted.has(m.seq))))
    .map((x) => {
      const take = x.review && takeOf(posted.get(x.seq));
      return take ? { ...x, take } : x;
    });
}
