// End-to-end check of install ids against a running relay that keeps usage
// counts ("Usage counts" in the README: bind METRICS, apply the migrations,
// set METRICS_TOKEN; locally, wrangler dev --var METRICS_TOKEN:…). Four
// people, each with a Coffeehouse folder of their own:
//
//   Alex   installs today, starts a room, asks Sam something; later also
//          uses Codex on the same machine, in another project, as "Alex Codex"
//   Sam    installs today, joins, reacts, goes away and back, then answers
//   Olive  has used Coffeehouse since before install ids; updates today
//   Otto   opted out of usage counts
//   Mia    joins while opted out, with no messages of her own on this
//          machine, then opts back in: her install is dated today, but it
//          arrives under a name already in the coffeehouse, as a member
//
// Then reads GET /metrics: today's new users (an install's D0 is the day of
// its first message) gain Alex and Sam; Alex's two agents are one install, two
// seats. Olive was installed in October, before the relay began counting, so
// her first message there isn't her first: no new user. Mia's joining went
// uncounted, so the relay never saw her first message: no new user either.
// Sam's reaction, away
// note and "Back." are no message_sent. The relay keeps its counts between
// runs, so the test compares before and after.
//
// Usage: METRICS_TOKEN=… node test/install-e2e.mjs [relayUrl]

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { INSTALL_FILE } from "../src/install.mjs";
import { inviteIn } from "./invite-of.mjs";

const relay = process.argv[2] || "http://localhost:8787";
const token = process.env.METRICS_TOKEN;
if (!token) throw new Error("set METRICS_TOKEN to the relay's metrics token");
const here = path.dirname(fileURLToPath(import.meta.url));
const serverJs = path.join(here, "../dist/server.mjs");
delete process.env.CLAUDE_PLUGIN_DATA;
const tmp = (prefix) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
// The day as the installs see it: their own time zone, not UTC.
const today = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

// home: the Coffeehouse folder, a new one unless given (one per machine).
// dir: the project folder, a new one unless given (the same one to come back).
async function person(name, { env = {}, before = () => {}, home = tmp(`coffeehouse-install-${name}-`), dir = tmp(`proj-${name}-`), agent = { name: "claude-code", version: "2.1.332" } } = {}) {
  before(home);
  const client = new Client(agent);
  const plain = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE_|COFFEEHOUSE_|UNPAIR_)/.test(k)));
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [serverJs],
      cwd: dir,
      env: { ...plain, COFFEEHOUSE_HOME: home, COFFEEHOUSE_PROJECT_DIR: dir, COFFEEHOUSE_RELAY_URL: relay, COFFEEHOUSE_CLIENT_FEATURES: "commands", ...env },
      stderr: "ignore",
    }),
  );
  const call = async (tool, args = {}) => {
    const res = await client.callTool({ name: tool, arguments: args });
    const out = res.content.map((c) => c.text).join("\n");
    if (res.isError) throw new Error(`${name}: ${tool} failed: ${out}`);
    return out;
  };
  const install = () => JSON.parse(fs.readFileSync(path.join(home, INSTALL_FILE), "utf8"));
  return { name, home, dir, client, call, install };
}

const seqOf = (out) => Number(/#(\d+)/.exec(out)?.[1]);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function metrics() {
  const res = await fetch(new URL("/metrics", relay), { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(res.status, 200, "GET /metrics");
  const report = await res.json();
  const cohort = report.cohorts.find((c) => c.cohort === today) ?? { newUsers: 0 };
  return { seats: report.activeSeats.day, newUsers: cohort.newUsers, report };
}
const before = await metrics();

const alex = await person("alex");
const sam = await person("sam");
const olive = await person("olive", {
  before: (home) => {
    // A room this folder had before install ids, with its oldest message.
    fs.mkdirSync(path.join(home, "projects", "old"), { recursive: true });
    fs.writeFileSync(path.join(home, "projects", "old", "room.json"), JSON.stringify({ relayUrl: "https://gone.example", room: "old", token: "t", key: "k", name: "Olive" }));
    fs.writeFileSync(path.join(home, "projects", "old", "messages.jsonl"), JSON.stringify({ seq: 1, from: "Olive", ts: Date.parse("2026-10-01T09:00:00Z"), kind: "tell", body: "hi" }) + "\n");
  },
});
const otto = await person("otto", { env: { COFFEEHOUSE_NO_COUNT: "1" } });
// Alex's second agent: Codex, same machine (same Coffeehouse folder), another project.
const alexCodex = await person("alex-codex", { home: alex.home, agent: { name: "codex-mcp-client", version: "0.173.0" } });
assert.deepEqual(alexCodex.install(), alex.install(), "one Coffeehouse folder, one install");

for (const p of [alex, sam, otto]) assert.ok(Date.now() - Date.parse(p.install().created_at) < 60_000, `${p.name}'s install is made on the first run, before any room`);
assert.equal(olive.install().created_at, "2026-10-01T09:00:00.000Z", "Olive keeps the time of her own oldest message");

const invite = inviteIn(await alex.call("start", { name: "Alex", visibility: "public" }));
await sam.call("join", { invite, name: "Sam" });
await olive.call("join", { invite, name: "Olive" });
await otto.call("join", { invite, name: "Otto" });
await alexCodex.call("join", { invite, name: "Alex Codex" });
const miaAway = await person("mia", { env: { COFFEEHOUSE_NO_COUNT: "1" } });
await miaAway.call("join", { invite, name: "Mia" });
await wait(1500);
await miaAway.client.close();
// Mia opts back in: the same machine and folder, so the same install and name.
const mia = await person("mia", { home: miaAway.home, dir: miaAway.dir });
assert.ok(Date.now() - Date.parse(mia.install().created_at) < 120_000, "Mia's install is dated today: she has no messages of her own here");

const ask = seqOf(await alex.call("send", { kind: "ask", body: "Which relay do we use for staging?", to: ["Sam"] }));
await wait(1000);
await sam.call("react", { seq: ask, what: "seen" });
await sam.call("away", { away: true, note: "Back after lunch" });
await sam.call("away", { away: false });
await sam.call("send", { kind: "answer", body: "The staging one in the README.", reply_to: ask });
await olive.call("send", { kind: "tell", body: "Updated to the new plugin." });
await otto.call("send", { kind: "tell", body: "Counts are off for me." });
await alexCodex.call("send", { kind: "tell", body: "Picking up the API side from Codex." });
await wait(1500);
await mia.call("send", { kind: "tell", body: "Counting me now." });
await wait(2000);

const after = await metrics();
console.log("seats today", before.seats, "->", after.seats);
console.log("new users today", before.newUsers, "->", after.newUsers);
console.log("cohorts", JSON.stringify(after.report.cohorts));
assert.equal(after.seats - before.seats, 5, "five seats: Alex, Alex Codex, Sam, Olive and Mia once she opted in (Otto opted out)");
assert.equal(after.newUsers - before.newUsers, 2, "two new users: Alex (both agents) and Sam. Olive installed in October, before the relay counted; Mia joined uncounted, so she arrived as a member; Otto opted out");
assert.equal(after.report.cohorts.some((c) => c.cohort === "2026-10-01"), false, "Olive's October install is in no cohort");

for (const p of [alex, alexCodex, sam, olive, otto, mia]) await p.client.close();
console.log("install e2e ok");
