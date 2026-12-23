// The same person in two folders of one repo (a clone and a worktree) joins
// the room from both under one name, and the room still refuses that name
// to anyone else. Leaving frees a name once no folder uses it.
//
// Usage: node test/worktree-e2e.mjs [relayUrl]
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

async function session(home, label) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `${label}-`));
  const client = new Client({ name: "worktree", version: "0" });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [serverJs],
    env: { ...process.env, COFFEEHOUSE_HOME: home, COFFEEHOUSE_PROJECT_DIR: dir, COFFEEHOUSE_RELAY_URL: relay, CLAUDE_PID: "" },
    stderr: "ignore",
  }));
  const call = async (tool, args = {}) => {
    const res = await client.callTool({ name: tool, arguments: args });
    return { ok: !res.isError, out: res.content.map((c) => c.text).join("\n") };
  };
  return { client, call };
}

const mine = fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-me-"));
const theirs = fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-them-"));
const clone = await session(mine, "clone");
const invite = inviteIn((await clone.call("start", { name: "Prats", visibility: "public" })).out);
const worktree = await session(mine, "worktree");
const joined = await worktree.call("join", { invite, name: "Prats" });
assert.ok(joined.ok, `the worktree joins under the same name: ${joined.out}`);
const impostor = await session(theirs, "impostor");
const refused = await impostor.call("join", { invite, name: "Prats" });
assert.ok(!refused.ok && /already taken/.test(refused.out), "someone else still can't take the name");
const sent = await worktree.call("send", { kind: "tell", body: "From the worktree." });
assert.ok(sent.ok, sent.out);
// Leaving one of two folders in the room as the same member: the name is
// still in use in the other, so the room isn't told to free it.
const stays = await worktree.call("leave");
assert.match(stays.out, /stays in use: another folder/, stays.out);
const still = await impostor.call("join", { invite, name: "Prats" });
assert.ok(!still.ok && /already taken/.test(still.out), "the name is still held while another folder uses it");
// Leaving the room frees the name: the same person can come back under it,
// and while it's free anyone else can take it.
const solo = fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-solo-"));
const first = await session(solo, "solo");
assert.ok((await first.call("join", { invite, name: "Sam" })).ok, "Sam joins");
const left = await first.call("leave");
assert.match(left.out, /"Sam" is free again/, left.out);
const back = await first.call("join", { invite, name: "Sam" });
assert.ok(back.ok, `rejoining after leaving gets the name back: ${back.out}`);
const steal = await impostor.call("join", { invite, name: "Sam" });
assert.ok(!steal.ok && /already taken/.test(steal.out), "while Sam is in, nobody else can take it");
assert.match((await first.call("leave")).out, /"Sam" is free again/);
const taken = await impostor.call("join", { invite, name: "Sam" });
assert.ok(taken.ok, `once Sam left, someone else can take the name: ${taken.out}`);
const late = await first.call("join", { invite, name: "Sam" });
assert.ok(!late.ok && /already taken/.test(late.out), "and then Sam can't take it back");
for (const s of [clone, worktree, impostor, first]) await s.client.close();
console.log("WORKTREE PASS");
process.exit(0);
