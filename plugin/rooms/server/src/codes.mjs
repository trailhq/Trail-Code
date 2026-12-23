// Short invite codes, like K7QM-4XPA-9RTW-HD3F: 16 characters of Crockford
// base32, 80 bits. A code stands in for the long up1. invite.
//
// The member who makes a code uploads two things to the room's relay: the
// code's lookup and the invite sealed under a key. Both come from one scrypt
// call on the code (64 bytes: the first half is the lookup, the second the
// key), so whoever holds the lookups pays scrypt for every guess, never a
// fast hash. Whoever has the code fetches the sealed copy by lookup and opens
// it here. The relay never sees the code.

import { scrypt as scryptCb } from "node:crypto";
import { promisify } from "node:util";
import { decrypt, encrypt } from "./crypto.mjs";
import { ALPHABET, canonical, cleanLabel, decodeInvite, format, isRepoSlug, parseCode } from "./invite.mjs";
import { isPlainName, sameRelay } from "./store.mjs";
import { repoKeyOf } from "./repo.mjs";

export { parseCode };

const scrypt = promisify(scryptCb);

const SEAL_CONTEXT = "coffeehouse-code";
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export function newCode() {
  const bytes = new Uint8Array(10);
  globalThis.crypto.getRandomValues(bytes);
  // 80 bits, five at a time.
  let bits = 0n;
  for (const b of bytes) bits = (bits << 8n) | BigInt(b);
  let out = "";
  for (let i = 15; i >= 0; i--) out += ALPHABET[Number((bits >> BigInt(i * 5)) & 31n)];
  return format(out);
}

function sixteenOf(code) {
  const sixteen = canonical(code);
  if (!sixteen) throw new Error("that isn't an invite code");
  return sixteen;
}

// The lookup and the sealing key, from one scrypt call. The salt is fixed:
// the lookup must be the same for everyone who has the code.
async function codeKeys(code) {
  const both = Buffer.from(await scrypt(sixteenOf(code), SEAL_CONTEXT, 64, SCRYPT));
  return { lookup: both.subarray(0, 32).toString("base64url"), key: both.subarray(32).toString("base64url") };
}

export async function codeLookup(code) {
  return (await codeKeys(code)).lookup;
}

// A 32-byte AES key from a low-entropy secret, salted so each secret's key
// must be guessed on its own.
export async function wrapKey(secret, salt) {
  return Buffer.from(await scrypt(secret, salt, 32, SCRYPT)).toString("base64url");
}

// `by`: the name of the member who made the code, so whoever joins with it
// knows who invited them (their first hello can go to that person). `house`:
// where the seat is, as the site's /join page shows it ("owner/name" for a
// GitHub repo, else the room's name), and `github`: that repo, for the
// page's Open in Codex. All sealed with the rest, so the relay never sees
// them, and a client from before them reads the invite as it always did.
// `snapshotKey`: for a shared session's coffeehouse, the key its page's
// snapshot opens with, so the short code alone opens the page; `expiresAt`:
// when that coffeehouse ends, if it ends by itself.
export async function sealInvite(code, invite, { by = null, house = null, github = null, snapshotKey = null, expiresAt = null } = {}) {
  const { key } = await codeKeys(code);
  const { relayUrl, room, token, key: roomKey, ticket } = invite;
  const label = cleanLabel(house);
  // x: a private room's one-time ticket, which the joiner redeems.
  return encrypt(
    key,
    { u: relayUrl, r: room, t: token, k: roomKey, ...(ticket && { x: ticket }), ...(isPlainName(by) && { b: by }), ...(label && { h: label }), ...(isRepoSlug(github) && { g: github }), ...(typeof snapshotKey === "string" && snapshotKey && { s: snapshotKey }), ...(Number.isFinite(expiresAt) && { e: expiresAt }) },
    SEAL_CONTEXT,
  );
}

export async function openInvite(code, sealed) {
  let opened;
  try {
    opened = await decrypt((await codeKeys(code)).key, sealed, SEAL_CONTEXT);
  } catch {
    throw new Error("this code doesn't open the invite");
  }
  const { u, r, t, k, x, b, h, g, s, e } = opened ?? {};
  if (![u, r, t, k].every((v) => typeof v === "string" && v.length > 0)) throw new Error("this code doesn't open the invite");
  // by, house: what a member's client wrote, so only plain text is kept.
  const house = typeof h === "string" ? cleanLabel(h) : "";
  return {
    relayUrl: u,
    room: r,
    token: t,
    key: k,
    ...(typeof x === "string" && x.length > 0 && { ticket: x }),
    ...(isPlainName(b) && { by: b }),
    ...(house && { house }),
    ...(isRepoSlug(g) && { github: g }),
    ...(typeof s === "string" && /^[A-Za-z0-9_-]{43}$/.test(s) && { snapshotKey: s }),
    ...(Number.isFinite(e) && { expiresAt: e }),
  };
}

// A public room's invite in the repo directory, sealed under the repo's
// first commit. Anyone who knows that commit can open it: a clone, a fork,
// or the relay if it learns the commit. That is the point of a public room;
// a private room lists no invite.
const REPO_CONTEXT = "coffeehouse-repo";

export async function sealForRepo(commit, invite) {
  const { relayUrl, room, token, key: roomKey } = invite;
  return encrypt(await wrapKey(commit, repoKeyOf(commit)), { u: relayUrl, r: room, t: token, k: roomKey }, REPO_CONTEXT);
}

export async function openFromRepo(commit, sealed) {
  let opened;
  try {
    opened = await decrypt(await wrapKey(commit, repoKeyOf(commit)), sealed, REPO_CONTEXT);
  } catch {
    throw new Error("this repo's entry can't be opened here");
  }
  const { u, r, t, k } = opened ?? {};
  if (![u, r, t, k].every((v) => typeof v === "string" && v.length > 0)) throw new Error("this repo's entry can't be opened here");
  return { relayUrl: u, room: r, token: t, key: k };
}

// What join does with what the user pasted: an up1. invite is decoded
// as before; a code is looked up on the one relay it names, else this
// folder's default relay, and opened here. The room inside must be on the
// relay that was asked: a code can't send this member's credentials to a
// server the person never chose (design principle 5).
export async function resolveInvite(text, { fetchCode, defaultRelay }) {
  const input = String(text ?? "").trim();
  if (input.startsWith("up1.")) return decodeInvite(input);
  const parsed = parseCode(input);
  if (!parsed) throw new Error("that isn't an invite: paste the invite link, the code (like K7QM-4XPA-9RTW-HD3F) or the up1. text");
  const relay = parsed.relayUrl ?? defaultRelay;
  let sealed;
  try {
    sealed = await fetchCode(relay, await codeLookup(parsed.code));
  } catch (err) {
    // transient: worth trying again later (see fetchCode).
    if (err?.fromRelay) throw Object.assign(new Error(err.message), { transient: err.transient === true });
    throw Object.assign(new Error(`couldn't reach ${relay} to look up the code`), { transient: true });
  }
  if (!sealed) throw new Error(`no invite with that code on ${relay}: check it, or ask for a new one`);
  const invite = await openInvite(parsed.code, sealed);
  if (!sameRelay(invite.relayUrl, relay)) throw new Error("that code's room is on another relay, so it wasn't used");
  return invite;
}

// The same for a join that may be of a shared session. Its code is joined from
// any folder, so where the folder's repo names a relay of its own (repoRelay)
// a code that relay doesn't have is also looked for on the built-in one, the
// one a code with no relay in front means on the page. Only a shared session
// found there is taken: an ordinary invite is looked for where it always was.
export async function resolveShare(text, { fetchCode, relay, builtIn, repoRelay = false }) {
  try {
    return await resolveInvite(text, { fetchCode, defaultRelay: relay });
  } catch (err) {
    if (!repoRelay || relay === builtIn || parseCode(String(text ?? "").trim())?.relayUrl || !/^no invite with that code/.test(err.message)) throw err;
    const found = await resolveInvite(text, { fetchCode, defaultRelay: builtIn }).catch(() => null);
    if (!found?.snapshotKey) throw err;
    return found;
  }
}
