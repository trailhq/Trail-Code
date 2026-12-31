// The room's one line for a review posted on GitHub (review-runner.mjs posts
// it): an answer to each request the run answers, as the reviewer, in the room
// the request was asked in. Never the review's content, only where it is and
// its verdict in words.
//
// Sent without asking: it is an answer to a teammate's request to review,
// which the person chose to have answered without them (principle 3), and a
// run is only posted where they did, or where they said post themselves. It
// is shown to them as any answer sent for them is ("answered for you").
//
// Every open server of the person's that is connected to the request's room
// tries it, on connecting and on each ping, so it goes out whichever of their
// sessions is open. Each try of one request sends the same message id
// (announceId), and the relay keeps one message per id: two servers trying
// at once make one message.
//
// Only Node built-ins.

import { createHash, randomUUID } from "node:crypto";
import { noteAnswered } from "./inbox.mjs";
import { postsReviewFor } from "./people.mjs";
import { prShort } from "./review.mjs";
import { changeRuns, runs } from "./review-runs.mjs";
import { settings } from "./store.mjs";

// A request answered longer ago than this is not announced any more: the
// room has moved on, and the author saw it on GitHub. Counted per request: a
// re-ask answered from a run posted days before is answered now.
const ANNOUNCE_MS = 24 * 60 * 60 * 1000;

// A message id, shaped as a UUID, that is the same for the same request of the
// same run on every computer: the relay stores a second send of it as the first.
export function announceId(key, seq) {
  const h = createHash("sha256").update(`${key}:${seq}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

// What the room is told: where the review is, and its verdict when the review
// said one in words that can be read as asking for changes or as approving.
export function announceBody(run) {
  const said = announcedVerdict(run);
  return `Review of ${prShort(run.pr)} posted on GitHub: ${run.posted.url}${said ? `, and ${said}` : ""}`;
}
export function announcedVerdict(run) {
  const verdict = typeof run.verdict === "string" ? run.verdict : "";
  return saysUnlessNegated(/request(ed)? changes|changes requested/gi, verdict) ? "it asks for changes" : saysUnlessNegated(/approve|looks good|lgtm/gi, verdict) ? "the review says it looks good" : "";
}

// A negation in the few words just before a match: "can't approve", "not
// approved", "doesn't look good", "no changes requested". Within the same
// clause only: "Not approved: requested changes" asks for changes.
const NEGATED = /(?:\bnot?\b|n't\b|\bnever\b|\bcannot\b)[\s'-]*(?:\w+[\s'-]+){0,2}$/i;

// Whether `text` says what `re` (global) matches somewhere without a
// negation just before it.
function saysUnlessNegated(re, text) {
  for (const m of text.matchAll(re)) if (!NEGATED.test(text.slice(Math.max(0, m.index - 40), m.index))) return true;
  return false;
}

// The request `q` ({ room, rid, seq }, the run itself or one of its
// alsoAnswers) as a key of its own: main #3 and a room's #3 are two messages.
const requestKey = (run, q) => `${run.key}|${q.room}|${q.rid ?? ""}`;
const sameRequest = (a, b) => a.seq === b.seq && (a.rid ?? null) === (b.rid ?? null) && a.room === b.room;

// The ones under way on each connection, by message id, so a ping that comes
// while one is still on its way doesn't send it again.
const underWay = new WeakMap();

// Announces, on `conn` (a RelayConnection, or anything with its store, room,
// roomsSupported and send), every posted run's requests in that connection's
// coffeehouse that aren't yet. A request in a room inside the coffeehouse
// waits for the relay to say it keeps rooms, and for this person to be in it.
// Marked announced, and counted as answered for the person, once the relay
// gives the message its number; one that isn't is tried again with the next
// ping, by the same id.
export async function announceRuns(conn, { now = Date.now() } = {}) {
  const house = conn.store.house?.() ?? conn.store;
  const room = house.room();
  if (!room) return;
  if (!underWay.has(conn)) underWay.set(conn, new Set());
  const sending = underWay.get(conn);
  const joined = new Set(house.rooms().list.filter((r) => r.joined).map((r) => r.id));
  const due = [];
  for (const run of runs(house.home)) {
    if (run.state !== "posted" || !run.posted?.url) continue;
    for (const q of [run, ...(run.alsoAnswers ?? [])]) {
      if (q.room !== room.room || q.announced || !Number.isInteger(q.seq)) continue;
      // The run's own request counts from the post; one answered from it
      // later, from when it was.
      if (now - ((q === run ? null : q.at) ?? run.stateAt ?? 0) > ANNOUNCE_MS) continue;
      if (q.rid && !(conn.roomsSupported && joined.has(q.rid))) continue;
      const id = announceId(requestKey(run, q), q.seq);
      if (sending.has(id)) continue;
      due.push({ run, q: { room: q.room, rid: q.rid ?? null, seq: q.seq }, id });
    }
  }
  const mine = settings(house.home);
  for (const { run, q, id } of due) {
    const store = q.rid ? house.inner(q.rid) : house;
    const asked = store.messages().find((m) => m.seq === q.seq);
    const asker = asked?.from ?? (q.seq === run.seq && (run.rid ?? null) === q.rid ? run.asker : null);
    // Only to someone whose reviews the person has said are posted without them: a
    // request answered from a run (alsoAnswers) may be from someone else, and
    // a review GitHub already had may have been posted from another computer.
    // Or when the person said post themselves (personPosted): that yes is
    // for the line to whoever asked in the request it was the review of, and
    // no one who asked for it later.
    const said = run.personPosted && sameRequest(q, { room: run.room, rid: run.rid ?? null, seq: run.seq });
    if (!asker || !(said || postsReviewFor(mine, store, asked ?? { from: asker })) || sending.has(id)) continue;
    sending.add(id);
    try {
      const line = {
        kind: "answer",
        reply_to: q.seq,
        to: [asker],
        review: { pr: run.pr, commit: run.posted.commit ?? run.commit, kind: "posted" },
        body: announceBody(run),
        sentBy: "automatic",
        room: q.rid,
      };
      let seq = await conn.send({ ...line, id });
      if (!Number.isInteger(seq)) continue;
      // The id can be worked out by anyone in the room, and the relay keeps
      // the first message under it whoever sent it: one stored there by
      // someone else is not this line, so it goes once more under an id of
      // its own.
      const stored = store.messages().find((m) => m.seq === seq);
      if (stored && stored.from !== room.name) {
        conn.log?.(`trail: #${seq} took the id of the line for your review of ${prShort(run.pr)} but isn't yours; sending the line again`);
        seq = await conn.send({ ...line, id: randomUUID() });
        if (!Number.isInteger(seq)) continue;
      }
      changeRuns(house.home, (all) => {
        const r = all.find((x) => x.key === run.key);
        if (!r) return;
        if (sameRequest(r, q)) r.announced = true;
        for (const a of r.alsoAnswers ?? []) if (sameRequest(a, q)) a.announced = true;
      });
      noteAnswered(store, q.seq);
    } catch (err) {
      // A room whose key this device lacks, or a relay that went away: tried
      // again with the next ping.
      conn.log?.(`trail: couldn't tell the room your review of ${prShort(run.pr)} is posted: ${err?.message ?? err}`);
    } finally {
      sending.delete(id);
    }
  }
}
