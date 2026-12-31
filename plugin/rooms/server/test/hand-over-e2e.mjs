// End-to-end check of handing a coffeehouse over, against a running relay
// (npm run dev in relay/).
//
// Alice starts a coffeehouse, Bob and Carol join. Alice offers it to Bob;
// Carol can't accept it; Bob accepts. Then Alice can no longer rotate the
// invite, Bob can, and Alice still sends and reads. A session that isn't
// Claude Code is refused the hand-over tools.
//
// Usage: node test/hand-over-e2e.mjs [relayUrl]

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
const here = path.dirname(fileURLToPath(import.meta.url));
const serverJs = path.join(here, "../dist/server.mjs");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
delete process.env.CLAUDE_PLUGIN_DATA;

// One person's session, with their own home so each is its own member.
async function person(name, clientName = "claude-code") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `proj-${name.toLowerCase()}-`));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), `coffeehouse-home-${name.toLowerCase()}-`));
  const client = new Client({ name: clientName, version: "2.1.400" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [serverJs],
      env: { ...process.env, TRAIL_ROOMS_HOME: home, COFFEEHOUSE_PROJECT_DIR: dir, COFFEEHOUSE_RELAY_URL: relay, UNPAIR_RELAY_URL: "", CLAUDE_PID: "" },
      stderr: "ignore",
    }),
  );
  const call = async (tool, args = {}) => {
    const res = await client.callTool({ name: tool, arguments: args });
    return { ok: !res.isError, text: res.content.map((c) => c.text).join("\n") };
  };
  return { name, dir, home, client, call };
}

async function until(check, what, ms = 10000) {
  const end = Date.now() + ms;
  for (;;) {
    const out = await check();
    if (out) return out;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await wait(250);
  }
}

const sessions = [];
let failed = false;
try {
  const alice = await person("Alice");
  const bob = await person("Bob");
  const carol = await person("Carol");
  sessions.push(alice, bob, carol);

  const started = await alice.call("start", { name: "Alice", visibility: "public" });
  assert.ok(started.ok, started.text);
  const invite = inviteIn(started.text);
  for (const p of [bob, carol]) assert.match((await p.call("join", { invite, name: p.name })).text, /Joined/);
  await until(async () => /Bob/.test((await alice.call("status")).text) && /Carol/.test((await alice.call("status")).text), "alice sees both");
  console.log("alice started; bob and carol joined");

  // Only the creator can offer.
  const notYours = await bob.call("hand_over", { to: "Carol", action: "offer" });
  assert.equal(notYours.ok, false);
  assert.match(notYours.text, /Only the room's creator/);

  // Offer to Bob.
  const offered = await alice.call("hand_over", { to: "Bob", action: "offer" });
  assert.ok(offered.ok, offered.text);
  assert.match(offered.text, /Trail \S+ or later/, "the offer answer says which version shows it");
  const noName = await alice.call("hand_over", { action: "offer" });
  assert.ok(!noName.ok && /Say who to hand it to/.test(noName.text), noName.text);
  console.log("alice offered:", offered.text.split("\n")[0]);
  // Carol, who joined but wasn't offered it, is told there is nothing to accept.
  await until(async () => {
    const r = await carol.call("hand_over_answer", { accept: true });
    return /Nobody has offered you/.test(r.text) && !r.ok;
  }, "carol told nothing is offered to her");
  console.log("carol can't accept: nothing offered to her");

  // A session that isn't Claude Code is refused, and the offer stands.
  const codex = await person("Bob2", "codex-mcp-client");
  sessions.push(codex);
  const refused = await codex.call("hand_over", { to: "Bob", action: "offer" });
  assert.equal(refused.ok, false);
  assert.match(refused.text, /needs Claude Code/);
  const refusedAnswer = await codex.call("hand_over_answer", { accept: true });
  assert.equal(refusedAnswer.ok, false);
  assert.match(refusedAnswer.text, /needs Claude Code/);
  console.log("a Codex client is refused:", refused.text.split(".")[0]);

  // Alice is still creator while the offer is open.
  assert.ok(!/Only the room's creator/.test((await alice.call("owner", { action: "rotate" })).text), "alice rotates before the hand-over");

  // Bob accepts (retry: his session learns of the offer from the relay).
  const accepted = await until(async () => {
    const r = await bob.call("hand_over_answer", { accept: true });
    return /Nobody has offered you/.test(r.text) ? null : r;
  }, "bob able to accept");
  assert.ok(accepted.ok, accepted.text);
  console.log("bob accepted:", accepted.text.split("\n")[0]);

  // Alice's rotate now fails; Bob's succeeds.
  const aliceRotate = await until(async () => {
    const r = await alice.call("owner", { action: "rotate" });
    return r.ok ? null : r;
  }, "alice no longer creator");
  assert.match(aliceRotate.text, /Only the room's creator/);
  const bobRotate = await bob.call("owner", { action: "rotate" });
  assert.ok(bobRotate.ok, bobRotate.text);
  console.log("alice can't rotate; bob can");

  // Alice stays a member: she sends and reads.
  assert.ok((await alice.call("send", { kind: "tell", body: "still here after the hand-over" })).ok);
  await until(async () => /still here after the hand-over/.test((await bob.call("inbox")).text), "bob reads alice's message");
  assert.ok((await bob.call("send", { kind: "tell", body: "welcome to the house" })).ok);
  await until(async () => /welcome to the house/.test((await alice.call("inbox")).text), "alice reads bob's message");
  console.log("alice still sends and reads");

  console.log("\nhand-over e2e: all passed");
} catch (err) {
  failed = true;
  console.error(err);
} finally {
  for (const s of sessions) await s.client.close().catch(() => {});
}
process.exit(failed ? 1 : 0);
