import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_PR_MINUTES, Metrics, addDays, metricsResponse, parsePrReport, prResponse } from "../src/metrics.js";
import { fakeD1 } from "./harness.js";

const at = (day, hour = 12) => Date.parse(`${day}T${String(hour).padStart(2, "0")}:00:00Z`);

test("with no database bound, recording does nothing and the report says metrics are off", async () => {
  const m = new Metrics(undefined);
  assert.equal(m.enabled, false);
  await m.roomCreated("r1");
  await m.seatActive("r1", "alice", { messages: 1 });
  await m.badgeViewed("r1");
  await m.prOpened({ minutes: 5, inRoom: true });
  await assert.rejects(m.report("2026-12-03"), /metrics are off/);
});

test("nothing stored can be read back as a room id or a name", async () => {
  const db = fakeD1();
  const m = new Metrics(db);
  await m.roomCreated("5103f186d25614636c5996de", at("2026-12-01"));
  await m.seatActive("5103f186d25614636c5996de", "prats", { messages: 1, now: at("2026-12-01") });
  const dump = JSON.stringify([
    db.raw.prepare("SELECT * FROM seat_days").all(),
    db.raw.prepare("SELECT * FROM room_days").all(),
  ]);
  assert.doesNotMatch(dump, /5103f186/);
  assert.doesNotMatch(dump, /prats/);
});

test("active seats, messages and rooms are counted per UTC day", async () => {
  const m = new Metrics(fakeD1());
  await m.roomCreated("r1", at("2026-12-01"));
  await m.seatActive("r1", "alice", { now: at("2026-12-01") });
  await m.seatActive("r1", "alice", { messages: 1, now: at("2026-12-01") });
  await m.seatActive("r1", "alice", { messages: 1, now: at("2026-12-01", 23) });
  await m.seatActive("r1", "bob", { messages: 1, now: at("2026-12-01") });
  await m.seatActive("r2", "alice", { now: at("2026-12-02", 0) }); // same name, other room: another seat
  await m.badgeViewed("r1", at("2026-12-02"));
  await m.badgeViewed("r1", at("2026-12-02"));

  const r = await m.report("2026-12-02");
  const day1 = r.daily.find((d) => d.day === "2026-12-01");
  const day2 = r.daily.find((d) => d.day === "2026-12-02");
  assert.deepEqual(day1, { day: "2026-12-01", activeSeats: 2, activeRooms: 1, messages: 3, roomsCreated: 1, badgeViews: 0 });
  assert.deepEqual(day2, { day: "2026-12-02", activeSeats: 1, activeRooms: 1, messages: 0, roomsCreated: 0, badgeViews: 2 });
  assert.equal(r.daily.length, 30);
  assert.deepEqual(r.totals, { rooms: 2, seats: 3, messages: 3 });
});

test("daily, weekly and monthly active seats look back 1, 7 and 30 days", async () => {
  const m = new Metrics(fakeD1());
  const today = "2026-12-31";
  await m.seatActive("r", "today", { now: at(today) });
  await m.seatActive("r", "six-days-ago", { now: at(addDays(today, -6)) });
  await m.seatActive("r", "seven-days-ago", { now: at(addDays(today, -7)) });
  await m.seatActive("r", "29-days-ago", { now: at(addDays(today, -29)) });
  await m.seatActive("r", "30-days-ago", { now: at(addDays(today, -30)) });
  await m.seatActive("r", "tomorrow", { now: at(addDays(today, 1)) });

  const { activeSeats } = await m.report(today);
  assert.deepEqual(activeSeats, { day: 1, week: 2, month: 4, stickiness: 0.25 });
});

test("retention groups seats by the Monday of the week they were first seen", async () => {
  const m = new Metrics(fakeD1());
  // 2026-11-30 is a Monday. a and b start that week; c starts the next.
  await m.seatActive("r", "a", { now: at("2026-11-30") });
  await m.seatActive("r", "b", { now: at("2026-12-02") });
  await m.seatActive("r", "a", { now: at("2026-12-07") }); // a back in week 1
  await m.seatActive("r", "b", { now: at("2026-12-16") }); // b skips week 1, back in week 2
  await m.seatActive("r", "c", { now: at("2026-12-08") });

  const { retention } = await m.report("2026-12-20");
  assert.deepEqual(retention, [
    { cohort: "2026-11-30", seats: 2, activeByWeek: [2, 1, 1] },
    { cohort: "2026-12-07", seats: 1, activeByWeek: [1] },
  ]);
});

test("GET /metrics is hidden without a token, and needs the right one", async () => {
  const req = (auth) => new Request("https://relay/metrics", { headers: auth ? { Authorization: auth } : {} });
  const METRICS = fakeD1();

  assert.equal((await metricsResponse(req("Bearer x"), {})).status, 404, "no database");
  assert.equal((await metricsResponse(req("Bearer x"), { METRICS })).status, 404, "no token set");

  const env = { METRICS, METRICS_TOKEN: "s3cret" };
  assert.equal((await metricsResponse(req(), env)).status, 401);
  assert.equal((await metricsResponse(req("Bearer nope"), env)).status, 401);
  const ok = await metricsResponse(req("Bearer s3cret"), env);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("Cache-Control"), "no-store");
  assert.ok("activeSeats" in (await ok.json()));

  const bad = new Request("https://relay/metrics?asOf=yesterday", { headers: { Authorization: "Bearer s3cret" } });
  assert.equal((await metricsResponse(bad, env)).status, 400);
});

// P0 events (the locked spec): install_init and message_sent, each with
// install_id, event_timestamp, event_timezone and received_timestamp. No user:
// linking a person to their installs is a table of its own, later, so it
// covers their past events too.
const INSTALL_A = `1.${"a".repeat(22)}`;
const INSTALL_B = `1.${"b".repeat(22)}`;
const INSTALL_C = `1.${"c".repeat(22)}`;
const LA = "America/Los_Angeles";
const rows = (db) => db.raw.prepare("SELECT event, install_id, event_timestamp, event_timezone, received_timestamp, sent_by FROM events ORDER BY rowid").all().map((r) => ({ ...r }));

test("an event is stored with its install, both timestamps and the time zone", async () => {
  const db = fakeD1();
  const m = new Metrics(db);
  await m.eventRecorded({ event: "install_init", install: INSTALL_A, eventTimestamp: "2026-12-11T18:00:00.000Z", eventTimezone: LA, now: Date.parse("2026-12-11T18:00:01.400Z") });
  await m.eventRecorded({ event: "message_sent", install: INSTALL_A, eventTimestamp: "2026-12-12T17:30:00.000Z", eventTimezone: LA, sentBy: "person", now: Date.parse("2026-12-12T17:30:01.400Z") });
  await m.eventRecorded({ event: "message_sent", install: INSTALL_A, eventTimestamp: "2026-12-12T18:00:00.000Z", eventTimezone: LA, sentBy: "automatic", now: Date.parse("2026-12-12T18:00:01.400Z") });
  assert.deepEqual(rows(db), [
    { event: "install_init", install_id: INSTALL_A, event_timestamp: "2026-12-11", event_timezone: LA, received_timestamp: "2026-12-11T18:00:01.400Z", sent_by: null },
    { event: "message_sent", install_id: INSTALL_A, event_timestamp: "2026-12-12T17:30:00.000Z", event_timezone: LA, received_timestamp: "2026-12-12T17:30:01.400Z", sent_by: "person" },
    { event: "message_sent", install_id: INSTALL_A, event_timestamp: "2026-12-12T18:00:00.000Z", event_timezone: LA, received_timestamp: "2026-12-12T18:00:01.400Z", sent_by: "automatic" },
  ]);
});

test("install_init keeps only the day the install was made, on its own calendar, never a time; a day more than one ahead of the relay's is the relay's", async () => {
  const db = fakeD1();
  const m = new Metrics(db);
  const now = Date.parse("2026-12-11T18:00:00.000Z"); // 10 am Dec 11 in Los Angeles
  const init = (install, eventTimestamp) => m.eventRecorded({ event: "install_init", install, eventTimestamp, eventTimezone: LA, now });
  await init(INSTALL_A, "2026-10-01");
  await init(INSTALL_B, "2026-12-12T03:30:00.123Z"); // a time is kept as its day, in the install's time zone: still Dec 11 there
  await init(INSTALL_C, "2027-03-01"); // a clock months ahead: the relay's own day instead
  await init(`1.${"d".repeat(22)}`, "2026-12-12"); // a day ahead is a time zone ahead, not a wrong clock
  assert.deepEqual(rows(db).map((r) => r.event_timestamp), ["2026-10-01", "2026-12-11", "2026-12-11", "2026-12-12"]);
});

test("an event carries no user: a person is linked to their installs elsewhere", () => {
  const columns = fakeD1().raw.prepare("PRAGMA table_info(events)").all().map((c) => c.name);
  assert.equal(columns.includes("user_id"), false);
});

test("an install is created once, however many times it connects", async () => {
  const db = fakeD1();
  const m = new Metrics(db);
  for (const day of ["2026-12-11", "2026-12-12", "2026-12-13"]) {
    await m.eventRecorded({ event: "install_init", install: INSTALL_A, eventTimestamp: "2026-12-11T18:00:00.000Z", eventTimezone: LA, now: at(day) });
  }
  assert.equal(rows(db).length, 1);
});

test("a clock more than a day ahead of the relay's is not believed: the relay's time is used", async () => {
  const db = fakeD1();
  const m = new Metrics(db);
  await m.eventRecorded({ event: "message_sent", install: INSTALL_A, eventTimestamp: "2027-06-01T00:00:00.000Z", eventTimezone: LA, now: Date.parse("2026-12-12T17:30:00.000Z") });
  assert.equal(rows(db)[0].event_timestamp, "2026-12-12T17:30:00.000Z");
});

test("a time zone that isn't a real one is stored as none; an event that isn't P0 is not stored", async () => {
  const db = fakeD1();
  const m = new Metrics(db);
  await m.eventRecorded({ event: "message_sent", install: INSTALL_A, eventTimestamp: "2026-12-12T17:30:00.000Z", eventTimezone: "Mars/Olympus", now: at("2026-12-12") });
  await m.eventRecorded({ event: "session_started", install: INSTALL_A, eventTimestamp: "2026-12-12T17:30:00.000Z", eventTimezone: LA, now: at("2026-12-12") });
  assert.deepEqual(rows(db).map((r) => [r.event, r.event_timezone]), [["message_sent", null]]);
});

test("with no database bound, recording an event does nothing", async () => {
  await new Metrics(undefined).eventRecorded({ event: "message_sent", install: INSTALL_A, eventTimestamp: "2026-12-12T17:30:00.000Z", eventTimezone: LA });
});

test("a message_sent with no sent_by, or one that isn't person or automatic, keeps none", async () => {
  const db = fakeD1();
  const m = new Metrics(db);
  await m.eventRecorded({ event: "message_sent", install: INSTALL_A, eventTimestamp: "2026-12-12T17:30:00.000Z", eventTimezone: LA, sentBy: "robot", now: at("2026-12-12") });
  assert.equal(rows(db)[0].sent_by, null);
});

// New users and who comes back: an install's D0 is the day of its first
// message of its own, on its own calendar, so a day's new users are known
// once that day is over. D1 and D7 are the shares of them that sent a
// message 1 and 7 days later, blank until that day has come.
test("new users are counted on the day of each install's first message, with their D1, on each person's own calendar", async () => {
  const m = new Metrics(fakeD1());
  const ev = (event, install, eventTimestamp, eventTimezone, sentBy = "person") => m.eventRecorded({ event, install, eventTimestamp, eventTimezone, sentBy, now: Date.parse(eventTimestamp) + 1000 });
  // A installs at 10:00 in Los Angeles on Dec 11 and first sends at 7:30 pm: already Dec 12 in UTC, still Dec 11 for A.
  // A sends again on Dec 12 (D1) and Dec 18.
  await ev("install_init", INSTALL_A, "2026-12-11T18:00:00.000Z", LA);
  await ev("message_sent", INSTALL_A, "2026-12-12T03:30:00.000Z", LA);
  await ev("message_sent", INSTALL_A, "2026-12-12T18:00:00.000Z", LA);
  await ev("message_sent", INSTALL_A, "2026-12-18T18:00:00.000Z", LA);
  // B installs at 11 pm in Los Angeles on Dec 11 (Dec 12 in UTC) and first sends the next morning: a new user on Dec 12.
  await ev("install_init", INSTALL_B, "2026-12-12T07:00:00.000Z", LA);
  await ev("message_sent", INSTALL_B, "2026-12-12T17:30:00.000Z", LA);
  // C installs on Dec 12 in Kolkata; only an auto-answer goes out for C, which isn't usage.
  await ev("install_init", INSTALL_C, "2026-12-12T03:30:00.000Z", "Asia/Kolkata");
  await ev("message_sent", INSTALL_C, "2026-12-12T05:00:00.000Z", "Asia/Kolkata", "automatic");
  const { cohorts } = await m.report("2026-12-18");
  assert.deepEqual(cohorts, [
    { cohort: "2026-12-12", newUsers: 1, d1Usage: 0, d1Rate: 0 },
    { cohort: "2026-12-11", newUsers: 1, d1Usage: 1, d1Rate: 1 },
  ]);
  const early = await m.report("2026-12-11");
  assert.deepEqual(early.cohorts, [{ cohort: "2026-12-11", newUsers: 1, d1Usage: null, d1Rate: null }], "a day that hasn't come yet is blank");
});

// The relay starts counting with its first event. An install made before
// that day may have sent messages it never saw, so its first message there
// isn't its first: it is never a new user, and neither is one whose install
// the relay never saw.
test("an install made before the relay began counting, or one it never saw installed, is never a new user", async () => {
  const m = new Metrics(fakeD1());
  const send = (install) => m.eventRecorded({ event: "message_sent", install, eventTimestamp: "2026-12-11T18:00:00.000Z", eventTimezone: LA, sentBy: "person", now: at("2026-12-11", 19) });
  // The relay's first event: B's install, on Dec 10.
  await m.eventRecorded({ event: "install_init", install: INSTALL_B, eventTimestamp: "2026-12-10T18:00:00.000Z", eventTimezone: LA, now: at("2026-12-10", 19) });
  // A was installed in October, before the relay counted anything, and first talks there on Dec 11.
  await m.eventRecorded({ event: "install_init", install: INSTALL_A, eventTimestamp: "2026-10-01T18:00:00.000Z", eventTimezone: LA, now: at("2026-12-11") });
  await send(INSTALL_A);
  await send(INSTALL_B);
  await send(INSTALL_C);
  assert.deepEqual((await m.report("2026-12-12")).cohorts, [{ cohort: "2026-12-11", newUsers: 1, d1Usage: 0, d1Rate: 0 }]);
});

test("an install that arrived as a member is never a new user, even one made after the relay began counting, and isn't in the headline", async () => {
  const m = new Metrics(fakeD1());
  const init = (install, eventTimestamp, arrivedAs, now) => m.eventRecorded({ event: "install_init", install, eventTimestamp, eventTimezone: LA, arrivedAs, now });
  const send = (install, agent) => m.eventRecorded({ event: "message_sent", install, eventTimestamp: "2026-12-11T18:00:00.000Z", eventTimezone: LA, sentBy: "person", agent, now: at("2026-12-11", 19) });
  // The relay's first event: B, a newcomer, on Dec 10.
  await init(INSTALL_B, "2026-12-10T18:00:00.000Z", "new", at("2026-12-10", 19));
  // A: someone from before install ids on a machine with no messages of their
  // own (a new laptop, or someone who had only read), so dated the day they updated.
  await init(INSTALL_A, "2026-12-11T16:00:00.000Z", "member", at("2026-12-11", 17));
  await m.eventRecorded({ event: "plugin_updated", install: INSTALL_A, agent: "codex", toVersion: "0.1.62", eventTimezone: LA, now: at("2026-12-11", 17) });
  // C: a member too, who joins a room inside the coffeehouse and sends nothing.
  await init(INSTALL_C, "2026-12-11T16:00:00.000Z", "member", at("2026-12-11", 17));
  await m.eventRecorded({ event: "room_joined", install: INSTALL_C, eventTimezone: LA, house: "a1b2c3d4e5f6a7b8c9d0e1f2", houseVisibility: "public", room: "3f9c2a7b1d4e6f80", roomVisibility: "public", now: at("2026-12-11", 17) });
  // A's message went out before its connection said its agent.
  await send(INSTALL_A, null);
  await send(INSTALL_B, "claude-code");
  assert.deepEqual((await m.report("2026-12-12")).cohorts, [{ cohort: "2026-12-11", newUsers: 1, d1Usage: 0, d1Rate: 0 }]);
  const { firstMessage } = await m.report("2026-12-11");
  assert.deepEqual([firstMessage.joined, firstMessage.sent], [0, 0], "C's join is a member's: not in the headline either");
});

// The other P0 events and their own properties: agent on plugin_installed,
// the two versions on plugin_updated, and the coffeehouse and room on the
// events that happen in one. A coffeehouse is kept as the same hash the seat
// counts use; a room inside it as a hash of both ids; the first room as main.
const HOUSE = "a1b2c3d4e5f6a7b8c9d0e1f2";
const RID = "3f9c2a7b1d4e6f80";
const PROPS = "event, install_id, sent_by, agent, from_version, to_version, house_id, house_visibility, room_id, room_visibility";
const props = (db) => db.raw.prepare(`SELECT ${PROPS} FROM events ORDER BY rowid`).all().map((r) => ({ ...r }));
const happen = (m, event, extra = {}) =>
  m.eventRecorded({ event, install: INSTALL_A, eventTimestamp: "2026-12-12T17:30:00.000Z", eventTimezone: LA, now: at("2026-12-12"), ...extra });

test("each P0 event keeps its own properties, and only those", async () => {
  const db = fakeD1();
  const m = new Metrics(db);
  const inHouse = { house: HOUSE, houseVisibility: "private" };
  await happen(m, "plugin_installed", { agent: "codex", house: HOUSE });
  await happen(m, "plugin_updated", { fromVersion: "0.1.57", toVersion: "0.1.58", agent: "codex" });
  await happen(m, "house_created", { ...inHouse, room: RID, roomVisibility: "public" });
  await happen(m, "room_joined", { ...inHouse, roomVisibility: "private" });
  await happen(m, "room_created", { ...inHouse, room: RID, roomVisibility: "public" });
  await happen(m, "message_sent", { ...inHouse, room: RID, roomVisibility: "public", sentBy: "person", agent: "codex" });
  const got = props(db);
  const house = got[2].house_id;
  const room = got[4].room_id;
  assert.match(house, /^[A-Za-z0-9_-]{22}$/);
  assert.match(room, /^[A-Za-z0-9_-]{22}$/);
  assert.notEqual(room, house);
  const none = { sent_by: null, agent: null, from_version: null, to_version: null, house_id: null, house_visibility: null, room_id: null, room_visibility: null };
  assert.deepEqual(got, [
    { ...none, event: "plugin_installed", install_id: INSTALL_A, agent: "codex" },
    { ...none, event: "plugin_updated", install_id: INSTALL_A, from_version: "0.1.57", to_version: "0.1.58" },
    { ...none, event: "house_created", install_id: INSTALL_A, house_id: house, house_visibility: "private" },
    { ...none, event: "room_joined", install_id: INSTALL_A, house_id: house, house_visibility: "private", room_id: "main", room_visibility: "private" },
    { ...none, event: "room_created", install_id: INSTALL_A, house_id: house, house_visibility: "private", room_id: room, room_visibility: "public" },
    { ...none, event: "message_sent", install_id: INSTALL_A, sent_by: "person", agent: "codex", house_id: house, house_visibility: "private", room_id: room, room_visibility: "public" },
  ]);
  const dump = JSON.stringify(db.raw.prepare("SELECT * FROM events").all());
  assert.doesNotMatch(dump, new RegExp(HOUSE));
  assert.doesNotMatch(dump, new RegExp(RID));
});

test("each P0 event is kept once: per agent, per version, per coffeehouse, per room", async () => {
  const db = fakeD1();
  const m = new Metrics(db);
  for (let i = 0; i < 2; i++) {
    await happen(m, "plugin_installed", { agent: "claude-code" });
    await happen(m, "plugin_installed", { agent: "codex" });
    await happen(m, "plugin_updated", { fromVersion: "0.1.57", toVersion: "0.1.58" });
    await happen(m, "house_created", { house: HOUSE, houseVisibility: "public" });
    await happen(m, "room_joined", { house: HOUSE, houseVisibility: "public", roomVisibility: "public" });
    await happen(m, "room_joined", { house: HOUSE, houseVisibility: "public", room: RID, roomVisibility: "public" });
    await happen(m, "room_created", { house: HOUSE, houseVisibility: "public", room: RID, roomVisibility: "public" });
  }
  assert.deepEqual(props(db).map((r) => r.event), ["plugin_installed", "plugin_installed", "plugin_updated", "house_created", "room_joined", "room_joined", "room_created"]);
});

test("an event missing what makes it that event is not kept; a value outside its options is kept as none", async () => {
  const db = fakeD1();
  const m = new Metrics(db);
  await happen(m, "plugin_installed", {});
  await happen(m, "plugin_installed", { agent: "Some Agent 9000" });
  await happen(m, "plugin_updated", { fromVersion: "0.1.57" });
  await happen(m, "plugin_updated", { fromVersion: "0.1.57", toVersion: "<script>" });
  await happen(m, "house_created", {});
  await happen(m, "room_joined", {});
  await happen(m, "room_created", { house: HOUSE });
  await happen(m, "house_created", { house: HOUSE, houseVisibility: "secret" });
  assert.deepEqual(props(db).map((r) => [r.event, r.house_visibility]), [["house_created", null]]);
});

test("an install_init says how the install arrived, new or member; a plugin_updated from before install ids keeps the agent it was first seen on", async () => {
  const db = fakeD1();
  const m = new Metrics(db);
  const init = (install, arrivedAs) => m.eventRecorded({ event: "install_init", install, eventTimestamp: "2026-12-12T17:00:00.000Z", eventTimezone: LA, arrivedAs, now: at("2026-12-12") });
  await init(INSTALL_A, "member");
  await init(INSTALL_B, "new");
  await init(INSTALL_C, "visitor");
  await happen(m, "plugin_installed", { agent: "codex", arrivedAs: "member" }); // only an install_init says how it arrived
  await happen(m, "plugin_updated", { toVersion: "0.1.62", agent: "claude-code" });
  await happen(m, "plugin_updated", { toVersion: "0.1.63" }); // from before install ids, but no agent: not kept
  await happen(m, "plugin_updated", { agent: "claude-code" }); // no version: not kept
  await happen(m, "plugin_updated", { fromVersion: "0.1.62", toVersion: "0.1.64", agent: "codex" }); // an ordinary update keeps no agent
  const got = db.raw.prepare("SELECT event, install_id, arrived_as, agent, from_version, to_version FROM events ORDER BY rowid").all().map((r) => ({ ...r }));
  const none = { arrived_as: null, agent: null, from_version: null, to_version: null };
  assert.deepEqual(got, [
    { ...none, event: "install_init", install_id: INSTALL_A, arrived_as: "member" },
    { ...none, event: "install_init", install_id: INSTALL_B, arrived_as: "new" },
    { ...none, event: "install_init", install_id: INSTALL_C },
    { ...none, event: "plugin_installed", install_id: INSTALL_A, agent: "codex" },
    { ...none, event: "plugin_updated", install_id: INSTALL_A, agent: "claude-code", to_version: "0.1.62" },
    { ...none, event: "plugin_updated", install_id: INSTALL_A, from_version: "0.1.62", to_version: "0.1.64" },
  ]);
});

// The MIS: for each day, who used Coffeehouse, on each person's own
// calendar. Users are installs that sent a message of their own. By agent:
// each message under the agent it was sent from (the connection's), so an
// install that used two agents that day is a user of each; a message from
// before its connection said its agent, under the agent the install started
// with. Dn is an install n days after its first message (D0: a new user);
// D7+ is 8 or more days after. Each day's new users by how long after
// installing they sent their first message (lag), and how many installs had
// joined a coffeehouse by the end of the day without sending anything yet. An
// install whose first message the relay can't know (made before it began
// counting, or never seen installed) is a user of unknown age.

// The headline: Install → Join → First Message. Of the installs a relay has
// seen join a coffeehouse (it hears of an install only then, so the first
// step is "joined"), how long joining took after installing, how many sent a
// message of their own, and how long after joining they sent the first. Each
// in ranges: under 10 minutes, 10 minutes to an hour, an hour to a day, a day
// to a week, and a week or more. Installs that can't be new users are left
// out: members, and installs from before the relay began counting.
test("the report leads with Install → Join → First Message: joining in days after installing, the first message in minutes and hours after joining", async () => {
  const m = new Metrics(fakeD1());
  const ev = (event, install, at, extra = {}) => m.eventRecorded({ event, install, eventTimestamp: at, eventTimezone: LA, now: Date.parse(at) + 1000, ...extra });
  const house = { house: HOUSE, houseVisibility: "public", roomVisibility: "public" };
  const INSTALL_D = `1.${"d".repeat(22)}`;
  const INSTALL_E = `1.${"e".repeat(22)}`;
  // A installs Dec 1 at 10:00 in Los Angeles, joins 5 minutes later, and first talks 15 minutes after joining.
  await ev("install_init", INSTALL_A, "2026-12-01T18:00:00.000Z", { arrivedAs: "new" });
  await ev("room_joined", INSTALL_A, "2026-12-01T18:05:00.000Z", house);
  await ev("message_sent", INSTALL_A, "2026-12-01T18:20:00.000Z", { ...house, sentBy: "person" });
  // B installs Dec 1, joins 23 hours later, and first talks two days after joining.
  await ev("install_init", INSTALL_B, "2026-12-01T19:00:00.000Z", { arrivedAs: "new" });
  await ev("room_joined", INSTALL_B, "2026-12-02T18:00:00.000Z", house);
  await ev("message_sent", INSTALL_B, "2026-12-04T18:00:00.000Z", { ...house, sentBy: "person" });
  // C installs Dec 3 and joins 40 minutes later; only an auto-answer goes out for C, which isn't C's own.
  await ev("install_init", INSTALL_C, "2026-12-03T18:00:00.000Z", { arrivedAs: "new" });
  await ev("room_joined", INSTALL_C, "2026-12-03T18:40:00.000Z", house);
  await ev("message_sent", INSTALL_C, "2026-12-03T19:00:00.000Z", { ...house, sentBy: "automatic" });
  // D was installed in October, before the relay began counting; joins and talks Dec 2. E installs and never joins.
  await ev("install_init", INSTALL_D, "2026-10-01T18:00:00.000Z", { arrivedAs: "new" });
  await ev("room_joined", INSTALL_D, "2026-12-02T18:00:00.000Z", house);
  await ev("message_sent", INSTALL_D, "2026-12-02T18:30:00.000Z", { ...house, sentBy: "person" });
  await ev("install_init", INSTALL_E, "2026-12-02T18:00:00.000Z", { arrivedAs: "new" });
  const ranges = (under10m, to1h, to1d, to7d, more) => ({ under_10m: under10m, "10m_to_1h": to1h, "1h_to_1d": to1d, "1d_to_7d": to7d, over_7d: more });
  // The relay knows only the day an install was made, so joining is counted in days on the install's calendar.
  const days = (same, one, to3, to7, more) => ({ same_day: same, "1_day": one, "2_to_3_days": to3, "4_to_7_days": to7, "8_days_or_more": more });
  assert.deepEqual(
    (await m.report("2026-12-05")).firstMessage,
    { joined: 3, installToJoin: days(2, 1, 0, 0, 0), sent: 2, joinToFirstMessage: ranges(0, 1, 0, 1, 0) },
    "A joined the day it installed and talked 15 minutes after; B joined the next day and talked 2 days after; C joined the day it installed and hasn't talked",
  );
  assert.deepEqual(
    (await m.report("2026-12-02")).firstMessage,
    { joined: 2, installToJoin: days(1, 1, 0, 0, 0), sent: 1, joinToFirstMessage: ranges(0, 1, 0, 0, 0) },
    "as of Dec 2: B has joined and not talked yet, and C hasn't come",
  );
});

// D1 needs only the new users' messages from the day after their first, not
// every message: the report reads those, however much others talk.
test("D1 reads only the new users' messages around the day after their first, not everyone's", async () => {
  const db = fakeD1();
  const m = new Metrics(db);
  const ev = (event, install, at, extra = {}) => m.eventRecorded({ event, install, eventTimestamp: at, eventTimezone: LA, now: Date.parse(at) + 1000, ...extra });
  const house = { house: HOUSE, houseVisibility: "public", roomVisibility: "public" };
  // B, a member, talks a lot. A is new on Dec 2, back on Dec 3, and talks again Dec 10.
  await ev("install_init", INSTALL_B, "2026-12-01T18:00:00.000Z", { arrivedAs: "member" });
  for (let i = 0; i < 20; i++) await ev("message_sent", INSTALL_B, `2026-12-0${2 + (i % 7)}T18:${String(i).padStart(2, "0")}:00.000Z`, { ...house, sentBy: "person" });
  await ev("install_init", INSTALL_A, "2026-12-02T17:00:00.000Z", { arrivedAs: "new" });
  await ev("room_joined", INSTALL_A, "2026-12-02T17:10:00.000Z", house);
  await ev("message_sent", INSTALL_A, "2026-12-02T18:00:00.000Z", { ...house, sentBy: "person" });
  await ev("message_sent", INSTALL_A, "2026-12-03T18:00:00.000Z", { ...house, sentBy: "person" });
  await ev("message_sent", INSTALL_A, "2026-12-10T18:00:00.000Z", { ...house, sentBy: "person" });
  const read = [];
  const prepare = db.prepare.bind(db);
  db.prepare = (sql) => {
    const stmt = prepare(sql);
    const all = stmt.all.bind(stmt);
    stmt.all = async () => {
      const got = await all();
      if (/message_sent/.test(sql)) read.push(...got.results);
      return got;
    };
    return stmt;
  };
  const { cohorts } = await m.report("2026-12-12");
  assert.deepEqual(cohorts, [{ cohort: "2026-12-02", newUsers: 1, d1Usage: 1, d1Rate: 1 }]);
  assert.ok(read.length > 0 && read.length <= 2, `read ${read.length} messages`);
  assert.ok(read.every((r) => r.install_id === INSTALL_A && r.event_timestamp < "2026-12-06"), "only A's, from around its next day");
});

// asOf names a day that exists: a month or day out of range is refused, never
// read as some other day. The report has no daily rows: from= adds nothing.
test("GET /metrics refuses a day that doesn't exist, and gives no daily MIS", async () => {
  const env = { METRICS: fakeD1(), METRICS_TOKEN: "s3cret" };
  const get = (q) => metricsResponse(new Request(`https://relay/metrics?${q}`, { headers: { Authorization: "Bearer s3cret" } }), env);
  assert.equal((await get("asOf=2026-11-31")).status, 400, "there is no Nov 31");
  assert.equal((await get("asOf=2026-00-10")).status, 400, "there is no month 0");
  assert.equal((await get("asOf=2026-13-01")).status, 400);
  const body = await (await get("asOf=2026-12-10&from=2026-12-01")).json();
  assert.equal(body.asOf, "2026-12-10");
  assert.equal("mis" in body, false);
});

test("time to first PR is counted per day, room flag and minute, with nothing that names a session", async () => {
  const db = fakeD1();
  const m = new Metrics(db);
  await m.prOpened({ minutes: 12, inRoom: true }, at("2026-12-01"));
  await m.prOpened({ minutes: 12, inRoom: true }, at("2026-12-01", 23));
  await m.prOpened({ minutes: 12, inRoom: false }, at("2026-12-01"));
  await m.prOpened({ minutes: 40, inRoom: false }, at("2026-12-02"));
  assert.deepEqual(
    db.raw.prepare("SELECT * FROM pr_days ORDER BY day, in_room, minutes").all().map((r) => ({ ...r })),
    [
      { day: "2026-12-01", in_room: 0, minutes: 12, prs: 1 },
      { day: "2026-12-01", in_room: 1, minutes: 12, prs: 2 },
      { day: "2026-12-02", in_room: 0, minutes: 40, prs: 1 },
    ],
  );
  assert.deepEqual(Object.keys(db.raw.prepare("SELECT * FROM pr_days").get()).sort(), ["day", "in_room", "minutes", "prs"]);
});

test("the report gives each side's PR count and median minutes over 30 days", async () => {
  const m = new Metrics(fakeD1());
  const today = "2026-12-31";
  for (const minutes of [5, 10, 10, 90]) await m.prOpened({ minutes, inRoom: true }, at(today));
  for (const minutes of [20, 30, 60]) await m.prOpened({ minutes, inRoom: false }, at(addDays(today, -3)));
  await m.prOpened({ minutes: 1, inRoom: false }, at(addDays(today, -30))); // before the window
  const { timeToPr } = await m.report(today);
  const { note, ...figures } = timeToPr;
  assert.match(note, /without signing in, so anyone can add to it/, "the figure says it can be skewed");
  assert.deepEqual(figures, { inRoom: { prs: 4, medianMinutes: 10 }, notInRoom: { prs: 3, medianMinutes: 30 } });

  const empty = await new Metrics(fakeD1()).report(today);
  assert.deepEqual({ ...empty.timeToPr, note: undefined }, { note: undefined, inRoom: { prs: 0, medianMinutes: null }, notInRoom: { prs: 0, medianMinutes: null } });
});

test("a PR report is whole minutes up to a week and a boolean, and nothing else", () => {
  assert.deepEqual(parsePrReport({ minutes: 0, inRoom: false }), { minutes: 0, inRoom: false });
  assert.deepEqual(parsePrReport({ minutes: MAX_PR_MINUTES, inRoom: true }), { minutes: MAX_PR_MINUTES, inRoom: true });
  for (const bad of [
    null,
    [],
    "x",
    {},
    { minutes: 5 },
    { minutes: -1, inRoom: true },
    { minutes: 1.5, inRoom: true },
    { minutes: MAX_PR_MINUTES + 1, inRoom: true },
    { minutes: "5", inRoom: true },
    { minutes: 5, inRoom: "yes" },
    { minutes: 5, inRoom: true, repo: "trailhq/coffeehouse" },
  ]) {
    assert.equal(parsePrReport(bad), null, JSON.stringify(bad));
  }
});

test("POST /metrics/pr records a valid report, refuses others, and is hidden with metrics off", async () => {
  const post = (body) => new Request("https://relay/metrics/pr", { method: "POST", body });
  assert.equal((await prResponse(post('{"minutes":3,"inRoom":true}'), {})).status, 404);

  const METRICS = fakeD1();
  const env = { METRICS };
  assert.equal((await prResponse(post('{"minutes":3,"inRoom":true}'), env)).status, 204);
  assert.equal((await prResponse(post("not json"), env)).status, 400);
  assert.equal((await prResponse(post('{"minutes":3,"inRoom":true,"title":"x"}'), env)).status, 400);
  assert.equal((await prResponse(post(JSON.stringify({ minutes: 3, inRoom: true, pad: "x".repeat(300) })), env)).status, 413);
  // A long body is refused by its declared length, before it is read.
  let read = false;
  const declared = { headers: new Headers({ "Content-Length": "5000000" }), text: async () => ((read = true), "") };
  assert.equal((await prResponse(declared, env)).status, 413);
  assert.equal(read, false);
  assert.deepEqual(
    METRICS.raw.prepare("SELECT in_room, minutes, prs FROM pr_days").all().map((r) => ({ ...r })),
    [{ in_room: 1, minutes: 3, prs: 1 }],
  );
});

test("the Worker rate-limits PR reports per address before reading them", async () => {
  await import("./harness.js");
  const worker = (await import("../src/index.js")).default;
  const METRICS = fakeD1();
  const keys = [];
  const LIMIT_PRS = { limit: async ({ key }) => (keys.push(key), { success: keys.length <= 2 }) };
  const send = () =>
    worker.fetch(
      new Request("https://relay.test/metrics/pr", { method: "POST", headers: { "CF-Connecting-IP": "203.0.113.9" }, body: '{"minutes":7,"inRoom":false}' }),
      { METRICS, LIMIT_PRS },
      { waitUntil() {} },
    );
  assert.deepEqual([(await send()).status, (await send()).status, (await send()).status], [204, 204, 429]);
  assert.deepEqual(keys, ["203.0.113.9", "203.0.113.9", "203.0.113.9"]);
  assert.equal(METRICS.raw.prepare("SELECT prs FROM pr_days").get().prs, 2);
  const off = await worker.fetch(new Request("https://relay.test/metrics/pr", { method: "POST", body: "{}" }), {}, { waitUntil() {} });
  assert.equal(off.status, 404);
});
