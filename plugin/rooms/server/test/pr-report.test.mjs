import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { MAX_PR_MINUTES, countsOff, prReport, sendPrReport } from "../src/pr-report.mjs";

const home = (settings) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pr-report-"));
  if (settings !== undefined) fs.writeFileSync(path.join(dir, "settings.json"), typeof settings === "string" ? settings : JSON.stringify(settings));
  return dir;
};

// Trail's telemetry setting is read from the home folder: not this machine's.
process.env.HOME = process.env.USERPROFILE = home();

test("DO_NOT_TRACK opts out, and so does turning off Trail's telemetry", () => {
  const user = home();
  const says = (state) => {
    fs.mkdirSync(path.join(user, ".graft"), { recursive: true });
    fs.writeFileSync(path.join(user, ".graft", "telemetry.json"), state);
    return countsOff(home(), {}, user);
  };
  assert.equal(countsOff(home(), { DO_NOT_TRACK: "1" }, user), true);
  assert.equal(countsOff(home(), { DO_NOT_TRACK: "0" }, user), false);
  assert.equal(countsOff(home(), { DO_NOT_TRACK: "" }, user), false);
  assert.equal(says('{"installId":"x"}'), false);
  assert.equal(says('{"installId":"x","enabled":true}'), false);
  assert.equal(says('{"installId":"x","enabled":false}'), true);
  assert.equal(prReport({ minutes: 5, room: { relayUrl: "https://relay.example" }, home: home(), env: { DO_NOT_TRACK: "1" } }), null);
});

test("an opted-out person sends nothing, by setting or environment, and an unreadable setting counts as out", () => {
  assert.equal(countsOff(home(), {}), false);
  assert.equal(countsOff(home({ usageCounts: false }), {}), true);
  assert.equal(countsOff(home(), { COFFEEHOUSE_NO_COUNT: "1" }), true);
  assert.equal(countsOff(home("{not json"), {}), true);
  assert.equal(prReport({ minutes: 5, room: null, home: home({ usageCounts: false }), env: {} }), null);
  assert.equal(prReport({ minutes: 5, room: null, home: home(), env: { COFFEEHOUSE_NO_COUNT: "1" } }), null);
});

test("in a room it goes to that room's relay, with nothing of the room in it", () => {
  const room = { relayUrl: "https://team-relay.example", room: "5103f186d25614636c5996de", token: "t", name: "prats", key: "k" };
  const r = prReport({ minutes: 12, room, home: home(), env: { COFFEEHOUSE_RELAY_URL: "https://mine.example" } });
  assert.deepEqual(r, { url: "https://team-relay.example/metrics/pr", body: { minutes: 12, inRoom: true } });
});

test("outside a room it goes only to a relay the person already uses, else nowhere", () => {
  // No relay set and no room saved: nothing is sent, not even to the built-in relay.
  assert.equal(prReport({ minutes: 3, room: null, home: home(), env: {} }), null);
  assert.equal(prReport({ minutes: 3, room: null, home: home(), env: { COFFEEHOUSE_RELAY_URL: "https://mine.example/" } }).url, "https://mine.example/metrics/pr");
  // A room saved in another folder: its relay, the latest saved first.
  const h = home();
  const save = (dir, relayUrl, at) => {
    fs.mkdirSync(path.join(h, "projects", dir), { recursive: true });
    const file = path.join(h, "projects", dir, "room.json");
    fs.writeFileSync(file, JSON.stringify({ relayUrl, room: "r", name: "Me" }));
    fs.utimesSync(file, at, at);
  };
  save("a", "https://old-team.example", 1000);
  save("b", "https://team.example", 2000);
  assert.deepEqual(prReport({ minutes: 3, room: null, home: h, env: {} }), { url: "https://team.example/metrics/pr", body: { minutes: 3, inRoom: false } });
  // The environment's relay wins over a saved one.
  assert.equal(prReport({ minutes: 3, room: null, home: h, env: { COFFEEHOUSE_RELAY_URL: "https://mine.example" } }).url, "https://mine.example/metrics/pr");
});

test("bad minutes or a relay address that isn't one send nothing", () => {
  for (const minutes of [NaN, -1, 1.5, MAX_PR_MINUTES + 1]) assert.equal(prReport({ minutes, room: null, home: home(), env: {} }), null);
  assert.equal(prReport({ minutes: 3, room: { relayUrl: "http://plain.example" }, home: home(), env: {} }), null);
});

test("sending posts the two fields as JSON and never throws", async () => {
  const calls = [];
  const ok = await sendPrReport({ url: "https://relay.example/metrics/pr", body: { minutes: 3, inRoom: false } }, async (url, init) => {
    calls.push({ url, method: init.method, body: JSON.parse(init.body), redirect: init.redirect });
    return { ok: true };
  });
  assert.equal(ok, true);
  assert.deepEqual(calls, [{ url: "https://relay.example/metrics/pr", method: "POST", body: { minutes: 3, inRoom: false }, redirect: "error" }]);
  assert.equal(await sendPrReport({ url: "https://relay.example/metrics/pr", body: {} }, async () => { throw new Error("offline"); }), false);
  assert.equal(await sendPrReport(null, async () => assert.fail("sent")), false);
});

test("the script prints nothing and exits 0 when opted out", async () => {
  const { spawnSync } = await import("node:child_process");
  const script = new URL("../../hooks/report-pr.mjs", import.meta.url).pathname;
  const ran = spawnSync(process.execPath, [script, "5"], { env: { ...process.env, TRAIL_ROOMS_HOME: home(), COFFEEHOUSE_NO_COUNT: "1", CLAUDE_PROJECT_DIR: os.tmpdir() }, encoding: "utf8" });
  assert.equal(ran.status, 0);
  assert.equal(ran.stdout, "");
});
