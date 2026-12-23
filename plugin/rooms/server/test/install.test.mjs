import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHmac } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { newKey } from "../src/crypto.mjs";
import { INSTALL_FILE, installAgent, installIdFor, installParams, readInstall } from "../src/install.mjs";
import { RelayConnection } from "../src/relay-client.mjs";
import { Store } from "../src/store.mjs";
import { startServer } from "./session.mjs";
import http from "node:http";

// The install id: one random secret per Coffeehouse folder, made on the first
// run and never changed, with when and where it was made (install_init's
// event_timestamp and event_timezone). Each relay is sent its own hash of it,
// so relays can't match their ids, and nothing in it comes from the machine.

const tmpHome = () => fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-install-"));
const NOW = Date.parse("2026-12-11T18:00:00.000Z");
const LA = "America/Los_Angeles";
const DAY = 24 * 60 * 60 * 1000;

test("the first run makes an install: 32 random bytes, when it was made and the time zone, kept owner-only", () => {
  const home = tmpHome();
  const made = readInstall(home, { now: NOW, timezone: LA });
  assert.match(made.secret, /^[A-Za-z0-9_-]{43}$/, "32 bytes, base64url");
  assert.equal(made.createdAt, "2026-12-11T18:00:00.000Z");
  assert.equal(made.timezone, LA);
  const file = path.join(home, INSTALL_FILE);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), { v: 1, secret: made.secret, created_at: "2026-12-11T18:00:00.000Z", timezone: LA });
  if (process.platform !== "win32") assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(readInstall(home, { now: NOW + 5 * DAY, timezone: "Asia/Kolkata" }), made, "the same install on every later run, wherever it is");
  assert.notEqual(readInstall(tmpHome(), { now: NOW, timezone: LA }).secret, made.secret, "another folder, another install");
});

test("a folder from before install ids is dated by the person's own oldest message, not by history they joined into", () => {
  const home = tmpHome();
  const room = (project, name, ...messages) => {
    const dir = path.join(home, "projects", project);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "room.json"), JSON.stringify({ relayUrl: "https://relay.example", room: "r", token: "t", key: "k", name }));
    const lines = messages.map(([from, at], i) => JSON.stringify({ seq: i + 1, from, ts: Date.parse(at), kind: "tell", body: "x" }));
    fs.writeFileSync(path.join(dir, "messages.jsonl"), lines.join("\n") + "\n");
  };
  room("p1", "Alex", ["Sam", "2026-10-01T09:00:00.000Z"], ["Alex", "2026-12-02T16:00:00.000Z"]);
  room("p2", "Alex", ["Alex", "2026-11-30T17:00:00.000Z"], ["Sam", "2026-12-01T09:00:00.000Z"]);
  room("p3", "Alex", ["Sam", "2026-09-01T09:00:00.000Z"]); // a room Alex never wrote in
  assert.equal(readInstall(home, { now: NOW, timezone: LA }).createdAt, "2026-11-30T17:00:00.000Z");
});

test("an install file that can't be read is left as it is, and no id is sent until it can be", () => {
  for (const content of ["not json", JSON.stringify({ v: 1, secret: "short", created_at: "2026-12-01T00:00:00.000Z" }), JSON.stringify({ v: 1, secret: "a".repeat(43) })]) {
    const home = tmpHome();
    const file = path.join(home, INSTALL_FILE);
    fs.writeFileSync(file, content);
    assert.equal(readInstall(home, { now: NOW, timezone: LA }), null, content);
    assert.equal(fs.readFileSync(file, "utf8"), content, "never replaced: a new secret would make a new person");
  }
});

test("agents starting at the same moment in one folder end up with one install, and none sees a half-written file", async () => {
  const module = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "install.mjs");
  const script = `import(${JSON.stringify(module)}).then((m) => process.stdout.write(m.readInstall(process.argv[1])?.secret ?? "none"))`;
  for (let round = 0; round < 4; round++) {
    const home = tmpHome();
    const runs = await Promise.all(Array.from({ length: 12 }, () => promisify(execFile)(process.execPath, ["--input-type=module", "-e", script, home])));
    const secrets = runs.map((r) => r.stdout);
    assert.equal(secrets.includes("none"), false, "an agent that read the file mid-write would send no id");
    assert.equal(new Set(secrets).size, 1);
    assert.deepEqual(fs.readdirSync(home), [INSTALL_FILE], "no temporary file left behind");
  }
});

test("each relay gets its own id, named for its scope, the same for every address on it, and none carries the secret", () => {
  const { secret } = readInstall(tmpHome(), { now: NOW, timezone: LA });
  const id = installIdFor(secret, "https://relay.example");
  const expected = createHmac("sha256", Buffer.from(secret, "base64url")).update("relay\nhttps://relay.example").digest("base64url").slice(0, 22);
  assert.equal(id, `1.${expected}`, 'the scope is named first ("relay"), so later scopes never come out the same');
  assert.equal(installIdFor(secret, "https://relay.example/rooms/abc/ws"), id);
  assert.equal(installIdFor(secret, "HTTPS://Relay.Example:443"), id);
  assert.notEqual(installIdFor(secret, "https://other.example"), id);
  assert.notEqual(installIdFor(secret, "http://localhost:8787"), installIdFor(secret, "http://localhost:8788"));
  assert.equal(id.includes(secret.slice(0, 8)), false);
});

const roomFor = (relayUrl = "https://relay.example") => ({ relayUrl, room: "r1", token: "t", key: newKey(), name: "Alex", member: "m" });
const INSTALL = { id: `1.${"a".repeat(22)}`, installedAt: "2026-12-11T18:00:00.000Z", timezone: LA };

test("a connection says which install it is, the day and where it was made, unless the person opted out", () => {
  const store = new Store(tmpHome(), "/projects/demo");
  const url = (opts) => new URL(new RelayConnection({ store, room: roomFor(), ...opts }).url()).searchParams;
  const sent = url({ install: INSTALL });
  assert.equal(sent.get("install"), INSTALL.id);
  assert.equal(sent.get("installed_on"), "2026-12-11", "the local day it was made");
  assert.equal(sent.has("installed_at"), false, "never the exact time: it would let two relays match the install's ids");
  assert.equal(sent.get("installed_tz"), LA);
  assert.equal(url({}).has("install"), false, "no install, no parameter");
  const optedOut = url({ install: INSTALL, noCount: true });
  assert.equal(optedOut.get("count"), "0");
  assert.equal(["install", "installed_on", "installed_at", "installed_tz"].some((k) => optedOut.has(k)), false);
});

test("every message says it is a message_sent and who sent it, and a reaction says it is one; when and where are the relay's own", async () => {
  const conn = new RelayConnection({ store: new Store(tmpHome(), "/projects/demo"), room: roomFor(), timezone: () => LA });
  const frames = [];
  conn.ws = { readyState: 1, send: (wire) => frames.push(JSON.parse(wire)) };
  await conn.send({ kind: "ask", body: "which relay?" }, 5).catch(() => {});
  await conn.send({ kind: "tell", body: "Back.", status: "back", sentBy: "automatic" }, 5).catch(() => {});
  await conn.send({ kind: "react", body: "done", reply_to: 1, event: "reaction_sent" }, 5).catch(() => {});
  const [own, auto, reaction] = frames;
  assert.deepEqual([own.event, own.sent_by], ["message_sent", "person"]);
  assert.deepEqual([auto.event, auto.sent_by], ["message_sent", "automatic"]);
  assert.deepEqual([reaction.event, reaction.sent_by], ["reaction_sent", "person"]);
  for (const frame of frames) assert.deepEqual(Object.keys(frame).sort(), ["event", "id", "payload", "sent_by", "type"], "no clock or time zone of the machine's");
});

test("someone who opted out sends messages with no usage fields: nothing of when, where or who leaves the machine", async () => {
  const conn = new RelayConnection({ store: new Store(tmpHome(), "/projects/demo"), room: roomFor(), noCount: true, timezone: () => LA });
  const frames = [];
  conn.ws = { readyState: 1, send: (wire) => frames.push(JSON.parse(wire)) };
  await conn.send({ kind: "ask", body: "which relay?" }, 5).catch(() => {});
  await conn.send({ kind: "tell", body: "Back.", status: "back", sentBy: "automatic" }, 5).catch(() => {});
  await conn.send({ kind: "react", body: "done", reply_to: 1, event: "reaction_sent" }, 5).catch(() => {});
  assert.equal(frames.length, 3);
  for (const frame of frames) assert.deepEqual(Object.keys(frame).sort(), ["id", "payload", "type"], `${frame.type}: only the message itself`);
});

// What a connection tells its relay for the counts, besides the install:
// the time zone it is in now, and which agent and plugin version it is. The
// relay works the install's events out from these; nothing else is sent.
const KOLKATA = "Asia/Kolkata";

test("the connection also says the time zone it is in now", () => {
  const store = new Store(tmpHome(), "/projects/demo");
  const url = (opts) => new URL(new RelayConnection({ store, room: roomFor(), ...opts }).url()).searchParams;
  assert.equal(url({ install: INSTALL, timezone: () => KOLKATA }).get("tz"), KOLKATA);
  assert.equal(url({ install: INSTALL, noCount: true, timezone: () => KOLKATA }).has("tz"), false, "not for someone who opted out");
});

test("the agent a client is, from what it calls itself: claude-code, codex, grok or other", () => {
  assert.equal(installAgent({ name: "claude-code", version: "2.1.30" }), "claude-code");
  assert.equal(installAgent({ name: "codex-mcp-client", version: "0.98.0" }), "codex");
  assert.equal(installAgent({ name: "Cursor", version: "1.0" }), "grok");
  assert.equal(installAgent({ name: "grok-build" }), "grok");
  assert.equal(installAgent({ name: "claude-ai" }), "other", "Claude's other hosts are not Claude Code");
  assert.equal(installAgent(null), null);
});

test("a connection says which agent and plugin version it is, unless the person opted out", () => {
  const store = new Store(tmpHome(), "/projects/demo");
  const url = (opts) => new URL(new RelayConnection({ store, room: roomFor(), version: "0.1.58", client: () => ({ name: "codex-mcp-client", version: "0.98.0" }), ...opts }).url()).searchParams;
  const sent = url({ install: INSTALL });
  assert.deepEqual([sent.get("agent"), sent.get("version")], ["codex", "0.1.58"]);
  assert.equal(sent.has("agent") && url({ install: INSTALL, client: () => null }).has("agent"), false, "an agent that hasn't said what it is yet: no agent");
  const optedOut = url({ install: INSTALL, noCount: true });
  assert.equal(optedOut.has("agent") || optedOut.has("version"), false, "not for someone who opted out");
  const none = url({});
  assert.equal(none.has("agent") || none.has("version"), false, "nor without an install");
});

test("what a connection tells its relay about the install: its id there, when and where it was made, where it is now, its agent and version, and never the secret", () => {
  const made = readInstall(tmpHome(), { now: NOW, timezone: LA });
  const install = { id: installIdFor(made.secret, "https://relay.example"), installedAt: made.createdAt, timezone: made.timezone };
  const told = installParams(install, { agent: "claude-code", version: "0.1.58", timezone: KOLKATA });
  assert.deepEqual(told, { install: install.id, installed_on: "2026-12-11", installed_tz: LA, tz: KOLKATA, agent: "claude-code", version: "0.1.58" });
  assert.deepEqual(installParams(install, { agent: "robot", version: "../x", timezone: LA }), { install: install.id, installed_on: "2026-12-11", installed_tz: LA, tz: LA }, "only an agent and a version the counts know");
  // Its own calendar's day, not UTC's: 7:30 pm Dec 11 in Los Angeles is already Dec 12 in UTC.
  assert.equal(installParams({ ...install, installedAt: "2026-12-12T03:30:00.000Z" }, { timezone: LA }).installed_on, "2026-12-11");
  // Back-dated to the oldest message of their own: the day goes, never its exact time.
  const old = installParams({ ...install, installedAt: "2026-10-01T09:00:00.123Z" }, { timezone: LA });
  assert.equal(old.installed_on, "2026-10-01");
  assert.equal(JSON.stringify(old).includes("09:00"), false);
  assert.equal(JSON.stringify(told).includes(made.secret), false);
});

// The server as an agent starts it tells no relay anything on its own: the
// install is made on the machine, and a relay hears of it only on a
// connection to a coffeehouse there. So a team on a relay of its own sends
// nothing to any other relay, and nothing goes anywhere for the counts alone.
test("an agent starting up tells no relay anything about its install, counts on or off", async () => {
  const got = [];
  const relay = http.createServer((req, res) => {
    got.push([req.method, req.url]);
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) => relay.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${relay.address().port}`;
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-install-folder-"));
  try {
    const home = tmpHome();
    const counted = await startServer({ home, cwd, env: { COFFEEHOUSE_RELAY_URL: url, COFFEEHOUSE_NO_COUNT: "0" }, client: { name: "claude-code", version: "2.1.30" } });
    await new Promise((r) => setTimeout(r, 1000));
    await counted.client.close();
    assert.ok(fs.existsSync(path.join(home, ".trail", "rooms", INSTALL_FILE)), "the install is made on the first run");
    assert.deepEqual(got, [], "and no relay is told");
  } finally {
    relay.close();
  }
});
