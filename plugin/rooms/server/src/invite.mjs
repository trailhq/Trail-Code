// An invite carries everything a teammate's Claude needs to join a room:
// the relay URL, the room id, the room token (lets you connect) and the
// message key (lets you read). The relay only ever sees the token's hash and
// never the key, so share invites only by direct message.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const PREFIX = "up1.";

// Invite codes (see codes.mjs): 16 characters of Crockford base32, shown
// in fours, like K7QM-4XPA-9RTW-HD3F.
export const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

export function format(sixteen) {
  return sixteen.match(/.{4}/g).join("-");
}

// The 16 characters of a code as typed, or null: case, spaces and dashes
// don't matter, I and L read as 1 and O as 0.
export function canonical(text) {
  const chars = text.replace(/[\s-]/g, "").toUpperCase().replace(/[IL]/g, "1").replace(/O/g, "0");
  if (chars.length !== 16) return null;
  for (const c of chars) if (!ALPHABET.includes(c)) return null;
  return chars;
}

// The ways an invite has been sent: Trail's join command; Coffeehouse's, in
// invites from before rooms came to Trail; the slash command of either; and
// a link to a /join page, with the invite after #. People keep these in their
// chats, so each goes on working. The full up1. invite is known anywhere. The
// room pane knows the same ones (hooks/room.tsx): change the two together.
const LONG = /(?<![A-Za-z0-9_-])(up1\.[A-Za-z0-9_-]+)/;
const JOIN_RUN = /(?:(?:@trailhq\/(?:trail-code|coffeehouse)(?:@[\w.-]+)?|\btrail)\s+join|\/(?:trail|coffeehouse):join)\s+([^\s`]+)/;
const JOIN_LINK = /https?:\/\/[^\s<>|]+\/j(?:oin)?#([^\s<>|]+)/;

// The one-time code a shared session's page gives someone it was shared with
// (shared-open.mjs), in whatever they pasted, or null.
const ONCE = /(?<![0-9A-Za-z-])TRS(?:-[0-9A-Za-z]{4}){4}(?![0-9A-Za-z-])/i;
export const onceCode = (text) => ONCE.exec(String(text ?? ""))?.[0].toUpperCase() ?? null;

// The invite in what the person pasted, with or without the sentence it came
// in: what follows join, or the # of a link. Anything else comes back trimmed.
export function inviteIn(text) {
  const input = String(text ?? "").trim();
  return (LONG.exec(input) ?? JOIN_RUN.exec(input) ?? JOIN_LINK.exec(input))?.[1] ?? input;
}

// One code from what the person pasted (see inviteIn): a bare code, a relay
// and a code (relay.example.com/CODE, with or without its scheme), or a link
// that carries the code after # (with the relay first for a room that isn't
// on the built-in relay: /join#relay.example.com/CODE).
export function parseCode(text) {
  let input = inviteIn(text);
  // Slack wraps a pasted link in <...>, with |label after it when the link
  // has one, and a sentence can end straight after the link or the code.
  const trailing = /[.,;:!?)\]'"]+$/;
  input = input.replace(trailing, "");
  const wrapped = /^<([^>|]+)(?:\|[^>]*)?>$/.exec(input);
  if (wrapped) input = wrapped[1].trim().replace(trailing, "");
  if (!input) return null;
  let relayUrl = null;
  const hash = input.lastIndexOf("#");
  let candidate = hash >= 0 ? input.slice(hash + 1) : input;
  const m = /^(https?:\/\/)?([A-Za-z0-9.-]+(?::\d{1,5})?)\/([^/]+)$/.exec(candidate);
  if (m && (m[2].includes(".") || m[2].includes(":") || m[2] === "localhost")) {
    // A relay on this machine is plain http, even with its scheme cut off.
    const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(m[2]);
    relayUrl = `${m[1] ?? (local ? "http://" : "https://")}${m[2].toLowerCase()}`;
    candidate = m[3];
  }
  const sixteen = canonical(candidate);
  return sixteen ? { code: format(sixteen), relayUrl } : null;
}

// Where a repo publishes its room, so that everyone working in it is offered
// the same room, and the relay its new rooms use, { "relay": "https://..." }.
// The room is published by its code, the same 16 characters a teammate is
// sent, with the relay in front and the room's id beside it:
//   { "name": "Checkout team", "room": "<id>", "code": "relay.example.com/K7QM-4XPA-9RTW-HD3F" }
// The relay and the room id are read without asking anyone, so whether this
// person is in the room, and which relay it's on, is known offline; the code
// is looked up only to join. Older repos publish the whole invite instead,
// { "invite": "up1..." }, which is still read, and is what's written for a
// relay that keeps no codes. "name" is what the room is called wherever it's
// offered or listed; without one, the repo's folder name is shown, as older
// versions do. Committing a code or an invite shares the room with everyone
// who can read the repo, which is the point; keep it out of repos you
// wouldn't share the room with.
//
// Read in this order. New repos publish .coffeehouse.json at their root,
// where any coding agent's session finds it. .claude/coffeehouse.json came
// first, and was .claude/unpair.json when Coffeehouse was called unpair;
// repos that published those keep working.
export const REPO_ROOM_FILES = [".coffeehouse.json", path.join(".claude", "coffeehouse.json"), path.join(".claude", "unpair.json")];

function readRoomFile(projectDir, file) {
  try {
    return JSON.parse(fs.readFileSync(path.join(projectDir, file), "utf8"));
  } catch {
    return null;
  }
}

export function encodeInvite({ relayUrl, room, token, key }) {
  for (const [field, value] of Object.entries({ relayUrl, room, token, key })) {
    if (typeof value !== "string" || value.length === 0) throw new Error(`invite is missing ${field}`);
  }
  const json = JSON.stringify({ u: relayUrl, r: room, t: token, k: key });
  return PREFIX + Buffer.from(json, "utf8").toString("base64url");
}

export function decodeInvite(invite) {
  const text = String(invite ?? "").trim();
  if (!text.startsWith(PREFIX)) {
    throw new Error(`that doesn't look like a Trail invite (it should start with ${PREFIX})`);
  }
  let parsed;
  try {
    parsed = JSON.parse(Buffer.from(text.slice(PREFIX.length), "base64url").toString("utf8"));
  } catch {
    throw new Error("the invite is damaged; ask for it again and paste it whole");
  }
  const { u, r, t, k } = parsed;
  if (![u, r, t, k].every((v) => typeof v === "string" && v.length > 0)) {
    throw new Error("the invite is incomplete; ask for it again and paste it whole");
  }
  if (!relayUrlOrNull(u)) throw new Error("the invite's relay address isn't an https address, so joining would send the room's credentials unencrypted; ask for an invite to an https relay");
  return { relayUrl: u, room: r, token: t, key: k };
}

// The room a repo publishes (see REPO_ROOM_FILES): its relayUrl and room,
// the file it came from and the room's name (roomName, null without one),
// and how to join it: `invite`, the text to give the join tool (the code
// with its relay, or the older up1. invite). An up1. invite also gives the
// room's token and key; a code gives `code`, and is looked up only to join.
// Null when there is none or it isn't well formed. The file comes from the
// repo, so only a well-formed code or a decodable invite is passed on, and
// its name only as a cleaned label (see cleanLabel).
export function repoInvite(projectDir) {
  for (const file of REPO_ROOM_FILES) {
    const parsed = readRoomFile(projectDir, file);
    // A file that only names a relay (see repoRelayFrom) doesn't hide a later
    // file's room.
    if (parsed?.invite === undefined && parsed?.code === undefined) continue;
    const roomName = cleanLabel(typeof parsed.name === "string" ? parsed.name : "") || null;
    if (parsed.code !== undefined) {
      const published = publishedCode(parsed);
      if (published) return { ...published, file, roomName };
      // A code that can't be read doesn't hide a good invite beside it.
      if (parsed.invite === undefined) return null;
    }
    const invite = typeof parsed.invite === "string" ? parsed.invite.trim() : "";
    if (!/^up1\.[A-Za-z0-9_-]+$/.test(invite)) return null;
    try {
      return { invite, file, roomName, ...decodeInvite(invite) };
    } catch {
      return null;
    }
  }
  return null;
}

// A published code: it must name its relay (https, or plain http on this
// machine) and sit beside its room's id. Null otherwise.
export function publishedCode({ code, room }) {
  if (typeof code !== "string" || typeof room !== "string" || !ROOM_ID.test(room)) return null;
  const parsed = parseCode(code);
  const relayUrl = parsed?.relayUrl ? relayUrlOrNull(parsed.relayUrl) : null;
  if (!relayUrl) return null;
  const invite = codeForRepo(relayUrl, parsed.code);
  return invite && { invite, code: parsed.code, relayUrl, room };
}

// The same room ids the relay takes (relay/src/protocol.js).
const ROOM_ID = /^[a-z0-9]{16,64}$/;

// A code as a repo file holds it, and as the join tool takes it: the relay's
// host in front (its scheme too when it isn't https, a relay on this
// machine), so the code is looked up where the room is. Null for a relay
// served under a path, which a code can't name: such a repo publishes the
// up1. invite.
export function codeForRepo(relayUrl, code) {
  let url;
  try {
    url = new URL(relayUrl);
  } catch {
    return null;
  }
  if (url.pathname.replace(/\/+$/, "") !== "") return null;
  return `${url.protocol === "https:" ? url.host : `${url.protocol}//${url.host}`}/${code}`;
}

// A label as the agent may see it: what a room's member typed, so plain
// characters only, on one line, at most 60.
export function cleanLabel(text) {
  return String(text ?? "")
    .replace(/[^\w ./'@:#();,!?-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
}

// The relay a repo names for new rooms, and the file it names it in, so a
// team gets its own relay without everyone setting COFFEEHOUSE_RELAY_URL.
// Only an http(s) URL without a user name or password is taken; a file
// without one doesn't hide a later file's. It decides only where new rooms
// are made: an invite carries its own relay, and nothing signed in for one
// relay is sent to another.
function repoRelayFrom(projectDir) {
  for (const file of REPO_ROOM_FILES.slice(0, 2)) {
    const url = relayUrlOrNull(readRoomFile(projectDir, file)?.relay);
    if (url) return { url, file };
  }
  return null;
}

// A relay on this machine, for local testing, may use plain http.
const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

// A relay address, or null when it isn't one to connect to. Only https: over
// plain http, the room token and member secret would cross the network
// unencrypted.
export function relayUrlOrNull(value) {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > 2048) return null;
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  const local = url.protocol === "http:" && LOCAL_HOSTS.includes(url.hostname);
  if ((url.protocol !== "https:" && !local) || url.username || url.password || url.search || url.hash) return null;
  return url.href.replace(/\/+$/, "");
}

// Where start makes a new room, and why: COFFEEHOUSE_RELAY_URL (or the
// older UNPAIR_RELAY_URL), else the relay the repo names (the source is then
// that file), else the built-in relay.
export function newRoomRelay({ env = process.env, projectDir, builtIn }) {
  const fromEnv = env.COFFEEHOUSE_RELAY_URL || env.UNPAIR_RELAY_URL;
  if (fromEnv) return { url: fromEnv, source: env.COFFEEHOUSE_RELAY_URL ? "COFFEEHOUSE_RELAY_URL" : "UNPAIR_RELAY_URL" };
  const fromRepo = projectDir ? repoRelayFrom(projectDir) : null;
  if (fromRepo) return { url: fromRepo.url, source: fromRepo.file };
  return { url: builtIn, source: "built-in" };
}

// Where a README badge leads by default: the site's /open page, whose one
// button opens Claude Code in the visitor's clone of the repo (a claude-cli://
// deep link; GitHub strips those from READMEs, so the badge needs a page).
// COFFEEHOUSE_SITE_URL points it at another deployment of the site.
export const DEFAULT_SITE_URL = "https://coffeehouse.trailhq.com";

export function siteUrl(env = process.env) {
  const own = env.COFFEEHOUSE_SITE_URL?.trim();
  return (own && /^https?:\/\//.test(own) ? own : DEFAULT_SITE_URL).replace(/\/+$/, "");
}

// "owner/name" from a GitHub remote URL (https or ssh), or null.
export function githubRemoteRepo(remote) {
  const m = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(String(remote ?? "").trim());
  return m && ![m[1], m[2]].some((p) => p === "." || p === "..") ? `${m[1]}/${m[2]}` : null;
}

// What an invite puts before its code to name the room's relay: nothing for
// the built-in relay, else its host and a slash (its whole origin when it is
// plain http, which only a relay on this machine is).
export function relayPrefix(relayUrl, builtIn) {
  const origin = (u) => {
    try {
      return new URL(u).origin;
    } catch {
      return null;
    }
  };
  const relay = origin(relayUrl);
  if (!relay || relay === origin(builtIn)) return "";
  return `${relay.startsWith("http://") ? relay : relay.replace(/^https:\/\//, "")}/`;
}

// The link a teammate is sent: the site's /join page, with the code after #,
// where no server or link preview sees it. The page opens the invite in the
// browser to say who it's from and where. Only for a room on the built-in
// relay, which that site serves, or when COFFEEHOUSE_SITE_URL names a site:
// a team on a relay of its own gets null, and so a join command that needs
// nothing of ours, which plugins of any version take. A link for a room on
// another relay names that relay before the code, so the page asks it.
export function inviteLink(code, relayUrl, { builtIn, env = process.env } = {}) {
  const where = relayPrefix(relayUrl, builtIn);
  if (where && !env.COFFEEHOUSE_SITE_URL?.trim()) return null;
  return `${siteUrl(env)}/join#${where}${code}`;
}

// "owner/name" as a GitHub repo is named, or false.
export function isRepoSlug(text) {
  const m = /^([\w.-]+)\/([\w.-]+)$/.exec(String(text ?? ""));
  return Boolean(m) && ![m[1], m[2]].some((p) => p === "." || p === "..");
}

export function badgeLink(repo, env = process.env) {
  return `${siteUrl(env)}/open?repo=${repo}`;
}

// The URL of a room's "N online" badge (relay/src/badge.js). Derived from the
// room token's hash, so it can be published without giving away the invite.
// After a rotation the relay pins the key it had (badgeKey, from its room
// frame), so published badges keep working with the new token.
export function badgeUrl({ relayUrl, room, token, badgeKey = null }) {
  const hash = (text) => createHash("sha256").update(text).digest("base64url");
  const key = typeof badgeKey === "string" && /^[A-Za-z0-9_-]{22}$/.test(badgeKey) ? badgeKey : hash(`unpair-badge:${hash(token)}`).slice(0, 22);
  return `${relayUrl.replace(/\/+$/, "")}/rooms/${room}/badge/${key}`;
}
