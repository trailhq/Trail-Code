// A shared session opened with the one-time code from its page: Trail trades
// the code for a token, kept in visits.json, and the token opens that one
// session for as long as its person is let in, live or ended. Trail is asked
// afresh each time, and answers with what opens the session and a pass, good
// for minutes, that the relay lets them in with. Neither is written down,
// logged or said, and a request with a code, a token or a pass in it follows
// no redirect.

import { resolveInvite } from "./codes.mjs";
import { decrypt } from "./crypto.mjs";
import { NO_ACCESS, isClosedLine } from "./live-share.mjs";
import { fetchCode } from "./relay-client.mjs";
import { BUILT_IN_RELAY } from "./relays.mjs";
import { openSnapshot } from "./share.mjs";
import { isPlainName } from "./store.mjs";

const TRAIL = "https://team.trailhq.com";
// TRAIL_TEST_SERVER is for tests, and only ever this machine.
const HERE = /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?\/*$/;
export const trailServer = (env = process.env) => (HERE.test(env.TRAIL_TEST_SERVER ?? "") ? env.TRAIL_TEST_SERVER.replace(/\/+$/, "") : TRAIL);

export const USED_CODE = "That code was used already, or is more than 15 minutes old. Copy a new prompt from the session's page.";
const EXPIRED = "this shared session expired";

// `gone`: asking again won't help. The rest may pass.
const failure = (message, more = {}) => Object.assign(new Error(message), more);

async function ask(url, { body, token = null }) {
  let res;
  try {
    res = await fetch(url, { method: "POST", redirect: "error", signal: AbortSignal.timeout(15_000), headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) }, body: JSON.stringify(body) });
  } catch {
    throw failure("Trail didn't answer; try again in a moment");
  }
  const said = await res.json().catch(() => null);
  if (res.ok && said && typeof said === "object") return said;
  // Trail has one refusal. Anything else, like a proxy's 403 or a 404 of a
  // server that doesn't know the address, says nothing of this session.
  throw failure(res.status === 429 ? "Trail was asked too often; try again in a minute" : `Trail answered ${res.status}; try again in a moment`, { refused: res.status === 404 && said?.code === "not_found" });
}

const text = (v) => (typeof v === "string" && v ? v : null);
const time = (v) => {
  const at = typeof v === "number" ? v : Date.parse(v);
  return Number.isFinite(at) ? at : null;
};

// { url, id, token }: what is kept of it.
export async function claimCode(code, server = trailServer()) {
  let said;
  try {
    said = await ask(`${server}/api/cli/shared/claim`, { body: { code } });
  } catch (err) {
    throw err.refused ? failure(USED_CODE, { gone: true }) : err;
  }
  if (!text(said.token) || !text(said.id)) throw failure("Trail's answer couldn't be read");
  return { url: server, id: said.id, token: said.token };
}

// What a pass says of whoever holds it. The relay checks it, not this.
function claimsOf(pass) {
  try {
    const said = JSON.parse(Buffer.from(String(pass).split(".")[1], "base64url").toString("utf8"));
    return said && typeof said === "object" ? said : {};
  } catch {
    return {};
  }
}

// Opens it now, for a few minutes: { parts, pass, passEnds, live, endsAt,
// keptUntil, by, name, owner, can }. parts is the invite its code opens, the
// page's key in it. Throws with `gone` when this person can't open it.
// relayUrl: the relay it is on, once that is known.
export async function openShared({ url, token }, { relayUrl = null } = {}) {
  let said;
  try {
    said = await ask(`${url}/api/cli/shared/open`, { body: {}, token });
  } catch (err) {
    throw err.refused ? failure(NO_ACCESS, { gone: true }) : err;
  }
  const [endsAt, keptUntil] = [time(said.ends_at), time(said.kept_until)];
  const { name, room, owner } = claimsOf(said.pass);
  if (!text(said.code) || !text(said.pass) || endsAt === null || keptUntil === null) throw failure("Trail's answer couldn't be read");
  if (!isPlainName(name)) throw failure("Trail didn't say what your user goes by there");
  let parts;
  try {
    parts = await resolveInvite(said.code, { fetchCode, defaultRelay: relayUrl ?? process.env.COFFEEHOUSE_RELAY_URL ?? BUILT_IN_RELAY });
  } catch (err) {
    // Said without what the invite or the code was.
    // The relay closed it, whatever Trail still has of it: that is its end.
    if (!err.transient && isClosedLine(err.message)) throw failure(err.message, { gone: true });
    if (err.transient) throw failure("the relay didn't answer; try again in a moment");
    throw failure(/ (?:closed|expired)$/.test(err.message) ? OVER : "what Trail has of this shared session doesn't open it");
  }
  if (parts.room !== room || !parts.snapshotKey) throw failure("what Trail has of this shared session doesn't open it");
  return { parts, pass: said.pass, live: said.live === true, endsAt, keptUntil, by: text(said.by), title: text(said.title), name, owner: owner === true, can: said.can === "full" || said.can === "suggest" ? said.can : null };
}

const OVER = "it was closed, or its time is up";
// The relay keeps a page of 1.9 MB, sealed; a link can name another relay.
const MAX_SEALED = 4 * 1024 * 1024;
// 10,000 messages of 64 KB at most, though the relay keeps far less.
const MAX_MESSAGES = 128 * 1024 * 1024;

export async function bodyOf(res, max = MAX_SEALED) {
  const parts = [];
  let size = 0;
  for await (const part of res.body) {
    size += part.length;
    if (size > max) throw new Error("it is too big to be a shared session");
    parts.push(part);
  }
  return JSON.parse(Buffer.concat(parts).toString("utf8"));
}

async function readRelay({ parts, pass }, what, max) {
  let res;
  try {
    res = await fetch(new URL(`/rooms/${parts.room}/${what}`, parts.relayUrl), { redirect: "error", headers: { "X-Coffeehouse-Pass-Token": pass }, signal: AbortSignal.timeout(60_000) });
  } catch {
    throw failure("the relay didn't answer; try again in a moment");
  }
  const why = res.status === 410 ? await res.text().catch(() => "") : null;
  if (why !== null && isClosedLine(why)) throw failure(why, { gone: true });
  if (res.status === 404 || res.status === 410) throw failure(OVER);
  if (!res.ok) throw failure(res.status === 401 ? "the relay didn't take your user's pass; try again in a moment" : `the relay answered ${res.status}`);
  try {
    return await bodyOf(res, max);
  } catch {
    // Cut off on its way, or not what a relay sends: never taken for all of it.
    throw failure("it didn't come through whole; try again in a moment");
  }
}

// The page as it was last sealed: { snapshot, ended, keptUntil }.
export async function readPage(opened) {
  const said = await readRelay(opened, "snapshot", MAX_SEALED);
  let snapshot;
  try {
    snapshot = await openSnapshot(said.data, opened.parts.snapshotKey);
  } catch {
    throw failure("its page doesn't open with the key it was shared with");
  }
  return { snapshot, ended: said.ended === true, keptUntil: time(said.keptUntil) ?? opened.keptUntil };
}

// What was said and done in it, once it ended: as roomMessage gives them.
export async function readMessages(opened) {
  const { messages } = await readRelay(opened, "messages", MAX_MESSAGES);
  if (!Array.isArray(messages)) throw failure("it didn't come through whole; try again in a moment");
  const { key, room } = opened.parts;
  return (await Promise.all(messages.map((m) => roomMessage(m, key, room)))).filter(Boolean).sort((a, b) => a.seq - b.seq);
}

// One message of the room as its page reads it, or null when it isn't one:
// who sent it, by the relay, has to be the name sealed inside. owner: written
// by whoever shared the session, in a browser and not in the session.
async function roomMessage(frame, key, room) {
  if (!frame || typeof frame.payload !== "string" || !Number.isInteger(frame.seq) || frame.room !== undefined) return null;
  let body;
  try {
    body = await decrypt(key, frame.payload, room);
  } catch {
    return null;
  }
  if (!body || body.from !== frame.from || typeof body.kind !== "string" || typeof body.body !== "string") return null;
  return { seq: frame.seq, from: String(frame.from), ts: Number.isFinite(frame.ts) ? frame.ts : Date.now(), kind: body.kind, body: body.body, reply_to: Number.isInteger(body.reply_to) ? body.reply_to : null, ...(frame.owner === true && { owner: true }) };
}

// The passes a connection to it lives on (relay-client.mjs): `next` opens it
// afresh. The first is one just opened, where there is one.
const justOpened = new Map(); // room -> { opened, at }
const FRESH_MS = 30_000;
export const keepOpened = (opened) => void justOpened.set(opened.parts.room, { opened, at: Date.now() });
export function passesFor({ url, token }, { room, relayUrl }) {
  return {
    async next() {
      const had = justOpened.get(room);
      justOpened.delete(room);
      const opened = had && Date.now() - had.at < FRESH_MS ? had.opened : await openShared({ url, token }, { relayUrl });
      if (!opened.live) throw failure(EXPIRED, { gone: true });
      return opened;
    },
  };
}
