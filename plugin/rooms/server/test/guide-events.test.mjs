// The guide's events (How to use in the room pane), on this machine's side:
// the pane queues each moment in this folder's state through check-inbox's
// guide step, and the server sends the queue to its relay as event frames,
// as it sends the person's character: on connecting and on each ping. Only
// to a relay that lists "events", and never for someone who opted out of the
// usage counts: their queue is dropped unsent.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { newKey } from "../src/crypto.mjs";
import { GUIDE_EVENTS, MAX_QUEUED, guideEvent, queueGuideEvent, takeGuideEvents } from "../src/guide-events.mjs";
import { RelayConnection } from "../src/relay-client.mjs";
import { Store } from "../src/store.mjs";
// As the relay lists them (relay/src/protocol.js in trailhq/coffeehouse).
const RELAY_GUIDE_EVENTS = {"guide_open": ["button"], "guide_nudge_click": ["hello", "onboarding", "reviews", "incident", "help", "general"]};

const here = path.dirname(fileURLToPath(import.meta.url));
const tmpHome = () => fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-guide-test-"));
const WITH_EVENTS = ["add", "private", "look", "events"];

// A coffeehouse this folder is in, and a connection to a stand-in relay that
// records what it is sent.
function setup({ features = WITH_EVENTS, noCount = false, guest = false } = {}) {
  const store = new Store(tmpHome(), "/projects/demo");
  const room = { relayUrl: "http://relay.test", room: "r1", token: "t", key: newKey(), name: "Me", member: "m".repeat(43) };
  store.saveRoom(room);
  const conn = new RelayConnection({ store, room, noCount, guest });
  const sent = [];
  conn.ws = { readyState: 1, send: (wire) => sent.push(JSON.parse(wire)) };
  const events = () => sent.filter((f) => f.type === "event");
  const rooms = async () => conn.handle(JSON.stringify({ type: "rooms", rooms: [], features }));
  const queue = (event, detail = null) => store.updateHookState((h) => queueGuideEvent(h, { event, detail }));
  return { store, conn, events, rooms, queue };
}

test("the plugin's guide events are the relay's, with the same details", () => {
  assert.deepEqual(JSON.parse(JSON.stringify(GUIDE_EVENTS)), RELAY_GUIDE_EVENTS);
});

test("a Try it is counted by the pane's own keys for it", () => {
  // The pane's Try it keys, as tests/house.test.tsx checks them in the pane.
  assert.deepEqual([...GUIDE_EVENTS.guide_nudge_click], ["hello", "onboarding", "reviews", "incident", "help", "general"]);
});

test("a guide event is one of the two, with only the detail it takes", () => {
  assert.deepEqual(guideEvent("guide_open", "button"), { event: "guide_open", detail: "button" });
  assert.deepEqual(guideEvent("guide_nudge_click", "incident"), { event: "guide_nudge_click", detail: "incident" });
  // The room has no banner, so nothing about one is counted.
  for (const [event, detail] of [["guide_open"], ["guide_open", "banner"], ["guide_open", "first_join"], ["guide_nudge_click", "ask"], ["guide_banner_shown"], ["guide_banner_closed"], ["message_sent"], [undefined]]) {
    assert.equal(guideEvent(event, detail), null, `${event} ${detail}`);
  }
});

test("the queue keeps its events in order, and only the latest few", () => {
  let h = {};
  for (let i = 0; i < MAX_QUEUED + 5; i++) h = { ...h, ...queueGuideEvent(h, { event: "guide_open", detail: "button" }, 1000 + i) };
  assert.equal(h.guideEvents.length, MAX_QUEUED);
  assert.equal(h.guideEvents[0].at, 1005, "the oldest go first");
  const { events, change } = takeGuideEvents(h);
  assert.equal(events.length, MAX_QUEUED);
  assert.deepEqual(change, { guideEvents: [] });
  assert.deepEqual(takeGuideEvents({}), { events: [], change: null });
});

test("the server sends queued guide events to a relay that takes them, in order, and then forgets them", async () => {
  const { store, conn, events, rooms, queue } = setup();
  queue("guide_open", "button");
  queue("guide_nudge_click", "hello");
  await rooms();
  await conn.sendGuideEvents();
  assert.deepEqual(events(), [
    { type: "event", event: "guide_open", detail: "button" },
    { type: "event", event: "guide_nudge_click", detail: "hello" },
  ]);
  assert.deepEqual(store.hookState().guideEvents, []);
  queue("guide_nudge_click", "general");
  await conn.sendGuideEvents();
  assert.deepEqual(events().at(-1), { type: "event", event: "guide_nudge_click", detail: "general" });
  assert.equal(events().length, 3, "nothing is sent twice");
});

test("a relay that doesn't list events gets none, and they wait in the queue", async () => {
  const { store, conn, events, rooms, queue } = setup({ features: ["add", "private", "look"] });
  queue("guide_open", "button");
  await rooms();
  await conn.sendGuideEvents();
  assert.deepEqual(events(), []);
  assert.equal(store.hookState().guideEvents.length, 1);
});

test("someone who opted out of the usage counts sends no guide events, and their queue is dropped", async () => {
  const { store, conn, events, rooms, queue } = setup({ noCount: true });
  queue("guide_open", "button");
  await rooms();
  await conn.sendGuideEvents();
  assert.deepEqual(events(), []);
  assert.deepEqual(store.hookState().guideEvents, []);
});

test("a session's connection to another folder's coffeehouse leaves that folder's queue alone", async () => {
  // A session in folder B keeps an uncounted connection to folder A's
  // coffeehouse, so it can hear it: that is no opt-out, and A's own session
  // sends A's queue.
  const { store, conn, events, rooms, queue } = setup({ guest: true, noCount: true });
  queue("guide_open", "button");
  await rooms();
  await conn.sendGuideEvents();
  assert.deepEqual(events(), []);
  assert.equal(store.hookState().guideEvents.length, 1);
});

test("the pane's guide step queues a moment in this folder's state, and refuses anything else", () => {
  const home = tmpHome();
  const project = fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-guide-project-"));
  const script = path.join(here, "../../hooks/check-inbox.mjs");
  const env = { ...process.env, TRAIL_ROOMS_HOME: home, CLAUDE_PROJECT_DIR: project };
  for (const name of ["CLAUDE_PLUGIN_DATA", "CLAUDE_PID", "COFFEEHOUSE_PROJECT_DIR", "UNPAIR_HOME"]) delete env[name];
  const run = (...args) => JSON.parse(execFileSync(process.execPath, [script, ...args], { env, encoding: "utf8" }));
  assert.deepEqual(run("guide", "guide_open", "button"), { ok: true });
  assert.deepEqual(run("guide", "guide_nudge_click", "reviews"), { ok: true });
  assert.deepEqual(run("guide", "guide_banner_shown"), { ok: false });
  assert.deepEqual(run("guide", "guide_open", "first_join"), { ok: false });
  assert.deepEqual(run("guide", "message_sent"), { ok: false });
  const queued = new Store(home, project).hookState().guideEvents;
  assert.deepEqual(
    queued.map(({ event, detail }) => [event, detail]),
    [
      ["guide_open", "button"],
      ["guide_nudge_click", "reviews"],
    ],
  );
  assert.ok(queued.every((e) => Number.isFinite(e.at)));
});
