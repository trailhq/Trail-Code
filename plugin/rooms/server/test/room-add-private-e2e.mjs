// End-to-end check of adding people to rooms, private rooms and characters,
// against a running relay (npm run dev in relay/), with the bundled server
// and the real check-inbox script, as sessions would run them:
// 1. Alice, who picked a character, starts a coffeehouse; Bob and Carol join.
//    Both see her character on her messages.
// 2. Alice starts an open room and adds Carol to it by name: Carol is in it,
//    with its history, without having asked. Bob can still join it himself.
// 3. Alice starts a private room. Nobody else sees it. She adds Bob: he sees
//    it, reads what was said before he came, and they talk. Carol never sees
//    it, and adding someone not in the coffeehouse is refused.
// 4. Bob leaves the private room; it is gone from his list, and only being
//    added again brings him back.
//
// Usage: node test/room-add-private-e2e.mjs [relayUrl]

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { inviteIn } from "./invite-of.mjs";

// Made-up people, new on every run: kept out of the relay's usage counts.
process.env.COFFEEHOUSE_NO_COUNT = "1";

const relay = process.argv[2] || "http://localhost:8787";
const here = path.dirname(fileURLToPath(import.meta.url));
const serverJs = path.join(here, "../dist/server.mjs");
const hookJs = path.join(here, "../../hooks/check-inbox.mjs");
// Never let the servers or hooks under test read or adopt a real install's rooms.
for (const name of ["CLAUDE_PLUGIN_DATA", "CLAUDE_PROJECT_DIR", "CLAUDE_PID", "CLAUDE_CONFIG_DIR", "COFFEEHOUSE_PROJECT_DIR", "UNPAIR_HOME"]) delete process.env[name];
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-rapl-")));
const BUN = { style: "bun", hair: 2, skin: 1 };

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, check, ms = 15_000) {
  const start = Date.now();
  for (;;) {
    if (await check()) return;
    if (Date.now() - start > ms) throw new Error(`timed out waiting for ${what}`);
    await wait(150);
  }
}

async function session(name, { look = null } = {}) {
  const home = fs.mkdtempSync(path.join(root, `home-${name.toLowerCase()}-`));
  const dir = fs.mkdtempSync(path.join(root, `proj-${name.toLowerCase()}-`));
  if (look) fs.writeFileSync(path.join(home, "settings.json"), JSON.stringify({ look }));
  const env = { ...process.env, COFFEEHOUSE_HOME: home, COFFEEHOUSE_PROJECT_DIR: dir, COFFEEHOUSE_RELAY_URL: relay, CLAUDE_PID: "" };
  const client = new Client({ name: "claude-code", version: "0" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverJs], env, stderr: "ignore" }));
  const raw = async (tool, args = {}) => {
    const res = await client.callTool({ name: tool, arguments: args });
    return { text: res.content.map((c) => c.text).join("\n"), isError: res.isError === true };
  };
  const call = async (tool, args = {}) => {
    const res = await raw(tool, args);
    if (res.isError) throw new Error(`${name}: ${tool} failed: ${res.text}`);
    return res.text;
  };
  const hook = (...args) => execFileSync(process.execPath, [hookJs, ...args], { env: { ...env, CLAUDE_PROJECT_DIR: dir }, input: "{}" }).toString();
  return { name, home, dir, client, call, raw, hook, status: () => JSON.parse(hook("status")), history: () => JSON.parse(hook("history")).messages };
}

const step = (line) => console.log(`ok  ${line}`);

// 1. A coffeehouse of three; Alice picked a character.
const alice = await session("Alice", { look: BUN });
const bob = await session("Bob");
const carol = await session("Carol");
const invite = inviteIn(await alice.call("start", { name: "Alice", visibility: "public" }));
await bob.call("join", { invite, name: "Bob" });
await carol.call("join", { invite, name: "Carol" });
await until("everyone online", async () => /Bob/.test(await alice.call("status")) && /Carol/.test(await alice.call("status")));
await alice.call("send", { kind: "tell", body: "Hello from Alice" });
await until("Bob has Alice's message", () => bob.history().some((m) => m.body === "Hello from Alice"));
await until("Bob sees Alice's character", () => JSON.stringify(bob.history().find((m) => m.from === "Alice")?.look) === JSON.stringify(BUN));
assert.deepEqual(carol.history().find((m) => m.from === "Alice")?.look ?? null, BUN);
assert.equal(bob.history().find((m) => m.from === "Alice").initials, "AL", "and her badge as before");
step("a character picked on one machine is drawn on teammates' screens");

// 2. An open room; Carol is added by name.
await alice.call("room", { action: "create", name: "design" });
await alice.call("send", { kind: "tell", body: "Mockups are in Figma" });
const addedCarol = await alice.call("room", { action: "add", name: "design", people: ["carol"] });
assert.match(addedCarol, /^Added carol to design\. Nothing was sent to them/);
await until("Carol is in design", () => carol.status().rooms?.some((r) => r.name === "design" && r.joined));
assert.match(await carol.call("room", { action: "open", name: "design" }), /^You're in design now\./);
assert.match(await carol.call("history"), /Mockups are in Figma/);
assert.match(await carol.call("room", { action: "list", name: "design" }), /In design: you, Alice/);
assert.deepEqual(bob.status().rooms.map((r) => [r.name, r.joined]), [["design", false]], "Bob wasn't added, and can join it himself");
assert.match(await alice.call("room", { action: "add", name: "design", people: ["Carol"] }), /Already in design: Carol/);
step("someone in an open room adds a teammate by name; they are in it with its history");

// 3. A private room.
const started = await alice.call("room", { action: "create", name: "pricing", private: true });
assert.match(started, /^Started the private room pricing\. You're in pricing now, alone/);
assert.doesNotMatch(started, /Send it\?/, "no note for main about a private room");
assert.deepEqual(alice.status().rooms.find((r) => r.name === "pricing"), { name: "pricing", joined: true, here: true, people: 1, by: "Alice", at: 0, private: true });
assert.match(await alice.call("send", { kind: "tell", body: "Discount floor is 15%" }), /in room "pricing"/);
await wait(500);
assert.ok(!bob.status().rooms.some((r) => r.name === "pricing"), "Bob doesn't see it");
assert.match((await bob.raw("room", { action: "open", name: "pricing" })).text, /no room called "pricing"/);

const stranger = await alice.raw("room", { action: "add", name: "pricing", people: ["Zed"] });
assert.equal(stranger.isError, true);
assert.match(stranger.text, /nobody called Zed is in this coffeehouse; send them an invite/);

assert.match(await alice.call("room", { action: "add", name: "pricing", people: ["Bob"] }), /^Added Bob to pricing\./);
await until("Bob is in pricing", () => bob.status().rooms?.some((r) => r.name === "pricing" && r.joined && r.private && !r.keyless));
assert.match(await bob.call("room"), /pricing \(private\)/);
await bob.call("room", { action: "open", name: "pricing" });
assert.match(await bob.call("history"), /Discount floor is 15%/);
await bob.call("send", { kind: "ask", body: "Does 15% hold for annual too?", to: ["Alice"] });
await until("Alice has Bob's question", async () => /15% hold for annual/.test(await alice.call("history")));
await wait(500);
assert.ok(!carol.status().rooms.some((r) => r.name === "pricing"), "Carol never sees it");
assert.doesNotMatch(await carol.call("history", { room: "main" }), /15%/);
step("a private room is seen and read only by whoever is added; the one adding hands over its key");

// 4. Leaving it: back only when added again.
assert.match(await bob.call("room", { action: "leave", name: "pricing" }), /Left the room "pricing"/);
await until("pricing gone from Bob's list", () => !bob.status().rooms.some((r) => r.name === "pricing"));
assert.match(await alice.call("room", { action: "add", name: "pricing", people: ["Bob"] }), /^Added Bob to pricing\./);
await until("Bob back in pricing", () => bob.status().rooms?.some((r) => r.name === "pricing" && r.joined && !r.keyless));
await bob.call("room", { action: "open", name: "pricing" });
assert.match(await bob.call("history"), /Discount floor is 15%/);
step("leaving a private room takes it off the list; being added again brings it and its history back");

for (const s of [alice, bob, carol]) await s.client.close();
console.log("all room add, private room and character checks passed");
process.exit(0);
