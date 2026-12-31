// Usage counts: how many rooms are made and used, how many seats are active
// each day, messages per day, retention and badge views. Off unless a
// deployment binds a D1 database as METRICS (see wrangler.jsonc and
// migrations/); with no binding every call is a no-op.
//
// What's kept is what the relay already sees, and less: rooms and seats are
// stored as hashes, never the room id or the name, and messages are counted,
// never read (they're end-to-end encrypted anyway). A seat is a name in a
// room, so one person in three rooms is three seats.
//
// Installs count people rather than names: an install is one Coffeehouse
// folder on one machine, under an id the plugin made for this relay alone.
// Its P0 events (migrations/0003_events.sql) say which agents and versions it
// runs and which coffeehouses and rooms it started, joined and sent in, by
// the same hashes, so the counts can link one install's coffeehouses. Never a
// name, a room id or message text. The relay works each event out from what
// its connections already carry: nothing is sent to it for the counts alone,
// so an install no relay of its own connects to is counted by none.
//
// A client that connects with count=0 is left out entirely (see index.js);
// the plugin sends that for anyone who opted out.
//
// Time to first pull request: a session, in a room or not, tells the relay
// once how many minutes passed from its first prompt to its first pull
// request, and whether it was in a room then. That's all it sends: no room,
// name, repo or link, and nothing that ties one report to another. A client
// that opted out sends none.
//
//   GET  /metrics      Authorization: Bearer <METRICS_TOKEN>   -> report()
//   POST /metrics/pr   { minutes, inRoom }                     -> 204 (prResponse)

import { GUIDE_EVENTS, safeEqual, sha256 } from "./protocol.js";

const DAY_MS = 24 * 60 * 60 * 1000;

// The most minutes a report may give: a week. A session open longer than
// that reports a week (the plugin caps it), so the table stays small and an
// outlier can't skew an average without bound.
export const MAX_PR_MINUTES = 7 * 24 * 60;

export function utcDay(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

// A YYYY-MM-DD that is a day on the calendar: Nov 31 or month 0 is not.
const realDay = (day) => typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(`${day}T00:00:00Z`)) && utcDay(Date.parse(`${day}T00:00:00Z`)) === day;

export function addDays(day, n) {
  return utcDay(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS);
}

// Room ids are 96 random bits, so their hash can't be reversed to find a
// room; the seat hash adds the name's skeleton, so a name can't be looked up
// without knowing the room.
async function roomHash(room) {
  return (await sha256(`room\n${room}`)).slice(0, 22);
}

// A room inside a coffeehouse: its id is only unique within the coffeehouse,
// so the hash takes both.
async function innerRoomHash(house, rid) {
  return (await sha256(`room\n${house}\n${rid}`)).slice(0, 22);
}

async function seatHash(room, skeleton) {
  return (await sha256(`seat\n${room}\n${skeleton}`)).slice(0, 22);
}

// The install a connection says it is: the id the plugin made for this relay
// ("1." and 22 base64url characters), the day the install was made on its own
// calendar (YYYY-MM-DD) and its time zone (a name, or null when it isn't a
// real one), with the agent and plugin version on this connection when
// they're ones the counts know. Never the time it was made: one exact time,
// the same on every relay, would let two relays match an install's ids. Null
// when the id or the day is missing or malformed: that connection is counted
// by seat only.
const INSTALL_ID = /^1\.[A-Za-z0-9_-]{22}$/;

export function installFrom(params) {
  const id = params.get("install");
  const installedOn = params.get("installed_on");
  if (!id || !INSTALL_ID.test(id) || !realDay(installedOn)) return null;
  const tz = params.get("installed_tz");
  // The connection's own time zone (tz), for what the relay sees for itself:
  // a person who moved since installing is on their new calendar.
  const now = params.get("tz");
  const agent = params.get("agent");
  const version = params.get("version");
  // The plugin's own files, which a reload can move on while the local
  // server (version) stays. Plugins from before it send none.
  const pluginVersion = params.get("plugin_version");
  return {
    id,
    installedOn,
    timezone: isTimeZone(tz) ? tz : null,
    ...(isTimeZone(now) && { currentTimezone: now }),
    ...(AGENTS.has(agent) && { agent }),
    ...(VERSION.test(version ?? "") && { version }),
    ...(VERSION.test(pluginVersion ?? "") && { pluginVersion }),
  };
}

// A time zone name the runtime knows, such as America/Los_Angeles.
export function isTimeZone(tz) {
  if (typeof tz !== "string" || !tz || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

// 0.1.9 before 0.1.10: number parts as numbers, anything else as text.
function compareVersions(a, b) {
  const pa = a.split(/[.+-]/);
  const pb = b.split(/[.+-]/);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? "";
    const y = pb[i] ?? "";
    if (x === y) continue;
    const nx = /^\d+$/.test(x) ? Number(x) : NaN;
    const ny = /^\d+$/.test(y) ? Number(y) : NaN;
    if (!Number.isNaN(nx) && !Number.isNaN(ny)) return nx - ny;
    return x < y ? -1 : 1;
  }
  return 0;
}

// The person's own calendar date at a moment: YYYY-MM-DD in their time zone,
// or in UTC when it isn't known.
export function localDate(iso, tz) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz || "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
}

// How long a step took, in ranges: under 10 minutes, 10 minutes to an hour,
// an hour to a day, a day to a week, and a week or more. A step that looks
// to have taken less than nothing (the install's clock ahead of the relay's)
// is under 10 minutes.
const RANGES = [
  ["under_10m", 10 * 60 * 1000],
  ["10m_to_1h", 60 * 60 * 1000],
  ["1h_to_1d", DAY_MS],
  ["1d_to_7d", 7 * DAY_MS],
  ["over_7d", Infinity],
];
const noneInRanges = () => Object.fromEntries(RANGES.map(([range]) => [range, 0]));
const rangeOf = (ms) => RANGES.find(([, under]) => ms < under)[0];

// Install → join in days, since the relay knows only the day an install was
// made: the same day, the next, 2 to 3 days, 4 to 7, and 8 or more. A join
// that looks to come before the install day (a clock behind) is the same day.
const DAY_RANGES = [
  ["same_day", 0],
  ["1_day", 1],
  ["2_to_3_days", 3],
  ["4_to_7_days", 7],
  ["8_days_or_more", Infinity],
];
const noneInDayRanges = () => Object.fromEntries(DAY_RANGES.map(([range]) => [range, 0]));
const dayRangeOf = (days) => DAY_RANGES.find(([, upTo]) => days <= upTo)[0];

// When the relay began counting: its first event, the one with the lowest
// rowid (events are only ever added).
async function countingStarted(all) {
  return (await all("SELECT received_timestamp FROM events ORDER BY rowid LIMIT 1"))[0]?.received_timestamp ?? null;
}

// Whether an install's first message on this relay is its first at all: it
// arrived new, and was installed (by its own calendar) on or after the day
// the relay began counting. One that arrived as a member came under a name
// already in the coffeehouse, so its person was there before it (see
// installSeen); one made earlier may have sent messages the relay never saw;
// and one the relay never saw installed may be from before install ids.
function mayBeNew(install, started) {
  if (install.arrived_as === "member" || !install.installed_at || !started) return false;
  return installDay(install) >= localDate(started, install.installed_tz);
}

// The day an install was made, on its own calendar: installed_at holds just
// that day (an install's time is never sent); an older row's time is read as
// its day.
const installDay = (install) => (realDay(install.installed_at) ? install.installed_at : localDate(install.installed_at, install.installed_tz));
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);

// An install's D0: the local date of its first message of its own, or null
// for one whose first message the relay can't know (see mayBeNew).
function newUserDay(install, started) {
  return install.first_usage_at && mayBeNew(install, started) ? localDate(install.first_usage_at, install.first_usage_tz) : null;
}

// The P0 events, and the guide's (protocol.js): the only ones the relay
// stores. A message is sent by the person (with their yes) or automatically;
// only the person's is usage.
const P0_EVENTS = new Set(["install_init", "plugin_installed", "plugin_updated", "house_created", "room_joined", "room_created", "message_sent"]);
const STORED = new Set([...P0_EVENTS, ...Object.keys(GUIDE_EVENTS)]);
const SENT_BY = new Set(["person", "automatic"]);
const ARRIVALS = new Set(["new", "member"]);
const AGENTS = new Set(["claude-code", "codex", "grok", "other"]);
const VISIBILITIES = new Set(["public", "private"]);
const VERSION = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,31}$/;
// Events that happen in a coffeehouse, and those in one of its rooms.
const IN_A_HOUSE = new Set(["house_created", "room_joined", "room_created", "message_sent", ...Object.keys(GUIDE_EVENTS)]);
const IN_A_ROOM = new Set(["room_joined", "room_created", "message_sent"]);
const given = (v) => typeof v === "string" && v.length > 0;
// Who was in the room (room-counts.js), on the events that name their room:
// joins and sends. Whole numbers only.
const ROOM_COUNTS = ["num_members", "num_users", "num_members_active", "num_users_active"];
const COUNTED_IN_A_ROOM = new Set(["room_joined", "message_sent"]);
const whole = (v) => (Number.isInteger(v) && v >= 0 ? v : null);
const visibility = (v) => (VISIBILITIES.has(v) ? v : null);

export class Metrics {
  constructor(db) {
    this.db = db ?? null;
  }

  get enabled() {
    return this.db !== null;
  }

  async roomCreated(room, now = Date.now()) {
    if (!this.db) return;
    await this.db
      .prepare(
        `INSERT INTO room_days (day, room, created) VALUES (?, ?, 1)
         ON CONFLICT (day, room) DO UPDATE SET created = 1`,
      )
      .bind(utcDay(now), await roomHash(room))
      .run();
  }

  // A seat connected (messages = 0) or sent a message (messages = 1).
  async seatActive(room, skeleton, { messages = 0, now = Date.now() } = {}) {
    if (!this.db) return;
    await this.db
      .prepare(
        `INSERT INTO seat_days (day, room, seat, messages) VALUES (?, ?, ?, ?)
         ON CONFLICT (day, room, seat) DO UPDATE SET messages = messages + excluded.messages`,
      )
      .bind(utcDay(now), await roomHash(room), await seatHash(room, skeleton), messages)
      .run();
  }

  // A P0 event from an install, with its own properties and no others:
  // arrived_as (new or member) on install_init, agent (and the version it was
  // first seen on) on plugin_installed, the two versions on plugin_updated (or
  // for a member's install updating from a plugin from before install ids,
  // the agent and the version it runs now), sent_by on
  // message_sent, and the coffeehouse and room on the events that happen in
  // one. Each is kept once (see the migration's indexes), and one missing
  // what makes it that event (plugin_installed without a known agent, say)
  // isn't kept. Stored with both clocks. An event time more than a day ahead
  // of the relay's is a wrong clock, so the relay's time is used instead; a
  // time zone that isn't a real one is stored as none.
  async eventRecorded({ event, install, eventTimestamp, eventTimezone = null, arrivedAs = null, sentBy = null, agent = null, fromVersion = null, toVersion = null, house = null, houseVisibility = null, room = null, roomVisibility = null, detail = null, counts = null, serverVersion = null, pluginVersion = null, now = Date.now() }) {
    // The room counts may still be being worked out (index.js): wait for them
    // here, where nothing else does. Ones that can't be worked out are none.
    counts = await Promise.resolve(counts).catch(() => null);
    if (!this.db || !STORED.has(event) || typeof install !== "string" || !INSTALL_ID.test(install)) return;
    const own = { arrived_as: null, sent_by: null, agent: null, from_version: null, to_version: null, house_id: null, house_visibility: null, room_id: null, room_visibility: null, detail: null, ...Object.fromEntries([...ROOM_COUNTS, "room_messages"].map((k) => [k, null])), server_version: null, plugin_version: null };
    // Which code made it, on every event: the local server, and the plugin's
    // files its session runs on. Only what looks like a version.
    if (VERSION.test(serverVersion ?? "")) own.server_version = serverVersion;
    if (VERSION.test(pluginVersion ?? "")) own.plugin_version = pluginVersion;
    // A guide event's detail, when it takes one: only one of its own words.
    if (Object.hasOwn(GUIDE_EVENTS, event)) {
      const details = GUIDE_EVENTS[event];
      if (details !== null) {
        if (!details.includes(detail)) return;
        own.detail = detail;
      }
    }
    if (event === "install_init" && ARRIVALS.has(arrivedAs)) own.arrived_as = arrivedAs;
    if (event === "message_sent") {
      if (SENT_BY.has(sentBy)) own.sent_by = sentBy;
      // The agent it was sent from: its connection's, as the relay saw it.
      if (AGENTS.has(agent)) own.agent = agent;
    }
    if (event === "plugin_installed") {
      if (!AGENTS.has(agent)) return;
      own.agent = agent;
      if (VERSION.test(toVersion ?? "")) own.to_version = toVersion;
    }
    if (event === "plugin_updated") {
      if (!VERSION.test(toVersion ?? "")) return;
      if (fromVersion == null) {
        // From a plugin from before install ids: the agent it was first seen on.
        if (!AGENTS.has(agent)) return;
        own.agent = agent;
      } else if (VERSION.test(fromVersion)) own.from_version = fromVersion;
      else return;
      own.to_version = toVersion;
    }
    if (IN_A_HOUSE.has(event)) {
      if (given(house)) {
        own.house_id = await roomHash(house);
        own.house_visibility = visibility(houseVisibility);
      } else if (event !== "message_sent" && !Object.hasOwn(GUIDE_EVENTS, event)) return;
    }
    if (IN_A_ROOM.has(event) && own.house_id) {
      if (event === "room_created" && !given(room)) return;
      own.room_id = given(room) ? await innerRoomHash(house, room) : "main";
      own.room_visibility = visibility(roomVisibility);
    }
    // Who was in the room when it happened, and how many messages the room had
    // before it: on joins and sends, which name their room. Not on starting a
    // coffeehouse or a room (one person, nothing said yet), nor on the guide's
    // events (which room the pane showed isn't known): null, never a guess. A
    // count the relay couldn't read stays null too.
    if (counts && own.house_id && COUNTED_IN_A_ROOM.has(event)) for (const k of [...ROOM_COUNTS, "room_messages"]) own[k] = whole(counts[k]);
    const received = new Date(now).toISOString();
    const at = typeof eventTimestamp === "string" ? Date.parse(eventTimestamp) : NaN;
    let happened = Number.isNaN(at) || at > now + DAY_MS ? received : new Date(at).toISOString();
    // install_init keeps only the day the install was made, on its own
    // calendar, never a time (see installFrom). A day more than one past the
    // relay's own there is a wrong clock: the relay's day instead.
    if (event === "install_init") {
      const tz = isTimeZone(eventTimezone) ? eventTimezone : null;
      const today = localDate(received, tz);
      const day = realDay(eventTimestamp) ? eventTimestamp : Number.isNaN(at) ? today : localDate(eventTimestamp, tz);
      happened = day > addDays(today, 1) ? today : day;
    }
    const columns = Object.keys(own);
    await this.db
      .prepare(
        `INSERT INTO events (event, install_id, event_timestamp, event_timezone, received_timestamp, ${columns.join(", ")})
         VALUES (?, ?, ?, ?, ?, ${columns.map(() => "?").join(", ")})
         ON CONFLICT DO NOTHING`,
      )
      .bind(event, install, happened, isTimeZone(eventTimezone) ? eventTimezone : null, received, ...columns.map((c) => own[c]))
      .run();
  }

  // What a connection's agent and plugin version say about its install: an
  // agent not yet seen on it is its plugin_installed, with the version it was
  // first seen on, and a version newer than any it was seen on is its
  // plugin_updated, from the newest before. An older version is another agent
  // not yet updated: none. Both at the relay's time, in the connection's time
  // zone. A connection from before the agent said what it is (agent null)
  // sets nothing for the versions to start from.
  // An install that arrived as a member (its install_init, stored before this
  // runs) is someone from before install ids updating, not a newcomer
  // installing: its first agent is a plugin_updated with no from_version,
  // never a plugin_installed. An agent it adds later is a plugin_installed.
  async installSeen({ install, agent = null, version = null, pluginVersion = null, eventTimezone = null, now = Date.now() }) {
    if (!this.db || typeof install !== "string" || !INSTALL_ID.test(install)) return;
    const rows = (
      await this.db
        .prepare(
          `SELECT event, agent, to_version, arrived_as FROM events WHERE event = 'install_init' AND install_id = ?
           UNION ALL SELECT event, agent, to_version, arrived_as FROM events WHERE event = 'plugin_installed' AND install_id = ?
           UNION ALL SELECT event, agent, to_version, arrived_as FROM events WHERE event = 'plugin_updated' AND install_id = ?`,
        )
        .bind(install, install, install)
        .all()
    ).results;
    const member = rows.some((e) => e.event === "install_init" && e.arrived_as === "member");
    const seen = rows.filter((e) => e.event !== "install_init");
    const newest = seen
      .map((e) => e.to_version)
      .filter((v) => VERSION.test(v ?? ""))
      .sort(compareVersions)
      .at(-1);
    const running = VERSION.test(version ?? "") ? version : null;
    const made = { serverVersion: version, pluginVersion };
    if (AGENTS.has(agent) && !seen.some((e) => e.agent === agent)) {
      if (!member || seen.length) await this.eventRecorded({ event: "plugin_installed", install, agent, toVersion: running, eventTimezone, ...made, now });
      else if (running) await this.eventRecorded({ event: "plugin_updated", install, agent, toVersion: running, eventTimezone, ...made, now });
    }
    if (running && newest && compareVersions(running, newest) > 0) {
      await this.eventRecorded({ event: "plugin_updated", install, fromVersion: newest, toVersion: running, eventTimezone, ...made, now });
    }
  }

  async badgeViewed(room, now = Date.now()) {
    if (!this.db) return;
    await this.db
      .prepare(
        `INSERT INTO room_days (day, room, badge_views) VALUES (?, ?, 1)
         ON CONFLICT (day, room) DO UPDATE SET badge_views = badge_views + 1`,
      )
      .bind(utcDay(now), await roomHash(room))
      .run();
  }

  // A session opened its first pull request `minutes` after its first
  // prompt, in a room or not.
  async prOpened({ minutes, inRoom }, now = Date.now()) {
    if (!this.db) return;
    await this.db
      .prepare(
        `INSERT INTO pr_days (day, in_room, minutes, prs) VALUES (?, ?, ?, 1)
         ON CONFLICT (day, in_room, minutes) DO UPDATE SET prs = prs + 1`,
      )
      .bind(utcDay(now), inRoom ? 1 : 0, minutes)
      .run();
  }

  // The numbers as of `today` (a UTC YYYY-MM-DD), led by the installs that
  // joined and sent a first message (see firstMessage); then active seats over
  // 1, 7 and 30 days, a 30-day daily series, weekly retention by first-seen
  // week, time to first PR, and each recent day's new users with who came
  // back the next day.
  async report(today = utcDay(Date.now())) {
    if (!this.db) throw new Error("metrics are off: bind a D1 database as METRICS");
    const all = async (sql, ...args) => (await this.db.prepare(sql).bind(...args).all()).results;
    const distinctSince = async (what, from) =>
      (await all(`SELECT COUNT(DISTINCT ${what}) AS n FROM seat_days WHERE day >= ? AND day <= ?`, from, today))[0].n;

    const dau = await distinctSince("seat", today);
    const wau = await distinctSince("seat", addDays(today, -6));
    const mau = await distinctSince("seat", addDays(today, -29));

    const from = addDays(today, -29);
    const seatRows = await all(
      `SELECT day, COUNT(*) AS seats, COUNT(DISTINCT room) AS rooms, SUM(messages) AS messages
       FROM seat_days WHERE day >= ? AND day <= ? GROUP BY day`,
      from,
      today,
    );
    const roomRows = await all(
      `SELECT day, SUM(created) AS created, SUM(badge_views) AS badge_views
       FROM room_days WHERE day >= ? AND day <= ? GROUP BY day`,
      from,
      today,
    );
    const daily = [];
    for (let d = from; d <= today; d = addDays(d, 1)) {
      const s = seatRows.find((r) => r.day === d);
      const r = roomRows.find((x) => x.day === d);
      daily.push({
        day: d,
        activeSeats: s?.seats ?? 0,
        activeRooms: s?.rooms ?? 0,
        messages: s?.messages ?? 0,
        roomsCreated: r?.created ?? 0,
        badgeViews: r?.badge_views ?? 0,
      });
    }

    // Cohort = the Monday of the week a seat was first seen; week n = seats
    // from that cohort active n whole weeks after their first day.
    const cohortRows = await all(
      `WITH firsts AS (SELECT seat, MIN(day) AS first FROM seat_days GROUP BY seat)
       SELECT date(f.first, '-' || ((CAST(strftime('%w', f.first) AS INTEGER) + 6) % 7) || ' days') AS cohort,
              CAST((julianday(s.day) - julianday(f.first)) / 7 AS INTEGER) AS week,
              COUNT(DISTINCT s.seat) AS seats
       FROM seat_days s JOIN firsts f ON f.seat = s.seat
       WHERE s.day <= ?
       GROUP BY cohort, week ORDER BY cohort, week`,
      today,
    );
    const retention = [];
    for (const row of cohortRows) {
      let c = retention.find((x) => x.cohort === row.cohort);
      if (!c) retention.push((c = { cohort: row.cohort, seats: 0, activeByWeek: [] }));
      while (c.activeByWeek.length < row.week) c.activeByWeek.push(0);
      c.activeByWeek[row.week] = row.seats;
      if (row.week === 0) c.seats = row.seats;
    }

    const totals = (
      await all(
        `SELECT (SELECT COUNT(DISTINCT room) FROM (SELECT room FROM seat_days UNION SELECT room FROM room_days WHERE created = 1)) AS rooms,
                (SELECT COUNT(DISTINCT seat) FROM seat_days) AS seats,
                (SELECT COALESCE(SUM(messages), 0) FROM seat_days) AS messages`,
      )
    )[0];

    // Time to first PR over the 30 days, in a room and not: how many
    // sessions, and the median minutes.
    const prRows = await all(
      `SELECT in_room, minutes, SUM(prs) AS prs FROM pr_days WHERE day >= ? AND day <= ?
       GROUP BY in_room, minutes ORDER BY in_room, minutes`,
      from,
      today,
    );
    const timeToPr = {
      note: "Sent by plugins without signing in, so anyone can add to it: a rough figure, not a measurement.",
      inRoom: prSummary(prRows.filter((r) => r.in_room === 1)),
      notInRoom: prSummary(prRows.filter((r) => r.in_room === 0)),
    };

    return {
      asOf: today,
      firstMessage: await this.firstMessage(today, all),
      note: "A seat is a name in a room; one person in three rooms is three seats.",
      activeSeats: { day: dau, week: wau, month: mau, stickiness: mau ? Math.round((dau / mau) * 100) / 100 : 0 },
      totals,
      daily,
      retention,
      timeToPr,
      cohorts: await this.cohorts(today, all),
    };
  }

  // The headline, Install → Join → First Message: of the installs this relay
  // has seen join a coffeehouse (a relay hears of an install only then), how
  // long joining took after installing, how many sent a message of their own,
  // and how long after joining they sent the first, as of `today`, each in
  // RANGES. Only installs that can be new users count (see mayBeNew).
  async firstMessage(today, all) {
    const started = await countingStarted(all);
    const out = { joined: 0, installToJoin: noneInDayRanges(), sent: 0, joinToFirstMessage: noneInRanges() };
    for (const i of await all(
      `SELECT installed_at, installed_tz, arrived_as, first_room_at, first_room_tz, first_usage_at, first_usage_tz FROM installs WHERE first_room_at IS NOT NULL`,
    )) {
      if (!mayBeNew(i, started) || localDate(i.first_room_at, i.first_room_tz) > today) continue;
      out.joined += 1;
      out.installToJoin[dayRangeOf(Math.max(0, daysBetween(installDay(i), localDate(i.first_room_at, i.first_room_tz))))] += 1;
      const first = newUserDay(i, started);
      if (!first || first > today) continue;
      out.sent += 1;
      out.joinToFirstMessage[rangeOf(Date.parse(i.first_usage_at) - Date.parse(i.first_room_at))] += 1;
    }
    return out;
  }

  // New users and who came back, one entry per day of the last 30 with any,
  // newest first: the installs whose first message of their own was that day
  // (see newUserDay), and how many of them sent one the next day. A day that
  // hasn't come yet is blank. Each day's numbers are final once it ends.
  async cohorts(today, all) {
    const from = addDays(today, -29);
    const since = `${addDays(from, -1)}T00:00:00.000Z`; // a day early, for time zones ahead of UTC
    const started = await countingStarted(all);
    const firsts = new Map();
    for (const i of await all(`SELECT install_id, installed_at, installed_tz, arrived_as, first_usage_at, first_usage_tz FROM installs WHERE first_usage_at >= ?`, since)) {
      const day = newUserDay(i, started);
      if (day && day >= from && day <= today) firsts.set(i.install_id, { day, tz: i.first_usage_tz });
    }
    // Only what D1 needs: the new users' messages after their first, up to
    // three days on (the next day on their own calendar ends within two).
    const used = new Map();
    const sends = firsts.size
      ? await all(
          `SELECT e.install_id, e.event_timestamp, e.event_timezone FROM events e JOIN installs i ON i.install_id = e.install_id
           WHERE e.event = 'message_sent' AND e.sent_by = 'person' AND e.install_id IN (SELECT value FROM json_each(?))
             AND e.event_timestamp > i.first_usage_at AND e.event_timestamp < strftime('%Y-%m-%dT%H:%M:%fZ', i.first_usage_at, '+3 days')`,
          JSON.stringify([...firsts.keys()]),
        )
      : [];
    for (const s of sends) {
      const first = firsts.get(s.install_id);
      if (!used.has(s.install_id)) used.set(s.install_id, new Set());
      used.get(s.install_id).add(localDate(s.event_timestamp, s.event_timezone ?? first.tz));
    }
    const byDay = new Map();
    for (const [id, { day }] of firsts) {
      if (!byDay.has(day)) byDay.set(day, []);
      byDay.get(day).push(id);
    }
    const rate = (a, b) => (a == null || b === 0 ? null : Math.round((a / b) * 100) / 100);
    return [...byDay.keys()]
      .sort((a, b) => (a < b ? 1 : -1))
      .map((cohort) => {
        const ids = byDay.get(cohort);
        const back = (n) => (addDays(cohort, n) > today ? null : ids.filter((id) => used.get(id)?.has(addDays(cohort, n))).length);
        const d1Usage = back(1);
        return { cohort, newUsers: ids.length, d1Usage, d1Rate: rate(d1Usage, ids.length) };
      });
  }
}

// { prs, medianMinutes } from rows of { minutes, prs } sorted by minutes.
function prSummary(rows) {
  const prs = rows.reduce((n, r) => n + r.prs, 0);
  if (!prs) return { prs: 0, medianMinutes: null };
  let seen = 0;
  for (const r of rows) {
    seen += r.prs;
    if (seen * 2 >= prs) return { prs, medianMinutes: r.minutes };
  }
}

// A time-to-PR report as the plugin sends it, or null when it isn't one:
// whole minutes from 0 to MAX_PR_MINUTES and a boolean, nothing else.
export function parsePrReport(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const keys = Object.keys(body);
  if (keys.length !== 2 || !keys.includes("minutes") || !keys.includes("inRoom")) return null;
  const { minutes, inRoom } = body;
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > MAX_PR_MINUTES || typeof inRoom !== "boolean") return null;
  return { minutes, inRoom };
}

// POST /metrics/pr. 404 when metrics are off, so a deployment without them
// doesn't advertise the route; the caller rate-limits it per address first.
//
// Anyone can call it: a report needs no sign-in, since sessions outside a room
// have none to give. So the figure it feeds can be skewed, and the report says
// so where it shows it. The body is a few bytes; a longer one is refused before
// it is read, by its Content-Length, and again by what arrives.
export async function prResponse(request, env) {
  if (!env.METRICS) return new Response("not found", { status: 404 });
  const declared = Number(request.headers.get("Content-Length") ?? 0);
  if (!Number.isFinite(declared) || declared > 200) return new Response("too long", { status: 413 });
  const text = await request.text().catch(() => "");
  if (text.length > 200) return new Response("too long", { status: 413 });
  let report = null;
  try {
    report = parsePrReport(JSON.parse(text));
  } catch {}
  if (!report) return new Response("expected { minutes, inRoom }", { status: 400 });
  await new Metrics(env.METRICS).prOpened(report);
  return new Response(null, { status: 204 });
}

// GET /metrics. 404 when metrics are off or no METRICS_TOKEN is set, so a
// deployment without them doesn't advertise the route.
export async function metricsResponse(request, env) {
  const token = env.METRICS_TOKEN;
  if (!env.METRICS || !token) return new Response("not found", { status: 404 });
  const given = (request.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!safeEqual(await sha256(given), await sha256(token))) {
    return new Response("wrong metrics token", { status: 401 });
  }
  const url = new URL(request.url);
  const asOf = url.searchParams.get("asOf");
  if (asOf && !realDay(asOf)) return new Response("asOf must be a day that exists, as YYYY-MM-DD", { status: 400 });
  const report = await new Metrics(env.METRICS).report(asOf ?? utcDay(Date.now()));
  return Response.json(report, { headers: { "Cache-Control": "no-store" } });
}

// A YYYY-MM-DD that names a day: not Nov 31, not month 0.
