// Who was in a room when someone joined it or sent to it, as counts on those
// two events: num_members and num_members_active (names: people and their
// agents), num_users and num_users_active (installs: an agent on its person's
// machine is the same user), and room_messages on a join. The person joining
// or sending is always counted, active too, so anyone else there is n - 1.

import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeD1, opts } from "./harness.js";

const { roomCounts } = await import("../src/room-counts.js");
const { Metrics } = await import("../src/metrics.js");

test("someone alone in a room is 1 member and 1 user, active", () => {
  assert.deepEqual(roomCounts({ members: ["sam"], stored: [], live: [], self: { name: "sam", tag: "S" } }), {
    num_members: 1,
    num_users: 1,
    num_members_active: 1,
    num_users_active: 1,
  });
});

test("an agent is a member of its own but the same user as its person; a second machine is another user", () => {
  const got = roomCounts({
    members: ["alex", "alex's agent", "sam"],
    stored: [
      { name: "alex", tag: "A" },
      { name: "alex's agent", tag: "A" },
      { name: "alex", tag: "C" },
      { name: "sam", tag: "S" },
    ],
    live: [
      { name: "alex", tag: "A", active: true },
      { name: "alex's agent", tag: "A", active: false },
    ],
    self: { name: "sam", tag: "S" },
  });
  assert.deepEqual(got, { num_members: 3, num_users: 3, num_members_active: 2, num_users_active: 2 });
});

test("a member never seen with an install (an old plugin, or opted out) is a member but no user", () => {
  const got = roomCounts({ members: ["sam", "olive"], stored: [{ name: "sam", tag: "S" }], live: [{ name: "olive", tag: null, active: true }], self: { name: "sam", tag: "S" } });
  assert.deepEqual(got, { num_members: 2, num_users: 1, num_members_active: 2, num_users_active: 1 });
});

test("only the room's members count: a former member, or someone in another room of the coffeehouse, is no one here", () => {
  const got = roomCounts({
    members: ["sam", "maya"],
    stored: [
      { name: "maya", tag: "M" },
      { name: "gone", tag: "G" },
      { name: "alex", tag: "A" },
    ],
    live: [
      { name: "alex", tag: "A", active: true },
      { name: "maya", tag: "M", active: false },
    ],
    self: { name: "sam", tag: "S" },
  });
  assert.deepEqual(got, { num_members: 2, num_users: 2, num_members_active: 1, num_users_active: 1 });
});

test("the person acting counts even before their name or install is stored", () => {
  const got = roomCounts({ members: ["alex"], stored: [{ name: "alex", tag: "A" }], live: [], self: { name: "sam", tag: "S" } });
  assert.deepEqual(got, { num_members: 2, num_users: 2, num_members_active: 1, num_users_active: 1 });
});

test("a part that couldn't be read leaves only its own counts empty", () => {
  const room = { members: ["sam", "alex"], stored: [{ name: "alex", tag: "A" }], live: [{ name: "alex", tag: "A", active: true }], self: { name: "sam", tag: "S" } };
  assert.deepEqual(roomCounts({ ...room, stored: null }), { num_members: 2, num_users: null, num_members_active: 2, num_users_active: 2 });
  assert.deepEqual(roomCounts({ ...room, live: null }), { num_members: 2, num_users: 2, num_members_active: null, num_users_active: null });
  assert.deepEqual(roomCounts({ ...room, members: null }), { num_members: null, num_users: null, num_members_active: null, num_users_active: null });
});

test("the counts are kept on joins and sends only, which name their room, and only as whole numbers", opts, async () => {
  const db = fakeD1();
  const metrics = new Metrics(db);
  const ID = `1.${"a".repeat(22)}`;
  const counts = { num_members: 3, num_users: 2, num_members_active: 2, num_users_active: 1, room_messages: 40 };
  const at = (m) => `2026-12-16T10:${String(m).padStart(2, "0")}:00.000Z`;
  await metrics.eventRecorded({ event: "room_joined", install: ID, house: "h".repeat(24), counts, now: Date.parse(at(1)) });
  await metrics.eventRecorded({ event: "message_sent", install: ID, house: "h".repeat(24), sentBy: "person", counts, now: Date.parse(at(2)) });
  await metrics.eventRecorded({ event: "room_created", install: ID, house: "h".repeat(24), room: "pricing0001", counts, now: Date.parse(at(3)) });
  await metrics.eventRecorded({ event: "room_joined", install: ID, house: "h".repeat(24), room: "pricing0001", counts: { num_members: -1, num_users: 1.5, num_members_active: "2", num_users_active: null, room_messages: 7 }, now: Date.parse(at(4)) });
  await metrics.eventRecorded({ event: "guide_open", install: ID, house: "h".repeat(24), detail: "button", counts, now: Date.parse(at(5)) });
  await metrics.eventRecorded({ event: "plugin_updated", install: ID, fromVersion: "0.1.66", toVersion: "0.1.67", counts, now: Date.parse(at(6)) });
  await metrics.eventRecorded({ event: "message_sent", install: ID, sentBy: "person", counts, now: Date.parse(at(7)) }); // no coffeehouse given
  const rows = db.raw.prepare("SELECT event, num_members, num_users, num_members_active, num_users_active, room_messages FROM events ORDER BY rowid").all().map((r) => ({ ...r }));
  const all = { num_members: 3, num_users: 2, num_members_active: 2, num_users_active: 1, room_messages: 40 };
  const none = { num_members: null, num_users: null, num_members_active: null, num_users_active: null, room_messages: null };
  assert.deepEqual(rows, [
    { event: "room_joined", ...all },
    { event: "message_sent", ...all },
    { event: "room_created", ...none },
    { event: "room_joined", ...none, room_messages: 7 },
    { event: "guide_open", ...none },
    { event: "plugin_updated", ...none },
    { event: "message_sent", ...none },
  ]);
});
