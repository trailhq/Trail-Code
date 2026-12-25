// Your other coffeehouses on this computer: one session reaches every
// coffeehouse its person is in, whatever folder it runs in, each on its own
// relay. What the hooks and the server read of them, and the one claim that
// decides which server listens to each.

import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { newKey } from "../src/crypto.mjs";
import { rememberHouseName } from "../src/house-name.mjs";
import { RelayConnection } from "../src/relay-client.mjs";
import { LISTENER_STALE_MS, Store, bindSession, boundProjectDir, findHouse, houseKey, otherHouses, sessionFocus, yourHouses } from "../src/store.mjs";

const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

// A folder that exists, in a room on `relayUrl` with id `id`.
function joined(home, folder, { relayUrl = "https://relay.example", id = "r1", name = "Me", label } = {}) {
  fs.mkdirSync(folder, { recursive: true });
  const store = new Store(home, folder);
  store.saveRoom({ relayUrl, room: id, token: "t", key: newKey(), name, member: "m", ...(label && { label }) });
  return store;
}

test("your rooms are one per room on its relay, named by their folder, the shortest path kept", () => {
  const home = tmp("coffeehouse-houses-home-");
  const top = tmp("coffeehouse-houses-");
  joined(home, path.join(top, "assign"), { relayUrl: "https://other-relay.example", id: "a1" });
  joined(home, path.join(top, "coffeehouse"), { id: "c1" });
  // A second clone of coffeehouse's repo, deeper: the same coffeehouse.
  joined(home, path.join(top, "clones", "coffeehouse-two"), { id: "c1" });
  // The same room id on another relay is another coffeehouse.
  joined(home, path.join(top, "lab"), { relayUrl: "https://third.example", id: "c1" });
  const houses = yourHouses(home);
  assert.deepEqual(
    houses.map((h) => h.name),
    ["assign", "coffeehouse", "lab"],
  );
  assert.equal(houses.find((h) => h.name === "coffeehouse").folder, fs.realpathSync(path.join(top, "coffeehouse")));
  assert.equal(houses.find((h) => h.name === "assign").key, "https://other-relay.example#a1");
  // Each comes with its own folder's store: its room file, its relay.
  assert.equal(houses.find((h) => h.name === "assign").store.room().relayUrl, "https://other-relay.example");
});

test("a spare folder, a folder that is gone and a room file without a name are no room", () => {
  const home = tmp("coffeehouse-houses-home-");
  const top = tmp("coffeehouse-houses-");
  joined(home, path.join(top, ".claude", "spares", "x"), { id: "s1" });
  const gone = path.join(top, "gone");
  joined(home, gone, { id: "g1" });
  fs.rmSync(gone, { recursive: true });
  joined(home, path.join(top, "nameless"), { id: "n1", name: "" });
  assert.deepEqual(yourHouses(home), []);
  assert.deepEqual(yourHouses(path.join(top, "no-home")), []);
});

test("two rooms whose folders share a name are told apart by the folder above", () => {
  const home = tmp("coffeehouse-houses-home-");
  const top = tmp("coffeehouse-houses-");
  joined(home, path.join(top, "work", "api"), { id: "w1" });
  joined(home, path.join(top, "side", "api"), { id: "s1" });
  const houses = yourHouses(home);
  assert.deepEqual(
    houses.map((h) => h.name),
    ["side/api", "work/api"],
  );
  // "api" alone could be either: the answer says so instead of guessing.
  assert.match(findHouse(houses, "api").why, /more than one of your rooms is called "api"/);
  assert.equal(findHouse(houses, "work/api").house.key, "https://relay.example#w1");
});

// The repo name the status hook keeps for a folder (see rememberHouseName).
const named = (store, name) => fs.writeFileSync(path.join(store.dir, "name.json"), JSON.stringify({ name }));

test("a room is named after its repo, whichever folder joined it", () => {
  const home = tmp("coffeehouse-houses-home-");
  const top = tmp("coffeehouse-houses-");
  joined(home, path.join(top, "coffeehouse-npm"), { id: "c1" });
  // Only the longer folder has worked out the repo's name so far.
  named(joined(home, path.join(top, "coffeehouse-cafe"), { id: "c1" }), "coffeehouse");
  const houses = yourHouses(home);
  assert.deepEqual(
    houses.map((h) => h.name),
    ["coffeehouse"],
  );
  assert.deepEqual(houses[0].folders.sort(), [fs.realpathSync(path.join(top, "coffeehouse-cafe")), fs.realpathSync(path.join(top, "coffeehouse-npm"))]);
});

test("a label from any of its folders wins over the repo's name", () => {
  const home = tmp("coffeehouse-houses-home-");
  const top = tmp("coffeehouse-houses-");
  named(joined(home, path.join(top, "trail"), { id: "t1" }), "context-graph-engine");
  joined(home, path.join(top, "pr-review", "base"), { id: "t1", label: "Trail-Code" });
  assert.deepEqual(
    yourHouses(home).map((h) => h.name),
    ["Trail-Code"],
  );
});

test("old folder names still find a room named after its repo", () => {
  const home = tmp("coffeehouse-houses-home-");
  const top = tmp("coffeehouse-houses-");
  named(joined(home, path.join(top, "coffeehouse-npm"), { id: "c1" }), "coffeehouse");
  joined(home, path.join(top, "coffeehouse-cafe"), { id: "c1" });
  const houses = yourHouses(home);
  assert.equal(findHouse(houses, "coffeehouse-npm").house?.name, "coffeehouse");
  assert.equal(findHouse(houses, "coffeehouse-cafe").house?.name, "coffeehouse");
  assert.equal(findHouse(houses, "coffeehouse").house?.name, "coffeehouse");
});

test("two rooms of one repo get distinct names", () => {
  const home = tmp("coffeehouse-houses-home-");
  const top = tmp("coffeehouse-houses-");
  named(joined(home, path.join(top, "a", "web"), { id: "r1" }), "web");
  named(joined(home, path.join(top, "b", "web-private"), { id: "r2" }), "web");
  const houses = yourHouses(home);
  assert.deepEqual(
    houses.map((h) => h.name),
    ["a/web", "b/web-private"],
  );
  assert.equal(findHouse(houses, "web-private").house?.key, "https://relay.example#r2");
  // "web" was the first one's name before: its folder's name still finds it,
  // and the repo name they share finds neither on its own.
  assert.equal(findHouse(houses, "web").house?.key, "https://relay.example#r1");
});

test("a name it had before goes to that room, its current name first", () => {
  const home = tmp("coffeehouse-houses-home-");
  const top = tmp("coffeehouse-houses-");
  // Two of one repo, neither in a folder of the repo's own name.
  named(joined(home, path.join(top, "a", "web-wt"), { id: "r1" }), "web");
  named(joined(home, path.join(top, "b", "web-private"), { id: "r2" }), "web");
  const houses = yourHouses(home);
  assert.match(findHouse(houses, "web").why, /more than one of your rooms is called "web"/);
  assert.equal(findHouse(houses, "web-wt").house?.key, "https://relay.example#r1");
  // One whose label names it now, in a folder whose name is another's now.
  const home2 = tmp("coffeehouse-houses-home-");
  const top2 = tmp("coffeehouse-houses-");
  joined(home2, path.join(top2, "coffeehouse"), { id: "y1", label: "Trail-Code" });
  named(joined(home2, path.join(top2, "coffeehouse-npm"), { id: "x1" }), "coffeehouse");
  const two = yourHouses(home2);
  assert.equal(findHouse(two, "coffeehouse").house?.key, "https://relay.example#x1");
  assert.equal(findHouse(two, "coffeehouse-npm").house?.key, "https://relay.example#x1");
  assert.equal(findHouse(two, "trail-code").house?.key, "https://relay.example#y1");
});

test("a label is named as the switcher shows it, and still found as it was typed", () => {
  const home = tmp("coffeehouse-houses-home-");
  const top = tmp("coffeehouse-houses-");
  joined(home, path.join(top, "pricing"), { id: "p1", label: "R&D  +  pricing" });
  joined(home, path.join(top, "notes"), { id: "n1", label: "定价" });
  const houses = yourHouses(home);
  assert.deepEqual(houses.map((h) => h.name), ["notes", "R D pricing"]);
  assert.equal(findHouse(houses, "R D pricing").house?.key, "https://relay.example#p1");
  assert.equal(findHouse(houses, "R&D  +  pricing").house?.key, "https://relay.example#p1");
  assert.equal(findHouse(houses, "定价").house?.key, "https://relay.example#n1");
});

test("a room is found by its name, its folder's name or its label, any case", () => {
  const home = tmp("coffeehouse-houses-home-");
  const top = tmp("coffeehouse-houses-");
  joined(home, path.join(top, "assign"), { id: "a1", label: "Trail frontend" });
  joined(home, path.join(top, "coffeehouse"), { id: "c1" });
  const houses = yourHouses(home);
  // Its own label is its name; its folder's name still finds it.
  assert.equal(findHouse(houses, "Assign").house.name, "Trail frontend");
  assert.equal(findHouse(houses, " #assign ").house.name, "Trail frontend");
  assert.equal(findHouse(houses, "trail frontend").house.name, "Trail frontend");
  const none = findHouse(houses, "pricing");
  assert.equal(none.house, undefined);
  assert.match(none.why, /you aren't in a room called "pricing" on this computer; yours are "coffeehouse", "Trail frontend"/);
  assert.match(findHouse(houses, "").why, /no room named/);
});

test("your other rooms leave out the one this folder is in, from any of its clones", () => {
  const home = tmp("coffeehouse-houses-home-");
  const top = tmp("coffeehouse-houses-");
  joined(home, path.join(top, "assign"), { relayUrl: "https://other-relay.example", id: "a1" });
  joined(home, path.join(top, "coffeehouse"), { id: "c1" });
  const clone = joined(home, path.join(top, "clones", "coffeehouse-two"), { id: "c1" });
  assert.deepEqual(
    otherHouses(home, clone).map((h) => h.name),
    ["assign"],
  );
  // A folder in no coffeehouse has them all.
  const nowhere = new Store(home, path.join(top, "elsewhere"));
  assert.deepEqual(
    otherHouses(home, nowhere).map((h) => h.name),
    ["assign", "coffeehouse"],
  );
  assert.equal(otherHouses(home, null).length, 2);
});

test('"otherHouses": false in settings.json turns them off', () => {
  const home = tmp("coffeehouse-houses-home-");
  const top = tmp("coffeehouse-houses-");
  joined(home, path.join(top, "assign"), { id: "a1" });
  fs.writeFileSync(path.join(home, "settings.json"), JSON.stringify({ otherHouses: false }));
  assert.deepEqual(otherHouses(home, null), []);
  // Unreadable settings don't take them away.
  fs.writeFileSync(path.join(home, "settings.json"), "{");
  assert.equal(otherHouses(home, null).length, 1);
});

test("houseKey is a room's relay origin and room id, or null", () => {
  assert.equal(houseKey({ relayUrl: "https://relay.example/some/path", room: "r1" }), "https://relay.example#r1");
  assert.equal(houseKey({ relayUrl: "not a url", room: "r1" }), null);
  assert.equal(houseKey({ relayUrl: "https://relay.example" }), null);
  assert.equal(houseKey(null), null);
});

test("what is new for me across a team room's rooms: how much is for me, and a question first", () => {
  const home = tmp("coffeehouse-houses-home-");
  const house = joined(home, path.join(tmp("coffeehouse-houses-"), "assign"));
  assert.deepEqual(house.news(), { unread: 0, forMe: 0, ask: null });
  // Several people online: a message to everyone isn't for me.
  house.updateState({ members: ["Me", "Alex", "Rushabh", "Priya"], presenceKnown: true });
  house.appendMessage({ seq: 1, from: "Alex", ts: 1, id: "1", kind: "tell", body: "for everyone", reply_to: null, to: null });
  house.appendMessage({ seq: 2, from: "Rushabh", ts: 2, id: "2", kind: "tell", body: "for you", reply_to: null, to: ["Me"] });
  assert.deepEqual(house.news(), { unread: 2, forMe: 1, ask: null });
  // A room inside it that I follow counts too, and names where a question is.
  const rid = "0123456789abcdef";
  house.saveRooms([{ id: rid, name: "pricing", visibility: "public", joined: true, members: ["Me", "Rushabh"], lastSeq: 1, lastTs: 3, createdBy: "Rushabh" }]);
  house.inner(rid).appendMessage({ seq: 1, from: "Rushabh", ts: Date.now(), id: "3", kind: "ask", body: "Is the export job done?", reply_to: null, to: ["Me"] });
  const news = house.news();
  assert.equal(news.unread, 3);
  assert.equal(news.forMe, 2);
  assert.deepEqual(news.ask, { seq: 1, from: "Rushabh", body: "Is the export job done?", room: "pricing" });
  // Read there: nothing for me any more.
  house.inner(rid).markRead(1);
  house.markRead(2);
  assert.deepEqual(house.news(), { unread: 0, forMe: 0, ask: null });
});

test("a session in another folder doesn't take the room's presence from a live session in its own folder", async () => {
  const home = tmp("coffeehouse-houses-home-");
  const house = joined(home, path.join(tmp("coffeehouse-houses-"), "assign"));
  const room = house.room();
  const own = new RelayConnection({ store: house, room });
  const guest = new RelayConnection({ store: house, room, guest: true });
  await own.handle(JSON.stringify({ type: "presence", members: ["Me", "Rushabh"] }));
  // The guest's own view of the room doesn't replace the live session's, so
  // its exit can't record the room as empty (only an owner does that).
  await guest.handle(JSON.stringify({ type: "presence", members: ["Me"] }));
  assert.deepEqual(house.state().members, ["Me", "Rushabh"]);
  assert.equal(own.ownsState(), true);
  assert.equal(guest.ownsState(), false);
  // With nobody in the folder (its owner's process gone), the guest keeps it.
  const dead = spawn(process.execPath, ["-e", ""], { stdio: "ignore" });
  await new Promise((r) => dead.on("exit", r));
  house.updateState({ ownerPid: dead.pid });
  await guest.handle(JSON.stringify({ type: "presence", members: ["Me", "Karthik"] }));
  assert.deepEqual(house.state().members, ["Me", "Karthik"]);
  assert.equal(guest.ownsState(), true);
  // A session in the folder takes it back at once.
  await own.handle(JSON.stringify({ type: "presence", members: ["Me", "Rushabh"] }));
  assert.equal(own.ownsState(), true);
  assert.deepEqual(house.state().members, ["Me", "Rushabh"]);
});

test("one server on the computer listens to a room: the claim is held, refreshed, and freed when its process goes", async () => {
  const home = tmp("coffeehouse-houses-home-");
  const house = joined(home, path.join(tmp("coffeehouse-houses-"), "assign"));
  const now = Date.now();
  assert.equal(house.claimListener(1111111, now), true);
  // Another live process (this one) can't take a fresh claim...
  const sleeper = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore" });
  try {
    house.writeJson("listener.json", { pid: sleeper.pid, at: now });
    assert.equal(house.claimListener(process.pid, now + 1000), false);
    // ...but a stale one is free.
    assert.equal(house.claimListener(process.pid, now + LISTENER_STALE_MS + 1), true);
    assert.equal(house.readJson("listener.json", null).pid, process.pid);
    // Its holder refreshes it.
    assert.equal(house.claimListener(process.pid, now + LISTENER_STALE_MS + 2000), true);
    assert.equal(house.readJson("listener.json", null).at, now + LISTENER_STALE_MS + 2000);
    // Freed only by the process holding it.
    house.releaseListener(sleeper.pid);
    assert.ok(fs.existsSync(house.file("listener.json")));
    house.releaseListener(process.pid);
    assert.ok(!fs.existsSync(house.file("listener.json")));
  } finally {
    sleeper.kill();
  }
  // A claim whose process is gone is free at once.
  const dead = spawn(process.execPath, ["-e", ""], { stdio: "ignore" });
  await new Promise((r) => dead.on("exit", r));
  house.writeJson("listener.json", { pid: dead.pid, at: Date.now() });
  assert.equal(house.claimListener(process.pid), true);
  // An inner room's store claims for its coffeehouse.
  const rid = "0123456789abcdef";
  assert.equal(house.inner(rid).claimListener(process.pid), true);
  assert.ok(fs.existsSync(path.join(house.dir, "listener.json")));
});

test("a listening connection is uncounted until it is used, then reconnects counted", () => {
  const home = tmp("coffeehouse-houses-home-");
  const house = joined(home, path.join(tmp("coffeehouse-houses-"), "assign"));
  const conn = new RelayConnection({ store: house, room: house.room(), noCount: true });
  conn.credentialsIn = "headers";
  assert.equal(new URL(conn.url()).searchParams.get("count"), "0");
  let closed = 0;
  conn.ws = { readyState: 1, close: () => closed++ };
  conn.countFromNow();
  assert.equal(closed, 1);
  assert.equal(new URL(conn.url()).searchParams.get("count"), null);
  // Once counted, again changes nothing.
  conn.countFromNow();
  assert.equal(closed, 1);
});

// The hook script, as the room pane runs it.
const HOOK = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "..", "hooks", "check-inbox.mjs");
function hook(store, args) {
  const env = { PATH: process.env.PATH, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR, TRAIL_ROOMS_HOME: store.home, COFFEEHOUSE_PROJECT_DIR: store.projectDir };
  return JSON.parse(execFileSync(process.execPath, [HOOK, ...args], { env, input: "{}" }).toString() || "{}");
}

test("the pane's switcher lists every other room, quiet ones too, and can show one whole without marking it read or moving a room", () => {
  const home = tmp("coffeehouse-houses-home-");
  const top = tmp("coffeehouse-houses-");
  const here = joined(home, path.join(top, "coffeehouse"), { id: "c1" });
  const assign = joined(home, path.join(top, "assign"), { relayUrl: "https://other-relay.example", id: "a1" });
  joined(home, path.join(top, "site"), { relayUrl: "https://third.example", id: "s1" });
  assign.updateState({ members: ["Me", "Rushabh", "Alex"], presenceKnown: true });
  assign.appendMessage({ seq: 1, from: "Alex", ts: Date.now() - 60_000, id: "1", kind: "tell", body: "Moved the nightly sync to 02:00", reply_to: null, to: null });
  assign.appendMessage({ seq: 2, from: "Rushabh", ts: Date.now(), id: "2", kind: "ask", body: "Is the export job still on the old queue?", reply_to: null, to: ["Me"] });
  // A room of assign's that you're in, and one you aren't.
  const BILLING = "0123456789abcdef";
  assign.saveRooms([
    { id: BILLING, name: "billing", visibility: "public", joined: true, members: ["Me", "Alex"], lastSeq: 1, lastTs: Date.now(), createdBy: "Alex" },
    { id: "fedcba9876543210", name: "exports", visibility: "public", joined: false, members: ["Rushabh"], lastSeq: 0, lastTs: 0, createdBy: "Rushabh" },
  ]);
  assign.inner(BILLING).appendMessage({ seq: 1, from: "Alex", ts: Date.now(), id: "b1", kind: "tell", body: "Invoices go out Friday", reply_to: null, to: null });

  const status = hook(here, ["status", "--pane"]);
  // Every other coffeehouse, by name, the quiet one too; this one isn't listed.
  // assign's count is what its For you lists across its rooms: the question
  // to you in main, and Alex's two messages to everyone (one in main, one in
  // billing), which For you lists for a day.
  assert.deepEqual(
    status.houses.map((h) => [h.house, h.forMe]),
    [
      ["assign", 3],
      ["site", 0],
    ],
  );
  // The question's first words only, as the line above the prompt shows it.
  assert.equal(status.houses[0].ask.from, "Rushabh");
  assert.equal(status.houses[0].ask.room, "main");
  assert.match(status.houses[0].ask.quote, /^Is the export job still on the old/);
  assert.equal(status.houses[1].ask, null);
  assert.equal(status.houses[0].home, undefined);
  assert.equal(status.lookingAt, undefined);
  // otherHouses is as it was: only where something is for you.
  assert.deepEqual(
    status.otherHouses.map((h) => h.house),
    ["assign"],
  );

  // The pane showing assign: its status as this folder's would be, its
  // main room by default, and this folder's coffeehouse among the others.
  const there = hook(here, ["status", "--pane", "--house=assign"]);
  assert.equal(there.lookingAt, "assign");
  assert.equal(there.room, "main");
  assert.equal(there.name, "Me");
  assert.equal(there.needsYouCount, 1);
  assert.equal(there.needsYou[0].from, "Rushabh");
  // What the switcher counted for assign is what its For you lists: the
  // question to you, and the two messages to everyone.
  // Sorted here: two of them can be written in the same millisecond.
  assert.deepEqual(
    there.moves.yours.map((x) => [x.from, x.room, x.toRoom === true].join(" ")).sort(),
    ["Alex billing true", "Alex main true", "Rushabh main false"],
  );
  // The same question has the same key from here and from there: what was
  // done with it in one project holds in the other.
  const asked = (s) => [...s.moves.yours, ...(s.moves.elsewhere ?? [])].find((x) => x.ask && x.from === "Rushabh");
  assert.ok(asked(status).houseKey);
  assert.deepEqual([asked(status).house, asked(there).house], ["assign", undefined]);
  assert.equal(asked(status).houseKey, asked(there).houseKey);
  assert.deepEqual(
    there.rooms.map((r) => [r.name, r.joined]),
    [
      ["billing", true],
      ["exports", false],
    ],
  );
  assert.deepEqual(
    there.houses.map((h) => [h.house, h.forMe, h.home === true]),
    [
      ["coffeehouse", 0, true],
      ["site", 0, false],
    ],
  );
  assert.deepEqual(
    hook(here, ["history", "--house=assign"]).messages.map((m) => [m.seq, m.from, m.kind]),
    [
      [2, "Rushabh", "ask"],
      [1, "Alex", "tell"],
    ],
  );
  // One of its rooms you're in, by name; one you aren't in shows main.
  assert.equal(hook(here, ["status", "--pane", "--house=assign", "--room=billing"]).room, "billing");
  assert.deepEqual(
    hook(here, ["history", "--house=assign", "--room=billing"]).messages.map((m) => m.body),
    ["Invoices go out Friday"],
  );
  assert.equal(hook(here, ["status", "--pane", "--house=assign", "--room=exports"]).room, "main");
  // Showing it marks nothing read, and moves no folder's room.
  assert.equal(assign.news().forMe, 2);
  assert.equal(assign.currentRoom(), null);
  // Only reading takes the flag: a switch still means this folder's rooms.
  assert.deepEqual(hook(here, ["switch", "billing", "--house=assign"]), { ok: false });
  assert.equal(assign.currentRoom(), null);

  // A name that isn't one of your other coffeehouses shows nothing, and says why.
  assert.match(hook(here, ["status", "--pane", "--house=nowhere"]).why, /aren't in a room called "nowhere"/);
  assert.match(hook(here, ["status", "--pane", "--house=coffeehouse"]).why, /aren't in a room called "coffeehouse"/);
});

test("what is asked of you by name in another room is on this one's list, until you answer it there", () => {
  const home = tmp("coffeehouse-houses-home-");
  const top = tmp("coffeehouse-houses-");
  const here = joined(home, path.join(top, "coffeehouse"), { id: "c1" });
  const assign = joined(home, path.join(top, "assign"), { relayUrl: "https://other-relay.example", id: "a1" });
  const said = (seq, from, body, over = {}) => assign.appendMessage({ seq, from, ts: Date.now() - 60_000 + seq, id: String(seq), kind: "ask", body, reply_to: null, to: ["Me"], ...over });
  said(1, "Rushabh", "Is the export job done?");
  said(2, "Alex", "Moved the sync.", { kind: "tell" });
  said(3, "Alex", "Lunch?", { to: null });
  const asked = () => (hook(here, ["status", "--pane"]).moves.elsewhere ?? []).map((x) => [x.house, x.room, x.seq, x.from, x.title]);
  assert.deepEqual(asked(), [["assign", "main", 1, "Rushabh", "Is the export job done?"]]);
  // Read by another session, it is still there; with the pane on that coffeehouse it is its own.
  assign.markRead(3);
  assert.equal(asked().length, 1);
  assert.equal(hook(here, ["status", "--pane", "--house=assign"]).moves.elsewhere, undefined);
  said(4, "Me", "Yes, at noon.", { kind: "answer", reply_to: 1, to: ["Rushabh"] });
  assert.deepEqual(asked(), []);
});

test("a share and a visit are told apart from a team's room, and stay reachable with the others turned off", () => {
  const home = tmp("coffeehouse-houses-home-");
  const top = tmp("coffeehouse-houses-");
  joined(home, path.join(top, "assign"), { id: "a1" });
  joined(home, path.join(home, "shares", "my-topic"), { id: "s1" });
  joined(home, path.join(home, "visits", "their-topic"), { id: "v1" });
  const kinds = (houses) => houses.map((h) => [h.name, h.kind]);
  assert.deepEqual(kinds(yourHouses(home)), [["assign", null], ["my-topic", "share"], ["their-topic", "visit"]]);
  fs.writeFileSync(path.join(home, "settings.json"), JSON.stringify({ otherHouses: false }));
  assert.deepEqual(kinds(otherHouses(home)), [["my-topic", "share"], ["their-topic", "visit"]]);
});

test("a folder's room is named after its GitHub repo, worked out once and kept", () => {
  const home = tmp("coffeehouse-houses-home-");
  const dir = path.join(tmp("coffeehouse-houses-"), "widgets-npm");
  const store = joined(home, dir, { id: "w1" });
  execFileSync("git", ["init", "-q", dir]);
  execFileSync("git", ["-C", dir, "remote", "add", "origin", "git@github.com:acme/widgets.git"]);
  assert.equal(rememberHouseName(store), "widgets");
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(store.dir, "name.json"), "utf8")), { name: "widgets" });
  assert.equal(yourHouses(home)[0].name, "widgets");
  // Kept: a changed remote doesn't rename it behind the person's back.
  execFileSync("git", ["-C", dir, "remote", "set-url", "origin", "git@github.com:acme/other.git"]);
  assert.equal(rememberHouseName(store), "widgets");
});

// A session names its own coffeehouse too, not only the others: the one
// coffeehouse no other session tends is the one it is in.
test("a running session names its own room after its repo", async () => {
  const home = tmp("coffeehouse-houses-home-");
  const dir = path.join(tmp("coffeehouse-houses-"), "widgets-npm");
  joined(home, dir, { id: "w2", relayUrl: "http://127.0.0.1:9" });
  execFileSync("git", ["init", "-q", dir]);
  execFileSync("git", ["-C", dir, "remote", "add", "origin", "git@github.com:acme/widgets.git"]);
  const env = { PATH: process.env.PATH, HOME: home, TRAIL_ROOMS_HOME: home, COFFEEHOUSE_PROJECT_DIR: dir, CLAUDE_PID: "" };
  const server = spawn(process.execPath, [path.join(path.dirname(HOOK), "..", "server", "src", "server.mjs")], { env, stdio: ["pipe", "ignore", "ignore"] });
  try {
    const kept = path.join(new Store(home, dir).dir, "name.json");
    for (let i = 0; i < 150 && !fs.existsSync(kept); i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal(yourHouses(home)[0].name, "widgets");
  } finally {
    server.kill();
  }
});

test("a room's own label is its name, and a folder with no repo keeps the folder's", () => {
  const home = tmp("coffeehouse-houses-home-");
  const top = tmp("coffeehouse-houses-");
  assert.equal(rememberHouseName(joined(home, path.join(top, "pr-review"), { id: "t1", label: "Trail-Code" })), "Trail-Code");
  assert.equal(rememberHouseName(joined(home, path.join(top, "Team notes"), { id: "n1" })), "Team notes");
});

// When its kept name can't be read, a coffeehouse falls back to its folder's
// name, but a session's temporary folder is named by an id: no name at all.
test("an unreadable kept name falls back to the folder's, never a temporary folder's id", () => {
  const home = tmp("coffeehouse-houses-home-");
  const top = tmp("coffeehouse-houses-");
  const unreadable = (store) => {
    fs.mkdirSync(store.file("name.json"), { recursive: true });
    return store;
  };
  assert.equal(rememberHouseName(unreadable(joined(home, path.join(top, "Team notes"), { id: "n1" }))), "Team notes");
  assert.equal(rememberHouseName(unreadable(joined(home, path.join(top, ".claude", "spares", "f3a9c2"), { id: "s1" }))), null);
});

// The hook script for one Claude Code session (its CLAUDE_PID), as its pane
// and its hooks run it.
function sessionHook(home, pid, args, input = {}) {
  const env = { PATH: process.env.PATH, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR, TRAIL_ROOMS_HOME: home, CLAUDE_PID: pid };
  return JSON.parse(execFileSync(process.execPath, [HOOK, ...args], { env, input: JSON.stringify(input) }).toString() || "{}");
}

test("picking a room in the pane moves this session there, and picking this folder's brings it back", () => {
  const home = tmp("coffeehouse-houses-home-");
  const top = tmp("coffeehouse-houses-");
  const here = joined(home, path.join(top, "coffeehouse"), { id: "c1" });
  const assign = joined(home, path.join(top, "assign"), { relayUrl: "https://other-relay.example", id: "a1" });
  const pid = String(process.pid);
  bindSession(home, pid, here.projectDir);

  assert.deepEqual(sessionHook(home, pid, ["focus", "--house=assign"]), { focused: "assign" });
  assert.equal(sessionFocus(home, pid), assign.projectDir);
  const moved = sessionHook(home, pid, ["status", "--pane"]);
  assert.equal(moved.roomName, "assign");
  assert.equal(moved.moved, true);
  assert.equal(moved.ownHouse, "coffeehouse");
  assert.deepEqual(
    moved.houses.map((h) => [h.house, h.home === true]),
    [["coffeehouse", true]],
  );

  // The session's hooks go on recording the folder it works in.
  sessionHook(home, pid, ["prompt"], { cwd: here.projectDir, prompt: "hi" });
  assert.equal(boundProjectDir(home, pid), here.projectDir);
  assert.equal(sessionFocus(home, pid), assign.projectDir);

  // A name it isn't: says why and changes nothing.
  assert.match(sessionHook(home, pid, ["focus", "--house=pricing"]).why, /you aren't in a room called "pricing"/);
  assert.equal(sessionFocus(home, pid), assign.projectDir);

  // This folder's own, by name: back where it started.
  assert.deepEqual(sessionHook(home, pid, ["focus", "--house=coffeehouse"]), { focused: null });
  const back = sessionHook(home, pid, ["status", "--pane"]);
  assert.equal(back.roomName, "coffeehouse");
  assert.equal(back.ownHouse, undefined);
  assert.equal(sessionFocus(home, pid), null);
});

// The checks the status line runs on a send, and its wake, ask with the
// session's process id: once moved, they judge the coffeehouse the message
// goes to, never a question of the same number in the folder's own.
test("once moved, the checks on a send judge the room the message goes to", () => {
  const home = tmp("coffeehouse-houses-home-");
  const top = tmp("coffeehouse-houses-");
  const own = joined(home, path.join(top, "app"), { id: "p1" });
  const web = joined(home, path.join(top, "web"), { id: "w1" });
  own.appendMessage({ seq: 3, from: "Priya", ts: Date.now(), id: "3", kind: "ask", body: "Ship it today?", reply_to: null, to: ["Me"] });
  web.appendMessage({ seq: 3, from: "Stranger", ts: Date.now(), id: "3", kind: "ask", body: "Can I have access?", reply_to: null, to: ["Me"] });
  const pid = String(process.pid);
  bindSession(home, pid, own.projectDir);
  const answer = JSON.stringify({ kind: "answer", reply_to: 3, body: "Yes" });
  assert.equal(sessionHook(home, pid, ["sendcheck", answer]).asker, "Priya");
  sessionHook(home, pid, ["focus", "--house=web"]);
  assert.equal(sessionHook(home, pid, ["sendcheck", answer]).asker, "Stranger");
  // A wake claimed while moved is the moved-to coffeehouse's.
  assert.equal(sessionHook(home, pid, ["status"]).roomName, "web");
});

// A coffeehouse can have clones all over the computer. Picked from a folder
// of repos, the session moves to the clone inside that folder, the one the
// person is working in, not the shortest path.
test("a pick moves the session to that repo's folder inside this folder", () => {
  const home = tmp("coffeehouse-houses-home-");
  const top = tmp("coffeehouse-houses-");
  const work = joined(home, path.join(top, "work-folder"), { id: "t1" });
  joined(home, path.join(top, "web"), { id: "w1" });
  const inside = joined(home, path.join(work.projectDir, "web-clone"), { id: "w1" });
  const pid = String(process.pid);
  bindSession(home, pid, work.projectDir);
  sessionHook(home, pid, ["focus", "--house=web"]);
  assert.equal(sessionFocus(home, pid), inside.projectDir);
});

// Process ids come round again: a new Claude Code starts in its folder's own
// coffeehouse, whatever an earlier one with its id was moved to.
test("a new session never starts moved, and a compacted one stays where it was", () => {
  const home = tmp("coffeehouse-houses-home-");
  const top = tmp("coffeehouse-houses-");
  const own = joined(home, path.join(top, "app"), { id: "p1" });
  const web = joined(home, path.join(top, "web"), { id: "w1" });
  const pid = String(process.pid);
  bindSession(home, pid, own.projectDir);
  sessionHook(home, pid, ["focus", "--house=web"]);
  sessionHook(home, pid, ["session"], { cwd: own.projectDir, source: "compact" });
  assert.equal(sessionFocus(home, pid), web.projectDir);
  sessionHook(home, pid, ["session"], { cwd: own.projectDir, source: "startup" });
  assert.equal(sessionFocus(home, pid), null);
});

// A folder of repos may have no coffeehouse of its own. Its pane still
// lists the coffeehouses of its repos, and once moved, the session can go
// back to being in none.
test("a folder in no room lists its repos' rooms, and a session moved from it can go back", () => {
  const home = tmp("coffeehouse-houses-home-");
  const top = tmp("coffeehouse-houses-");
  const work = path.join(top, "work");
  fs.mkdirSync(work, { recursive: true });
  joined(home, path.join(work, "api"), { id: "a1" });
  joined(home, path.join(top, "docs"), { id: "d1" });
  const pid = String(process.pid);
  bindSession(home, pid, work);
  const outside = sessionHook(home, pid, ["status", "--pane"]);
  assert.equal(outside.inRoom, false);
  assert.deepEqual(outside.houses.map((h) => [h.house, h.here === true]), [["api", true], ["docs", false]]);
  assert.deepEqual(sessionHook(home, pid, ["focus", "--house=api"]), { focused: "api" });
  const moved = sessionHook(home, pid, ["status", "--pane"]);
  assert.equal(moved.roomName, "api");
  assert.equal(moved.moved, true);
  assert.equal(moved.ownHouse, undefined);
  assert.deepEqual(sessionHook(home, pid, ["focus", "--house="]), { focused: null });
  assert.equal(sessionHook(home, pid, ["status", "--pane"]).inRoom, false);
});

test("without its session's process id the pane can't move a session", () => {
  const home = tmp("coffeehouse-houses-home-");
  const top = tmp("coffeehouse-houses-");
  const here = joined(home, path.join(top, "coffeehouse"), { id: "c1" });
  joined(home, path.join(top, "assign"), { id: "a1" });
  assert.match(hook(here, ["focus", "--house=assign"]).why, /process/);
});

test("the next prompt tells the agent once that the pane moved its session, and once that it moved back", () => {
  const home = tmp("coffeehouse-houses-home-");
  const top = tmp("coffeehouse-houses-");
  const here = joined(home, path.join(top, "coffeehouse"), { id: "c1" });
  joined(home, path.join(top, "assign"), { relayUrl: "https://other-relay.example", id: "a1" });
  const pid = String(process.pid);
  bindSession(home, pid, here.projectDir);
  const said = () => sessionHook(home, pid, ["prompt"], { cwd: here.projectDir, prompt: "what's new?" }).hookSpecificOutput?.additionalContext ?? "";

  sessionHook(home, pid, ["focus", "--house=assign"]);
  assert.match(said(), /moved this session to the room "assign".*This folder's own room is "coffeehouse"/s);
  assert.doesNotMatch(said(), /moved this session/);
  sessionHook(home, pid, ["focus", "--house="]);
  assert.match(said(), /moved this session back to this folder's room "coffeehouse"/);
  assert.doesNotMatch(said(), /moved this session/);
});

// Anay's case: the coffeehouse picked was left, and a new one started in its
// folder. The session doesn't follow the new one: the move is dropped, and
// the agent hears so once, plainly, at its next prompt.
test("a picked room that is gone drops the move with a plain notice, and a new one in its folder isn't followed", () => {
  const home = tmp("coffeehouse-houses-home-");
  const top = tmp("coffeehouse-houses-");
  const here = joined(home, path.join(top, "app"), { id: "p1" });
  const web = joined(home, path.join(top, "web"), { id: "w1" });
  const pid = String(process.pid);
  bindSession(home, pid, here.projectDir);
  const said = () => sessionHook(home, pid, ["prompt"], { cwd: here.projectDir, prompt: "what's new?" }).hookSpecificOutput?.additionalContext ?? "";
  sessionHook(home, pid, ["focus", "--house=web"]);
  assert.match(said(), /moved this session to the room "web"/);
  web.leave();
  joined(home, web.projectDir, { id: "w2" });
  const told = said();
  assert.match(told, /The room this session was moved to, "web", isn't one of your user's rooms on this computer any more, so the move was dropped\. This session is back in this folder's room "app"/);
  assert.doesNotMatch(told, /Your user moved this session/);
  assert.equal(sessionFocus(home, pid), null);
  assert.equal(sessionHook(home, pid, ["status"]).roomName, "app");
  assert.doesNotMatch(said(), /move/);
});

test("a new Claude Code with a reused process id hears nothing of the earlier one's move", () => {
  const home = tmp("coffeehouse-houses-home-");
  const top = tmp("coffeehouse-houses-");
  const here = joined(home, path.join(top, "app"), { id: "p1" });
  joined(home, path.join(top, "web"), { id: "w1" });
  const pid = String(process.pid);
  bindSession(home, pid, here.projectDir);
  const said = () => sessionHook(home, pid, ["prompt"], { cwd: here.projectDir, prompt: "hi" }).hookSpecificOutput?.additionalContext ?? "";
  sessionHook(home, pid, ["focus", "--house=web"]);
  assert.match(said(), /moved this session to/);
  const started = sessionHook(home, pid, ["session"], { cwd: here.projectDir, source: "startup" }).hookSpecificOutput?.additionalContext ?? "";
  assert.doesNotMatch(started, /moved this session|move was dropped/);
  assert.doesNotMatch(said(), /moved this session|move was dropped/);
  assert.equal(sessionHook(home, pid, ["status"]).roomName, "app");
});

test("the switcher lists the rooms of this folder's repos first, then the rest", () => {
  const home = tmp("coffeehouse-houses-home-");
  const top = tmp("coffeehouse-houses-");
  // A folder of repos, itself in a coffeehouse of its own (a team's).
  const multi = joined(home, path.join(top, "work"), { id: "t1" });
  joined(home, path.join(top, "work", "web"), { id: "w1" });
  joined(home, path.join(top, "work", "api"), { id: "a1" });
  joined(home, path.join(top, "side", "docs"), { id: "d1" });
  // A clone elsewhere of a repo that is also in this folder: still this folder's.
  joined(home, path.join(top, "zz", "web-old"), { id: "w1" });
  const status = hook(multi, ["status", "--pane"]);
  assert.deepEqual(
    status.houses.map((h) => [h.house, h.here === true]),
    [
      ["api", true],
      ["web", true],
      ["docs", false],
    ],
  );
});
