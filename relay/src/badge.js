// The "who's active" badge a repo can put in its README:
//
//   GET /rooms/:room/badge/:key       -> SVG, e.g. "coffeehouse | 3 active · 9 members"
//   GET /rooms/:room/badge/:key.json  -> the same, for shields.io's endpoint badge
//
// "Active" counts the people with a turn in the last 10 minutes (see
// presence.js), not everyone with a session left open; "members" counts the
// names that have joined the room and not been removed, so people who have
// since left still count. A private room's badge shows only "3 active": its
// size is for its members to know. It shows counts only, never names or
// messages. The key is derived from the
// room token's hash, so only someone with the invite can make the URL, and
// publishing the URL is how a room turns its badge on. The URL can't be turned
// back into the token or the invite.

import { sha256 } from "./protocol.js";

const KEY_LENGTH = 22;

export async function badgeKey(tokenHash) {
  return (await sha256(`unpair-badge:${tokenHash}`)).slice(0, KEY_LENGTH);
}

export function isBadgeKey(key) {
  return typeof key === "string" && key.length === KEY_LENGTH && /^[A-Za-z0-9_-]+$/.test(key);
}

// members is null for a private room, whose badge leaves the count off.
export function badgeMessage(active, members = null) {
  if (members === null) return `${active} active`;
  return `${active} active · ${members} ${members === 1 ? "member" : "members"}`;
}

const GREEN = "#2ea44f";
const GREY = "#9f9f9f";
const LABEL_BG = "#000";

export function badgeJson(active, members = null) {
  return { schemaVersion: 1, label: "coffeehouse", message: badgeMessage(active, members), color: active > 0 ? "2ea44f" : "9f9f9f", labelColor: "000000" };
}

// Roughly Verdana 11px, as shields.io badges use; close enough to size the box.
const textWidth = (text) => Math.round(text.length * 6.6 + 10);

export function badgeSvg(active, members = null) {
  const label = "coffeehouse";
  const message = badgeMessage(active, members);
  const lw = textWidth(label);
  const mw = textWidth(message);
  const w = lw + mw;
  const color = active > 0 ? GREEN : GREY;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="20" role="img" aria-label="${label}: ${message}">
<title>${label}: ${message}</title>
<linearGradient id="s" x2="0" y2="100%"><stop offset="0" stop-color="#bbb" stop-opacity=".1"/><stop offset="1" stop-opacity=".1"/></linearGradient>
<clipPath id="r"><rect width="${w}" height="20" rx="3" fill="#fff"/></clipPath>
<g clip-path="url(#r)"><rect width="${lw}" height="20" fill="${LABEL_BG}"/><rect x="${lw}" width="${mw}" height="20" fill="${color}"/><rect width="${w}" height="20" fill="url(#s)"/></g>
<g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11">
<text x="${lw / 2}" y="15" fill="#010101" fill-opacity=".3">${label}</text><text x="${lw / 2}" y="14">${label}</text>
<text x="${lw + mw / 2}" y="15" fill="#010101" fill-opacity=".3">${message}</text><text x="${lw + mw / 2}" y="14">${message}</text>
</g>
</svg>`;
}

// Fresh on every view: GitHub's image proxy honours this, so the count is live.
export const BADGE_HEADERS = { "Cache-Control": "no-cache, no-store, max-age=0", "Access-Control-Allow-Origin": "*" };
