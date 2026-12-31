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
//
// One opened with the one-time code from its page (shared-open.mjs) has trail:
// { url, id, token }, the token being what Trail opens it for this person
// with, which goes nowhere but to that Trail; link is then its page there,
// which opens nothing by itself. It can be read until expiresAt, and is live
// until endsAt; ended says it isn't any more.

import fs from "node:fs";
import path from "node:path";
import { dropLinks, lastEndedVisit, visitsIn } from "./session-links.mjs";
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

// Its time is up: it can be read, and nothing goes there any more.
export function endVisit(home, room) {
  if (visits(home).some((v) => v.room === room && !v.ended)) update(home, (list) => list.map((v) => (v.room === room ? { ...v, ended: true } : v)));
}

// Trail says it is live after all: this computer's clock was fast.
export function reopenVisit(home, room, endsAt) {
  update(home, (list) => list.map(({ ended, ...v }) => (v.room === room ? { ...v, endsAt } : { ...v, ...(ended && { ended }) })));
}

// The visits still open, the last joined last.
export const openVisits = (home, now = Date.now()) => visits(home).filter((v) => !(Number.isFinite(v.expiresAt) && now >= v.expiresAt));

const same = (a, b) => String(a ?? "").trim().toLowerCase() === String(b).trim().toLowerCase();

// What to call an open visit by as share, so that no other is meant: what it
// is about, or its room where another is about the same.
export function shareOf(home, visit) {
  return openVisits(home).some((v) => v.room !== visit.room && [v.topic, v.host].some((x) => same(x, visit.topic))) ? visit.room : visit.topic;
}

// The visits a read or a message with no share isn't about, for the agent to
// name: null when there are none.
export function alsoIn(home, others) {
  if (!others?.length) return null;
  return `Your user is also in ${others.map((v) => `${v.host}'s ${JSON.stringify(v.topic)} (share: ${JSON.stringify(shareOf(home, v))})`).join(", ")}.`;
}

// Which visit a message is for: { visit, others }, or { why } when there is
// none. share is what it is about, whose it is, or its room. When it is left
// out, or is true of several, it is the one the session in this process (pid)
// joined or wrote to, else the last joined; others are the ones it could have
// been, the last joined first.
export function pickVisit(home, share, { pid = null, now = Date.now() } = {}) {
  const open = openVisits(home, now).reverse();
  const over = open.length ? null : lastEndedVisit(home, now);
  if (over) return { why: `Not sent: ${over.host}'s shared session "${over.topic}" ${over.why === "closed" ? "was closed" : over.why === "out" ? "can't be opened by your user any more" : "expired"}. To go on there, your user needs a new code from ${over.host}.` };
  if (!open.length) return { why: "Not sent: your user isn't in a shared session. They join one with its code or link, from any folder (the join tool)." };
  const asked = String(share ?? "").trim();
  const found = asked ? open.filter((v) => [v.topic, v.host, v.room].some((x) => same(x, asked))) : open;
  if (!found.length) return { why: `Not sent: no shared session by that name. Ask them which one this is for, then call again with share:\n${open.map((v) => `- "${v.topic}", ${v.host}'s (share: "${shareOf(home, v)}")`).join("\n")}` };
  const here = visitsIn(home, pid);
  const visit = found.find((v) => here.includes(v.room)) ?? found[0];
  return { visit, others: found.filter((v) => v !== visit) };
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
