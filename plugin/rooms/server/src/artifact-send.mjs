// What a shared session published, on its way to its page: each kept file
// (artifact-keep.mjs) sealed with the page's key and put on the relay in
// pieces, then one sealed list of what there is, the only thing the page goes
// by. A version is named there only once all of it is up, so the page never
// reads half of one; until then the last whole one stays, marked as having a
// newer one coming.
//
// <share folder>/artifacts/sent.json: { n, last, files, up }, so a restart
// goes on where it stopped. files: by content, { file, next, pieces }: the id
// the relay knows it by, its next piece and how many there are. up: by
// artifact, the last version that is all there, as listed.

import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { blobFile, keptState } from "./artifact-keep.mjs";
import { sealList, sealPiece } from "./share.mjs";

// A piece before it is sealed (relay/src/artifacts.js, pieceBytes).
export const PIECE = 1_500_000;
const FIRST_WAIT_MS = 2000;
const MAX_WAIT_MS = 60_000;
// A relay from before artifacts is asked again after this: it may be updated
// while the share is open.
const ASK_AGAIN_MS = 10 * 60_000;

const sentFile = (share) => path.join(share.folder, "artifacts", "sent.json");
function readSent(share) {
  try {
    return { n: 0, last: null, files: {}, up: {}, ...JSON.parse(fs.readFileSync(sentFile(share), "utf8")) };
  } catch {
    return { n: 0, last: null, files: {}, up: {} };
  }
}
function saveSent(share, sent) {
  const tmp = `${sentFile(share)}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(sent), { mode: 0o600 });
  fs.renameSync(tmp, sentFile(share));
}

// By room, what this server knows of its relay: { takes, askAt, until, wait,
// closed }.
const relays = new Map();

// One pass: sends what is new, and does nothing when nothing is. Throws when
// the relay can't be reached or has no room; the next passes then wait, 2
// seconds and twice as long each time, up to a minute.
export async function sendArtifacts({ share, api, now = Date.now() }) {
  // A share made before artifacts were shown keeps to what its yes covered.
  if (!share.stream?.withheld || !share.pageKey) return;
  const relay = relays.get(share.room) ?? {};
  relays.set(share.room, relay);
  if (relay.closed || now < (relay.until ?? 0) || !keptState(share).items.length) return;
  try {
    if (relay.takes !== true) {
      if (now < (relay.askAt ?? 0)) return;
      relay.takes = Boolean((await api.config())?.artifacts);
    }
    const said = relay.takes ? await pass(share, api) : "unsupported";
    if (said === "closed") relay.closed = true;
    if (said === "unsupported") Object.assign(relay, { takes: false, askAt: now + ASK_AGAIN_MS });
    if (said === "full") throw new Error("the share is full");
    Object.assign(relay, { until: 0, wait: 0 });
  } catch (err) {
    relay.wait = Math.min(MAX_WAIT_MS, relay.wait ? relay.wait * 2 : FIRST_WAIT_MS);
    relay.until = now + relay.wait;
    throw err;
  }
}

const isUp = (f) => Boolean(f) && f.next >= f.pieces;

async function pass(share, api) {
  const sent = readSent(share);
  for (;;) {
    const { items } = keptState(share);
    note(sent, items);
    const list = items.map((i) => listed(i, sent));
    // Everything named, and everything on its way.
    const keep = [...new Set([...Object.values(sent.files), ...Object.values(sent.up).flatMap((s) => s.files)].map((f) => f.file))].sort();
    const now = createHash("sha256").update(JSON.stringify([list, keep])).digest("hex");
    if (now !== sent.last) {
      const n = sent.n + 1;
      const said = await api.putList({ data: await sealList({ v: 1, n, items: list }, share.pageKey, share.room), keep });
      if (said !== "ok") return said;
      Object.assign(sent, { n, last: now });
      saveSent(share, sent);
    }
    const next = [...items].sort((a, b) => b.last - a.last).flatMap((i) => i.shown?.files ?? []).find((f) => !isUp(sent.files[f.sha]));
    if (!next) return "ok";
    const said = await sendFile(share, api, sent, next.sha);
    if (said !== "ok") return said;
  }
}

// An id for each file to be shown, and none for one that no longer is.
function note(sent, items) {
  const files = {};
  for (const f of items.flatMap((i) => i.shown?.files ?? [])) files[f.sha] = sent.files[f.sha] ?? { file: randomBytes(16).toString("base64url"), next: 0, pieces: Math.max(1, Math.ceil(f.size / PIECE)) };
  sent.files = files;
  const up = {};
  for (const { id, shown } of items) {
    if (!shown) continue;
    if (shown.files.every((f) => isUp(files[f.sha]))) {
      up[id] = { v: shown.v, entry: shown.entry, files: shown.files.map(({ path: name, type, size, sha }) => ({ path: name, type, size, file: files[sha].file, pieces: files[sha].pieces })) };
    } else if (sent.up[id]) up[id] = sent.up[id];
  }
  sent.up = up;
}

function listed(item, sent) {
  const shown = sent.up[item.id];
  const coming = item.state === "ok" && shown?.v !== item.v;
  return { id: item.id, title: item.title.slice(0, 200), v: item.v, at: item.at, state: coming ? "coming" : item.state, ...(shown && { shown }) };
}

// "ok" also when it is no longer wanted: the next look at the list decides.
async function sendFile(share, api, sent, sha) {
  const wanted = () => keptState(share).items.some((i) => i.shown?.files.some((f) => f.sha === sha));
  let data;
  try {
    data = fs.readFileSync(blobFile(share, sha));
  } catch (err) {
    if (!wanted()) return "ok";
    throw err;
  }
  const f = sent.files[sha];
  while (f.next < f.pieces) {
    if (!wanted()) return "ok";
    const n = f.next;
    const said = await api.putPiece(f.file, n, await sealPiece(data.subarray(n * PIECE, (n + 1) * PIECE), share.pageKey, { room: share.room, file: f.file, n, of: f.pieces }));
    if (said !== "ok") return said;
    f.next = n + 1;
    saveSent(share, sent);
  }
  return "ok";
}
