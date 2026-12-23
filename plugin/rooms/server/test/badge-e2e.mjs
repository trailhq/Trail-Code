// The README badge against a relay: it counts who's active (here, each
// session's tool calls are its turns), follows joins and leaves, and a wrong
// key gets nothing; a private room's badge leaves the member count off.
// presence-e2e.mjs covers active against idle.
//
// Usage: node test/badge-e2e.mjs [relayUrl]
import assert from "node:assert/strict";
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
const serverJs = path.join(path.dirname(fileURLToPath(import.meta.url)), "../dist/server.mjs");
delete process.env.CLAUDE_PLUGIN_DATA;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function session(label) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), `coffeehouse-${label}-`));
  const client = new Client({ name: "badge", version: "0" });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [serverJs],
    env: { ...process.env, COFFEEHOUSE_HOME: home, COFFEEHOUSE_PROJECT_DIR: home, COFFEEHOUSE_RELAY_URL: relay, CLAUDE_PID: "" },
    stderr: "ignore",
  }));
  const call = async (tool, args = {}) => {
    const res = await client.callTool({ name: tool, arguments: args });
    const out = res.content.map((c) => c.text).join("\n");
    if (res.isError) throw new Error(`${label}: ${tool}: ${out}`);
    return out;
  };
  return { client, call };
}

async function online(url) {
  const res = await fetch(`${url}.json`);
  assert.equal(res.status, 200, `badge ${res.status}`);
  assert.match(res.headers.get("cache-control") ?? "", /no-cache/);
  return (await res.json()).message;
}

async function until(url, want) {
  for (let i = 0; i < 50; i++) {
    if ((await online(url)) === want) return;
    await wait(200);
  }
  assert.equal(await online(url), want);
}

const host = await session("host");
const invite = inviteIn((await host.call("start", { name: "Host", visibility: "public" })));
const out = await host.call("badge", { link: "https://example.com/join" });
const url = out.match(/https?:\/\/\S+\/badge\/[A-Za-z0-9_-]{22}/)[0];
assert.match(out, /<p align="center"><a href="https:\/\/example\.com\/join"><img src="https?:\/\/\S+\/badge\/[A-Za-z0-9_-]{22}" alt="[^"]+"><\/a><\/p>/);
assert.doesNotMatch(out, new RegExp(invite.slice(4, 30)), "the badge gives nothing of the invite away");
await until(url, "1 active · 1 member");

const svg = await fetch(url);
assert.equal(svg.status, 200);
assert.match(svg.headers.get("content-type"), /image\/svg\+xml/);
assert.match(await svg.text(), /coffeehouse: 1 active · 1 member/);

const guest = await session("guest");
await guest.call("join", { invite, name: "Guest" });
await until(url, "2 active · 2 members");

const wrong = await fetch(url.replace(/.$/, (c) => (c === "A" ? "B" : "A")));
assert.equal(wrong.status, 404, "a wrong key gets nothing");

// Gone from the room, but still a member.
await guest.client.close();
await until(url, "1 active · 2 members");
await host.client.close();

// A private room's badge says who's active, not how big the room is.
const owner = await session("private");
await owner.call("start", { name: "Owner", visibility: "private" });
const privateOut = await owner.call("badge", {});
assert.match(privateOut, /This room is private, so the badge doesn't show how many members it has/);
const privateUrl = privateOut.match(/https?:\/\/\S+\/badge\/[A-Za-z0-9_-]{22}/)[0];
await until(privateUrl, "1 active");
assert.doesNotMatch(await (await fetch(privateUrl)).text(), /member/);
await owner.client.close();
console.log("BADGE PASS");
process.exit(0);
