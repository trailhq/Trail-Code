// What ties a shared session's coffeehouse to a Claude Code session instead
// of to a folder: the sharer's session (host) and the visitor's (visitor),
// visits waiting for a session, and the visits themselves.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { newKey } from "../src/crypto.mjs";
import { claimWaiting, dropLinks, leaveWaiting, linkSession, linksFor, replacedBy, sessionOpen, touchLinks } from "../src/session-links.mjs";
import { Store } from "../src/store.mjs";
import { dropVisit, pickVisit, saveVisit, shareOf, visits } from "../src/visits.mjs";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "ch-links-"));
const MIN = 60_000;
const T = 1_800_000_000_000;
const rooms = (list) => list.map((l) => l.room);

test("a session sees only its own links", () => {
  const home = tmp();
  linkSession(home, "s1", { room: "r1", role: "host", pid: 11 }, T);
  linkSession(home, "s2", { room: "r2", role: "visitor", pid: 12 }, T);
  linkSession(home, "s2", { room: "r3", role: "visitor", pid: 12 }, T);
  assert.deepEqual(linksFor(home, "s1"), [{ room: "r1", role: "host", seenAt: T }]);
  assert.deepEqual(rooms(linksFor(home, "s2")), ["r2", "r3"]);
  assert.deepEqual(linksFor(home, "s3"), []);
  assert.deepEqual(linksFor(home, ""), []);
});

test("linking the same session to the same room again keeps one link", () => {
  const home = tmp();
  linkSession(home, "s1", { room: "r1", role: "host", pid: 11 }, T);
  linkSession(home, "s1", { room: "r1", role: "host", pid: 12 }, T + 5);
  assert.deepEqual(linksFor(home, "s1"), [{ room: "r1", role: "host", seenAt: T + 5 }]);
});

test("only the person can read the links", { skip: process.platform === "win32" }, () => {
  const home = tmp();
  linkSession(home, "s1", { room: "r1", role: "host", pid: 11 }, T);
  assert.equal(fs.statSync(path.join(home, "session-links.json")).mode & 0o077, 0);
});

test("a visit the installer left waiting goes to the first session, and no other", () => {
  const home = tmp();
  leaveWaiting(home, { room: "r1" }, T);
  assert.deepEqual(claimWaiting(home, "s1", { pid: 11 }, T + MIN), ["r1"]);
  assert.deepEqual(claimWaiting(home, "s2", { pid: 12 }, T + MIN), []);
  assert.deepEqual(linksFor(home, "s1"), [{ room: "r1", role: "visitor", seenAt: T + MIN }]);
  assert.deepEqual(linksFor(home, "s2"), []);
});

test("a visit joined in a session waits for that session alone", () => {
  const home = tmp();
  leaveWaiting(home, { room: "r1", pid: 11 }, T);
  assert.deepEqual(claimWaiting(home, "s2", { pid: 12 }, T), []);
  assert.deepEqual(claimWaiting(home, "s1", { pid: 11 }, T), ["r1"]);
});

test("after 30 minutes a waiting visit goes to nobody", () => {
  const home = tmp();
  leaveWaiting(home, { room: "r1" }, T);
  assert.deepEqual(claimWaiting(home, "s1", { pid: 11 }, T + 31 * MIN), []);
  const other = tmp();
  leaveWaiting(other, { room: "r2" }, T);
  assert.deepEqual(claimWaiting(other, "s1", { pid: 11 }, T + 29 * MIN), ["r2"]);
});

test("the shared session counts as open while it has been seen in the last minute", () => {
  const home = tmp();
  linkSession(home, "s1", { room: "r1", role: "host", pid: 11 }, T);
  assert.equal(sessionOpen(home, "r1", T + 59_000), true);
  assert.equal(sessionOpen(home, "r1", T + 61_000), false);
  touchLinks(home, "s1", { pid: 15 }, T + 2 * MIN);
  assert.equal(sessionOpen(home, "r1", T + 2 * MIN + 1000), true, "resumed, in another process");
});

test("a visitor's session doesn't make the shared one open", () => {
  const home = tmp();
  linkSession(home, "s1", { room: "r1", role: "visitor", pid: 11 }, T);
  assert.equal(sessionOpen(home, "r1", T), false);
});

test("after /clear the new session has no link, and is known to have replaced the one that shared", () => {
  const home = tmp();
  linkSession(home, "s1", { room: "r1", role: "host", pid: 11 }, T);
  linkSession(home, "s1", { room: "r2", role: "visitor", pid: 11 }, T);
  assert.deepEqual(replacedBy(home, "s1-new", 11, T + MIN), [{ room: "r1" }]);
  assert.deepEqual(linksFor(home, "s1-new"), []);
  assert.deepEqual(replacedBy(home, "s1", 11, T + MIN), []);
  assert.deepEqual(replacedBy(home, "s9", 99, T + MIN), []);
  assert.deepEqual(replacedBy(home, "s9", 11, T + 60 * MIN), [], "a process id used again later is another session");
});

test("a damaged file reads as no links and no visits", () => {
  const home = tmp();
  for (const f of ["session-links.json", "visits.json"]) fs.writeFileSync(path.join(home, f), "{oops");
  assert.deepEqual(linksFor(home, "s1"), []);
  assert.deepEqual(claimWaiting(home, "s1", { pid: 1 }, T), []);
  assert.equal(sessionOpen(home, "r1", T), false);
  assert.deepEqual(visits(home), []);
  linkSession(home, "s1", { room: "r1", role: "host", pid: 11 }, T);
  assert.deepEqual(rooms(linksFor(home, "s1")), ["r1"]);
});

function visited(home, room = "r1") {
  const folder = path.join(home, "visits", `topic-${room}`);
  fs.mkdirSync(folder, { recursive: true });
  const store = new Store(home, folder);
  store.saveRoom({ relayUrl: "https://relay.example", room, token: "t", key: newKey(), name: "Me", member: "m" });
  const visit = { room, relayUrl: "https://relay.example", folder, host: "Anay", topic: "the crash", name: "Me", expiresAt: T, allow: false };
  saveVisit(home, visit);
  return { folder, store, visit };
}

test("with several visits open the one meant is this session's, else the last joined, and the others are named", () => {
  const home = tmp();
  const visit = (room, host, topic, more = {}) => saveVisit(home, { room, relayUrl: "https://r", folder: path.join(home, "visits", room), host, topic, name: "Maint", expiresAt: null, allow: false, ...more });
  visit("r1", "Anay", "the crash");
  visit("r2", "Priya", "the parser");
  visit("r3", "Anay", "the docs");
  const pick = (share, pid) => {
    const { visit: v, others, why } = pickVisit(home, share, { pid });
    return v ? [v.room, ...(others ?? []).map((o) => o.room)] : why;
  };
  assert.deepEqual(pick(), ["r3", "r2", "r1"]);
  linkSession(home, "s1", { room: "r1", role: "visitor", pid: 11 });
  leaveWaiting(home, { room: "r2", pid: 12 });
  assert.deepEqual(pick(undefined, 11), ["r1", "r3", "r2"], "joined in this session");
  assert.deepEqual(pick(undefined, 12), ["r2", "r3", "r1"], "joined here just now");
  assert.deepEqual(pick(undefined, 13), ["r3", "r2", "r1"]);
  // Told which, no other is named; told something that is two, the same rule.
  assert.deepEqual(pick("the parser", 11), ["r2"]);
  assert.deepEqual(pick("anay", 13), ["r3", "r1"]);
  assert.match(pick("nobody's", 11), /no shared session by that name[\s\S]*"the docs"[\s\S]*"the parser"[\s\S]*"the crash"/);
  // Joined again, it is the last joined; over, it is none.
  visit("r1", "Anay", "the crash");
  assert.deepEqual(pick(), ["r1", "r3", "r2"]);
  visit("r1", "Anay", "the crash", { expiresAt: Date.now() - 1 });
  assert.deepEqual(pick(undefined, 11), ["r3", "r2"]);
  // About the same thing, each is named by its room.
  visit("r4", "Priya", "the docs");
  assert.equal(shareOf(home, pickVisit(home, "r4").visit), "r4");
  assert.deepEqual(pick("r3"), ["r3"]);
});

test("a visit is kept once per room, and saving it again replaces it", () => {
  const home = tmp();
  const { visit } = visited(home);
  saveVisit(home, { ...visit, allow: true });
  assert.deepEqual(visits(home), [{ ...visit, allow: true }]);
});

test("dropping a visit removes its folder, its messages and its links, and leaves the others", () => {
  const home = tmp();
  const one = visited(home, "r1");
  const two = visited(home, "r2");
  linkSession(home, "s1", { room: "r1", role: "visitor", pid: 11 }, T);
  linkSession(home, "s1", { room: "r2", role: "visitor", pid: 11 }, T);
  leaveWaiting(home, { room: "r1" }, T);
  dropVisit(home, "r1");
  assert.equal(fs.existsSync(one.folder), false);
  assert.equal(fs.existsSync(one.store.dir), false);
  assert.deepEqual(rooms(visits(home)), ["r2"]);
  assert.deepEqual(rooms(linksFor(home, "s1")), ["r2"]);
  assert.deepEqual(claimWaiting(home, "s2", { pid: 12 }, T), []);
  assert.ok(fs.existsSync(two.folder) && fs.existsSync(two.store.dir));
});

test("a visit whose saved folder isn't Trail's own is forgotten without removing that folder", () => {
  const home = tmp();
  const { visit } = visited(home);
  const theirs = tmp();
  saveVisit(home, { ...visit, folder: theirs });
  dropVisit(home, "r1");
  assert.ok(fs.existsSync(theirs));
  assert.deepEqual(visits(home), []);
});

test("dropping a share's links leaves other rooms' links", () => {
  const home = tmp();
  linkSession(home, "s1", { room: "r1", role: "host", pid: 11 }, T);
  linkSession(home, "s1", { room: "r2", role: "host", pid: 11 }, T);
  dropLinks(home, "r1");
  assert.deepEqual(rooms(linksFor(home, "s1")), ["r2"]);
});
