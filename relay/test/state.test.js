// The installs kept from events (migrations/0004_state.sql): one row per
// install, kept current by triggers on events as every event is stored, and
// rebuilt from events by scripts/rebuild-state.sql. Timestamps with their
// time zones only: dates are worked out when a report is read.

import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { Metrics } from "../src/metrics.js";
import { fakeD1, opts } from "./harness.js";

const A = `1.${"a".repeat(22)}`;
const B = `1.${"b".repeat(22)}`;
const C = `1.${"c".repeat(22)}`;
const D = `1.${"d".repeat(22)}`;
const LA = "America/Los_Angeles";
const HOUSE = "a1b2c3d4e5f6a7b8c9d0e1f2";
const RID = "3f9c2a7b1d4e6f80";

async function story() {
  const db = fakeD1();
  const m = new Metrics(db);
  const ev = (event, install, at, extra = {}) => m.eventRecorded({ event, install, eventTimestamp: at, eventTimezone: LA, now: Date.parse(at) + 1000, ...extra });
  const here = { house: HOUSE, houseVisibility: "public", roomVisibility: "public" };
  // A starts a coffeehouse on Dec 11 and talks in it; one away note goes out by itself.
  await ev("plugin_installed", A, "2026-12-11T18:01:00.000Z", { agent: "claude-code", toVersion: "0.1.57" });
  await ev("install_init", A, "2026-12-11T18:00:00.000Z", { arrivedAs: "new" });
  await ev("house_created", A, "2026-12-11T18:20:00.000Z", here);
  await ev("room_joined", A, "2026-12-11T18:20:00.000Z", here);
  await ev("message_sent", A, "2026-12-11T19:00:00.000Z", { ...here, sentBy: "person" });
  await ev("message_sent", A, "2026-12-11T19:30:00.000Z", { ...here, sentBy: "automatic" });
  // B installs in Codex the same evening and joins the next day.
  await ev("install_init", B, "2026-12-11T20:00:00.000Z", { arrivedAs: "new" });
  await ev("plugin_installed", B, "2026-12-11T20:01:00.000Z", { agent: "codex", toVersion: "0.1.57" });
  await ev("room_joined", B, "2026-12-12T17:00:00.000Z", here);
  await ev("message_sent", B, "2026-12-12T17:30:00.000Z", { ...here, sentBy: "person" });
  // A starts a room inside it, talks there, and later updates.
  await ev("room_created", A, "2026-12-12T18:00:00.000Z", { ...here, room: RID });
  await ev("room_joined", A, "2026-12-12T18:00:00.000Z", { ...here, room: RID });
  await ev("message_sent", A, "2026-12-12T18:10:00.000Z", { ...here, room: RID, sentBy: "person" });
  await ev("plugin_updated", A, "2026-12-13T09:00:00.000Z", { fromVersion: "0.1.57", toVersion: "0.1.58" });
  // A adds Codex, still on the older release: A's latest version stays the newer one.
  await ev("plugin_installed", A, "2026-12-13T10:00:00.000Z", { agent: "codex", toVersion: "0.1.57" });
  // C installs and does nothing else.
  await ev("install_init", C, "2026-12-11T21:00:00.000Z");
  // D, someone from before install ids, updates: its install arrived as a
  // member, and its first agent is a plugin_updated from before install ids.
  await ev("install_init", D, "2026-12-12T09:00:00.000Z", { arrivedAs: "member" });
  await ev("plugin_updated", D, "2026-12-12T09:01:00.000Z", { agent: "claude-code", toVersion: "0.1.58" });
  return db;
}

const table = (db, name, order) => db.raw.prepare(`SELECT * FROM ${name} ORDER BY ${order}`).all().map((r) => ({ ...r }));
const tables = (db) => ({ installs: table(db, "installs", "install_id") });

// Only what a report reads: the seat counts from before install ids, the time
// to first pull request, the events, and the installs kept from them. A table
// nothing reads is one more thing to keep right; it comes back, rebuilt from
// events, when a report needs it.
test("the counts database keeps the seat counts, the time to first PR, the events and the installs, and nothing else", opts, () => {
  const names = fakeD1()
    .raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .all()
    .map((r) => r.name);
  assert.deepEqual(names, ["events", "installs", "pr_days", "room_days", "seat_days"]);
});

test("each event keeps the installs table current", opts, async () => {
  const db = await story();
  const { installs } = tables(db);
  assert.deepEqual(installs, [
    { install_id: A, installed_at: "2026-12-11", installed_tz: LA, arrived_as: "new", first_agent: "claude-code", first_agent_at: "2026-12-11T18:01:00.000Z", latest_version: "0.1.58", latest_version_at: "2026-12-13T09:00:00.000Z", first_room_at: "2026-12-11T18:20:00.000Z", first_room_tz: LA, first_usage_at: "2026-12-11T19:00:00.000Z", first_usage_tz: LA, latest_usage_at: "2026-12-12T18:10:00.000Z", latest_usage_tz: LA, messages: 2 },
    { install_id: B, installed_at: "2026-12-11", installed_tz: LA, arrived_as: "new", first_agent: "codex", first_agent_at: "2026-12-11T20:01:00.000Z", latest_version: "0.1.57", latest_version_at: "2026-12-11T20:01:00.000Z", first_room_at: "2026-12-12T17:00:00.000Z", first_room_tz: LA, first_usage_at: "2026-12-12T17:30:00.000Z", first_usage_tz: LA, latest_usage_at: "2026-12-12T17:30:00.000Z", latest_usage_tz: LA, messages: 1 },
    { install_id: C, installed_at: "2026-12-11", installed_tz: LA, arrived_as: null, first_agent: null, first_agent_at: null, latest_version: null, latest_version_at: null, first_room_at: null, first_room_tz: null, first_usage_at: null, first_usage_tz: null, latest_usage_at: null, latest_usage_tz: null, messages: 0 },
    { install_id: D, installed_at: "2026-12-12", installed_tz: LA, arrived_as: "member", first_agent: "claude-code", first_agent_at: "2026-12-12T09:01:00.000Z", latest_version: "0.1.58", latest_version_at: "2026-12-12T09:01:00.000Z", first_room_at: null, first_room_tz: null, first_usage_at: null, first_usage_tz: null, latest_usage_at: null, latest_usage_tz: null, messages: 0 },
  ]);
});

test("rebuilding keeps every column of every event, the guide's detail, the room counts and the versions too", opts, async () => {
  const db = await story();
  db.raw.exec("UPDATE events SET detail = 'button' WHERE rowid = 1");
  db.raw.exec("UPDATE events SET num_members = 3, num_users = 2, num_members_active = 2, num_users_active = 1, room_messages = 40 WHERE event = 'room_joined'");
  db.raw.exec("UPDATE events SET server_version = '0.1.68', plugin_version = '0.1.69'");
  const all = () => db.raw.prepare("SELECT * FROM events ORDER BY rowid").all().map((r) => ({ ...r }));
  const before = all();
  db.raw.exec(fs.readFileSync(new URL("../scripts/rebuild-state.sql", import.meta.url), "utf8"));
  assert.deepEqual(all(), before);
});

test("the installs rebuilt from events come out the same", opts, async () => {
  const db = await story();
  const before = tables(db);
  db.raw.exec(fs.readFileSync(new URL("../scripts/rebuild-state.sql", import.meta.url), "utf8"));
  assert.deepEqual(tables(db), before);
  assert.equal(db.raw.prepare("SELECT COUNT(*) AS n FROM events").get().n, 18, "every event is still there");
});

test("migration 0007 fills the local server's version on past plugin_installed and plugin_updated rows, from to_version, and nothing else", opts, async () => {
  const sqlite = await import("node:sqlite");
  const db = new sqlite.DatabaseSync(":memory:");
  const dir = new URL("../migrations/", import.meta.url);
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  const at = files.indexOf("0007_versions.sql");
  assert.ok(at > 0, "migration 0007 is there");
  for (const f of files.slice(0, at)) db.exec(fs.readFileSync(new URL(f, dir), "utf8"));
  const add = db.prepare("INSERT INTO events (event, install_id, event_timestamp, received_timestamp, agent, from_version, to_version, sent_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
  const t = (m) => `2026-12-15T10:${String(m).padStart(2, "0")}:00.000Z`;
  add.run("install_init", A, "2026-12-11", t(0), null, null, null, null);
  add.run("plugin_installed", A, t(1), t(1), "claude-code", null, "0.1.63", null);
  add.run("plugin_updated", A, t(2), t(2), null, "0.1.63", "0.1.64", null);
  add.run("plugin_updated", B, t(3), t(3), "codex", null, "0.1.63", null); // a member's, from before install ids
  add.run("message_sent", A, t(4), t(4), "claude-code", null, null, "person");
  db.exec(fs.readFileSync(new URL(files[at], dir), "utf8"));
  const rows = db.prepare("SELECT event, server_version, plugin_version FROM events ORDER BY rowid").all().map((r) => [r.event, r.server_version, r.plugin_version]);
  assert.deepEqual(rows, [
    ["install_init", null, null],
    ["plugin_installed", "0.1.63", null],
    ["plugin_updated", "0.1.64", null],
    ["plugin_updated", "0.1.63", null],
    ["message_sent", null, null],
  ]);
});
