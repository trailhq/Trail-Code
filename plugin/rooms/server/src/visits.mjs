// The shared sessions this person is visiting: coffeehouses of kind share
// that someone else made, each in a folder of its own under <home>/visits,
// never the project's. Which sessions each belongs to is in
// session-links.mjs.
//
// <home>/visits.json: [{ room, relayUrl, folder, host, topic, name,
// expiresAt, allow, link }]. host is who shared it, name the name this person
// joined under, and allow their "Always allow for this shared session". link
// opens the share's page and holds its code: it goes to the pane and nowhere
// else.

import fs from "node:fs";
import path from "node:path";
import { dropLinks, lastEndedVisit } from "./session-links.mjs";
import { Store, withHomeLock } from "./store.mjs";

const FILE = "visits.json";

export function visits(home) {
  try {
    const list = JSON.parse(fs.readFileSync(path.join(home, FILE), "utf8"));
    return Array.isArray(list) ? list.filter((v) => v && typeof v.room === "string" && typeof v.folder === "string") : [];
  } catch {
    return [];
  }
}

function update(home, fn) {
  withHomeLock(home, "visits.lock", () => {
    const file = path.join(home, FILE);
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(fn(visits(home)), null, 2), { mode: 0o600 });
    fs.renameSync(tmp, file);
  });
}

export function saveVisit(home, visit) {
  update(home, (list) => [...list.filter((v) => v.room !== visit.room), visit]);
}

// The visits still open, the last joined last.
export const openVisits = (home, now = Date.now()) => visits(home).filter((v) => !(Number.isFinite(v.expiresAt) && now >= v.expiresAt));

const same = (a, b) => String(a ?? "").trim().toLowerCase() === String(b).trim().toLowerCase();

// What to call an open visit by as share, so that no other is meant: what it
// is about, or its room where another is about the same.
export function shareOf(home, visit) {
  return openVisits(home).some((v) => v.room !== visit.room && [v.topic, v.host].some((x) => same(x, visit.topic))) ? visit.room : visit.topic;
}

// Which visit a message is for: { visit }, or { why } when that can't be
// told. share is what it is about, whose it is, or its room.
export function pickVisit(home, share, now = Date.now()) {
  const open = openVisits(home, now);
  const over = open.length ? null : lastEndedVisit(home, now);
  if (over) return { why: `Not sent: ${over.host}'s shared session "${over.topic}" ${over.why === "closed" ? "was closed" : "expired"}. To go on there, your user needs a new code from ${over.host}.` };
  if (!open.length) return { why: "Not sent: your user isn't in a shared session. They join one with its code or link, from any folder (the join tool)." };
  const asked = String(share ?? "").trim();
  const found = asked ? open.filter((v) => [v.topic, v.host, v.room].some((x) => same(x, asked))) : open;
  if (found.length === 1) return { visit: found[0] };
  const list = (found.length ? found : open).map((v) => `- "${v.topic}", ${v.host}'s (share: "${found.length > 1 && found.every((x) => same(x.topic, v.topic)) ? v.room : v.topic}")`);
  return { why: `Not sent: ${asked && !found.length ? "no shared session by that name." : "your user is in more than one shared session."} Ask them which one this is for, then call again with share:\n${list.join("\n")}` };
}

// "Always allow for this shared session": false when there is no such visit.
export function allowVisit(home, room) {
  if (!visits(home).some((v) => v.room === room)) return false;
  update(home, (list) => list.map((v) => (v.room === room ? { ...v, allow: true } : v)));
  return true;
}

// A share's or a visit's own folder and the state Coffeehouse keeps for it,
// gone. Any other folder is left alone.
export function removeOwnFolder(home, folder) {
  const parent = path.dirname(path.resolve(folder));
  if (![path.join(home, "shares"), path.join(home, "visits")].some((d) => path.resolve(d) === parent)) return;
  try {
    const store = new Store(home, folder);
    fs.rmSync(store.dir, { recursive: true, force: true });
  } catch {
    // Only its state, which nothing reads once the folder is gone.
  }
  fs.rmSync(folder, { recursive: true, force: true });
}

export function dropVisit(home, room) {
  const visit = visits(home).find((v) => v.room === room);
  dropLinks(home, room);
  if (!visit) return;
  removeOwnFolder(home, visit.folder);
  update(home, (list) => list.filter((v) => v.room !== room));
}
