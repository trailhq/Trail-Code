// A session the desktop app started in a folder it made (no folder chosen)
// and then moved into a project that has a room. Claude Code's hooks keep the
// old folder in CLAUDE_PROJECT_DIR and only run in the new one; the session
// still lands in the project's room, stays there after a cd into a
// subfolder, and a session started in the project stays in its room when its
// hooks run in another folder it was given. A session that moves from one
// repo into another moves to the other's room, and a published room name is
// shown to whoever joins from it.
//
// Usage: node test/moved-session-e2e.mjs [relayUrl]
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { encodeInvite } from "../src/invite.mjs";
import { Store, autoJoinNote } from "../src/store.mjs";

// Made-up people, new on every run: kept out of the relay's usage counts.
process.env.COFFEEHOUSE_NO_COUNT = "1";

const relay = process.argv[2] || "http://localhost:8787";
const here = path.dirname(fileURLToPath(import.meta.url));
const serverJs = path.join(here, "../dist/server.mjs");
const hookJs = path.join(here, "../../hooks/check-inbox.mjs");
delete process.env.CLAUDE_PLUGIN_DATA;

const home = fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-moved-"));
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-app-")));
const scratch = path.join(root, "Claude", "scratch-workspaces", "scratch-1");
const project = path.join(root, "work", "todos");
const added = path.join(root, "work", "notes");
for (const dir of [scratch, path.join(project, "src"), added]) fs.mkdirSync(dir, { recursive: true });

// Servers started here are this process's children: like a session's, they
// read the folder its hooks recorded under CLAUDE_PID, which is this process.
const base = { ...process.env, COFFEEHOUSE_HOME: home, COFFEEHOUSE_PROJECT_DIR: "", UNPAIR_PROJECT_DIR: "", COFFEEHOUSE_RELAY_URL: relay };

async function session(env) {
  const client = new Client({ name: "moved", version: "0" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverJs], env: { ...base, ...env, CLAUDE_PID: "" }, stderr: "ignore" }));
  const call = async (tool, args = {}) => {
    const res = await client.callTool({ name: tool, arguments: args });
    return { ok: !res.isError, out: res.content.map((c) => c.text).join("\n") };
  };
  return { client, call };
}

// A hook as Claude Code runs it: in the session's working folder, told it on
// stdin, with the folder the session started in as CLAUDE_PROJECT_DIR.
const hook = (event, cwd, startedIn) =>
  execFileSync(process.execPath, [hookJs, event], {
    cwd,
    input: JSON.stringify({ cwd }),
    env: { ...base, CLAUDE_PROJECT_DIR: startedIn, CLAUDE_PID: String(process.pid) },
  });

// An earlier session left the project in a room.
const earlier = await session({ COFFEEHOUSE_PROJECT_DIR: project });
const started = await earlier.call("start", { name: "Prats", visibility: "public" });
assert.ok(started.ok, started.out);
const room = (await earlier.call("status")).out.match(/ in room (\S+) on /)?.[1];
assert.ok(room, "the project has a room");
await earlier.client.close();
const inTheRoom = (status) => new RegExp(` in room ${room} on `).test(status);

// This session starts in the app's folder, which has no room.
const moved = await session({ CLAUDE_PROJECT_DIR: scratch });
hook("session", scratch, scratch);
assert.match((await moved.call("status")).out, /^Not in a room/, "no room before the move");

// The app moves it into the project: its hooks run there, CLAUDE_PROJECT_DIR unchanged.
hook("prompt", project, scratch);
let status = (await moved.call("status")).out;
assert.ok(inTheRoom(status), `after the move the session is in the project's room: ${status}`);

// Claude cds into a subfolder: still the project's room.
hook("tool", path.join(project, "src"), scratch);
status = (await moved.call("status")).out;
assert.ok(inTheRoom(status), `a cd into a subfolder keeps the room: ${status}`);
await moved.client.close();

// A session started in the project keeps its room when its hooks run in
// another folder it was given (an added working directory).
const inProject = await session({ CLAUDE_PROJECT_DIR: project });
hook("session", project, project);
hook("tool", added, project);
status = (await inProject.call("status")).out;
assert.ok(inTheRoom(status), `a session started in the project stays in its room: ${status}`);
await inProject.client.close();

// A session started in one repo that moves into another: its hooks run in
// the second, CLAUDE_PROJECT_DIR still names the first. It leaves the first
// repo's room for the second's, and comes back when its hooks run in the
// first again.
const billing = path.join(root, "work", "billing");
for (const dir of [path.join(billing, ".git"), path.join(billing, "src")]) fs.mkdirSync(dir, { recursive: true });
// Servers here read the folder hooks recorded for this process: record billing.
hook("session", billing, billing);
const billingStarter = await session({ COFFEEHOUSE_PROJECT_DIR: billing });
const billingStarted = await billingStarter.call("start", { name: "Prats", visibility: "public" });
assert.ok(billingStarted.ok, billingStarted.out);
const billingRoom = (await billingStarter.call("status")).out.match(/ in room (\S+) on /)?.[1];
assert.ok(billingRoom && billingRoom !== room, "the second repo has its own room");
await billingStarter.client.close();
const roaming = await session({ CLAUDE_PROJECT_DIR: project });
hook("session", project, project);
assert.ok(inTheRoom((await roaming.call("status")).out), "starts in the first repo's room");
hook("prompt", path.join(billing, "src"), project);
status = (await roaming.call("status")).out;
assert.match(status, new RegExp(` in room ${billingRoom} on `), `after moving into the second repo, its room: ${status}`);
hook("tool", project, project);
status = (await roaming.call("status")).out;
assert.ok(inTheRoom(status), `back in the first repo, its room again: ${status}`);
await roaming.client.close();

// A repo that publishes the room with a name. A session there joins it by
// itself, as the name this person already has in that room, and the room
// is called by the published name.
const shared = path.join(root, "work", "billing-clone");
fs.mkdirSync(path.join(shared, ".git"), { recursive: true });
const billingCreds = new Store(home, billing).room();
fs.writeFileSync(path.join(shared, ".coffeehouse.json"), JSON.stringify({ name: "Billing crew", invite: encodeInvite(billingCreds) }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function statusOnceIn(call, ms = 15_000) {
  const until = Date.now() + ms;
  let out;
  while (Date.now() < until) {
    out = (await call("status")).out;
    if (/ in room /.test(out)) return out;
    await sleep(250);
  }
  return out;
}
const context = (out) => (out.length ? JSON.parse(out).hookSpecificOutput.additionalContext : "");
assert.match(context(hook("session", shared, shared)), /joining it for this session as "Prats" by itself/);
const joiner = await session({ COFFEEHOUSE_PROJECT_DIR: shared });
status = await statusOnceIn(joiner.call);
assert.match(status, new RegExp(`^You are Prats in room ${billingRoom} on `), `joined by itself: ${status}`);
assert.match(status, /The room is called "Billing crew"\./, `the published name is the room's: ${status}`);
for (const until = Date.now() + 10_000; autoJoinNote(home, shared)?.state !== "joined" && Date.now() < until; ) await sleep(200);
assert.match(context(hook("prompt", shared, shared)), /joined the repo's coffeehouse "Billing crew" by itself, as "Prats"/, "the person is told");
assert.doesNotMatch(context(hook("prompt", shared, shared)), /by itself/, "once");
// Leaving keeps this folder out: the next session there isn't joined again.
assert.ok((await joiner.call("leave")).ok);
await joiner.client.close();
const afterLeaving = await session({ COFFEEHOUSE_PROJECT_DIR: shared });
await sleep(3000);
assert.match((await afterLeaving.call("status")).out, /^Not in a room/, "left: not joined by itself again");
await afterLeaving.client.close();

// Someone who has never used Coffeehouse is offered the room, joins it by
// hand, and sees its name.
const newcomerHome = fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-newcomer-"));
const newcomer = await session({ COFFEEHOUSE_HOME: newcomerHome, COFFEEHOUSE_PROJECT_DIR: shared });
await sleep(2000);
assert.match((await newcomer.call("status")).out, /^Not in a room/, "no name yet: not joined by itself");
const joined = await newcomer.call("join", { invite: encodeInvite(billingCreds), name: "Ana" });
assert.ok(joined.ok, joined.out);
status = (await newcomer.call("status")).out;
assert.match(status, /The room is called "Billing crew"\./, `the published name is the room's: ${status}`);
await newcomer.client.close();

// A name that's taken there: nothing is kept, and the folder is noted so the
// person is asked instead.
const clashHome = fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-clash-"));
new Store(clashHome, path.join(root, "elsewhere")).saveRoom({ relayUrl: relay, room: "d".repeat(24), token: "t", key: "k", name: "Ana", member: "m-clash" });
const clash = await session({ COFFEEHOUSE_HOME: clashHome, COFFEEHOUSE_PROJECT_DIR: shared });
await sleep(4000);
assert.match((await clash.call("status")).out, /^Not in a room/, "a taken name isn't kept");
const note = autoJoinNote(clashHome, shared);
assert.equal(note?.state, "failed", JSON.stringify(note));
assert.match(note.why, /the name "Ana" is taken there/);
await clash.client.close();

// A folder whose published code can't be looked up yet (its relay doesn't
// answer) waits to try again; a session that moves on meanwhile still joins
// the next folder's room by itself (reported on #124).
const stuckHome = fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-stuck-"));
const dead = "https://127.0.0.1:9";
new Store(stuckHome, path.join(root, "on-dead")).saveRoom({ relayUrl: dead, room: "f".repeat(24), token: "t", key: "k", name: "Ravi", member: "m-dead" });
new Store(stuckHome, path.join(root, "on-relay")).saveRoom({ relayUrl: relay, room: "g".repeat(24), token: "t", key: "k", name: "Ravi", member: "m-relay" });
const stuck = path.join(root, "work", "stuck");
fs.mkdirSync(path.join(stuck, ".git"), { recursive: true });
fs.writeFileSync(path.join(stuck, ".coffeehouse.json"), JSON.stringify({ room: "e".repeat(24), code: "127.0.0.1:9/K7QM-4XPA-9RTW-HD3F" }));
const stuckHook = (event, cwd) =>
  execFileSync(process.execPath, [hookJs, event], { cwd, input: JSON.stringify({ cwd }), env: { ...base, COFFEEHOUSE_HOME: stuckHome, CLAUDE_PROJECT_DIR: stuck, CLAUDE_PID: String(process.pid) } });
stuckHook("session", stuck);
const mover = await session({ COFFEEHOUSE_HOME: stuckHome, CLAUDE_PROJECT_DIR: stuck });
await sleep(1500); // its lookup has failed and waits to try again
assert.match((await mover.call("status")).out, /^Not in a room/, "the dead relay's room isn't joined");
stuckHook("prompt", shared);
status = await statusOnceIn(mover.call);
assert.match(status, new RegExp(`^You are Ravi in room ${billingRoom} on `), `moved on: the next folder's room is joined by itself: ${status}`);
await mover.client.close();

console.log("MOVED SESSION PASS");
process.exit(0);
