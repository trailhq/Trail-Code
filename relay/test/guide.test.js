// The guide's events: How to use in the room pane. Like the P0 events, the
// relay records each against the install on the connection that says it, in
// that connection's coffeehouse, by its own clock: guide_open (from the ?
// button) and guide_nudge_click (a Try it, with which one as its use). The plugin sends them only to a relay
// that lists "events" in its features, and never when the person opted out.

import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeD1, installSocketRuntime, namespace, opts, trackMetrics } from "./harness.js";

const { Room } = await import("../src/index.js");
const { Directory } = await import("../src/directory.js");
const { FEATURES, parseClientFrame, sha256 } = await import("../src/protocol.js");

const HOUSE = "b".repeat(24);
const TOKEN = "t".repeat(43);
const ID = `1.${"a".repeat(22)}`;
const LA = "America/Los_Angeles";
const INSTALL = { id: ID, installedOn: "2026-12-11", timezone: LA };

async function setup() {
  const METRICS = fakeD1();
  const env = { METRICS };
  env.DIRECTORY = namespace(Directory, env);
  env.ROOMS = namespace(Room, env);
  const room = env.ROOMS.getByName(HOUSE);
  await room.init(await sha256(TOKEN), await sha256("c".repeat(43)), "public");
  const sockets = [];
  room.ctx.getWebSockets = () => sockets;
  const join = (name, attachment) => {
    const ws = {
      attachment: { name, login: null, githubId: null, room: HOUSE, connectedAt: Date.now(), activeAt: 0, secretHash: "h", tokenHash: "t", rooms: true, ...attachment },
      sent: [],
      serializeAttachment(v) {
        this.attachment = structuredClone(v);
      },
      deserializeAttachment() {
        return this.attachment;
      },
      send(wire) {
        this.sent.push(JSON.parse(wire));
      },
      close() {},
    };
    sockets.push(ws);
    return ws;
  };
  const settled = await trackMetrics();
  const say = async (ws, frame) => {
    await room.webSocketMessage(ws, JSON.stringify(frame));
    await settled();
  };
  const events = async () => {
    await settled();
    return METRICS.raw.prepare("SELECT * FROM events ORDER BY rowid").all().map((r) => ({ ...r }));
  };
  return { join, say, events };
}
installSocketRuntime();

test("a relay that records the guide's events says so in its features", () => {
  assert.ok(FEATURES.includes("events"));
});

test("an event frame is one of the guide's two, with only the detail it takes", () => {
  const ok = [
    [{ type: "event", event: "guide_open", detail: "button" }, "button"],
    ...["hello", "onboarding", "reviews", "incident", "help", "general"].map((use) => [{ type: "event", event: "guide_nudge_click", detail: use }, use]),
  ];
  for (const [frame, detail] of ok) assert.deepEqual(parseClientFrame(JSON.stringify(frame)), { type: "event", event: frame.event, detail }, JSON.stringify(frame));
  const bad = [
    { type: "event", event: "message_sent" },
    { type: "event", event: "install_init" },
    { type: "event", event: "guide_open" },
    { type: "event", event: "guide_open", detail: "first_join" },
    { type: "event", event: "guide_nudge_click", detail: "ask" },
    // The room has no banner, so nothing about one is counted.
    { type: "event", event: "guide_banner_shown" },
    { type: "event", event: "guide_banner_closed" },
    { type: "event", event: "guide_open", detail: "banner" },
    { type: "event" },
  ];
  for (const frame of bad) assert.throws(() => parseClientFrame(JSON.stringify(frame)), /event/, JSON.stringify(frame));
});

test("a counted install's guide events are kept with its install, its coffeehouse and what each says", opts, async () => {
  const { join, say, events } = await setup();
  const asha = join("Asha", { counted: true, install: { ...INSTALL, currentTimezone: "Asia/Kolkata" } });
  const before = Date.now();
  await say(asha, { type: "event", event: "guide_open", detail: "button" });
  await say(asha, { type: "event", event: "guide_nudge_click", detail: "incident" });
  await say(asha, { type: "event", event: "guide_nudge_click", detail: "hello" });
  const got = await events();
  assert.deepEqual(
    got.map((e) => [e.event, e.install_id, e.event_timezone, e.detail]),
    [
      ["guide_open", ID, "Asia/Kolkata", "button"],
      ["guide_nudge_click", ID, "Asia/Kolkata", "incident"],
      ["guide_nudge_click", ID, "Asia/Kolkata", "hello"],
    ],
  );
  for (const e of got) {
    assert.ok(e.house_id, "in the coffeehouse the connection is in");
    assert.equal(e.room_id, null, "not tied to a room inside it");
    assert.equal(e.event_timestamp, e.received_timestamp, "by the relay's clock");
    assert.ok(Date.parse(e.event_timestamp) >= before);
  }
  // Silent, like a look: nothing comes back for an event.
  assert.deepEqual(asha.sent, []);
});

test("a guide event from someone who opted out, or from before install ids, is never kept", opts, async () => {
  const { join, say, events } = await setup();
  const out = join("Ben", { counted: false, install: INSTALL });
  const old = join("Cy", { counted: true });
  await say(out, { type: "event", event: "guide_open", detail: "button" });
  await say(old, { type: "event", event: "guide_open", detail: "button" });
  assert.deepEqual(await events(), []);
  assert.deepEqual([out.sent, old.sent], [[], []]);
});

test("a guide event that comes with no coffeehouse is still kept, its coffeehouse and room blank", async () => {
  const { Metrics } = await import("../src/metrics.js");
  const METRICS = fakeD1();
  await new Metrics(METRICS).eventRecorded({ event: "guide_open", install: ID, eventTimezone: LA, detail: "button" });
  const rows = METRICS.raw.prepare("SELECT event, detail, house_id, house_visibility, room_id, room_visibility FROM events").all().map((r) => ({ ...r }));
  assert.deepEqual(rows, [{ event: "guide_open", detail: "button", house_id: null, house_visibility: null, room_id: null, room_visibility: null }]);
});
