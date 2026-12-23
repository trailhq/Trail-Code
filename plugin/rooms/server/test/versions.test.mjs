// Which code made each event, as the plugin tells its relay: the local
// server's own version (version, as before: it reads it once as it starts)
// and the version of the plugin's files the session's hooks run from
// (plugin_version), which a reload can move on while the server stays. The
// hooks write theirs into the session's file; the server reads it fresh for
// each frame that can make an event. Run: node --test test/versions.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { newKey } from "../src/crypto.mjs";
import { queueGuideEvent, takeGuideEvents } from "../src/guide-events.mjs";
import { installParams } from "../src/install.mjs";
import { RelayConnection } from "../src/relay-client.mjs";
import { Store, agentSessionDir, agentSessionPluginVersion, bindAgentSession, bindSession, boundPluginRoot, boundPluginVersion, boundProjectDir, pluginVersion } from "../src/store.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const tmpHome = () => fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-versions-test-"));
const LA = "America/Los_Angeles";
const INSTALL = { id: `1.${"a".repeat(22)}`, installedAt: "2026-12-11T18:00:00.000Z", timezone: LA };

test("a connection says the plugin's version beside its local server's, only one that looks like a version", () => {
  assert.deepEqual(installParams(INSTALL, { agent: "claude-code", version: "0.1.67", pluginVersion: "0.1.68", timezone: LA }).plugin_version, "0.1.68");
  assert.equal("plugin_version" in installParams(INSTALL, { version: "0.1.67", pluginVersion: "../x", timezone: LA }), false);
  assert.equal("plugin_version" in installParams(INSTALL, { version: "0.1.67", timezone: LA }), false, "none when the hooks haven't said");
});

test("the hooks keep the plugin's version in their session's file, rewritten when only the version changes", () => {
  const home = tmpHome();
  assert.equal(boundPluginVersion(home, 4242), null);
  bindSession(home, 4242, "/work/todos", "0.1.68");
  assert.deepEqual([boundProjectDir(home, 4242), boundPluginVersion(home, 4242)], ["/work/todos", "0.1.68"]);
  // A reload: the same folder, newer files.
  bindSession(home, 4242, "/work/todos", "0.1.69");
  assert.deepEqual([boundProjectDir(home, 4242), boundPluginVersion(home, 4242)], ["/work/todos", "0.1.69"]);
});

test("a Codex or Grok session's file keeps the plugin's version too, read by its session id", () => {
  const home = tmpHome();
  bindAgentSession(home, "019a2b3c-session", "/work/todos", 1000, "codex", "0.1.69");
  assert.equal(agentSessionDir(home, "019a2b3c-session"), "/work/todos");
  assert.equal(agentSessionPluginVersion(home, "019a2b3c-session"), "0.1.69");
  assert.equal(agentSessionPluginVersion(home, "nobody"), null);
});

test("a guide moment is queued with the version of the plugin that queued it", () => {
  let h = {};
  h = { ...h, ...queueGuideEvent(h, { event: "guide_open", detail: "button" }, 1000, "0.1.68") };
  h = { ...h, ...queueGuideEvent(h, { event: "guide_nudge_click", detail: "hello" }, 1001) };
  assert.deepEqual(takeGuideEvents(h).events, [
    { event: "guide_open", detail: "button", pluginVersion: "0.1.68" },
    { event: "guide_nudge_click", detail: "hello" },
  ]);
});

test("every frame that can make an event says the plugin's version, read fresh each time, and the connection says it too", async () => {
  const store = new Store(tmpHome(), "/projects/demo");
  const room = { relayUrl: "http://relay.test", room: "r1", token: "t", key: newKey(), name: "Me", member: "m".repeat(43) };
  store.saveRoom(room);
  let plugin = "0.1.68";
  const conn = new RelayConnection({ store, room, install: INSTALL, version: "0.1.68", pluginVersion: () => plugin });
  assert.equal(new URL(conn.url()).searchParams.get("plugin_version"), "0.1.68");
  const frames = [];
  conn.ws = { readyState: 1, send: (wire) => frames.push(JSON.parse(wire)) };
  await conn.handle(JSON.stringify({ type: "rooms", rooms: [], features: ["add", "private", "look", "events"] }));
  await conn.send({ kind: "tell", body: "hi" }, 5).catch(() => {});
  plugin = "0.1.69"; // the person reloads the plugin; the server stays
  await conn.send({ kind: "tell", body: "again" }, 5).catch(() => {});
  void conn.joinInnerRoom("pricing0001").catch(() => {});
  void conn.createInnerRoom("launch").catch(() => {});
  store.updateHookState((h) => queueGuideEvent(h, { event: "guide_open", detail: "button" }, 1000, "0.1.67"));
  store.updateHookState((h) => queueGuideEvent(h, { event: "guide_nudge_click", detail: "hello" }, 1001));
  await conn.sendGuideEvents();
  await new Promise((r) => setTimeout(r, 20));
  const of = (type) => frames.filter((f) => f.type === type).map((f) => f.plugin_version);
  assert.deepEqual(of("send"), ["0.1.68", "0.1.69"]);
  assert.deepEqual(of("room_join"), ["0.1.69"]);
  assert.deepEqual(of("room_create"), ["0.1.69"]);
  assert.deepEqual(of("event"), ["0.1.67", "0.1.69"], "a queued moment keeps the version that queued it");
});

test("someone who opted out sends no plugin version, on the connection or any frame", async () => {
  const store = new Store(tmpHome(), "/projects/demo");
  const room = { relayUrl: "http://relay.test", room: "r1", token: "t", key: newKey(), name: "Me", member: "m".repeat(43) };
  store.saveRoom(room);
  const conn = new RelayConnection({ store, room, install: INSTALL, noCount: true, pluginVersion: () => "0.1.68" });
  assert.equal(new URL(conn.url()).searchParams.has("plugin_version"), false);
  const frames = [];
  conn.ws = { readyState: 1, send: (wire) => frames.push(JSON.parse(wire)) };
  await conn.handle(JSON.stringify({ type: "rooms", rooms: [], features: ["add", "private", "look", "events"] }));
  await conn.send({ kind: "tell", body: "hi" }, 5).catch(() => {});
  void conn.joinInnerRoom("pricing0001").catch(() => {});
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(frames.some((f) => "plugin_version" in f), false);
});

test("the hooks write their plugin's version for their session, and stamp it on a guide moment they queue", () => {
  const home = tmpHome();
  const project = fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-versions-project-"));
  const script = path.join(here, "../../hooks/check-inbox.mjs");
  const env = { PATH: process.env.PATH, HOME: home, COFFEEHOUSE_HOME: home, CLAUDE_PROJECT_DIR: project, CLAUDE_PID: "4242" };
  // A session starting: its hooks record their folder and plugin version.
  execFileSync(process.execPath, [script, "session"], { env, input: JSON.stringify({ cwd: project, session_id: "s1", source: "startup" }), encoding: "utf8" });
  // The pane's guide step, run by those same hooks' files.
  execFileSync(process.execPath, [script, "guide", "guide_open", "button"], { env, encoding: "utf8" });
  const mine = pluginVersion(path.join(here, "../.."));
  assert.match(mine, /^\d+\.\d+\.\d+/);
  assert.equal(boundPluginVersion(home, 4242), mine);
  assert.deepEqual(new Store(home, project).hookState().guideEvents.map((e) => e.pluginVersion), [mine]);
});

// The folder too, so the session's server can move to the version its hooks
// run from (swap.test.mjs): a reload puts each version in its own folder.
test("the hooks keep their plugin's folder beside its version, rewritten when only the folder changes", () => {
  const home = tmpHome();
  assert.equal(boundPluginRoot(home, 4242), null);
  bindSession(home, 4242, "/work/todos", "0.1.68", "/cache/coffeehouse/0.1.68");
  assert.equal(boundPluginRoot(home, 4242), "/cache/coffeehouse/0.1.68");
  bindSession(home, 4242, "/work/todos", "0.1.68", "/cache/coffeehouse/0.1.68-dev");
  assert.equal(boundPluginRoot(home, 4242), "/cache/coffeehouse/0.1.68-dev");
  bindSession(home, 4242, "/work/todos", "0.1.68", "relative/path");
  assert.equal(boundPluginRoot(home, 4242), null, "only a whole path");
  assert.equal(boundProjectDir(home, 4242), "/work/todos");
});

test("a hook run records the plugin folder it runs from", () => {
  const home = tmpHome();
  const project = fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-versions-project-"));
  const script = path.join(here, "../../hooks/check-inbox.mjs");
  const env = { PATH: process.env.PATH, HOME: home, COFFEEHOUSE_HOME: home, CLAUDE_PROJECT_DIR: project, CLAUDE_PID: "4243" };
  execFileSync(process.execPath, [script, "prompt"], { env, input: JSON.stringify({ cwd: project, session_id: "s1", prompt: "hi" }), encoding: "utf8" });
  assert.equal(boundPluginRoot(home, 4243), path.resolve(here, "../.."));
});
